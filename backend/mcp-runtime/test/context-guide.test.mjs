import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findProjectContext } from '../context-guide.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const fixtureParent = fileURLToPath(new URL('../.test-data/', import.meta.url));

async function fixture(t) {
  await fs.mkdir(fixtureParent, { recursive: true });
  const root = await fs.mkdtemp(path.join(fixtureParent, 'focused-context-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('bilingual topics resolve current source paths and cited excerpts within a small response', async () => {
  const examples = [
    ['修复历史会话加载', 'workspace', 'backend/workspace/store.mjs'],
    ['中文前端聊天面板，调整聊天界面布局', 'frontend', 'front/chat/'],
    ['安装多个实例看到 PORT_OCCUPIED', 'runtime-manager', 'config/runtime.json'],
    ['已有会话切换 AI 模型', 'agent-runtime', 'backend/agent-runtime/server.mjs'],
    ['EADDRINUSE', 'runtime-manager', 'kernel/services/runtime-manager/'],
    ['configure AI login with auth.json', 'ai-config', 'kernel/ui/setup/'],
    ['verify /api/chat streaming', 'agent-runtime', 'backend/agent-runtime/server.mjs'],
  ];
  for (const [topic, service, entry] of examples) {
    const focused = await findProjectContext(project, topic);
    assert.equal(focused.mode, 'focused');
    assert.equal(focused.matches[0].service, service, topic);
    assert.ok(focused.matches[0].entries.includes(entry), topic);
    assert.ok(focused.matches.length <= 2, topic);
    assert.ok(focused.excerpts.length > 0 && focused.excerpts.length <= 2, topic);
    assert.equal(new Set(focused.excerpts.map(item => item.path)).size, focused.excerpts.length, topic);
    assert.ok(Buffer.byteLength(JSON.stringify(focused)) < 6000, topic);
    for (const excerpt of focused.excerpts) {
      const original = await fs.readFile(path.join(project, excerpt.path), 'utf8');
      const remaining = original.split(/\r?\n/).slice(excerpt.startLine - 1).join('\n');
      assert.ok(remaining.startsWith(excerpt.content), excerpt.path);
      assert.ok(excerpt.content.length <= 750, excerpt.path);
    }
  }
});

test('an exact customer service is found through its existing public docs and can refresh on the next lookup', async t => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, 'backend/notes'), { recursive: true });
  await fs.mkdir(path.join(root, 'front/features/notes'), { recursive: true });
  const contract = path.join(root, 'backend/notes/CONTRACT.md');
  await fs.writeFile(contract, '# Notes contract\n\nFirst local interface.\n');
  const request = 'inspect the endpoints in my custom project without guessing the implementation backend/notes';
  const first = await findProjectContext(root, request);
  assert.deepEqual(first.matches[0], { service: 'backend/notes', entries: ['backend/notes/'], document: 'backend/notes/CONTRACT.md' });
  assert.match(first.excerpts[0].content, /First local interface/);
  const feature = await findProjectContext(root, 'front/features/notes');
  assert.equal(feature.matches[0].service, 'front/features/notes');
  assert.equal(feature.matches[0].excerptUnavailable, true);
  await fs.mkdir(path.join(root, 'front/features/实验记录'));
  await fs.writeFile(path.join(root, 'front/features/实验记录/README.md'), '# 实验记录\n\n实验记录项目说明。\n');
  const chinese = await findProjectContext(root, '检查 front/features/实验记录 的组件');
  assert.equal(chinese.matches[0].document, 'front/features/实验记录/README.md');
  assert.match(chinese.excerpts[0].content, /实验记录项目说明/);
  await fs.writeFile(contract, '# Notes contract\n\nUpdated interface.\n');
  assert.match((await findProjectContext(root, request)).excerpts[0].content, /Updated interface/);
});

test('unmatched and private inputs stay bounded, and linked documents are excluded', {
  skip: process.platform === 'win32',
}, async t => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, 'backend/notes'), { recursive: true });
  await fs.mkdir(path.join(root, 'backend/reports'), { recursive: true });
  await fs.mkdir(path.join(root, 'local-secrets'), { recursive: true });
  const privateFile = path.join(root, 'local-secrets/private-example.md');
  const marker = 'fixture-not-public';
  await fs.writeFile(privateFile, marker);
  await fs.symlink(privateFile, path.join(root, 'backend/notes/CONTRACT.md'));
  await fs.link(privateFile, path.join(root, 'backend/reports/SERVICE.md'));
  await fs.symlink(path.join(root, 'local-secrets'), path.join(root, 'backend/external'));
  for (const topic of ['notes', 'reports', 'external', '../local-secrets/private-example.md', 'qwxzunknown']) {
    const result = await findProjectContext(root, topic);
    assert.deepEqual(result.excerpts, []);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(marker));
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < 700);
  }
  const unknown = await findProjectContext(root, 'qwxzunknown');
  assert.equal(unknown.index, 'services/README.md');
  assert.equal(unknown.matches.length, 0);
});
