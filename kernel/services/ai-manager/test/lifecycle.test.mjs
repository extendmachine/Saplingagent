import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { claimOwner, managerEndpoint, managerLocations, readOwner } from '../local.mjs';

const localModules = ['client.mjs', 'ipc.mjs', 'local.mjs', 'runtime.mjs', 'server.mjs'];
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const fixtureAccount = `
import fs from 'node:fs/promises';
import path from 'node:path';
export function createAccounts({ home, sourceHome }) {
  const file = path.join(home, 'local-secrets', 'fixture.json');
  return {
    list: async () => ({
      sourceMatchesFixture: sourceHome.endsWith('fake-user'),
      saved: await fs.readFile(file, 'utf8').then(JSON.parse, error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      }),
    }),
    saveApi: async ({ value, wait }) => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      if (wait) {
        await fs.writeFile(file + '.started', '');
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      await fs.writeFile(file, JSON.stringify(value), { mode: 0o600 });
      return { ok: true };
    },
    resolve: async ({ wait }) => {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      if (!wait) throw Object.assign(new Error('fixture-secret-should-not-leak'), { code: 'SHARED_AI_RECONNECT', status: 401 });
      return { ok: true };
    },
  };
}
`;

const processGone = pid => {
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return true; throw error; }
  return false;
};

async function until(check, timeout = 7000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(40);
  }
  assert.fail('Timed out waiting for manager lifecycle');
}

async function project(t) {
  const parent = path.join(root, '.cache', 'ai-manager-tests');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, '并行 测试-'));
  const sourceHome = path.join(directory, 'fake-user'), home = path.join(directory, 'manager');
  const source = path.join(directory, 'project', 'kernel', 'services', 'ai-manager');
  await fs.mkdir(sourceHome);
  await fs.mkdir(source, { recursive: true });
  for (const file of localModules) await fs.copyFile(new URL('../' + file, import.meta.url), path.join(source, file));
  await fs.writeFile(path.join(source, 'accounts.mjs'), fixtureAccount);
  const entry = pathToFileURL(path.join(source, 'client.mjs')).href;
  const options = { home, sourceHome, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } };
  const children = new Set(), clients = new Set();
  const temporary = await managerLocations(home);
  t.after(async () => {
    for (const client of clients) client.close();
    for (const child of children) child.kill();
    await until(async () => !(await readOwner(temporary.daemon)));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return {
    directory, source, entry, options, locations: temporary,
    async client() {
      const { openAIManager } = await import(entry);
      const client = await openAIManager(options);
      clients.add(client);
      return client;
    },
    async child() {
      const child = spawn(process.execPath, ['--input-type=module', '-e', `
        const { openAIManager } = await import(process.argv[1]);
        const client = await openAIManager(JSON.parse(process.argv[2]));
        console.log(JSON.stringify({ pid: client.pid, generation: client.generation }));
        process.stdin.resume();
        process.stdin.once('end', () => client.close());
      `, entry, JSON.stringify(options)], { stdio: ['pipe', 'pipe', 'pipe'] });
      children.add(child);
      child.once('exit', () => children.delete(child));
      const lines = createInterface({ input: child.stdout });
      const start = await Promise.race([
        once(lines, 'line').then(([data]) => JSON.parse(data)),
        once(child, 'exit').then(([code]) => { throw new Error('Client exited before ready: ' + code); }),
      ]);
      lines.close();
      return { child, ...start };
    },
  };
}

test('independent app processes attach once, forced exit drops only its lease, and new startup preserves shared state', async t => {
  const fixture = await project(t);
  const [one, two, caller] = await Promise.all([fixture.child(), fixture.child(), fixture.client()]);
  assert.notEqual(one.pid, one.child.pid);
  assert.equal(two.generation, one.generation);
  assert.equal(caller.generation, one.generation);
  assert.equal(caller.pid, one.pid);
  assert.deepEqual(await caller.call('saveApi', { value: { label: 'synthetic account' } }), { ok: true });
  assert.equal((await caller.call('list')).sourceMatchesFixture, true);
  await assert.rejects(caller.call('resolve'), error =>
    error.code === 'SHARED_AI_RECONNECT' && error.status === 401 && !error.message.includes('fixture-secret'));
  one.child.kill('SIGKILL');
  await once(one.child, 'exit');
  caller.close();
  await delay(1400);
  assert.equal((await readOwner(fixture.locations.daemon)).pid, two.pid);
  const replacementApp = await fixture.client();
  assert.equal(replacementApp.generation, one.generation);
  assert.equal((await replacementApp.call('list')).saved.label, 'synthetic account');
  replacementApp.close();
  two.child.stdin.end();
  await once(two.child, 'exit');
  await until(async () => !(await readOwner(fixture.locations.daemon)) && processGone(two.pid));
  const restarted = await fixture.client();
  assert.notEqual(restarted.generation, one.generation);
  assert.equal((await restarted.call('list')).saved.label, 'synthetic account');
});

test('a new project can join during idle grace and the final manager drains a pending credential write', async t => {
  const fixture = await project(t);
  const one = await fixture.client();
  one.close();
  const two = await fixture.client();
  assert.equal(two.generation, one.generation);
  const saving = two.call('saveApi', { value: { label: 'rotation survived' }, wait: 500 });
  const lost = assert.rejects(saving, { code: 'AI_MANAGER_DISCONNECTED' });
  // Observe the real listener accepting the operation before losing its requester.
  const started = path.join(fixture.options.home, 'local-secrets', 'fixture.json.started');
  await until(() => fs.access(started).then(() => true, () => false));
  two.close();
  await lost;
  await until(async () => !(await readOwner(fixture.locations.daemon)) && processGone(two.pid));
  const next = await fixture.client();
  assert.equal((await next.call('list')).saved.label, 'rotation survived');
});

test('a manager forced to exit can be safely restarted by competing clients', async t => {
  const fixture = await project(t);
  const first = await fixture.client();
  const operation = first.call('resolve', { wait: 2000 });
  const lost = assert.rejects(operation, { code: 'AI_MANAGER_DISCONNECTED' });
  process.kill(first.pid, 'SIGKILL');
  await lost;
  assert.equal(first.closed, true);
  const [second, third] = await Promise.all([fixture.client(), fixture.client()]);
  assert.notEqual(second.generation, first.generation);
  assert.equal(second.generation, third.generation);
  assert.equal((await second.call('list')).saved, null);
});

test('manager code survives removal of the launching project copy', async t => {
  const fixture = await project(t);
  const connection = await fixture.client();
  await fs.rm(fixture.source, { recursive: true });
  assert.equal((await connection.call('list')).sourceMatchesFixture, true);
  const runtime = path.join(fixture.locations.privateRoot, 'runtime');
  const builds = await fs.readdir(runtime);
  assert.equal(builds.length, 1);
  assert.match(builds[0], /^[a-f0-9]{64}$/);
});

test('an endpoint that cannot prove its identity gets no secret or operation payload', async t => {
  const fixture = await project(t);
  const lock = await claimOwner(fixture.locations.daemon);
  t.after(() => lock.release());
  const endpoint = managerEndpoint(fixture.locations, lock.record.nonce);
  if (process.platform === 'darwin') await fs.mkdir(path.dirname(endpoint), { recursive: true, mode: 0o700 });
  const received = [];
  const server = net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      received.push(chunk);
      socket.write(JSON.stringify({ protocol: 1, nonce: 'b'.repeat(32), proof: 'c'.repeat(64) }) + '\n');
    });
  });
  server.listen(endpoint);
  await once(server, 'listening');
  try {
    await assert.rejects(fixture.client(), { code: 'AI_MANAGER_IDENTITY' });
    assert.equal(received.length, 1);
    assert.deepEqual(Object.keys(JSON.parse(received[0])), ['nonce']);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (process.platform === 'darwin') await fs.rmdir(path.dirname(endpoint));
    await lock.release();
  }
});
