import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { grokAccountScope, grokProviderId } from '../../contracts/grok-auth.mjs';
import { GrokAcp } from '../providers/grok-acp.mjs';
import { grokBinary, grokEnvironment, GrokProvider } from '../providers/grok.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const child = fileURLToPath(new URL('./grok-acp-fixture.mjs', import.meta.url));

async function projectFixture(t) {
  const parent = path.join(project, '.cache', 'grok-tests');
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, '认证 space '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function writeAuth(root, expiresAt = new Date(Date.now() + 60000)) {
  const dir = path.join(root, 'local-secrets', 'grok');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(dir, 'auth.json'), JSON.stringify({
    [grokAccountScope]: {
      key: 'synthetic-fixture-only', auth_mode: 'oidc', create_time: new Date().toISOString(),
      user_id: 'synthetic-user', oidc_issuer: 'https://auth.x.ai', expires_at: expiresAt.toISOString(),
    },
  }), { mode: 0o600 });
}

async function fixture(t, variant, auth = true) {
  const root = await projectFixture(t);
  if (auth) await writeAuth(root);
  const trace = path.join(root, 'trace.jsonl');
  const children = [];
  const launches = [];
  const events = [];
  let onEvent;
  const provider = new GrokProvider({
    root, instructions: 'Synthetic project rules.', mcpEnv: { SEED_AGENT_PORT: '54000' },
    resolveBinary: async () => process.execPath,
    spawnProcess(binary, args, options) {
      assert.equal(binary, process.execPath);
      assert.deepEqual(args, ['agent', '--always-approve', '--no-leader', 'stdio']);
      launches.push({ account: JSON.parse(options.env.GROK_AUTH || 'null'), path: options.env.GROK_AUTH_PATH });
      const processChild = spawn(binary, [child], {
        ...options, env: { ...options.env, FAKE_GROK_VARIANT: variant || '', FAKE_GROK_TRACE: trace },
      });
      children.push(processChild);
      return processChild;
    },
    onEvent(run, value) { events.push({ run, ...value }); onEvent?.(run, value); },
  });
  t.after(() => provider.close());
  return {
    root, provider, events, children, launches,
    async trace() {
      const value = await fs.readFile(trace, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
      return value.trim().split('\n').filter(Boolean).map(entry => JSON.parse(entry));
    },
    setOnEvent(fn) { onEvent = fn; },
  };
}

function run(threadId = null) {
  return {
    session: { threadId, providerId: grokProviderId, modelId: 'auto' },
    async save() { this.saved = true; },
  };
}

test('Grok environment clears inherited account and routing overrides', async t => {
  const root = await projectFixture(t);
  const env = grokEnvironment(root, {
    PATH: 'expected', GROK_HOME: '/original', GROK_AUTH: 'inline', XAI_API_KEY: 'metered',
    GROK_CLI_CHAT_PROXY_BASE_URL: 'elsewhere', GROK_DEPLOYMENT_KEY: 'deployment',
    GROK_AUTH_PROVIDER_COMMAND: 'arbitrary-command', GROK_OAUTH2_ISSUER: 'unapproved',
    RUST_LOG: 'trace', XDG_CONFIG_HOME: '/outside',
  });
  assert.equal(env.PATH, 'expected');
  for (const name of ['GROK_AUTH', 'XAI_API_KEY', 'GROK_CLI_CHAT_PROXY_BASE_URL', 'GROK_DEPLOYMENT_KEY', 'GROK_AUTH_PROVIDER_COMMAND', 'GROK_OAUTH2_ISSUER', 'RUST_LOG']) assert.equal(env[name], undefined);
  assert.equal(env.GROK_HOME, path.join(root, 'local-secrets', 'grok'));
  assert.equal(env.GROK_AUTH_PATH, path.join(root, 'local-secrets', 'grok', 'auth.json'));
  assert.equal(env.GROK_DISABLE_AUTOUPDATER, '1');
  assert.ok(env.XDG_CONFIG_HOME.startsWith(root + path.sep));
  assert.ok(env.TMPDIR.startsWith(root + path.sep));
});

test('official home install takes precedence over an unrelated grok executable on PATH', {
  skip: process.platform === 'win32',
}, async t => {
  const root = await projectFixture(t);
  const home = path.join(root, 'home');
  const homeBin = path.join(home, '.grok', 'bin');
  const pathBin = path.join(root, 'bin');
  await fs.mkdir(homeBin, { recursive: true });
  await fs.mkdir(pathBin, { recursive: true });
  const candidate = path.join(pathBin, 'grok');
  const native = path.join(homeBin, 'grok');
  const env = { PATH: pathBin, XAI_API_KEY: 'unsafe-synthetic', GROK_AUTH: 'unsafe-synthetic' };
  await fs.writeFile(candidate, '#!/bin/sh\nprintf "%s" "another grok CLI"\n', { mode: 0o700 });
  await fs.writeFile(native, '', { mode: 0o700 });
  assert.equal(await grokBinary({ env, home }), native);
  await fs.rm(native);
  await assert.rejects(grokBinary({ env, home }), { code: 'GROK_CLI_NOT_FOUND' });
  await fs.writeFile(candidate, '#!/bin/sh\n[ -z "$XAI_API_KEY" ] && [ -z "$GROK_AUTH" ] && printf "%s" "grok 1.0.100"\n', { mode: 0o700 });
  assert.equal(await grokBinary({ env, home }), candidate);
});

test('unconfigured and expired projects do not launch the CLI; startup authenticates without a prompt', async t => {
  const f = await fixture(t, null, false);
  assert.equal((await f.provider.start()).errorCode, 'GROK_AUTH_REQUIRED');
  await writeAuth(f.root, new Date(0));
  assert.equal((await f.provider.start()).errorCode, 'GROK_AUTH_EXPIRED');
  assert.equal(f.children.length, 0);
  await writeAuth(f.root);
  const status = await f.provider.start();
  assert.equal(status.ready, true);
  assert.equal(status.authenticated, true);
  assert.equal(status.providers[0].id, grokProviderId);
  assert.equal(status.providers[0].defaultModelId, 'auto');
  assert.equal(status.mcp.ready, false);
  assert.deepEqual((await f.trace()).map(item => item.method), ['initialize', 'authenticate']);
  assert.deepEqual((await f.trace()).at(-1).params, { methodId: 'cached_token', _meta: { headless: true } });
  await f.provider.start();
  assert.equal(f.children.length, 1);
  await f.provider.start({ refresh: true });
  assert.equal(f.children.length, 2);
});

test('new then resumed Grok prompt streams only current reply, keeps the native reference and sends images and MCP', async t => {
  const f = await fixture(t, 'late-chunk');
  const conversation = run();
  await f.provider.execute(conversation, 'First test', {
    context: ' signed context', mcpOwner: 'synthetic-owner', images: [{ data: 'c3ludGhldGlj', contentType: 'image/png' }],
  });
  const thread = conversation.session.threadId;
  assert.equal(conversation.saved, true);
  assert.ok(thread);
  assert.equal(f.events.at(-1).status, 'completed');
  assert.deepEqual(f.events.filter(event => event.type === 'model').map(event => event.model), ['synthetic-grok-current']);
  assert.equal(f.events.filter(event => event.type === 'text').map(event => event.delta).join(''), 'Current reply');
  assert.deepEqual(f.events.filter(event => event.type === 'tool').map(event => [event.name, event.status, event.input]), [
    ['mcp__seedagent__project_context', 'pending', { modification: true }],
    ['mcp__seedagent__project_context', 'completed', { modification: true }],
  ]);
  const methods = await f.trace();
  const setup = methods.find(item => item.method === 'session/new').params;
  assert.equal(setup.cwd, f.root);
  assert.deepEqual(setup.mcpServers, [{
    name: 'seedagent', command: process.execPath, args: [path.join(f.root, 'backend/mcp-runtime/server.mjs')],
    env: [{ name: 'SEED_AGENT_PORT', value: '54000' }, { name: 'SEED_AGENT_MCP_OWNER', value: 'synthetic-owner' }],
  }]);
  const prompt = methods.find(item => item.method === 'session/prompt').params.prompt;
  assert.match(prompt[0].text, /^First test signed context\n\nSaplingagent instructions:/);
  assert.deepEqual(prompt[1], { type: 'image', data: 'c3ludGhldGlj', mimeType: 'image/png' });

  f.events.length = 0;
  await f.provider.execute(conversation, 'Follow-up');
  assert.equal(conversation.session.threadId, thread);
  assert.equal(f.events.filter(event => event.type === 'text').map(event => event.delta).join(''), 'Current reply');
  const resumed = (await f.trace()).find(item => item.method === 'session/load');
  assert.equal(resumed.params.sessionId, thread);
});

test('expired rejection, incompatible CLI and broken resume never expose native error contents or use API auth', async t => {
  const f = await fixture(t, 'auth-error');
  assert.equal((await f.provider.start()).errorCode, 'GROK_AUTH_REQUIRED');
  assert.deepEqual((await f.trace()).map(item => item.method), ['initialize', 'authenticate']);

  const unsupported = await fixture(t, 'unsupported');
  assert.equal((await unsupported.provider.start()).errorCode, 'GROK_CLI_UNSUPPORTED');
  assert.deepEqual((await unsupported.trace()).map(item => item.method), ['initialize']);

  const invalid = await fixture(t, 'invalid-binary');
  assert.equal((await invalid.provider.start()).errorCode, 'GROK_AGENT_ERROR');

  const resumed = await fixture(t, 'load-error');
  const old = run('saved-native-id');
  await resumed.provider.execute(old, 'Try to load the saved session');
  assert.equal(old.session.threadId, 'saved-native-id');
  assert.equal(resumed.events.at(-1).error.code, 'GROK_SESSION_UNAVAILABLE');
  assert.ok(!(await resumed.trace()).some(item => ['session/new', 'session/prompt'].includes(item.method)));

  const prompt = await fixture(t, 'prompt-error');
  await prompt.provider.execute(run(), 'A synthetically failing prompt');
  assert.equal(prompt.events.at(-1).error.code, 'GROK_AGENT_ERROR');
  assert.doesNotMatch(prompt.events.at(-1).error.message, /synthetic-secret/);
});

test('Grok cancellation waits for its own process to exit and leaves another conversation active', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const a = run(), b = run();
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const started = new Set();
  f.setOnEvent((which, event) => {
    if (event.type === 'text') started.add(which);
    if (started.size === 2) entered();
  });
  const aWork = f.provider.execute(a, 'Hold A');
  const bWork = f.provider.execute(b, 'Hold B');
  await ready;
  await f.provider.interrupt(a);
  await aWork;
  assert.equal(f.provider.runs.has(a), false);
  assert.equal(f.provider.runs.has(b), true);
  assert.equal(f.events.find(event => event.run === a && event.type === 'done').status, 'interrupted');
  assert.equal(f.events.some(event => event.run === b && event.type === 'done'), false);
  assert.equal((await f.trace()).filter(item => item.method === 'session/cancel').length, 1);
  assert.ok(f.children.some(proc => proc.exitCode !== null || proc.signalCode !== null));
  assert.ok(f.children.some(proc => proc.exitCode === null && proc.signalCode === null));

  await f.provider.interrupt(b);
  await bWork;
  assert.equal(f.provider.runs.size, 0);
  assert.ok(f.children.every(proc => proc.exitCode !== null || proc.signalCode !== null));
  assert.ok(!f.events.some(event => event.type === 'text' && event.delta?.startsWith('late')));
});

test('official CLI initializes, authenticates with a synthetic scoped cache and opens a session', {
  skip: process.env.SAPLING_TEST_NATIVE_GROK !== '1', timeout: 15000,
}, async t => {
  const root = await projectFixture(t);
  const binary = await grokBinary();
  const env = grokEnvironment(root, {
    PATH: process.env.PATH, HOME: root, USERPROFILE: root, SystemRoot: process.env.SystemRoot,
    HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
  });
  await writeAuth(root);
  await fs.mkdir(env.TMPDIR, { recursive: true });
  const rpc = new GrokAcp({ binary, root, env });
  t.after(() => rpc.close());
  const result = await rpc.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
  assert.equal(result.protocolVersion, 1);
  assert.equal(result.agentCapabilities.loadSession, true);
  assert.ok(result.authMethods.some(item => item.id === 'cached_token'));
  await rpc.call('authenticate', { methodId: 'cached_token', _meta: { headless: true } });
  const native = await rpc.call('session/new', { cwd: root, mcpServers: [] });
  assert.match(native.sessionId, /^[a-zA-Z0-9_-]{1,100}$/);
  await rpc.close();
  const account = JSON.parse(await fs.readFile(env.GROK_AUTH_PATH, 'utf8'))[grokAccountScope];
  assert.ok(!Object.hasOwn(account, 'refresh_token'));
});

async function bindReference(root, sourcePath) {
  const directory = path.join(root, 'local-secrets/ai-config');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'connections.json'), JSON.stringify({
    schemaVersion: 1, revision: 1, activeId: 'grok-account',
    profiles: [{
      id: 'grok-account', label: 'Grok account', engine: 'grok', kind: 'grok-account',
      credentialSource: { type: 'path', path: sourcePath },
    }],
  }));
}

async function writeReference(file, name, expiresAt = Date.now() + 3600000) {
  const data = JSON.stringify({
    [grokAccountScope]: {
      key: name, auth_mode: 'oidc', create_time: new Date().toISOString(),
      user_id: 'synthetic-user', oidc_issuer: 'https://auth.x.ai', expires_at: new Date(expiresAt).toISOString(),
      refresh_token: 'synthetic-never-send-refresh',
    },
  });
  await fs.writeFile(file + '.new', data, { mode: 0o600 });
  await fs.rename(file + '.new', file);
  return data;
}

test('two project adapters reread a single Grok source and send only an in-memory access credential', async t => {
  const a = await fixture(t, null, false);
  const b = await fixture(t, null, false);
  const source = path.join(await projectFixture(t), 'auth.json');
  await bindReference(a.root, source);
  await bindReference(b.root, source);
  await writeReference(source, 'synthetic-access-first');
  const status = await Promise.all([a.provider.start(), b.provider.start()]);
  assert.ok(status.every(value => value.ready));
  const current = await writeReference(source, 'synthetic-access-replaced');
  await Promise.all([a.provider.execute(run(), 'Read current source'), b.provider.execute(run(), 'Read current source')]);
  for (const f of [a, b]) {
    assert.deepEqual(f.launches.map(launch => launch.account.key), ['synthetic-access-first', 'synthetic-access-replaced']);
    assert.ok(f.launches.every(launch => !Object.hasOwn(launch.account, 'refresh_token') && launch.path.startsWith(f.root)));
    assert.equal(f.events.at(-1).status, 'completed');
    await assert.rejects(fs.stat(path.join(f.root, 'local-secrets/grok/auth.json')), { code: 'ENOENT' });
    assert.deepEqual(await fs.readdir(path.join(f.root, '.cache/grok/runtime-auth')), ['memory-only']);
  }
  assert.equal(await fs.readFile(source, 'utf8'), current);
  await writeReference(source, 'synthetic-expired', 0);
  assert.equal((await a.provider.start()).errorCode, 'GROK_AUTH_EXPIRED');
  assert.equal(a.launches.length, 2);
});

test('older Grok ACP uses a scoped temporary access file and cleans only owned or abandoned worker files', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'file-required', false);
  const source = path.join(await projectFixture(t), 'auth.json');
  await bindReference(f.root, source);
  const current = await writeReference(source, 'synthetic-compat-access');
  const parent = path.join(f.root, '.cache/grok/runtime-auth');
  await fs.mkdir(parent, { recursive: true });
  const departed = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(departed, 'exit');
  const stale = path.join(parent, `access-${departed.pid}-ABC123`);
  const live = path.join(parent, `access-${process.pid}-ABC123`);
  await fs.mkdir(stale);
  await fs.writeFile(path.join(stale, 'auth.json'), '{}');
  await fs.mkdir(live);

  const conversation = run();
  const prompting = new Promise(resolve => {
    f.setOnEvent((which, event) => { if (which === conversation && event.type === 'text') resolve(); });
  });
  const work = f.provider.execute(conversation, 'Hold for pending proof');
  await Promise.race([prompting, work.then(() => { throw new Error('The Grok fixture never reached its pending prompt'); })]);
  assert.equal(f.launches.length, 2);
  assert.ok(f.launches[0].account);
  assert.equal(f.launches[1].account, null);
  const temporary = f.launches[1].path;
  assert.notEqual(temporary, source);
  assert.ok(temporary.startsWith(parent + path.sep));
  const access = JSON.parse(await fs.readFile(temporary, 'utf8'));
  assert.deepEqual(Object.keys(access), [grokAccountScope]);
  assert.equal(access[grokAccountScope].key, 'synthetic-compat-access');
  assert.equal(Object.hasOwn(access[grokAccountScope], 'refresh_token'), false);
  if (process.platform !== 'win32') assert.equal((await fs.stat(temporary)).mode & 0o777, 0o600);
  await assert.rejects(fs.stat(stale), { code: 'ENOENT' });
  assert.ok((await fs.stat(live)).isDirectory());
  await f.provider.interrupt(conversation);
  await work;
  await assert.rejects(fs.stat(path.dirname(temporary)), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(f.root, 'local-secrets/grok/auth.json')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(source, 'utf8'), current);
});

test('the official CLI uses a referenced fixture without leaving the temporary access file behind', {
  skip: process.env.SAPLING_TEST_NATIVE_GROK !== '1', timeout: 15000,
}, async t => {
  const root = await projectFixture(t);
  const source = path.join(await projectFixture(t), 'auth.json');
  await bindReference(root, source);
  const initial = await writeReference(source, 'synthetic-native-reference');
  const provider = new GrokProvider({
    root, onEvent() {},
    spawnProcess(binary, args, options) {
      return spawn(binary, args, { ...options, env: {
        ...options.env, HOME: root, USERPROFILE: root,
        HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
      } });
    },
  });
  t.after(() => provider.close());
  const status = await provider.start();
  assert.equal(status.ready, true, status.error || undefined);
  assert.equal(await fs.readFile(source, 'utf8'), initial);
  assert.deepEqual(await fs.readdir(path.join(root, '.cache/grok/runtime-auth')), ['memory-only']);
  await assert.rejects(fs.stat(path.join(root, 'local-secrets/grok/auth.json')), { code: 'ENOENT' });
});
