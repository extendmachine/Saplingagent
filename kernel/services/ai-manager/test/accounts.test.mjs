import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createAccounts } from '../accounts.mjs';
import { grokAccountScope } from '../../../contracts/grok-auth.mjs';

async function fixture(t, options = {}) {
  const parent = path.resolve('.cache/shared-ai-account-tests');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'accounts-'));
  const home = path.join(directory, 'shared'), sourceHome = path.join(directory, 'user');
  await fs.mkdir(sourceHome);
  const optionsForManager = { home, sourceHome, env: {}, fetchImpl: () => assert.fail('unexpected provider network request'), ...options };
  const accounts = createAccounts(optionsForManager);
  t.after(async () => {
    await accounts.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  return { directory, home, sourceHome, accounts, optionsForManager };
}

async function put(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value), { mode: 0o600 });
}

const grok = (key, created, expires, user_id = 'grok-user') => ({
  [grokAccountScope]: {
    auth_mode: 'oidc', key, user_id, create_time: new Date(created).toISOString(),
    expires_at: new Date(expires).toISOString(), refresh_token: 'not-for-projects',
  },
});

const api = {
  label: 'Example provider', engine: 'opencode', protocol: 'chat',
  baseUrl: 'https://models.example/v1', model: 'example-model', apiKey: 'example-private-key',
};

test('first listing discovers Grok access only and the explicit Claude API route', async t => {
  let clock = Date.now();
  const { accounts, home, sourceHome, optionsForManager } = await fixture(t, { now: () => clock });
  const grokFile = path.join(sourceHome, '.grok', 'auth.json');
  const origin = grok('grok-original', clock, clock + 60_000);
  await put(grokFile, origin);
  await put(path.join(sourceHome, '.codex', 'auth.json'), { tokens: { access_token: 'stock-cli', refresh_token: 'private-stock-refresh' } });
  await put(path.join(sourceHome, '.claude', 'settings.json'), {
    env: {
      ANTHROPIC_API_KEY: 'local-claude-key', ANTHROPIC_BASE_URL: 'https://claude.example/v1',
      ANTHROPIC_MODEL: 'claude-route', CLAUDE_CODE_OAUTH_TOKEN: 'do-not-import',
    },
    apiKeyHelper: 'exit 73',
  });

  const state = await accounts.list();
  assert.deepEqual(state.discovery, { codex: true, grok: true, claude: true });
  const grokId = state.accounts.find(account => account.engine === 'grok').id;
  const claudeId = state.accounts.find(account => account.engine === 'claude').id;
  assert.equal(state.defaultId, grokId);
  assert.equal(state.accounts.length, 2);
  assert.equal(state.accounts.find(account => account.id === claudeId).baseUrl, 'https://claude.example/v1');
  assert.doesNotMatch(JSON.stringify(state), /local-claude-key|grok-original|private-stock-refresh|authPath/);
  const resolved = (await accounts.resolve()).account;
  assert.equal(resolved.id, grokId);
  assert.equal(path.relative(home, resolved.authPath), path.join('local-secrets', 'grok', grokId, 'auth.json'));
  const shared = JSON.parse(await fs.readFile(resolved.authPath, 'utf8'));
  assert.equal(shared[grokAccountScope].key, 'grok-original');
  assert.equal('refresh_token' in shared[grokAccountScope], false);
  assert.equal(JSON.parse(await fs.readFile(grokFile, 'utf8'))[grokAccountScope].refresh_token, 'not-for-projects');
  assert.equal((await accounts.resolve({ id: claudeId, engine: 'claude' })).account.apiKey, 'local-claude-key');
  assert.equal((await accounts.resolve({ engine: 'codex' })).account, null);
  assert.doesNotMatch(await fs.readFile(path.join(home, 'local-secrets', 'ai-accounts.json'), 'utf8'), /private-stock-refresh|do-not-import/);

  clock += 59_000;
  await put(grokFile, grok('grok-rotated', clock, clock + 120_000));
  const restarted = createAccounts(optionsForManager);
  try {
    assert.equal((await restarted.resolve()).account.id, grokId);
    assert.match(await fs.readFile(resolved.authPath, 'utf8'), /grok-rotated/);
    await put(grokFile, origin);
    await restarted.resolve();
    assert.match(await fs.readFile(resolved.authPath, 'utf8'), /grok-rotated/);
    await put(grokFile, grok('another-user', clock, clock + 120_000, 'another-grok-user'));
    const newState = await restarted.discover();
    assert.equal(newState.accounts.filter(account => account.engine === 'grok').length, 2);
    assert.equal(newState.defaultId, grokId);
    assert.match(await fs.readFile(resolved.authPath, 'utf8'), /grok-rotated/);
    clock += 125_000;
    await assert.rejects(restarted.resolve(), { code: 'SHARED_AI_GROK_EXPIRED' });
  } finally { await restarted.close(); }
});

test('a shared API credential cannot be rebound to another endpoint or replaced by automatic discovery', async t => {
  const { accounts, sourceHome } = await fixture(t);
  const first = await accounts.saveApi(api);
  assert.equal(first.defaultId, first.accounts[0].id);
  assert.doesNotMatch(JSON.stringify(first), /example-private-key/);
  await assert.rejects(accounts.saveApi({ ...api, id: first.defaultId, baseUrl: 'https://other.example' }), { code: 'SHARED_AI_ENDPOINT_CHANGED' });
  await assert.rejects(accounts.saveApi({ ...api, baseUrl: 'https://models.example/v1?access_token=private' }), { code: 'SHARED_AI_INVALID_ACCOUNT' });
  const profile = (await accounts.resolve()).account;
  assert.equal(profile.apiKey, api.apiKey);
  await put(path.join(sourceHome, '.claude', 'settings.json'), {
    env: { ANTHROPIC_API_KEY: 'local-key', ANTHROPIC_MODEL: 'first-claude-model' },
  });
  const discovered = await accounts.discover();
  const claude = discovered.accounts.find(item => item.engine === 'claude');
  assert.equal(discovered.defaultId, first.defaultId);
  await accounts.saveApi({ ...claude, apiKey: 'manual-replacement' });
  await put(path.join(sourceHome, '.claude', 'settings.json'), {
    env: { ANTHROPIC_API_KEY: 'detected-replacement', ANTHROPIC_MODEL: 'second-claude-model' },
  });
  await accounts.discover();
  assert.equal((await accounts.resolve({ id: claude.id })).account.apiKey, 'manual-replacement');
  assert.equal((await accounts.setDefault({ id: claude.id })).defaultId, claude.id);
  assert.equal((await accounts.resolve({ engine: 'opencode' })).account, null);
  await assert.rejects(accounts.setDefault({ id: 'unknown' }), { code: 'SHARED_AI_ACCOUNT_NOT_FOUND' });
});

test('a new project can discover a newly signed-in source while the manager is already running', async t => {
  let clock = Date.now();
  const { accounts, sourceHome } = await fixture(t, { now: () => clock });
  assert.deepEqual((await accounts.list()).accounts, []);
  await put(path.join(sourceHome, '.grok', 'auth.json'), grok('recent-local-login', clock, clock + 120_000));
  clock += 1001;
  const state = await accounts.list();
  assert.equal(state.discovery.grok, true);
  assert.equal(state.accounts.length, 1);
  assert.equal(state.defaultId, state.accounts[0].id);
});

test('inherited per-project provider paths resolve only through eligible user sources', async t => {
  const { directory, home, sourceHome } = await fixture(t);
  const isolated = path.join(directory, 'project', 'local-secrets');
  const now = Date.now();
  await put(path.join(isolated, 'codex', 'auth.json'), { tokens: { access_token: 'project-token' } });
  await put(path.join(isolated, 'claude', 'settings.json'), { env: { ANTHROPIC_API_KEY: 'project-only-key' } });
  await put(path.join(isolated, 'grok', 'auth.json'), grok('project-grok', now, now + 60_000));
  await put(path.join(sourceHome, '.claude', 'settings.json'), { env: { ANTHROPIC_API_KEY: 'user-claude-key' } });
  const manager = createAccounts({ home, sourceHome, env: {
    CODEX_HOME: path.join(isolated, 'codex'),
    CLAUDE_CONFIG_DIR: path.join(isolated, 'claude'),
    GROK_AUTH_PATH: path.join(isolated, 'grok', 'auth.json'),
  } });
  try {
    assert.deepEqual((await manager.list()).discovery, { codex: false, grok: false, claude: true });
    assert.equal((await manager.resolve()).account.apiKey, 'user-claude-key');
  } finally { await manager.close(); }
});

function oauthFixture(clock) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const clientId = 'oaiapp_shared_fixture';
  const scopes = 'openid offline_access resource.invoke chatgpt.tokens.use.direct';
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  let attempts = 0, refreshes = 0, params, denyScope = false, badNonce = false, otherSubject = false, revoked = false;
  function jwt() {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'fixture' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({
      iss: 'https://auth.openai.com', aud: clientId, iat: Math.floor(clock() / 1000),
      exp: Math.floor(clock() / 1000) + 3600, sub: otherSubject ? 'different-account' : 'same-account',
      email: 'fixture@example.test', nonce: badNonce ? 'different-nonce' : params.get('nonce'),
    })).toString('base64url');
    const unsigned = header + '.' + claims;
    return unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
  }
  return {
    clientId, attempts: () => attempts, refreshes: () => refreshes, authorize(url) { params = new URL(url).searchParams; return params; },
    revoke() { revoked = true; }, badNonce() { badNonce = true; }, resetNonce() { badNonce = false; },
    denyScope() { denyScope = true; }, enableScope() { denyScope = false; }, otherSubject() { otherSubject = true; },
    async fetchImpl(url, options) {
      assert.equal(options.redirect, 'error');
      if (url === 'https://auth.openai.com/.well-known/jwks.json') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture' }] });
      assert.equal(url, 'https://auth.openai.com/api/accounts/oauth/token');
      const body = options.body;
      assert.equal(body.get('client_id'), clientId);
      assert.equal(body.get('resource'), 'https://api.openai.com/v1');
      if (body.get('grant_type') === 'authorization_code') {
        attempts += 1;
        assert.equal(body.get('redirect_uri'), params.get('redirect_uri'));
        assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), params.get('code_challenge'));
        return json({
          id_token: jwt(), token_type: 'Bearer', access_token: 'initial-access', refresh_token: 'initial-refresh',
          scope: denyScope ? 'openid offline_access' : scopes, expires_in: 3600,
        });
      }
      assert.equal(body.get('grant_type'), 'refresh_token');
      refreshes += 1;
      if (revoked) return json({ error: { code: 'refresh_token_reused', message: 'provider diagnostics contain secret' } }, 401);
      assert.equal(body.get('refresh_token'), refreshes === 1 ? 'initial-refresh' : 'rotated-refresh');
      await new Promise(resolve => setTimeout(resolve, 25));
      return json({ token_type: 'Bearer', access_token: 'rotated-access', refresh_token: 'rotated-refresh', expires_in: 3600 });
    },
  };
}

async function callbackFor(oauth, started, extra = {}) {
  const params = oauth.authorize(started.authUrl);
  const callback = new URL(params.get('redirect_uri'));
  callback.search = new URLSearchParams({ state: params.get('state'), code: 'fixture-code', client_id: oauth.clientId, ...extra });
  return fetch(callback);
}

test('official ChatGPT sign-in validates PKCE and claims, then concurrently refreshes a shared authorization once', async t => {
  let clock = Date.now();
  const oauth = oauthFixture(() => clock);
  const { accounts, home, optionsForManager } = await fixture(t, { now: () => clock, fetchImpl: oauth.fetchImpl });
  const started = await accounts.startCodexLogin();
  await assert.rejects(accounts.startCodexLogin(), { code: 'LOGIN_BUSY' });
  assert.equal(started.phase, 'pending');
  const params = oauth.authorize(started.authUrl);
  assert.equal(new URL(started.authUrl).origin, 'https://auth.openai.com');
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal(params.get('agent_name_hint'), 'Saplingagent');
  assert.equal((await callbackFor(oauth, started, { state: 'wrong-state' })).status, 400);
  assert.equal(oauth.attempts(), 0);
  assert.equal((await callbackFor(oauth, started)).status, 200);
  const completed = accounts.getCodexLogin();
  assert.equal(completed.phase, 'completed');
  assert.equal((await accounts.list()).defaultId, completed.accountId);
  assert.doesNotMatch(JSON.stringify(await accounts.list()), /initial-(?:access|refresh)|private-stock-refresh|subject|clientId/);
  const initial = (await accounts.resolve()).account;
  assert.equal(initial.accessToken, 'initial-access');
  assert.equal('refreshToken' in initial, false);

  clock += 3590 * 1000;
  const inputs = await Promise.all(Array.from({ length: 8 }, () => accounts.resolve({ id: initial.id, engine: 'codex' })));
  assert.equal(oauth.refreshes(), 1);
  assert.equal(new Set(inputs.map(value => value.account.revision)).size, 1);
  assert.ok(inputs.every(value => value.account.accessToken === 'rotated-access'));
  const live = JSON.parse(await fs.readFile(path.join(home, 'local-secrets', 'ai-accounts.json'), 'utf8'));
  assert.equal(live.accounts[0].refreshToken, 'rotated-refresh');
  assert.equal(live.hostId, params.get('ext_agent_host_id'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(home, 'local-secrets', 'ai-accounts.json'))).mode & 0o777, 0o600);

  const restarted = createAccounts(optionsForManager);
  try {
    assert.equal((await restarted.resolve({ previousRevision: initial.revision })).account.accessToken, 'rotated-access');
    assert.equal(oauth.refreshes(), 1);
    const relogin = await restarted.startCodexLogin({ id: initial.id });
    const reauth = oauth.authorize(relogin.authUrl);
    assert.equal(reauth.get('client_id'), oauth.clientId);
    assert.equal(reauth.get('ext_agent_host_id'), live.hostId);
    assert.equal(reauth.has('agent_name_hint'), false);
    oauth.otherSubject();
    assert.equal((await callbackFor(oauth, relogin)).status, 400);
    assert.equal((await restarted.resolve()).account.accessToken, 'rotated-access');
    oauth.revoke();
    clock += 3600 * 1000;
    await assert.rejects(restarted.resolve(), { code: 'SHARED_AI_RECONNECT' });
    await assert.rejects(restarted.resolve(), { code: 'SHARED_AI_RECONNECT' });
    assert.equal((await restarted.list()).accounts[0].status, 'reconnect');
    assert.equal(oauth.refreshes(), 2);
  } finally { await restarted.close(); }
});

test('shared login rejects missing model permission and a mismatched ID-token nonce', async t => {
  const oauth = oauthFixture(Date.now);
  const { accounts } = await fixture(t, { fetchImpl: oauth.fetchImpl });
  oauth.denyScope();
  assert.equal((await callbackFor(oauth, await accounts.startCodexLogin())).status, 400);
  assert.equal(accounts.getCodexLogin().code, 'SHARED_AI_PLAN_NOT_AUTHORIZED');
  oauth.enableScope();
  oauth.badNonce();
  assert.equal((await callbackFor(oauth, await accounts.startCodexLogin())).status, 400);
  assert.equal(accounts.getCodexLogin().code, 'SHARED_AI_LOGIN_INVALID');
  oauth.resetNonce();
  assert.equal((await accounts.list()).accounts.length, 0);
  const started = await accounts.startCodexLogin();
  assert.equal(started.phase, 'pending');
  assert.equal((await accounts.cancelCodexLogin()).phase, 'cancelled');
});

test('credential files with unexpected permissions or links are rejected', { skip: process.platform === 'win32' }, async t => {
  const { accounts, home, sourceHome } = await fixture(t);
  await accounts.saveApi(api);
  const stored = path.join(home, 'local-secrets', 'ai-accounts.json');
  await fs.chmod(stored, 0o644);
  await assert.rejects(accounts.resolve(), { code: 'SHARED_AI_STORE_UNSAFE' });
  await fs.unlink(stored);
  const unrelated = path.join(sourceHome, 'outside.json');
  await put(unrelated, { marker: 'other-file' });
  await fs.symlink(unrelated, stored);
  await assert.rejects(accounts.saveApi(api), { code: 'SHARED_AI_STORE_UNSAFE' });
  assert.deepEqual(JSON.parse(await fs.readFile(unrelated, 'utf8')), { marker: 'other-file' });
});
