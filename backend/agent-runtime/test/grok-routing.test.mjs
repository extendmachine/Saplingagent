import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handoffFixture, selections, until } from './handoff-fixture.mjs';

test('Grok default starts independently, resumes saved chat and stops only the requested turn', async t => {
  const fixture = await handoffFixture({ grok: true, grokDefault: true,
    codexInitialize() { throw new Error('Unexpected Codex startup'); } });
  t.after(() => fixture.cleanup());
  const status = await (await fixture.request('/api/status')).json();
  assert.equal(status.defaultEngine, 'grok');
  assert.equal(status.ready, true);
  const catalog = await (await fixture.request('/api/engines')).json();
  assert.deepEqual(catalog.defaultSelection, selections.grok);
  assert.equal(fixture.codexCalls.length, 0);

  await fs.writeFile(path.join(fixture.root,'AI_TASKS.md'),'# Synthetic tasks\n');
  fixture.autoComplete = false;
  const left = await fixture.chat(null, 'left', 'First turn', selections.grok);
  const right = await fixture.chat(null, 'right', 'Parallel turn', selections.grok);
  await until(() => fixture.prompts.length === 2);
  const registration = { tool: 'project_context', fingerprint: 'a'.repeat(64) };
  for (const requestId of ['left', 'right']) {
    const { mcpOwner } = fixture.prompts.find(prompt => prompt.requestId === requestId).options;
    assert.ok(mcpOwner);
    const result = await fixture.request('/internal/register-task', { ...registration, owner: mcpOwner });
    assert.equal(result.status, 200);
    assert.equal((await result.json()).taskId, 'RUN-' + requestId);
    const record = await fs.readFile(path.join(fixture.root, 'backend/agent-runtime/ai-tasks/runtime', `RUN-${requestId}.md`), 'utf8');
    assert.match(record, /Grok Build; model account default/);
  }
  assert.equal((await fixture.request('/internal/register-task', { ...registration, owner: 'unknown' })).status, 409);
  assert.equal((await fixture.request(`/api/sessions/${left.id}/cancel`, {})).status, 200);
  await left.stream;
  assert.equal((await fixture.session(left.id)).requests[0].status, 'interrupted');
  assert.equal((await fixture.session(right.id)).running, true);
  fixture.finish(fixture.prompts[1]);
  await right.stream;

  const previous = await fixture.session(right.id);
  fixture.autoComplete = true;
  const continued = await fixture.chat(previous, 'continue', 'Continue here');
  assert.match(await continued.stream, /Synthetic answer/);
  const restored = await fixture.session(right.id);
  assert.equal(restored.threadId, previous.threadId);
  assert.equal(restored.messages.length, 4);
  assert.equal(fixture.codexCalls.length, 0);
});

test('Grok without an imported profile surfaces setup guidance without creating a conversation', async t => {
  const fixture = await handoffFixture();
  t.after(() => fixture.cleanup());
  const response = await fixture.request('/api/chat', { ...selections.grok, text: 'Should not start', requestId: 'missing-login' });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'GROK_AUTH_REQUIRED');
  assert.equal((await (await fixture.request('/api/sessions')).json()).sessions.length, 0);
  assert.equal(fixture.prompts.length, 0);
});
