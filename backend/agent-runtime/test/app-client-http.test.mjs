import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMediaFixture, fixtureToken } from './media-fixture.mjs';

test('with the Android app secret, only its cookie or the service token reaches the Agent', async t => {
  const secret = 'c'.repeat(64);
  process.env.SAPLING_CLIENT_SECRET = secret;
  const parent = fileURLToPath(new URL('../../../.cache/app-client-http/', import.meta.url));
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, 'app-'));
  const fixture = await createMediaFixture(root);
  t.after(async () => { delete process.env.SAPLING_CLIENT_SECRET; await fixture.close(); await fs.rm(root, { recursive: true, force: true }); });
  const forged = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' };
  const status = headers => fetch(fixture.base + '/api/status', { headers }).then(async response => ({ code: response.status, body: await response.json() }));

  let result = await status(forged);
  assert.equal(result.code, 401);
  assert.equal(result.body.error.code, 'APP_CLIENT_REQUIRED');
  result = await status({ ...forged, Cookie: 'sapling_client=' + 'd'.repeat(64) });
  assert.equal(result.code, 401);
  const chat = await fetch(fixture.base + '/api/chat', { method: 'POST', headers: { ...forged, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'run a command' }) });
  assert.equal(chat.status, 401);
  assert.equal(fixture.calls.filter(call => call.method === 'turn/start').length, 0);

  result = await status({ Cookie: 'sapling_client=' + secret });
  assert.equal(result.code, 200);
  assert.equal(typeof result.body.activeRuns, 'number');
  result = await status({ Authorization: 'Bearer ' + fixtureToken });
  assert.equal(result.code, 200);
});
