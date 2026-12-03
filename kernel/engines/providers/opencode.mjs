import { readConnections,openCodeConnections } from '../../contracts/ai-configuration.mjs';
import { openCodeBinary, terminateOwned } from '../../contracts/local-process.mjs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { engineDependency } from '../../contracts/engine-dependencies.mjs';
import { redactCredentialError, sharedCredentialError } from '../shared-ai.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const sdkData = async (request, message) => {
  const result = await request;
  if (result?.error) throw new Error(result.error?.data?.message || result.error?.message || message);
  return result?.data;
};
const errorText = error => error?.data?.message || error?.message || error?.name || 'OpenCode model execution failed';

async function portUnavailable(port) {
  const probe = net.createServer();
  return new Promise((resolve, reject) => {
    probe.once('error', error => ['EADDRINUSE', 'EACCES'].includes(error.code) ? resolve(true) : reject(error));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(false)));
  });
}

function ownedAddress(child, signal) {
  return new Promise((resolve, reject) => {
    let pending = '';
    const finish = (error, address) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', aborted);
      child.stdout.off('data', output);
      child.off('error', failed);
      child.off('exit', exited);
      child.stdout.resume();
      if (error) reject(error);
      else resolve(address);
    };
    const output = chunk => {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop().slice(-512);
      for (const line of lines) {
        const match = /^opencode server listening on (http:\/\/127\.0\.0\.1:(\d{1,5}))$/.exec(line);
        if (match && Number(match[2]) > 0 && Number(match[2]) <= 65535) return finish(null, match[1]);
      }
    };
    const failed = () => finish(new Error('OpenCode could not launch. Check the CLI installation.'));
    const exited = () => finish(Object.assign(new Error('OpenCode stopped before it could start listening.'), { code: 'OPENCODE_EXITED' }));
    const aborted = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error('OpenCode did not report its listening address. Check the installed CLI version.')), 10000);
    child.stdout.on('data', output);
    child.once('error', failed);
    child.once('exit', exited);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
  });
}

export class OpenCodeProvider {
  constructor({ root, port, mcpEnv, instructions, onEvent, onDisconnect, sharedProviders }) {
    this.root = root;
    this.port = port;
    this.mcpEnv = mcpEnv;
    this.instructions = instructions;
    this.onEvent = onEvent;
    this.onDisconnect = onDisconnect;
    this.sharedProviders = sharedProviders;
    this.password = randomUUID();
    this.runs = new Map();
    this.submitting = 0;
    this.sharedKeys = [];
    this.ready = false;
  }

  async start({ checkShared = false } = {}) {
    if (this.starting) return this.starting;
    if (this.ready && (!checkShared || !this.sharedProviders)) return this.catalog();
    this.startAbort = new AbortController();
    this.starting = this.#prepare(this.startAbort.signal)
      .catch(error => { throw redactCredentialError(error, this.sharedKeys); })
      .finally(() => { this.starting = null; });
    return this.starting;
  }

  async #prepare(signal) {
    const shared = this.sharedProviders ? await this.sharedProviders() : {};
    const fingerprint = createHash('sha256').update(JSON.stringify(shared)).digest('hex');
    signal.throwIfAborted();
    if (this.ready) {
      if (this.sharedFingerprint === fingerprint) return this.catalog();
      if (this.submitting || this.runs.size) throw Object.assign(new Error('A shared OpenCode connection changed. Retry after the current OpenCode turns finish.'), { code: 'SHARED_AI_BUSY' });
    }
    const provider = { ...await openCodeConnections(this.root, await readConnections(this.root)), ...shared };
    signal.throwIfAborted();
    const keys = Object.values(shared).map(item => item.options.apiKey);
    this.sharedKeys = [...new Set([...this.sharedKeys, ...keys])];
    const catalog = await this.#start(signal, provider);
    this.sharedFingerprint = fingerprint;
    this.sharedKeys = keys;
    return catalog;
  }

  async #start(signal, provider) {
    await this.#stopOwned();
    signal.throwIfAborted();
    const {createOpencodeClient}=await engineDependency(this.root,'@opencode-ai/sdk');
    const secretRoot = path.join(this.root, 'local-secrets/opencode');
    const dataRoot = path.join(secretRoot, 'data');
    const configRoot = path.join(secretRoot, 'config');
    await Promise.all([fs.mkdir(dataRoot, { recursive: true, mode: 0o700 }), fs.mkdir(configRoot, { recursive: true, mode: 0o700 })]);
    const binary = openCodeBinary(this.root);
    await fs.access(binary);
    const config = {
      provider,
      autoupdate: false,
      share: 'disabled',
      permission: { '*': 'allow', external_directory: 'allow', doom_loop: 'allow' },
      mcp: { seedagent: { type: 'local', command: [process.execPath, path.join(this.root, 'backend/mcp-runtime/server.mjs')], environment: this.mcpEnv, enabled: true, timeout: 30000 } },
    };
    const env = {
      ...process.env,
      XDG_DATA_HOME: dataRoot,
      XDG_CONFIG_HOME: configRoot,
      XDG_CACHE_HOME: path.join(this.root, '.cache/opencode'),
      XDG_STATE_HOME: path.join(this.root, 'data/opencode-state'),
      OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      OPENCODE_SERVER_USERNAME: 'saplingagent',
      OPENCODE_SERVER_PASSWORD: this.password,
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
    };
    const preference = Number.isInteger(this.port) && this.port >= 1024 && this.port <= 65535 ? this.port : 0;
    const port = preference && !await portUnavailable(preference) ? preference : 0;
    const listen = async requestedPort => {
      signal.throwIfAborted();
      const child = spawn(binary, ['serve', '--hostname=127.0.0.1', `--port=${requestedPort}`], { cwd: this.root, env, stdio: ['ignore', 'pipe', 'ignore'], detached: process.platform !== 'win32', windowsHide: true });
      this.process = child;
      child.once('exit', (code, exitSignal) => {
        if (this.process !== child) return;
        const wasReady = this.ready;
        this.ready = false;
        if (wasReady) this.onDisconnect?.(new Error(`OpenCode service stopped (${exitSignal || code || 'unknown'})`));
      });
      return ownedAddress(child, signal);
    };
    try {
      try {
        this.address = await listen(port);
      } catch (error) {
        // A neighbor can still bind between our probe and OpenCode's listen.
        if (!port || error.code !== 'OPENCODE_EXITED' || !await portUnavailable(port)) throw error;
        await this.#stopOwned();
        this.address = await listen(0);
      }
      const authorization = `Basic ${Buffer.from(`saplingagent:${this.password}`).toString('base64')}`;
      const headers = { Authorization: authorization };
      const response = await fetch(`${this.address}/global/health`, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      const health = await response.json();
      signal.throwIfAborted();
      if (!response.ok || health?.healthy !== true || this.process.exitCode !== null || this.process.signalCode !== null) throw new Error('OpenCode service did not become ready.');
      this.client = createOpencodeClient({ baseUrl: this.address, directory: this.root, headers });
      this.events = new AbortController();
      const subscription = await this.client.event.subscribe({ signal: AbortSignal.any([signal, this.events.signal]) });
      signal.throwIfAborted();
      this.ready = true;
      this.eventLoop = this.#eventLoop(this.events.signal, subscription);
      return await this.catalog();
    } catch (error) {
      await this.#stopOwned();
      throw error;
    }
  }

  async catalog() {
    if (!this.ready) await this.start();
    const signal = this.startAbort?.signal;
    const result = await sdkData(this.client.provider.list({ signal }), 'Unable to list OpenCode providers');
    const connected = new Set(result.connected || []);
    const mcpStatus = await sdkData(this.client.mcp.status({ signal }), 'Unable to read OpenCode MCP status');
    return {
      id: 'opencode', label: 'OpenCode', ready: this.ready, authenticated: connected.size > 0,
      mcp: { ready: mcpStatus?.seedagent?.status === 'connected', tools: [] },
      providers: (result.all || []).filter(provider => connected.has(provider.id)).map(provider => ({
        id: provider.id,
        label: provider.name,
        defaultModelId: result.default?.[provider.id] || null,
        models: Object.values(provider.models || {}).filter(model => model.tool_call !== false).map(model => ({ id: model.id, label: model.name || model.id })).sort((a, b) => a.label.localeCompare(b.label)),
      })).filter(provider => provider.models.length).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  async execute(run, text, { context = '', images = [] } = {}) {
    if (run.cancelRequested || run.finished) {
      if (!run.finished) this.onEvent(run, { type: 'done', status: 'interrupted' });
      return;
    }
    const checkShared = Boolean(this.sharedProviders && run.session.providerId?.startsWith('sapling-shared-'));
    if (!this.ready || checkShared) {
      const catalog = await this.start({ checkShared });
      if (checkShared && !catalog.providers.some(provider => provider.id === run.session.providerId)) throw sharedCredentialError();
    }
    if (run.cancelRequested || run.finished) {
      if (!run.finished) this.onEvent(run, { type: 'done', status: 'interrupted' });
      return;
    }
    this.submitting++;
    try {
      return await this.#submit(run, text, context, images);
    } catch (error) {
      throw redactCredentialError(error, this.sharedKeys);
    } finally { this.submitting--; }
  }

  async #submit(run, text, context, images) {
    let id = run.session.threadId;
    if (!id) {
      const created = await sdkData(this.client.session.create({ body: { title: run.session.title } }), 'Unable to create an OpenCode session');
      id = created.id;
      run.session.threadId = id;
      await run.save();
    } else {
      await sdkData(this.client.session.get({ path: { id } }), 'The saved OpenCode session is unavailable');
    }
    if (run.finished || run.cancelRequested) {
      if (!run.finished) this.onEvent(run, { type: 'done', status: 'interrupted' });
      return;
    }
    const messageID = `msg_${Date.now().toString(16)}${randomUUID().replaceAll('-', '')}`;
    const state = { run, messageID, started: false, responded: false, messages: new Map(), pending: new Map(), parts: new Map() };
    this.runs.set(id, state);
    try {
      await sdkData(this.client.session.promptAsync({
        path: { id },
        body: {
          messageID,
          model: { providerID: run.session.providerId, modelID: run.session.modelId },
          system: [this.instructions, context].filter(Boolean).join('\n\n'),
          parts: [{ type: 'text', text }, ...images.map(image => ({ type: 'file', mime: image.contentType, filename: image.name, url: `data:${image.contentType};base64,${image.data}` }))],
        },
      }), 'OpenCode did not accept the prompt');
      if (run.cancelRequested) await this.interrupt(run);
    } catch (error) {
      if (this.runs.get(id) === state) this.runs.delete(id);
      throw error;
    }
  }

  async interrupt(run) {
    run.cancelRequested = true;
    if (!run.session?.threadId || !this.client || run.finished) return;
    await sdkData(this.client.session.abort({ path: { id: run.session.threadId } }), 'Unable to stop OpenCode');
  }

  async #eventLoop(signal, subscription) {
    let failures = 0;
    while (!signal.aborted && this.ready) {
      try {
        await this.#events(signal, subscription);
        subscription = undefined;
        if (signal.aborted) return;
        failures += 1;
      } catch (error) {
        if (signal.aborted) return;
        subscription = undefined;
        failures += 1;
        if (failures >= 3) {
          this.ready = false;
          this.onDisconnect?.(redactCredentialError(error, this.sharedKeys));
          return;
        }
      }
      await delay(Math.min(250 * failures, 1000));
    }
  }

  async #events(signal, subscription) {
    const stream = subscription || await this.client.event.subscribe({ signal });
    for await (const event of stream.stream) {
      if (signal.aborted) return;
      await this.handleEvent(event);
    }
  }

  // Native adapter boundary: SSE includes user echoes and earlier turns, not just replies.
  async handleEvent(event) {
    const payload = event?.payload || event;
    const properties = payload?.properties || {};
    const sessionId = properties.sessionID || properties.part?.sessionID || properties.info?.sessionID;
    const state = sessionId && this.runs.get(sessionId);
    if (!state || state.run.finished) { if (state) this.runs.delete(sessionId); return; }
    const { run } = state;
    const terminal = result => { this.runs.delete(sessionId); this.onEvent(run, result); };
    if (payload.type === 'message.updated') {
      const info = properties.info;
      if (!info?.id) return;
      const belongs = info.role === 'assistant' && info.parentID === state.messageID && !info.summary;
      state.messages.set(info.id, belongs);
      if (info.id === state.messageID || belongs) state.started = true;
      if (belongs && info.error) {
        terminal(run.cancelRequested ? { type: 'done', status: 'interrupted' } : { type: 'error', error: redactCredentialError(new Error(errorText(info.error)), this.sharedKeys) });
        return;
      }
      const pending = state.pending.get(info.id);
      state.pending.delete(info.id);
      if (belongs && pending) for (const part of pending.values()) this.#part(state, part);
    } else if (payload.type === 'message.part.updated') {
      const part = properties.part;
      if (!part?.messageID || part.messageID === state.messageID || run.cancelRequested) return;
      if (!state.messages.has(part.messageID)) {
        // A cumulative snapshot suffices when metadata arrives after text updates.
        let pending = state.pending.get(part.messageID);
        if (!pending) { pending = new Map(); state.pending.set(part.messageID, pending); }
        const previous = pending.get(part.id);
        if (part.type !== 'text' || !previous || !previous.text?.startsWith(part.text)) pending.set(part.id, part);
      } else if (state.messages.get(part.messageID)) this.#part(state, part);
    } else if (payload.type === 'session.error') {
      if (properties.messageID && properties.messageID !== state.messageID && !state.messages.get(properties.messageID)) return;
      terminal(run.cancelRequested ? { type: 'done', status: 'interrupted' } : { type: 'error', error: redactCredentialError(new Error(errorText(properties.error)), this.sharedKeys) });
    } else if (payload.type === 'session.idle') {
      // A reconnect may miss message.updated. Resolve uncertain parts from native storage.
      for (const messageID of state.pending.keys()) {
        if (!this.client?.session.message) break;
        try {
          const message = await sdkData(this.client.session.message({ path: { id: sessionId, messageID }, signal: AbortSignal.timeout(3000) }), 'Unable to read OpenCode message metadata');
          if (this.runs.get(sessionId) !== state || run.finished) return;
          if (message?.info?.sessionID === sessionId && message.info.id === messageID) {
            await this.handleEvent({ type: 'message.updated', properties: { info: message.info } });
          }
        } catch { /* Unknown roles are never rendered; an empty response fails below. */ }
      }
      if (this.runs.get(sessionId) !== state || run.finished) return;
      if (!state.started && !state.pending.size) return; // Earlier idle, before prompt acceptance.
      if (!run.cancelRequested && !state.responded) {
        terminal({ type: 'error', error: new Error('OpenCode finished without an assistant response. Check the selected model and API settings, then retry.') });
      } else terminal({ type: 'done', status: run.cancelRequested ? 'interrupted' : 'completed' });
    } else if (payload.type === 'session.status' && properties.status?.type === 'retry') {
      if (!run.cancelRequested) this.onEvent(run, { type: 'status', label: 'Retrying model connection…' });
    }
  }

  #part(state, part) {
    const { run } = state;
    if (run.finished || run.cancelRequested || part.synthetic || part.ignored) return;
    if (part.type === 'text' && typeof part.text === 'string') {
      const previous = state.parts.get(part.id) || '';
      if (!part.text.startsWith(previous)) return; // Never rewind on duplicate/older snapshots.
      const delta = part.text.slice(previous.length);
      state.parts.set(part.id, part.text);
      if (delta) {
        state.responded = true;
        this.onEvent(run, { type: 'text', id: part.messageID, delta, text: part.text });
      }
    } else if (part.type === 'tool') {
      state.responded = true;
      this.onEvent(run, { type: 'tool', id: part.callID || part.id, name: part.tool, status: part.state?.status || 'inProgress', input: part.state?.input || {} });
    } else if (part.type === 'reasoning') this.onEvent(run, { type: 'status', label: 'Thinking…' });
  }

  async #stopOwned() {
    this.ready = false;
    this.events?.abort();
    this.runs.clear();
    const child = this.process;
    if (child?.pid) await terminateOwned(child, { graceMs: 1000 });
    await this.eventLoop?.catch(() => {});
    this.process = null;
    this.client = null;
    this.address = null;
  }

  async close() {
    this.startAbort?.abort();
    await Promise.all([this.#stopOwned(), this.starting?.catch(() => {})]);
  }
}
