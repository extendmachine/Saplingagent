import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { readConnections } from '../../contracts/ai-configuration.mjs';
import { readCredentialSource } from '../../contracts/credential-sources.mjs';
import { grokAccountCredential, grokAccountId, grokAccountScope, grokCredentialExpired, grokCredentialStatus, grokProviderId } from '../../contracts/grok-auth.mjs';
import { GrokAcp } from './grok-acp.mjs';
import { ensureManagedDirectory } from '../../contracts/local-storage.mjs';
import { ensureNativeConfigurationCommitted } from '../../contracts/configuration-write.mjs';

const executeFile = promisify(execFile);
const label = 'Grok Build';
const accountModel = 'auto';
const cachedMethod = 'cached_token';
const probeInterval = 30000;
const messages = Object.freeze({
  GROK_AUTH_REQUIRED: 'Grok account authorization is unavailable. Sign in with grok login or update this project’s AI settings.',
  GROK_AUTH_EXPIRED: 'The Grok account authorization has expired. Sign in with grok login and retry. Replace a manually uploaded file in AI settings.',
  GROK_CLI_NOT_FOUND: 'The official Grok Build CLI was not found. Install Grok Build and reopen Saplingagent.',
  GROK_CLI_UNSUPPORTED: 'Grok Build did not offer compatible ACP account access. Update the official CLI and try again.',
  GROK_AGENT_ERROR: 'Grok Build could not complete the request. Check the network and account, then retry.',
  GROK_SESSION_UNAVAILABLE: 'Grok Build could not resume this conversation. Its saved chat history is still available.',
  GROK_STOP_FAILED: 'The owned Grok Build process did not stop. Retry stopping the conversation.',
});
const providerError = code => Object.assign(new Error(messages[code]), { code });
const safeError = error => providerError(Object.hasOwn(messages, error?.code) ? error.code : 'GROK_AGENT_ERROR');
const idValid = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

export async function grokBinary({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const name = platform === 'win32' ? 'grok.exe' : 'grok';
  const searchPath = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] || '';
  const installed = pathApi.join(home, '.grok', 'bin');
  const directories = [...new Set([installed, ...searchPath.split(pathApi.delimiter)])];
  for (const directory of directories) {
    if (!pathApi.isAbsolute(directory)) continue;
    const candidate = pathApi.join(directory, name);
    try {
      if (!(await fs.stat(candidate)).isFile()) continue;
      await fs.access(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK);
      // The official installer has a known location. A different tool with
      // the same executable name may be ahead of it or alone on PATH.
      if (directory !== installed) {
        const versionEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(?:GROK_|XAI_)/i.test(key)));
        const { stdout } = await executeFile(candidate, ['--version'], { env: versionEnv, timeout: 2500, maxBuffer: 4096, windowsHide: true });
        if (!/^grok \d+\.\d+\.\d+(?:[-+\s]|$)/.test(stdout)) continue;
      }
      return candidate;
    } catch {}
  }
  throw providerError('GROK_CLI_NOT_FOUND');
}

export function grokEnvironment(root, inherited = process.env) {
  const env = Object.fromEntries(Object.entries(inherited).filter(([name]) => !/^(?:GROK_|XAI_|SEED_AGENT_MCP_OWNER$|RUST_LOG$|RUST_BACKTRACE$|XDG_(?:CONFIG|CACHE|DATA|STATE)_HOME$|TMPDIR$|TEMP$|TMP$)/i.test(name)));
  const home = path.join(root, 'local-secrets', 'grok');
  const cache = path.join(root, '.cache', 'grok');
  const tmp = path.join(cache, 'tmp');
  return {
    ...env, GROK_HOME: home, GROK_AUTH_PATH: path.join(home, 'auth.json'),
    GROK_DISABLE_AUTOUPDATER: '1', GROK_AUTH_EARLY_INVALIDATION_SECS: '0',
    XDG_CONFIG_HOME: path.join(cache, 'config'), XDG_CACHE_HOME: path.join(cache, 'cache'),
    XDG_DATA_HOME: path.join(cache, 'data'), XDG_STATE_HOME: path.join(cache, 'state'),
    TMPDIR: tmp, TMP: tmp, TEMP: tmp,
  };
}

function catalog(error) {
  return {
    id: 'grok', label, ready: !error, authenticated: !error,
    error: error?.message ?? null, errorCode: error?.code ?? null,
    // The MCP process is attached when a conversation opens.
    mcp: { ready: false, tools: [] },
    providers: error ? [] : [{
      id: grokProviderId, label: 'Grok account', defaultModelId: accountModel,
      models: [{ id: accountModel, label: 'Use Grok account default' }],
    }],
  };
}

function currentModel(result) {
  const options = Array.isArray(result?.configOptions) ? result.configOptions : [];
  const value = result?.models?.currentModelId
    ?? options.find(option => option?.category === 'model' || option?.id === 'model')?.currentValue;
  return typeof value === 'string' && value.trim() === value && value.length <= 240 && /^[a-zA-Z0-9_.:/-]+$/.test(value) ? value : null;
}

function toolStatus(status) {
  return ['pending', 'completed', 'failed'].includes(status) ? status : 'running';
}

async function closeTransport(transport) {
  try { await transport?.close(); }
  catch { throw providerError('GROK_STOP_FAILED'); }
}

async function removeExitedAuthFiles(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const match = /^access-(\d{1,10})-[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    try { process.kill(Number(match[1]), 0); }
    catch (error) {
      if (error.code === 'ESRCH') await fs.rm(path.join(directory, entry.name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

export class GrokProvider {
  constructor({ root, mcpEnv = {}, instructions = '', onEvent, spawnProcess, resolveBinary = grokBinary }) {
    Object.assign(this, { root, mcpEnv, instructions, onEvent, spawnProcess, resolveBinary });
    this.runs = new Map();
  }

  async #access() {
    const { profiles } = await readConnections(this.root);
    const source = profiles.find(profile => profile.id === grokAccountId)?.credentialSource;
    let account;
    if (source) {
      try { account = grokAccountCredential(await readCredentialSource('grok', source)); }
      catch { throw providerError('GROK_AUTH_REQUIRED'); }
      if (grokCredentialExpired(account)) throw providerError('GROK_AUTH_EXPIRED');
    } else {
      const status = await grokCredentialStatus(this.root);
      if (!status.ready) throw providerError(status.expired ? 'GROK_AUTH_EXPIRED' : 'GROK_AUTH_REQUIRED');
    }
    const fingerprint = account ? createHash('sha256').update(JSON.stringify(account)).digest('hex') : null;
    return { binary: await this.resolveBinary(), account, fingerprint };
  }

  #cancelled(state) {
    return this.closing || state.run?.cancelRequested || state.run?.finished;
  }

  async #open(binary, state, env) {
    if (this.#cancelled(state)) return null;
    const transport = new GrokAcp({
      binary, root: this.root, env, spawnProcess: this.spawnProcess, onUpdate: p => this.#update(state, p),
    });
    state.transport = transport;
    const result = await transport.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (result?.protocolVersion !== 1 || !Array.isArray(result.authMethods)) throw providerError('GROK_CLI_UNSUPPORTED');
    return { transport, capabilities: result.agentCapabilities || {}, methods: new Set(result.authMethods.map(item => item?.id)) };
  }

  async #temporaryAccessFile(parent, state, account) {
    const directory = await fs.mkdtemp(path.join(parent, `access-${process.pid}-`));
    state.authDirectory = directory;
    const file = path.join(directory, 'auth.json');
    // Older ACP builds reject memory-only login. Only their own short-lived,
    // access-only input reaches disk, and the official login remains read-only.
    try { await fs.writeFile(file, JSON.stringify({ [grokAccountScope]: account }), { mode: 0o600, flag: 'wx' }); }
    catch (error) { await this.#closeState(state); throw error; }
    return file;
  }

  async #closeState(state) {
    await closeTransport(state?.transport);
    const directory = state?.authDirectory;
    if (directory) {
      try { await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
      catch { throw providerError('GROK_STOP_FAILED'); }
      if (state.authDirectory === directory) state.authDirectory = null;
    }
  }

  async #connect({ binary, account }, state) {
    await ensureNativeConfigurationCommitted(this.root);
    await ensureManagedDirectory(this.root, 'local-secrets/grok');
    await Promise.all(['config', 'cache', 'data', 'state', 'tmp'].map(name =>
      ensureManagedDirectory(this.root, `.cache/grok/${name}`)));
    const env = grokEnvironment(this.root);
    let connection, authParent;
    if (account) {
      authParent = await ensureManagedDirectory(this.root, '.cache/grok/runtime-auth');
      this.authSweep ??= removeExitedAuthFiles(authParent).catch(() => {});
      await this.authSweep;
    }
    if (account && this.authFileBinary !== binary) {
      // A protected directory cannot become a credentials file. The native
      // client may attempt to adopt disk state when no cached login exists.
      const noFile = await ensureManagedDirectory(this.root, '.cache/grok/runtime-auth/memory-only');
      connection = await this.#open(binary, state, { ...env, GROK_AUTH_PATH: noFile, GROK_AUTH: JSON.stringify(account) });
      if (!connection) return null;
      if (!connection.methods.has(cachedMethod) && connection.methods.has('grok.com')) {
        await this.#closeState(state);
        this.authFileBinary = binary;
        connection = null;
      }
    }
    if (!connection && !this.#cancelled(state)) {
      if (account) env.GROK_AUTH_PATH = await this.#temporaryAccessFile(authParent, state, account);
      connection = await this.#open(binary, state, env);
    }
    if (!connection) {
      await this.#closeState(state);
      return null;
    }
    const { transport, methods, capabilities } = connection;
    if (!methods.has(cachedMethod)) throw providerError(methods.has('grok.com') ? 'GROK_AUTH_REQUIRED' : 'GROK_CLI_UNSUPPORTED');
    try { await transport.call('authenticate', { methodId: cachedMethod, _meta: { headless: true } }); }
    catch (error) {
      // Distinguish a rejected account from connection/startup failure.
      if (Number.isInteger(error.rpcCode)) throw providerError('GROK_AUTH_REQUIRED');
      throw error;
    }
    return { transport, capabilities };
  }

  async start({ refresh = false } = {}) {
    if (this.closing) return catalog(providerError('GROK_AGENT_ERROR'));
    if (this.starting) return this.starting;
    this.starting = this.#probe(refresh).finally(() => { this.starting = null; });
    return this.starting;
  }

  async #probe(refresh) {
    let state = this.probe;
    try {
      if (state) {
        await this.#closeState(state);
        state = this.probe = null;
      }
      const access = await this.#access();
      const now = Date.now();
      if (!refresh && this.checked?.binary === access.binary && this.checked.fingerprint === access.fingerprint && now < this.checked.until) return this.checked.catalog;
      state = {}; this.probe = state;
      const connected = await this.#connect(access, state);
      await this.#closeState(state);
      const value = catalog(connected && !this.closing ? null : providerError('GROK_AGENT_ERROR'));
      this.checked = { binary: access.binary, fingerprint: access.fingerprint, until: now + probeInterval, catalog: value };
      return value;
    } catch (error) {
      this.checked = null;
      try { await this.#closeState(state); }
      catch (stopError) { return catalog(stopError); }
      return catalog(safeError(error));
    } finally {
      if (!state?.authDirectory && (!state?.transport || state.transport.terminated)) this.probe = null;
    }
  }

  #update(state, { sessionId, update } = {}) {
    const { run } = state;
    // ACP may replay history while loading. Only updates tied to the accepted
    // session and received while its current prompt is pending belong to this run.
    if (!run || !state.prompting || sessionId !== state.sessionId || run.cancelRequested || run.finished || this.closing || !update) return;
    state.updates++;
    const { content } = update;
    if (update.sessionUpdate === 'agent_message_chunk' && content?.type === 'text' && typeof content.text === 'string' && content.text) {
      const id = idValid(update.messageId) ? `${state.messageId}-${update.messageId}` : state.messageId;
      this.onEvent(run, { type: 'text', id, delta: content.text });
    } else if (update.sessionUpdate === 'agent_thought_chunk' && content?.type === 'text' && typeof content.text === 'string' && content.text) {
      this.onEvent(run, { type: 'progress', id: state.messageId, delta: content.text });
    } else if (['tool_call', 'tool_call_update'].includes(update.sessionUpdate) && typeof update.toolCallId === 'string' && update.toolCallId.length <= 240) {
      const previous = state.tools.get(update.toolCallId);
      const tool = {
        type: 'tool', id: update.toolCallId, name: update.title || previous?.name || 'tool',
        status: toolStatus(update.status || previous?.status),
        input: update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : previous?.input || {},
      };
      state.tools.set(update.toolCallId, tool);
      this.onEvent(run, tool);
    } else if (update.sessionUpdate === 'config_option_update') {
      const model = currentModel(update);
      if (model) this.onEvent(run, { type: 'model', model });
    }
  }

  async #session(transport, capabilities, state) {
    const { run } = state;
    const id = run.session.threadId;
    const mcpEnv = { ...this.mcpEnv };
    if (state.mcpOwner) mcpEnv.SEED_AGENT_MCP_OWNER = state.mcpOwner;
    const params = {
      cwd: this.root, mcpServers: [{
        name: 'seedagent', command: process.execPath, args: [path.join(this.root, 'backend/mcp-runtime/server.mjs')],
        env: Object.entries(mcpEnv).map(([name, value]) => ({ name, value: String(value) })),
      }],
    };
    if (!id) {
      const result = await transport.call('session/new', params, 30000);
      if (!idValid(result?.sessionId)) throw providerError('GROK_AGENT_ERROR');
      state.sessionId = run.session.threadId = result.sessionId;
      await run.save();
      return result;
    }
    let method;
    if (capabilities.sessionCapabilities?.resume) method = 'session/resume';
    else if (capabilities.loadSession === true) method = 'session/load';
    if (!idValid(id) || !method) throw providerError('GROK_SESSION_UNAVAILABLE');
    try {
      const result = await transport.call(method, { ...params, sessionId: id }, 30000);
      if (result?.sessionId !== undefined && result.sessionId !== id) throw providerError('GROK_SESSION_UNAVAILABLE');
      state.sessionId = id;
      return result;
    } catch (error) {
      if (error.rpcCode === -32000) throw providerError('GROK_AUTH_REQUIRED');
      throw providerError('GROK_SESSION_UNAVAILABLE');
    }
  }

  async execute(run, text, { context = '', images = [], mcpOwner } = {}) {
    const state = { run, mcpOwner, tools: new Map(), messageId: randomUUID(), updates: 0 };
    this.runs.set(run, state);
    let terminal;
    try {
      const connected = await this.#connect(await this.#access(), state);
      if (!connected) return;
      const { transport, capabilities } = connected;
      const result = await this.#session(transport, capabilities, state);
      if (run.cancelRequested || run.finished || this.closing) return;
      const model = currentModel(result);
      if (model) this.onEvent(run, { type: 'model', model });
      const instructions = this.instructions && `\n\nSaplingagent instructions:\n${this.instructions}`;
      const prompt = [{ type: 'text', text: text + context + instructions }];
      if (capabilities.promptCapabilities?.image === true) {
        prompt.push(...images.map(image => ({ type: 'image', data: image.data, mimeType: image.contentType })));
      }
      state.prompting = true;
      state.prompt = transport.call('session/prompt', { sessionId: state.sessionId, prompt }, null);
      const { stopReason } = await state.prompt || {};
      if (stopReason === 'cancelled') terminal = { type: 'done', status: 'interrupted' };
      else if (['end_turn', 'max_tokens', 'max_turn_requests', 'refusal'].includes(stopReason)) {
        await this.#settleUpdates(state);
        terminal = { type: 'done', status: 'completed' };
      } else throw providerError('GROK_AGENT_ERROR');
    } catch (error) {
      this.checked = null;
      terminal = { type: 'error', error: error?.rpcCode === -32000 ? providerError('GROK_AUTH_REQUIRED') : safeError(error) };
    } finally {
      state.prompting = false;
      state.terminal = terminal;
      state.complete = true;
      try {
        await this.#stop(state);
        this.#finish(state);
      } catch {
        // Keep the run registered until a later Stop confirms process exit.
        if (!run.finished) this.onEvent(run, { type: 'status', label: messages.GROK_STOP_FAILED });
      }
    }
  }

  async #settleUpdates(state) {
    // SpaceXAI's ACP example drains final chunks after the prompt reply. Give
    // stdout a bounded quiet interval before stopping this owned process.
    let last = state.updates;
    let quietChecks = 0;
    for (let sample = 0; sample < 5 && quietChecks < 2; sample++) {
      if (state.run.cancelRequested || state.run.finished || this.closing || state.transport.closed) break;
      await delay(150);
      quietChecks = state.updates === last ? quietChecks + 1 : 0;
      last = state.updates;
    }
  }

  #finish(state) {
    const { run, complete, terminal } = state;
    if (!complete || this.runs.get(run) !== state) return;
    this.runs.delete(run);
    if (run.finished) return;
    if (run.cancelRequested || this.closing) this.onEvent(run, { type: 'done', status: 'interrupted' });
    else if (terminal) this.onEvent(run, terminal);
  }

  #stop(state) {
    if (!state) return;
    state.stopping ??= (async () => {
      try {
        if (state.prompting && !state.transport?.closed) {
          state.transport.notify('session/cancel', { sessionId: state.sessionId });
          await Promise.race([state.prompt.catch(() => {}), delay(500)]);
        }
      } catch { /* Continue with owned-process cleanup. */ }
      finally { await this.#closeState(state); }
    })().catch(error => {
      state.stopping = null;
      throw error;
    });
    return state.stopping;
  }

  async interrupt(run) {
    run.cancelRequested = true;
    const state = this.runs.get(run);
    if (!state) return;
    await this.#stop(state);
    this.#finish(state);
  }

  async close() {
    this.closing = true;
    this.checked = null;
    await Promise.all([...this.runs.values(), this.probe].map(state => this.#stop(state)));
    await this.starting;
  }
}
