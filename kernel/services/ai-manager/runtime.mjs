import fs from 'node:fs/promises';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { failure, privateDirectory } from './local.mjs';

const source = fileURLToPath(new URL('../../../', import.meta.url));
const executable = process.platform === 'win32' ? 'node.exe' : 'node';

async function closure(root, entry) {
  const files = new Map();
  async function visit(name) {
    if (files.has(name)) return;
    if (!/^kernel\/(?:[\w.-]+\/)*[\w.-]+\.mjs$/.test(name) ||
        name.split('/').some(part => part === '..' || part === '.')) throw failure('AI_MANAGER_RUNTIME');
    const candidate = path.join(root, name);
    if ((await fs.realpath(candidate)) !== candidate || !(await fs.lstat(candidate)).isFile()) throw failure('AI_MANAGER_RUNTIME');
    const bytes = await fs.readFile(candidate);
    files.set(name, bytes);
    for (const [, target] of bytes.toString('utf8').matchAll(/(?<![.\w])(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)) {
      if (target.startsWith('node:') || builtinModules.includes(target)) continue;
      if (!target.startsWith('./') && !target.startsWith('../')) throw failure('AI_MANAGER_RUNTIME');
      await visit(path.posix.normalize(path.posix.join(path.posix.dirname(name), target)));
    }
  }
  await visit(entry);
  return [...files.entries()].sort(([left], [right]) => left.localeCompare(right));
}

async function installedRuntime(locations, entry) {
  const files = await closure(await fs.realpath(source), entry);
  const hash = createHash('sha256');
  for (const [name, bytes] of files) hash.update(name).update('\0').update(String(bytes.length)).update('\0').update(bytes);
  const parent = await privateDirectory(path.join(locations.privateRoot, 'runtime'));
  const target = path.join(parent, hash.digest('hex'));
  async function valid() {
    try {
      if (!(await fs.lstat(target)).isDirectory()) return false;
      for (const [name, bytes] of files) {
        const file = path.join(target, name);
        if (await fs.realpath(file) !== file || !(await fs.lstat(file)).isFile() || !bytes.equals(await fs.readFile(file))) return false;
      }
      return true;
    } catch { return false; }
  }
  if (await valid()) return target;
  const stage = await fs.mkdtemp(path.join(parent, '.runtime-'));
  try {
    for (const [name, bytes] of files) {
      const file = path.join(stage, name);
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await fs.writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
    }
    try { await fs.rename(stage, target); }
    catch { if (!(await valid())) throw failure('AI_MANAGER_RUNTIME', 'The installed AI manager could not be verified.'); }
    return target;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

async function stableNode(locations) {
  const actual = await fs.realpath(process.execPath);
  const relative = path.relative(path.join(locations.home, 'runtimes'), actual);
  if (!path.isAbsolute(relative) && !relative.split(path.sep).includes('..')) return actual;
  const directory = await privateDirectory(path.join(locations.privateRoot, 'node'));
  const filename = path.join(directory, process.platform + '-' + process.arch + '-' + process.version + '-' + executable);
  async function valid() {
    try {
      const stat = await fs.lstat(filename);
      return stat.isFile() && stat.size === (await fs.stat(actual)).size;
    } catch { return false; }
  }
  if (await valid()) return filename;
  try { await fs.link(actual, filename); }
  catch {
    if (await valid()) return filename;
    const stage = await fs.mkdtemp(path.join(directory, '.node-'));
    try {
      const candidate = path.join(stage, executable);
      await fs.copyFile(actual, candidate);
      if (process.platform !== 'win32') await fs.chmod(candidate, 0o700);
      try { await fs.rename(candidate, filename); }
      catch { if (!(await valid())) throw failure('AI_MANAGER_RUNTIME', 'The AI manager Node executable could not be installed.'); }
    } finally { await fs.rm(stage, { recursive: true, force: true }); }
  }
  return filename;
}

export async function prepareManagerRuntime(locations, entry) {
  const [root, node] = await Promise.all([installedRuntime(locations, entry), stableNode(locations)]);
  return { root, node, script: path.join(root, entry) };
}
