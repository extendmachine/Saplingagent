import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { grokAccountScope, grokAccountCredential, grokCredentialExpired } from '../../contracts/grok-auth.mjs';
import { accountError, credentialStore, readCredentialJSON, validId, writePrivateJSON } from './credential-store.mjs';
import { createCodexLogin, refreshCodex } from './codex-login.mjs';

const protocols = { codex: ['responses'], claude: ['anthropic'], opencode: ['chat', 'responses', 'anthropic'] };
const invalid = () => accountError('SHARED_AI_INVALID_ACCOUNT', 'Check the shared AI account settings.');
const reconnect = () => accountError('SHARED_AI_RECONNECT', 'Reconnect this shared AI account in AI settings.', 409);
const notFound = () => accountError('SHARED_AI_ACCOUNT_NOT_FOUND', 'The selected shared AI account is not available.', 404);
const invalidChars = /[\x00-\x1f\x7f]/;
const hostClaude = 'https://api.anthropic.com/v1';
const text = (value, max) => typeof value === 'string' && value.length <= max && Boolean(value.trim()) && !invalidChars.test(value);
const key = value => text(value, 16384) && !/\s/.test(value);
const recordId = (prefix, identity) => prefix + '-' + createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32);
const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const privatePath = file => file.split(path.sep).some(part => part.toLowerCase() === 'local-secrets');

function apiAccount(input, previous) {
  const { label, engine, protocol, model, contextWindow = 128000, maxOutput = 16384 } = input;
  if (typeof engine !== 'string' || !Object.hasOwn(protocols, engine) || !protocols[engine].includes(protocol) ||
      !text(label, 160) || !text(model, 240) || !text(input.baseUrl, 2000) ||
      !Number.isSafeInteger(contextWindow) || contextWindow < 4096 || contextWindow > 4_000_000 ||
      !Number.isSafeInteger(maxOutput) || maxOutput < 1 || maxOutput > contextWindow) throw invalid();
  let endpoint;
  try { endpoint = new URL(input.baseUrl); } catch { throw invalid(); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash ||
      [...endpoint.searchParams.keys()].some(name => /^(?:api[_-]?key|key|token|access_token)$/i.test(name)) ||
      /\/(?:chat\/completions|responses|messages|models)\/?$/.test(endpoint.pathname)) throw invalid();
  const baseUrl = endpoint.href.replace(/\/$/, '');
  if (previous && (previous.kind !== 'api' || previous.engine !== engine || previous.protocol !== protocol ||
      previous.baseUrl !== baseUrl)) {
    throw accountError('SHARED_AI_ENDPOINT_CHANGED', 'Save a new shared account when changing its provider, protocol or URL.', 409);
  }
  const apiKey = input.apiKey === undefined || input.apiKey === '' ? previous?.apiKey : input.apiKey;
  if (!key(apiKey)) throw invalid();
  return {
    id: previous?.id ?? 'api-' + randomUUID(), kind: 'api', engine, label: label.trim(), protocol,
    model: model.trim(), baseUrl, contextWindow, maxOutput, apiKey,
  };
}

function isAutomaticSource(file) {
  return path.isAbsolute(file) && !privatePath(file);
}

async function sourceJSON(file) {
  if (!isAutomaticSource(file)) return null;
  try {
    const actual = await fs.realpath(file);
    if (!isAutomaticSource(actual)) return null;
    return await readCredentialJSON(file);
  } catch { return null; }
}

function status(account, now) {
  if (account.reconnect) return 'reconnect';
  if (account.kind === 'grok-account') return account.expiresAt <= now ? 'expired' : 'ready';
  if (account.kind === 'chatgpt' && (!account.refreshToken || !account.clientId)) return 'reconnect';
  return 'ready';
}

function publicAccount(account, now) {
  const { id, label, engine, kind, model, baseUrl, protocol, contextWindow, maxOutput } = account;
  return {
    id, label, engine, kind, status: status(account, now),
    ...(model ? { model } : {}),
    ...(kind === 'api' ? { baseUrl, protocol, contextWindow, maxOutput } : {}),
  };
}

function discoverySources(sourceHome, env) {
  const homeFile = path.join(sourceHome, '.codex', 'auth.json');
  return {
    codex: [...new Set([env.CODEX_HOME && path.join(env.CODEX_HOME, 'auth.json'), homeFile].filter(Boolean))],
    grok: [...new Set([env.GROK_AUTH_PATH, env.GROK_HOME && path.join(env.GROK_HOME, 'auth.json'), path.join(sourceHome, '.grok', 'auth.json')].filter(Boolean))],
    claude: [...new Set([env.CLAUDE_CONFIG_DIR && path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'), path.join(sourceHome, '.claude', 'settings.json')].filter(Boolean))],
  };
}

async function discoverSources(sources, env) {
  const reads = await Promise.all([
    Promise.all(sources.codex.map(sourceJSON)),
    Promise.all(sources.grok.map(sourceJSON)),
    Promise.all(sources.claude.map(sourceJSON)),
  ]);
  const [codex, grok, settings] = reads;
  const claude = key(env.ANTHROPIC_API_KEY) ? { env } : settings.find(document => key(document?.env?.ANTHROPIC_API_KEY));
  return {
    codex: codex.some(document => document && key(document.tokens?.access_token)),
    grok: grok.find(document => grokSource(document)), claude,
  };
}

function automaticClaude(document) {
  if (!document) return null;
  const values = document.env;
  const baseUrl = values.ANTHROPIC_BASE_URL || hostClaude;
  let origin;
  try { origin = new URL(baseUrl).origin; } catch { return null; }
  const model = values.ANTHROPIC_MODEL || document.model || (origin === 'https://api.anthropic.com' ? 'claude-sonnet-4-6' : null);
  if (!model) return null;
  try {
    const account = apiAccount({
      label: 'Local Claude API', engine: 'claude', protocol: 'anthropic',
      baseUrl, model, apiKey: values.ANTHROPIC_API_KEY,
    });
    return { ...account, id: recordId('claude-local', account.baseUrl), source: 'claude-cli', revision: randomUUID() };
  } catch { return null; }
}

function grokSource(document) {
  if (!document) return null;
  try {
    const credential = grokAccountCredential(document);
    const identity = [credential.user_id, credential.principal_type, credential.principal_id, credential.team_id, credential.organization_id];
    return {
      id: recordId('grok', identity), label: 'Grok Build · ' + recordId('account', identity).slice(-6),
      kind: 'grok-account', engine: 'grok', source: 'grok-cli',
      expiresAt: credential.expires_at ? Date.parse(credential.expires_at) : Date.parse(credential.create_time) + 30 * 24 * 3600 * 1000,
      document: { [grokAccountScope]: credential },
    };
  } catch { return null; }
}

export function createAccounts({ home, sourceHome = os.homedir(), env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const store = credentialStore(home);
  const login = createCodexLogin({ store, fetchImpl, now });
  const sources = discoverySources(sourceHome, env);
  const refreshing = new Map();
  const rotated = new Map();
  let discoveryTask, sourceTask, recentlyChecked, initiallyDiscovered = false;

  function inspect(force = false) {
    if (sourceTask) return sourceTask;
    if (!force && recentlyChecked && now() - recentlyChecked.at < 1000) return Promise.resolve(recentlyChecked.value);
    sourceTask = discoverSources(sources, env).then(value => { recentlyChecked = { at: now(), value }; return value; })
      .finally(() => { sourceTask = null; });
    return sourceTask;
  }

  function publicState(data, found) {
    return {
      accounts: data.accounts.map(account => publicAccount(account, now())), defaultId: data.defaultId,
      discovery: { codex: found.codex, grok: Boolean(grokSource(found.grok)), claude: Boolean(found.claude) },
    };
  }

  async function list() {
    if (!initiallyDiscovered) return discover();
    const [data, found] = await Promise.all([store.read(), inspect()]);
    return publicState(data, found);
  }

  async function discover({ force = true } = {}) {
    if (discoveryTask) return discoveryTask;
    discoveryTask = (async () => {
      const found = await inspect(force);
      const grok = grokSource(found.grok);
      const claude = automaticClaude(found.claude);
      const data = await store.mutate(async state => {
        let changed = false;
        if (grok) {
          const { document, ...metadata } = grok;
          const file = await store.grokFile(grok.id);
          const previous = await readCredentialJSON(file, { privateFile: true });
          const index = state.accounts.findIndex(item => item.id === metadata.id);
          const stored = grokSource(previous);
          const oldIsNewer = stored && Date.parse(stored.document[grokAccountScope].create_time) > Date.parse(document[grokAccountScope].create_time);
          if (oldIsNewer) metadata.expiresAt = stored.expiresAt;
          else if (!sameJSON(previous, document)) await writePrivateJSON(file, document);
          if (index < 0) {
            state.accounts.push(metadata);
            changed = true;
          } else if (!sameJSON(state.accounts[index], metadata)) {
            state.accounts[index] = metadata;
            changed = true;
          }
        }
        if (claude) {
          const index = state.accounts.findIndex(item => item.id === claude.id);
          if (index < 0) {
            state.accounts.push(claude);
            changed = true;
          } else {
            const previous = state.accounts[index];
            if (previous.source === 'claude-cli' && !sameJSON({ ...previous, revision: null }, { ...claude, revision: null })) {
              state.accounts[index] = claude;
              changed = true;
            }
          }
        }
        if (state.defaultId === null) {
          const initial = state.accounts.find(account => status(account, now()) === 'ready');
          if (initial) { state.defaultId = initial.id; changed = true; }
        }
        return changed;
      });
      initiallyDiscovered = true;
      return publicState(data, found);
    })().finally(() => { discoveryTask = null; });
    return discoveryTask;
  }

  async function saveApi(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || (input.id !== undefined && !validId(input.id))) throw invalid();
    const data = await store.mutate(state => {
      const index = state.accounts.findIndex(item => item.id === input.id);
      if (input.id !== undefined && index < 0) throw notFound();
      const account = { ...apiAccount(input, state.accounts[index]), source: 'manual', revision: randomUUID() };
      if (index < 0) state.accounts.push(account); else state.accounts[index] = account;
      state.defaultId ??= account.id;
    });
    return publicState(data, await inspect());
  }

  async function setDefault({ id }) {
    if (!validId(id)) throw invalid();
    const data = await store.mutate(state => {
      if (!state.accounts.some(account => account.id === id)) throw notFound();
      if (state.defaultId === id) return false;
      state.defaultId = id;
    });
    return publicState(data, await inspect());
  }

  function refresh(account) {
    if (refreshing.has(account.id)) return refreshing.get(account.id);
    const task = (async () => {
      // A reauthorization may already have saved a newer token set.
      const current = (await store.read()).accounts.find(item => item.id === account.id);
      if (!current || current.reconnect) throw reconnect();
      const savedRotation = rotated.get(account.id);
      if (current.revision !== account.revision) {
        if (savedRotation?.previousRevision !== current.revision) rotated.delete(account.id);
        return current;
      }
      let credentials;
      try {
        if (savedRotation?.previousRevision === current.revision) credentials = savedRotation.credentials;
        else {
          credentials = await refreshCodex(current, fetchImpl, now);
          // Keep the replacement in memory until its atomic commit. A
          // temporary filesystem failure must not reuse the rotated token.
          rotated.set(account.id, { previousRevision: current.revision, credentials });
        }
      } catch (error) {
        if (['SHARED_AI_RECONNECT', 'SHARED_AI_PLAN_NOT_AUTHORIZED'].includes(error.code)) {
          const data = await store.mutate(state => {
            const index = state.accounts.findIndex(item => item.id === current.id && item.revision === current.revision);
            if (index < 0) return false;
            const { accessToken, refreshToken, expiresAt, ...other } = state.accounts[index];
            state.accounts[index] = { ...other, reconnect: true };
          });
          const latest = data.accounts.find(item => item.id === current.id);
          if (latest && !latest.reconnect && latest.revision !== current.revision) return latest;
        }
        throw error;
      }
      const data = await store.mutate(state => {
        const index = state.accounts.findIndex(item => item.id === current.id && item.revision === current.revision);
        if (index < 0) return false;
        const { earliestRefreshAt, ...previous } = state.accounts[index];
        state.accounts[index] = { ...previous, ...credentials };
      });
      rotated.delete(account.id);
      const latest = data.accounts.find(item => item.id === current.id);
      if (!latest || status(latest, now()) !== 'ready') throw reconnect();
      return latest;
    })().finally(() => { refreshing.delete(account.id); });
    refreshing.set(account.id, task);
    return task;
  }

  async function resolve({ id, engine, minValidityMs = 120000, previousRevision } = {}) {
    if ((id !== undefined && !validId(id)) || (engine !== undefined && !['claude', 'codex', 'grok', 'opencode'].includes(engine)) ||
        !Number.isFinite(minValidityMs) || minValidityMs < 0 || minValidityMs > 15 * 60_000 ||
        (previousRevision !== undefined && !text(previousRevision, 100))) throw invalid();
    let data = await store.read();
    let account = data.accounts.find(item => item.id === (id ?? data.defaultId) && (!engine || item.engine === engine));
    if (!data.defaultId || account?.kind === 'grok-account') {
      await discover({ force: false });
      data = await store.read();
      account = data.accounts.find(item => item.id === (id ?? data.defaultId) && (!engine || item.engine === engine));
    }
    if (!account) return { account: null };
    switch (account.kind) {
      case 'grok-account': {
        const authPath = await store.grokFile(account.id);
        const document = await readCredentialJSON(authPath, { privateFile: true });
        let credential;
        try { credential = document && grokAccountCredential(document); } catch { throw reconnect(); }
        if (!credential || Object.keys(document).length !== 1 || Object.hasOwn(document[grokAccountScope], 'refresh_token') ||
            !sameJSON(document[grokAccountScope], credential) || grokCredentialExpired(credential, now())) {
          throw accountError('SHARED_AI_GROK_EXPIRED', 'Update the official Grok Build login to use this shared account.', 409);
        }
        return { account: { ...publicAccount(account, now()), authPath } };
      }
      case 'chatgpt': {
        if (status(account, now()) === 'reconnect') throw reconnect();
        const pending = refreshing.get(account.id);
        if (pending) account = await pending;
        else if ((account.expiresAt - now() <= minValidityMs || account.revision === previousRevision) &&
            !(account.earliestRefreshAt > now() && account.expiresAt > now() && account.revision !== previousRevision)) account = await refresh(account);
        if (!key(account.accessToken) || !Number.isFinite(account.expiresAt) || account.expiresAt <= now()) throw reconnect();
        return { account: { ...publicAccount(account, now()), accessToken: account.accessToken, revision: account.revision, expiresAt: account.expiresAt } };
      }
      case 'api': {
        const profile = apiAccount(account, account);
        return { account: { ...publicAccount(profile, now()), apiKey: profile.apiKey, revision: account.revision } };
      }
      default: throw invalid();
    }
  }

  return {
    list, resolve, saveApi, setDefault, discover,
    startCodexLogin: login.start, getCodexLogin: login.snapshot, cancelCodexLogin: login.cancel,
    async close() {
      await login.close();
      await Promise.allSettled([...refreshing.values(), discoveryTask]);
      await store.settle();
    },
  };
}
