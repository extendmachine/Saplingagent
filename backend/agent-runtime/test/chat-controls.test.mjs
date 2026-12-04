import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentServer } from '../server.mjs';
import { openAIManager } from '../../../kernel/services/ai-manager/client.mjs';

const cache = fileURLToPath(new URL('../../../.cache/chat-controls-test/', import.meta.url));
async function until(check) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error('Synthetic runtime condition not reached');
}
async function fixture(config = {}, faults = {}) {
  await fs.mkdir(cache, { recursive: true });
  const root = await fs.mkdtemp(path.join(cache, 'progress-')), sessions = new Map();
  let nextSession = 0, nextThread = 0, nextTurn = 0, rpc;
  const patches = [], rpcs = [], workspaceRequests = []; let failWrites = false;
  const prompts = [], threadSetups = [], resumes = [], starts = [], interrupts = [], replies = [], channels = [];
  let beforeAck, nextPatchGate, nextPreferencesGate, nextThreadGate, cancellableResume;
  const gates = [];
  function gate() { let release; const value = { entered: false, ready: new Promise(resolve => { release = resolve; }), release: () => release() }; gates.push(value); return value; }
  class FakeAppServer extends EventEmitter {
    constructor(options) { super(); this.options = options; rpc = this; this.closed = false; rpcs.push(this); }
    async call(method, p = {}) {
      if (method === 'initialize') return {};
      if (method === 'account/read') return { account: { type: 'chatgpt' } };
      if (method === 'model/list') return { data: [{ model: 'synthetic-model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium' }] };
      if (method === 'skills/list') return { data: [] };
      if (method === 'mcpServerStatus/list') return { data: [{ name: 'seedagent', tools: faults.mcpUnavailable ? {} : { fake: {} } }] };
      if (['thread/start', 'thread/resume'].includes(method)) threadSetups.push(p);
      if (['thread/start', 'thread/resume'].includes(method) && !p.ephemeral && nextThreadGate) { const hold = nextThreadGate; nextThreadGate = undefined; hold.entered = true; await hold.ready; }
      if (method === 'thread/start') return { thread: { id: `thread-${++nextThread}` }, sandbox: { type: 'dangerFullAccess' }, approvalPolicy: 'never' };
      if (method === 'thread/resume') { resumes.push(p.threadId); if (cancellableResume) { cancellableResume.entered = true; await cancellableResume.ready; if(cancellableResume.cancelled)throw Object.assign(Error('Conversation resume was cancelled.'),{code:'CODEX_RESUME_CANCELLED'}); } return {}; }
      if (method === 'thread/read' && faults.threadRead) return faults.threadRead(p);
      if (method === 'turn/start') {
        prompts.push(p);
        const turnId = `turn-${++nextTurn}`, turn = { threadId: p.threadId, turnId };
        starts.push(turn);
        if (beforeAck) { const callback = beforeAck; beforeAck = undefined; await callback(turn); }
        return { turn: { id: turnId } };
      }
      if (method === 'turn/interrupt') {
        interrupts.push(p); if (!faults.ignoreInterrupt) queueMicrotask(() => this.emit('notification', { method: 'turn/completed', params: { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } } })); return {};
      }
      throw new Error(`Unexpected synthetic RPC ${method}`);
    }
    cancelResume(threadId) { if(cancellableResume?.entered){cancellableResume.threadId=threadId;cancellableResume.cancelled=true;cancellableResume.release();} }
    send() {}
    reply(id, result) { replies.push({ id, result }); }
    reject() {}
    close() { if (!this.closed) { this.closed = true; this.emit('disconnect', new Error('Synthetic RPC closed')); } return Promise.resolve(); }
  }
  const workspace = http.createServer(async (req, res) => {
    workspaceRequests.push(req.method + ' ' + req.url);
    const parts = []; for await (const part of req) parts.push(part);
    const input = parts.length ? JSON.parse(Buffer.concat(parts)) : {};
    let output;
    if (req.url === '/preferences') { if (nextPreferencesGate) { const hold = nextPreferencesGate; nextPreferencesGate = undefined; hold.entered = true; await hold.ready; } output = { preferences: [] }; }
    else if (req.url === '/sessions' && req.method === 'GET') output = { sessions: [...sessions.values()].map(s => ({ id: s.id })) };
    else if (req.url === '/sessions' && req.method === 'POST') {
      const owner = input.firstRequestId && [...sessions.values()].find(session => session.firstRequestId === input.firstRequestId);
      const session = owner || { id: `session-${++nextSession}`, firstRequestId:input.firstRequestId, messages: [], requests: [], running: false, title: 'Synthetic test' }; sessions.set(session.id, session); output = { session };
    } else if (sessions.has(req.url.slice('/sessions/'.length))) {
      const session = sessions.get(req.url.slice('/sessions/'.length));
      if (req.method === 'PATCH') { patches.push(structuredClone(input)); if (faults.rejectMessages && Object.hasOwn(input, 'messages')) { res.writeHead(faults.rejectMessages === 'PAYLOAD_TOO_LARGE' ? 413 : 400); res.end(JSON.stringify({error:{code:faults.rejectMessages,message:'Synthetic rejected snapshot'}})); return; } if (faults.rejectMetadata && input.running === false && !Object.hasOwn(input, 'messages')) { res.writeHead(500); res.end(JSON.stringify({error:{code:'STORAGE_ERROR',message:'Metadata unavailable'}})); return; } if (failWrites) { res.writeHead(500); res.end(JSON.stringify({error:{code:'STORAGE_ERROR',message:'Synthetic storage failure'}})); return; } if (nextPatchGate) { const hold = nextPatchGate; nextPatchGate = undefined; hold.entered = true; await hold.ready; } Object.assign(session, input, {updatedAt: new Date().toISOString()}); if (faults.loseMetadataAck && !Object.hasOwn(input, 'messages')) { res.writeHead(500); res.end(JSON.stringify({error:{code:'STORAGE_ERROR',message:'Lost acknowledgement'}})); return; } }
      output = { session };
    } else { res.writeHead(404); res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Session does not exist' } })); return; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(output));
  });
  await new Promise(resolve => workspace.listen(0, '127.0.0.1', resolve));
  await fs.mkdir(path.join(root, 'local-secrets/runtime'), { recursive: true }); await fs.mkdir(path.join(root, 'config'));
  await fs.writeFile(path.join(root, 'local-secrets/runtime/service-token'), 'SYNTHETIC_TEST_TOKEN');
  await fs.writeFile(path.join(root, 'config/runtime.json'), JSON.stringify({ agentPort: 4310, workspacePort: workspace.address().port, builderPort: 4312, frontPort: 5173, reasoningEffort: 'medium', ...config }));
  let server;
  const options = { root, AppServerClass: FakeAppServer, connectSharedAI: faults.connectSharedAI };
  try { server = await createAgentServer(options); }
  catch (error) { await new Promise(resolve => workspace.close(resolve)); await fs.rm(root, { recursive: true, force: true }); throw error; }
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); await server.startAgent();
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (route, data, method = data === undefined ? 'GET' : 'POST') => fetch(base + route, { method, headers: { Authorization: 'Bearer SYNTHETIC_TEST_TOKEN', 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
  async function stream(route, data) {
    const response = await request(route, data); assert.equal(response.status, 200);
    const reader = response.body.getReader(), events = [], decoder = new TextDecoder();
    const channel = { events, sessionId: response.headers.get('x-session-id'), ended: false, cancel: () => reader.cancel().catch(() => {}) }; channels.push(channel);
    void (async () => {
      let buffer = '';
      try {
        while (true) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary; while ((boundary = buffer.indexOf('\n\n')) >= 0) { const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2); if (frame.startsWith('data: ')) events.push(JSON.parse(frame.slice(6))); }
        }
      } finally { channel.ended = true; }
    })().catch(() => {});
    await until(() => events.some(e => e.type === 'snapshot')); return channel;
  }
  return {
    server, root, base, prompts, patches, workspaceRequests, threadSetups, resumes, starts, interrupts, replies, sessions, rpcs, faults,
    set failWrites(value) { failWrites = value; },
    get rpc() { return rpc; }, set beforeAck(value) { beforeAck = value; },
    delayNextSave() { return nextPatchGate = gate(); },
    delayPreferences() { return nextPreferencesGate = gate(); },
    delayThreadSetup() { return nextThreadGate = gate(); },
    delayCancellableResume() { return cancellableResume = gate(); },
    async restartAgent() {
      const port = server.address().port;
      await server.shutdown();
      server = await createAgentServer(options);
      await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
      await server.startAgent();
    },
    stream, request,
    async chat(requestId, sessionId) { const previous = starts.length; const ch = await stream('/api/chat', { requestId, sessionId, text: 'Synthetic test' }); await until(() => starts.length > previous && sessions.get(ch.sessionId)?.threadId); return ch; },
    async session(id) { return (await (await request(`/api/sessions/${id}`)).json()).session; },
    notify(turn, method, extra = {}) { rpc.emit('notification', { method, params: { ...turn, ...extra } }); },
    async complete(turn, status = 'completed') { this.notify(turn, 'turn/completed', { turnId: undefined, turn: { id: turn.turnId, status } }); await until(() => [...sessions.values()].some(s => s.threadId === turn.threadId && !s.running)); },
    async cleanup() { for (const hold of gates) hold.release(); for (const channel of channels) await channel.cancel(); await server.shutdown(); workspace.closeAllConnections(); await new Promise(resolve => workspace.close(resolve)); await fs.rm(root, { recursive: true, force: true }); },
  };
}
const usage = (usedTokens = 42575, contextWindow = 258400) => ({
  last: { totalTokens: usedTokens }, total: { totalTokens: 9000000 }, modelContextWindow: contextWindow,
});
const report = (f, turn, value) => f.notify(turn, 'thread/tokenUsage/updated', { tokenUsage: value });

test('two projects use the shared Codex account independently and rebind saved threads after renewal', async t => {
  const account = { id: 'chatgpt-test', engine: 'codex', kind: 'chatgpt', label: 'Shared test', status: 'ready' };
  let activeLeases = 0, token = 'first-synthetic-access', credentialReads = 0;
  const connectSharedAI = () => {
    activeLeases++;
    return {
      call(method, args) {
        if (method === 'list') return { accounts: [account], defaultId: account.id };
        assert.equal(method, 'resolve');
        assert.deepEqual(args, { id: account.id, engine: 'codex' });
        credentialReads++;
        return { account: { ...account, accessToken: token } };
      },
      close() { activeLeases--; },
    };
  };
  const a = await fixture({}, { connectSharedAI });
  let aClosed = false;
  t.after(() => aClosed ? undefined : a.cleanup());
  const b = await fixture({}, { connectSharedAI });
  t.after(() => b.cleanup());
  assert.equal(activeLeases, 2);
  for (const project of [a, b]) {
    const env = project.rpc.options.env;
    assert.equal(env.SAPLING_CODEX_PLAN_ACCESS_TOKEN, token);
    assert.equal(env.CODEX_HOME, path.join(project.root, 'local-secrets/codex'));
    assert.equal(env.SEEDAGENT_PROJECT_ROOT, project.root);
    assert.doesNotMatch(JSON.stringify(project.rpc.options.args), /synthetic-access/);
    assert.match(project.rpc.options.args.join(' '), /api\.openai\.com\/v1/);
    assert.doesNotMatch(JSON.stringify(await (await project.request('/api/status')).json()), /synthetic-access/);
  }
  const [firstA, firstB] = await Promise.all([a.chat('shared-a'), b.chat('shared-b')]);
  await Promise.all([a.complete(a.starts[0]), b.complete(b.starts[0])]);
  token = 'renewed-synthetic-access';
  const [nextA, nextB] = await Promise.all([a.chat('renewed-a', firstA.sessionId), b.chat('renewed-b', firstB.sessionId)]);
  for (const project of [a, b]) {
    assert.equal(project.rpcs.length, 2);
    assert.equal(project.rpcs[0].closed, true);
    assert.equal(project.rpc.options.env.SAPLING_CODEX_PLAN_ACCESS_TOKEN, token);
    assert.deepEqual(project.resumes, [project.starts[0].threadId]);
    await assert.rejects(fs.access(path.join(project.root, 'local-secrets/codex/auth.json')), { code: 'ENOENT' });
  }
  assert.equal(credentialReads, 6);
  await a.complete(a.starts[1]);
  await until(() => nextA.ended);
  await a.cleanup();
  aClosed = true;
  assert.equal(activeLeases, 1);
  await b.complete(b.starts[1]);
  await until(() => nextB.ended);
  assert.equal((await b.session(firstB.sessionId)).requests.at(-1).status, 'completed');
});

test('a fresh Agent uses the machine default from the real manager, including after the last lease exits', async t => {
  await fs.mkdir(cache, { recursive: true });
  const home = await fs.mkdtemp(path.join(cache, 'account-store-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const sourceHome = path.join(home, 'synthetic-home');
  const ports = [];
  const connectSharedAI = async () => {
    const client = await openAIManager({ home, sourceHome, env: {} });
    ports.push(client.pid);
    return client;
  };
  const setup = await connectSharedAI();
  t.after(() => setup.close());
  await setup.call('saveApi', {
    engine: 'codex', protocol: 'responses', label: 'Shared test endpoint',
    baseUrl: 'http://127.0.0.1:1/v1', model: 'synthetic-model', apiKey: 'only-a-synthetic-key',
  });
  const [a, b] = await Promise.all([fixture({}, { connectSharedAI }), fixture({}, { connectSharedAI })]);
  const cleaned = new Set();
  async function dispose(project) {
    if (cleaned.has(project)) return;
    cleaned.add(project);
    await project.cleanup();
  }
  t.after(() => Promise.all([dispose(a), dispose(b)]));
  setup.close();
  assert.equal(new Set(ports).size, 1);
  const [, chat] = await Promise.all([a.chat('first-shared-project'), b.chat('second-shared-project')]);
  await dispose(a);
  assert.equal(b.rpc.closed, false);
  await b.complete(b.starts[0]);
  await until(() => chat.ended);
  await dispose(b);
  const owner = path.join(home, 'ai-manager', 'running');
  for (let attempt = 0; attempt < 150; attempt++) {
    if (!await fs.stat(owner).catch(() => null)) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  await assert.rejects(fs.stat(owner), { code: 'ENOENT' });
  const next = await fixture({}, { connectSharedAI });
  try {
    assert.notEqual(ports.at(-1), ports[0]);
    assert.equal(next.rpc.options.env.SAPLING_CODEX_API_KEY, 'only-a-synthetic-key');
    assert.equal((await (await next.request('/api/status')).json()).model, 'synthetic-model');
  } finally { await dispose(next); }
  for (let attempt = 0; attempt < 150; attempt++) {
    if (!await fs.stat(owner).catch(() => null)) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  await assert.rejects(fs.stat(owner), { code: 'ENOENT' });
});

test('current Codex usage streams, persists, can decrease, and is distinct from cumulative billing', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('usage'), turn = f.starts[0];
  assert.equal((await f.session(ch.sessionId)).contextUsage, undefined);
  report(f, turn, usage());
  await until(() => ch.events.some(e => e.session?.contextUsage?.usedTokens === 42575));
  assert.equal((await f.session(ch.sessionId)).contextUsage.contextWindow, 258400);
  report(f, turn, usage(900));
  await until(() => ch.events.some(e => e.session?.contextUsage?.usedTokens === 900));
  await f.complete(turn); await until(() => ch.ended);
  const saved = (await f.session(ch.sessionId)).contextUsage;
  assert.equal(saved.usedTokens, 900); assert.equal(saved.contextWindow, 258400);
  assert.ok(Number.isFinite(Date.parse(saved.updatedAt)));
  assert.deepEqual(f.sessions.get(ch.sessionId).contextUsage, saved);
  const reconnect = await f.stream(`/api/events?sessionId=${ch.sessionId}`);
  await until(() => reconnect.ended);
  assert.deepEqual(reconnect.events.find(e => e.type === 'snapshot').session.contextUsage, saved);
  assert.equal(f.prompts.length, 1);
});

test('usage follows strict confirmed thread/turn ownership and invalid data cannot pollute another session', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const a = await f.chat('owner-a'), turnA = f.starts[0];
  const b = await f.chat('owner-b'), turnB = f.starts[1];
  report(f, turnA, usage(30, 100)); report(f, turnB, usage(60, 100));
  await until(async () => (await f.session(b.sessionId)).contextUsage?.usedTokens === 60);
  for (const value of [undefined, {}, usage(-1), usage(1, 0), usage(1.5), usage(Number.MAX_SAFE_INTEGER + 1), usage(1, '100')]) report(f, turnA, value);
  for (const wrong of [{threadId:turnA.threadId,turnId:turnB.turnId}, {threadId:'foreign',turnId:turnA.turnId}, {threadId:turnA.threadId}]) report(f, wrong, usage(99, 100));
  assert.equal((await f.session(a.sessionId)).contextUsage.usedTokens, 30);
  assert.equal((await f.session(b.sessionId)).contextUsage.usedTokens, 60);
  await f.complete(turnA); await until(() => a.ended);
  report(f, turnA, usage(99, 100));
  const next = await f.chat('owner-a-new-turn', a.sessionId), turnNext = f.starts.at(-1);
  report(f, turnA, usage(99, 100));
  assert.equal((await f.session(a.sessionId)).contextUsage.usedTokens, 30);
  report(f, turnNext, usage(0, 100));
  await until(async () => (await f.session(next.sessionId)).contextUsage?.usedTokens === 0);
  assert.equal((await f.session(b.sessionId)).contextUsage.usedTokens, 60);
});

test('usage before turn acknowledgement waits for the confirmed turn ID', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  f.beforeAck = turn => {
    report(f, {...turn,turnId:'previous-turn'}, usage(99, 100));
    report(f, turn, usage(15, 100));
  };
  const ch = await f.chat('early-usage');
  await until(async () => (await f.session(ch.sessionId)).contextUsage?.usedTokens === 15);
  assert.equal(ch.events.some(e => e.session?.contextUsage?.usedTokens === 99), false);
});

test('unavailable usage explicitly clears previous measurements and survives save/reload', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('unknown-usage'), turn = f.starts[0];
  report(f, turn, usage(10, 100)); await until(async () => (await f.session(ch.sessionId)).contextUsage?.usedTokens === 10);
  report(f, turn, usage(20, null)); await until(async () => (await f.session(ch.sessionId)).contextUsage === null);
  report(f, turn, usage(30, 100)); await until(async () => (await f.session(ch.sessionId)).contextUsage?.usedTokens === 30);
  report(f, turn, null); await f.complete(turn); await until(() => ch.ended);
  assert.equal(f.sessions.get(ch.sessionId).contextUsage, null);
  assert.equal((await f.session(ch.sessionId)).contextUsage, null);
});

test('failed final persistence restores usage, including null, before a subsequent prompt', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  for (const [index, value] of [usage(45, 100), null].entries()) {
    const ch = await f.chat(`dirty-${index}`), turn = f.starts.at(-1);
    report(f, turn, value); await until(async () => (await f.session(ch.sessionId)).contextUsage !== undefined);
    f.failWrites = true;
    f.notify(turn, 'turn/completed', {turnId:undefined,turn:{id:turn.turnId,status:'completed'}});
    await until(() => ch.ended);
    const retained = (await f.session(ch.sessionId)).contextUsage;
    assert.equal(value === null ? retained : retained.usedTokens, value === null ? null : 45);
    f.failWrites = false;
    const count = f.patches.length;
    await f.chat(`retry-${index}`, ch.sessionId);
    const recovery = f.patches.slice(count).find(p => p.running === false);
    assert.ok(recovery); assert.deepEqual(recovery.contextUsage, retained);
    assert.deepEqual(f.sessions.get(ch.sessionId).contextUsage, retained);
    await f.complete(f.starts.at(-1));
  }
});

test('renaming an active conversation changes only title, broadcasts, and survives completion without inference', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('rename'), turn = f.starts[0];
  report(f, turn, usage(10, 100));
  const before = await f.session(ch.sessionId);
  const response = await f.request(`/api/sessions/${ch.sessionId}`, {title:'  Study notes  ',messages:[],threadId:'foreign',engine:'claude',contextUsage:null}, 'PATCH');
  assert.equal(response.status, 200);
  const renamed = (await response.json()).session;
  assert.equal(renamed.title, 'Study notes'); assert.equal(renamed.running, true);
  assert.deepEqual(renamed.messages, before.messages); assert.equal(renamed.threadId, before.threadId);
  assert.deepEqual(renamed.contextUsage, before.contextUsage);
  await until(() => ch.events.some(e => e.session?.title === 'Study notes'));
  await f.complete(turn); await until(() => ch.ended);
  assert.equal((await f.session(ch.sessionId)).title, 'Study notes');
  assert.equal(f.sessions.get(ch.sessionId).title, 'Study notes');
  assert.equal(f.prompts.length, 1); assert.equal(f.interrupts.length, 0);
});

test('concurrent title writes retain request order and a failed write does not poison later renames', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('rename-order');
  const gate = f.delayNextSave();
  const first = f.request(`/api/sessions/${ch.sessionId}`, {title:'First'}, 'PATCH');
  await until(() => gate.entered);
  const second = f.request(`/api/sessions/${ch.sessionId}`, {title:'Second'}, 'PATCH');
  gate.release();
  assert.equal((await first).status, 200); assert.equal((await second).status, 200);
  assert.equal((await f.session(ch.sessionId)).title, 'Second');
  assert.equal(f.sessions.get(ch.sessionId).title, 'Second');
  f.failWrites = true;
  assert.equal((await f.request(`/api/sessions/${ch.sessionId}`, {title:'Failed'}, 'PATCH')).status, 500);
  assert.equal((await f.session(ch.sessionId)).title, 'Second');
  f.failWrites = false;
  assert.equal((await f.request(`/api/sessions/${ch.sessionId}`, {title:'Recovered'}, 'PATCH')).status, 200);
  assert.equal((await f.session(ch.sessionId)).title, 'Recovered');
});

test('rename writes are validated, authorized and rejected while the runtime is prepared', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('rename-auth'); await f.complete(f.starts[0]); await until(() => ch.ended);
  for (const title of ['', '   ', 'a'.repeat(201), null, 12]) {
    const response = await f.request(`/api/sessions/${ch.sessionId}`, {title}, 'PATCH');
    assert.equal(response.status, 400); assert.equal((await response.json()).error.code, 'INVALID_TITLE');
  }
  assert.equal((await f.request('/api/sessions/missing', {title:'Missing'}, 'PATCH')).status, 404);
  assert.equal((await fetch(f.base + `/api/sessions/${ch.sessionId}`, {method:'PATCH',body:JSON.stringify({title:'No token'})})).status, 401);
  assert.equal((await fetch(f.base + `/api/sessions/${ch.sessionId}`, {method:'PATCH',headers:{Origin:'https://foreign.example'},body:JSON.stringify({title:'Cross origin'})})).status, 403);
  assert.equal((await f.request('/internal/runtime/prepare', {})).status, 200);
  assert.equal((await f.request(`/api/sessions/${ch.sessionId}`, {title:'During restart'}, 'PATCH')).status, 503);
});

test('a delayed rename updates the replacement active turn instead of its completed predecessor', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const first = await f.chat('rename-before-finish'), oldTurn = f.starts[0];
  const gate = f.delayNextSave();
  const renaming = f.request(`/api/sessions/${first.sessionId}`, {title:'Across turns'}, 'PATCH');
  await until(() => gate.entered);
  await f.complete(oldTurn); await until(() => first.ended);
  const second = await f.chat('rename-after-finish', first.sessionId), newTurn = f.starts.at(-1);
  gate.release();
  assert.equal((await renaming).status, 200);
  assert.equal((await f.session(first.sessionId)).title, 'Across turns');
  await until(() => second.events.some(e => e.session?.title === 'Across turns'));
  report(f, newTurn, usage(12, 100));
  await until(() => second.events.some(e => e.session?.contextUsage?.usedTokens === 12));
  assert.equal(second.events.at(-1).session.title, 'Across turns');
  await f.complete(newTurn); await until(() => second.ended);
  assert.equal(f.sessions.get(first.sessionId).title, 'Across turns');
  assert.equal(f.prompts.length, 2); assert.equal(f.interrupts.length, 0);
});

test('permanent snapshot rejection saves true terminal ledger and releases busy gates without repeating completed inference', async t => {
  for (const rejectMessages of ['SESSION_TOO_LARGE', 'INVALID_INPUT', 'PAYLOAD_TOO_LARGE']) {
    const faults = {}, f = await fixture({}, faults); t.after(() => f.cleanup());
    const ch = await f.chat('permanent'), turn = f.starts[0]; faults.rejectMessages = rejectMessages;
    f.notify(turn, 'item/agentMessage/delta', { itemId: 'answer', delta: 'Unsaved synthetic answer' });
    await f.complete(turn); await until(() => ch.ended);
    assert.equal(f.sessions.get(ch.sessionId).running, false);
    assert.equal(f.sessions.get(ch.sessionId).activeRequestId, null);
    assert.equal(f.sessions.get(ch.sessionId).requests.at(-1).status, 'completed');
    assert.ok(ch.events.some(e => e.type === 'error' && e.code === (rejectMessages === 'INVALID_INPUT' ? 'SESSION_SAVE_REJECTED' : 'SESSION_TOO_LARGE')));
    assert.ok(ch.events.some(e => e.type === 'snapshot' && e.session.messages.some(m => m.text === 'Unsaved synthetic answer')));
    const replay = await f.stream('/api/chat', { requestId: 'permanent', sessionId: ch.sessionId, text: 'Synthetic test' });
    await until(() => replay.ended); assert.equal(f.prompts.length, 1);
    assert.equal((await f.request('/internal/runtime/prepare', {})).status, 200);
  }
});

test('lost metadata acknowledgement is reconciled; unknown final-state storage still retains the busy gate', async t => {
  for (const fail of [false, true]) {
    const faults = {}, f = await fixture({}, faults); t.after(() => f.cleanup());
    const ch = await f.chat('metadata'), turn = f.starts[0];
    Object.assign(faults, { rejectMessages: 'SESSION_TOO_LARGE', loseMetadataAck: !fail, rejectMetadata: fail });
    f.notify(turn, 'turn/completed', { turnId: undefined, turn: { id: turn.turnId, status: 'completed' } });
    await until(() => ch.ended);
    assert.equal(ch.events.some(e => e.code === 'SESSION_SAVE_FAILED'), fail);
    assert.equal((await f.request('/internal/runtime/prepare', {})).status, fail ? 409 : 200);
  }
});

test('RPC replacement closes old transport, ignores stale events and preserves live Codex work', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const first = f.rpc; await f.server.startAgent();
  assert.equal(first.closed, true); assert.equal(f.rpcs.length, 2);
  const ch = await f.chat('rpc-owner'), turn = f.starts[0], current = f.rpc;
  await f.server.startAgent(); assert.equal(f.rpc, current); assert.equal(f.rpcs.length, 2);
  first.emit('disconnect', new Error('Stale transport failed'));
  first.emit('notification', { method: 'turn/completed', params: { threadId: turn.threadId, turn: { id: turn.turnId, status: 'failed' } } });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal((await f.session(ch.sessionId)).running, true);
  assert.equal((await (await f.request('/api/status')).json()).ready, true);
  await f.complete(turn); await until(() => ch.ended);
});

test('not-ready retries retain one owned App Server and reuse successful session recovery', async t => {
  const f = await fixture({}, { mcpUnavailable: true }); t.after(() => f.cleanup());
  for (let index = 0; index < 3; index++) await f.server.startAgent();
  assert.equal(f.rpcs.filter(rpc => !rpc.closed).length, 1);
  assert.equal(f.workspaceRequests.filter(entry => entry === 'GET /sessions').length, 1);
});

test('unconfirmed Stop reserves its own turn without closing or failing another conversation', { timeout: 15000 }, async t => {
  const f = await fixture({}, { ignoreInterrupt: true }); t.after(() => f.cleanup());
  const a = await f.chat('stop-a'), b = await f.chat('stop-b'), [turnA, turnB] = f.starts;
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await f.request(`/api/sessions/${a.sessionId}/cancel`, {});
    assert.equal(response.status, 202); assert.equal((await response.json()).pending, true);
    assert.equal((await f.session(a.sessionId)).running, true);
    assert.equal((await f.session(b.sessionId)).running, true); assert.equal(f.rpc.closed, false);
  }
  assert.equal(f.interrupts.length, 2);
  assert.ok(a.events.some(e => e.code === 'STOP_UNCONFIRMED'));
  await f.complete(turnB); await until(() => b.ended); assert.equal(a.ended, false);
  await f.complete(turnA, 'interrupted'); await until(() => a.ended);
  assert.equal(f.sessions.get(a.sessionId).requests.at(-1).status, 'interrupted');
});

test('unavailable log directory cannot fail initialization or a successful Git operation', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const logs = path.join(f.root, 'logs/agent-runtime'); await fs.rm(logs, { recursive: true }); await fs.writeFile(logs, 'blocked logs');
  await f.server.startAgent(); assert.equal((await (await f.request('/api/status')).json()).ready, true);
  const { execFileSync } = await import('node:child_process');
  const git = (...args) => execFileSync('git', ['-C', f.root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'Synthetic Test'); git('config', 'user.email', 'test@example.invalid');
  await fs.writeFile(path.join(f.root, 'public.txt'), 'public fixture'); git('add', 'public.txt'); git('commit', '-m', 'fixture');
  const response = await f.request('/api/git/label', { sha: git('rev-parse', 'HEAD'), name: 'Saved despite unavailable logs' });
  assert.equal(response.status, 200); assert.equal((await response.json()).git.head.displayName, 'Saved despite unavailable logs');
});

test('explicit Codex rejection finishes immediately without disturbing a peer turn', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const peer = await f.chat('peer'), peerTurn = f.starts[0];
  f.beforeAck = () => { throw Object.assign(Error('Synthetic invalid model'), { code:-32602 }); };
  const rejected = await f.chat('reject-model');
  await until(() => rejected.ended);
  assert.equal(f.sessions.get(rejected.sessionId).requests.at(-1).status, 'failed');
  assert.equal(f.sessions.get(rejected.sessionId).running, false);
  assert.equal((await f.session(peer.sessionId)).running, true);
  assert.equal(f.interrupts.length, 0);
  await f.complete(peerTurn);
  assert.equal((await f.request('/internal/runtime/prepare', {})).status, 200);
});

test('a retry with a lost acknowledgement recovers only its own native turn and exact response', async t => {
  const faults = {}, f = await fixture({}, faults); t.after(() => f.cleanup());
  const first = await f.chat('same-request');
  await f.complete(f.starts[0], 'failed'); await until(() => first.ended);
  let reads = 0;
  faults.threadRead = ({ threadId, includeTurns }) => {
    reads++; assert.equal(includeTurns, true);
    return { thread:{ id:threadId, turns:f.starts.map((turn,index) => ({
      id:turn.turnId, status:index === 0 ? 'failed' : 'completed',
      items:[{type:'userMessage', clientId:f.prompts[index].clientUserMessageId},
        {type:'agentMessage', id:'answer-' + index, text:'answer ' + index}],
    })) }};
  };
  f.beforeAck = () => { throw Error('Synthetic response lost'); };
  const second = await f.chat('same-request', first.sessionId); await until(() => second.ended);
  assert.ok(reads > 0);
  assert.notEqual(f.prompts[0].clientUserMessageId, f.prompts[1].clientUserMessageId);
  const saved = await f.session(first.sessionId);
  assert.equal(saved.requests.at(-1).status, 'completed');
  assert.deepEqual(saved.messages.filter(m => m.role === 'assistant').map(m => m.text), ['answer 1']);
  assert.equal(f.interrupts.length, 0);
});

test('metadata-only 413 recovery survives an Agent restart and a replay without rerunning tools', async t => {
  const faults = {}, f = await fixture({}, faults); t.after(() => f.cleanup());
  const ch = await f.chat('replay'), turn = f.starts[0];
  Object.assign(faults, { rejectMessages:'PAYLOAD_TOO_LARGE', rejectMetadata:true });
  f.notify(turn, 'turn/completed', { turn:{id:turn.turnId, status:'completed'} });
  await until(() => ch.ended);
  const directory = path.join(f.root, 'data/agent-runtime/pending-saves');
  const entry = JSON.parse(await fs.readFile(path.join(directory, ch.sessionId + '.json'), 'utf8'));
  assert.equal(Object.hasOwn(entry.patch, 'messages'), false);
  assert.equal(entry.patch.requests.at(-1).status, 'completed');
  faults.rejectMetadata = false;
  await f.restartAgent();
  assert.equal((await f.session(ch.sessionId)).running, false);
  assert.deepEqual(await fs.readdir(directory), []);
  const replay = await f.stream('/api/chat', { requestId:'replay', sessionId:ch.sessionId, text:'Synthetic test' });
  await until(() => replay.ended);
  assert.equal(f.prompts.length, 1);
});

test('one damaged pending save blocks edits only in its own conversation', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const ch = await f.chat('damaged'); await f.complete(f.starts[0]); await until(() => ch.ended);
  const file = path.join(f.root, 'data/agent-runtime/pending-saves', ch.sessionId + '.json');
  await fs.writeFile(file, '{');
  f.sessions.get(ch.sessionId).running = true;
  await f.restartAgent();
  const damaged = await f.session(ch.sessionId);
  assert.equal(damaged.recoveryError.code, 'SESSION_RECOVERY_REQUIRED');
  assert.equal(damaged.running, false);
  assert.equal(f.sessions.get(ch.sessionId).running, true);
  const denied = await f.request('/api/chat', { requestId:'later', sessionId:ch.sessionId, text:'Synthetic test' });
  assert.equal(denied.status, 409); assert.equal((await denied.json()).error.code, 'SESSION_RECOVERY_REQUIRED');
  const healthy = await f.chat('healthy'); await f.complete(f.starts.at(-1)); await until(() => healthy.ended);
  assert.equal(await fs.readFile(file, 'utf8'), '{'); assert.equal(f.prompts.length, 2);
  assert.equal((await f.request('/internal/runtime/prepare', {})).status, 200);
});

test('request 501 evicts record 1; replay preserves the first response without new inference', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const first = await f.chat('first'), turn = f.starts[0];
  f.notify(turn, 'item/agentMessage/delta', {itemId:'original-answer', delta:'First reply'});
  await f.complete(turn); await until(() => first.ended);
  const stored = f.sessions.get(first.sessionId);
  for (let n = 2; n <= 500; n++) stored.requests.push({...stored.requests[0], id:'middle-' + n});
  const last = await f.chat('last', first.sessionId); await f.complete(f.starts.at(-1)); await until(() => last.ended);
  assert.equal(stored.requests.length, 500);
  assert.equal(stored.requests.some(entry => entry.id === 'first'), false);
  const replay = await f.request('/api/chat', {sessionId:first.sessionId, requestId:'first', text:'Synthetic test'});
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error.code, 'REQUEST_HISTORY_EXPIRED');
  assert.equal(stored.messages.find(m => m.id === 'original-answer').text, 'First reply');
  assert.equal(f.prompts.length, 2);
});

test('fresh sends and first-request replay after restart have no history-list or peer-session HTTP reads', async t => {
  const f = await fixture(); t.after(() => f.cleanup());
  const peer = await f.chat('older-conversation'); await f.complete(f.starts[0]); await until(() => peer.ended);
  const firstOffset = f.workspaceRequests.length;
  const current = await f.chat('request-without-session'); await f.complete(f.starts.at(-1)); await until(() => current.ended);
  await f.restartAgent();
  const replayOffset = f.workspaceRequests.length;
  const replay = await f.stream('/api/chat', {requestId:'request-without-session', text:'Synthetic test'}); await until(() => replay.ended);
  assert.equal(replay.sessionId, current.sessionId); assert.equal(f.prompts.length, 2);
  // Startup recovery can list sessions independently; new sends and replays cannot.
  const start = f.workspaceRequests.indexOf('GET /sessions', firstOffset);
  assert.ok(start > firstOffset);
  for (const group of [f.workspaceRequests.slice(firstOffset, start), f.workspaceRequests.slice(replayOffset)]) {
    assert.equal(group.includes('GET /sessions'), false);
    assert.equal(group.includes('GET /sessions/' + peer.sessionId), false);
    assert.ok(group.includes('POST /sessions'));
  }
});
