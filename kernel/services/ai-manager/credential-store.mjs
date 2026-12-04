import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const owner = process.getuid?.();
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
const storeLimit = 2 * 1024 * 1024;

export function accountError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

const unsafe = () => accountError('SHARED_AI_STORE_UNSAFE', 'The shared AI credential directory or file is not private.', 500);
const invalid = () => accountError('SHARED_AI_STORE_INVALID', 'The shared AI credential file is invalid. Preserve it and repair the configuration.', 500);

export function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

async function ensureDirectory(directory, requirePrivate) {
  await fs.mkdir(directory, { mode: 0o700 }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      (owner !== undefined && (stat.uid !== owner || (requirePrivate && (stat.mode & 0o077) !== 0)))) throw unsafe();
}

export const privateDirectory = directory => ensureDirectory(directory, true);

export async function readCredentialJSON(file, { limit = 32768, privateFile = false } = {}) {
  let handle;
  try {
    const before = await fs.lstat(file);
    if (!before.isFile() || before.isSymbolicLink()) throw unsafe();
    handle = await fs.open(file, readFlags);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== before.dev || (stat.ino && stat.ino !== before.ino) ||
        (owner !== undefined && (stat.uid !== owner || (privateFile && (stat.mode & 0o077) !== 0)))) throw unsafe();
    if (stat.size > limit) throw invalid();
    const buffer = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > limit) throw invalid();
    let value;
    try { value = JSON.parse(buffer.subarray(0, size).toString('utf8').replace(/^\uFEFF/, '')); }
    catch { throw invalid(); }
    if (!isRecord(value)) throw invalid();
    return value;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    if (error.code === 'ELOOP') throw unsafe();
    throw error;
  } finally { await handle?.close(); }
}

export async function writePrivateJSON(file, data, limit = storeLimit) {
  const contents = JSON.stringify(data) + '\n';
  if (Buffer.byteLength(contents) > limit) throw accountError('SHARED_AI_STORE_FULL', 'The shared AI credential file has reached its size limit.', 409);
  const temp = path.join(path.dirname(file), '.credential-' + randomUUID());
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(contents);
      await handle.sync();
    } finally { await handle.close(); }
    await fs.rename(temp, file);
  } finally { await fs.unlink(temp).catch(() => {}); }
}

export const validId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);

export function credentialStore(home) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw unsafe();
  const secrets = path.join(home, 'local-secrets');
  const file = path.join(secrets, 'ai-accounts.json');
  let queued = Promise.resolve();
  let created;

  async function prepare() {
    // The daemon prepares its user-owned root before opening this store.
    await ensureDirectory(home, false);
    await privateDirectory(secrets);
  }

  async function read() {
    created ??= prepare().catch(error => { created = null; throw error; });
    await created;
    const value = await readCredentialJSON(file, { limit: storeLimit, privateFile: true });
    if (!value) return { schemaVersion: 1, accounts: [], defaultId: null, hostId: null };
    if (value.schemaVersion !== 1 || !Array.isArray(value.accounts) ||
        value.accounts.some(account => !isRecord(account) || !validId(account.id)) ||
        new Set(value.accounts.map(account => account.id)).size !== value.accounts.length ||
        (value.defaultId !== null && !value.accounts.some(account => account.id === value.defaultId)) ||
        (value.hostId !== null && !/^urn:uuid:[a-f0-9-]{36}$/.test(value.hostId))) throw invalid();
    return value;
  }

  function mutate(change) {
    const result = queued.then(async () => {
      const data = await read();
      if (await change(data) !== false) await writePrivateJSON(file, data);
      return data;
    });
    queued = result.catch(() => {});
    return result;
  }

  async function grokFile(id) {
    if (!validId(id)) throw invalid();
    await created;
    const grok = path.join(secrets, 'grok');
    const directory = path.join(grok, id);
    await privateDirectory(grok);
    await privateDirectory(directory);
    return path.join(directory, 'auth.json');
  }

  return { read, mutate, grokFile, settle: () => queued };
}
