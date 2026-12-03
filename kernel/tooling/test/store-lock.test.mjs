import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ensureShared } from '../store.mjs';

test('shared tool lock is released even when the owned staging directory cannot be cleaned', async t => {
  const parent = fileURLToPath(new URL('../../../.cache/shared-tool-lock-tests/', import.meta.url));
  await fs.mkdir(parent, { recursive: true });
  const library = await fs.mkdtemp(path.join(parent, 'library-'));
  const staging = path.join(library, 'staging');
  t.after(() => fs.rm(library, { recursive: true, force: true }));
  const rm = fs.rm;
  let failedDeletion = false;
  const mock = t.mock.method(fs, 'rm', async (file, options) => {
    if (path.dirname(file) === staging && !failedDeletion) {
      failedDeletion = true;
      throw Object.assign(new Error('Synthetic EPERM while deleting stage'), { code: 'EPERM' });
    }
    return rm(file, options);
  });
  const installed = async dir => fs.access(path.join(dir, 'tool')).then(() => true, () => false);
  await assert.rejects(ensureShared(library, 'same-version', {
    validate: installed,
    create: async () => { throw new Error('Synthetic build cancelled or failed'); },
  }), { code: 'EPERM' });
  mock.mock.restore();
  assert.equal(failedDeletion, true);
  await assert.rejects(fs.access(path.join(library, 'locks/same-version')), { code: 'ENOENT' });
  const second = await ensureShared(library, 'same-version', {
    waitMs: 100,
    validate: installed,
    create: async dir => fs.writeFile(path.join(dir, 'tool'), 'ready'),
  });
  assert.equal(await installed(second), true);
});
