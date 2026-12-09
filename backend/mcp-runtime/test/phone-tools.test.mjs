import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phoneControlAvailable, registerPhoneTools, PHONE_TOOL_NAMES } from '../phone-tools.mjs';

const cache = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.cache');
class ToolError extends Error { constructor(code, message) { super(message); this.code = code; } }
const SECRET = 'a'.repeat(64);

async function fixture(t, handler) {
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache, 'phone-tools-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      requests.push({ url: request.url, auth: request.headers.authorization, body: JSON.parse(body) });
      const [status, result] = handler(request.url);
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const env = { SAPLING_PHONE_BRIDGE_FILE: join(directory, 'port'), SAPLING_PHONE_SECRET_FILE: join(directory, 'secret') };
  await writeFile(env.SAPLING_PHONE_BRIDGE_FILE, String(server.address().port));
  await writeFile(env.SAPLING_PHONE_SECRET_FILE, `${SECRET}\n`);
  const tools = new Map();
  registerPhoneTools((name, description, schema, run) => tools.set(name, run), ToolError, env);
  return { env, tools, requests };
}

test('phone tools are registered only when the app recorded a bridge port', async t => {
  assert.equal(phoneControlAvailable({ SAPLING_PHONE_BRIDGE_FILE: join(cache, 'missing-phone-bridge') }), false);
  const { env, tools } = await fixture(t, () => [200, {}]);
  assert.equal(phoneControlAvailable(env), true);
  assert.deepEqual([...tools.keys()], PHONE_TOOL_NAMES);
});

test('phone actions post arguments with the app secret and surface bridge errors', async t => {
  const { tools, requests } = await fixture(t, url => url === '/phone/tap'
    ? [409, { error: { code: 'PHONE_CONTROL_DISABLED', message: 'Turn it on.' } }]
    : [200, { package: 'com.android.chrome', nodes: [] }]);
  const screen = await tools.get('phone_screen')({ limit: 50 }, {});
  assert.equal(screen.package, 'com.android.chrome');
  assert.deepEqual(requests[0], { url: '/phone/screen', auth: `Bearer ${SECRET}`, body: { limit: 50 } });
  await assert.rejects(tools.get('phone_tap')({ node: 3 }, {}), error => error.code === 'PHONE_CONTROL_DISABLED');
});

test('an empty bridge file reports that phone control has not started', async t => {
  const { env, tools } = await fixture(t, () => [200, {}]);
  await writeFile(env.SAPLING_PHONE_BRIDGE_FILE, '');
  await assert.rejects(tools.get('phone_status')({}, {}), error => error.code === 'PHONE_UNAVAILABLE');
});
