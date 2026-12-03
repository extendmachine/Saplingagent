import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const noncePattern = /^[a-f0-9]{32}$/;
const ownerName = /^[a-f0-9]{32}\.json$/;
const uid = process.getuid?.();
export const managerProtocol = 1;
export const managerEntry = 'kernel/services/ai-manager/server.mjs';
export const failure = (code, message = 'The local AI manager is unavailable.', status = 503) =>
  Object.assign(new Error(message), { code, status });

export function defaultManagerHome(env = process.env, platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Saplingagent');
  if (platform === 'linux') return path.join(home, '.local', 'share', 'Saplingagent');
  return path.join(home, 'Library', 'Application Support', 'Saplingagent');
}

export async function privateDirectory(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || uid !== undefined && stat.uid !== uid) {
    throw failure('AI_MANAGER_OWNERSHIP', 'The local AI manager directory is not owned by this system user.');
  }
  if (uid !== undefined && stat.mode & 0o077) await fs.chmod(directory, 0o700);
  return directory;
}

export async function managerLocations(home) {
  const base = path.resolve(home);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  const physicalHome = await fs.realpath(base);
  const privateRoot = await privateDirectory(path.join(physicalHome, 'ai-manager'));
  const scope = createHash('sha256').update(process.platform === 'win32' ? privateRoot.toLowerCase() : privateRoot).digest('hex').slice(0, 24);
  return {
    home: physicalHome, privateRoot, scope,
    starter: path.join(privateRoot, 'starting'),
    daemon: path.join(privateRoot, 'running'),
  };
}

export function managerEndpoint(locations, nonce) {
  if (!noncePattern.test(nonce)) throw failure('AI_MANAGER_OWNERSHIP');
  if (process.platform === 'win32') return '\\\\.\\pipe\\sapling-ai-' + locations.scope + '-' + nonce;
  if (process.platform === 'linux') return '\0sapling-ai-' + locations.scope + '-' + nonce;
  // macOS has a 103-byte sockaddr limit; never use a product/project path.
  return '/tmp/sapling-ai-' + uid + '-' + locations.scope.slice(0, 16) + '-' + nonce + '/manager.sock';
}

async function processStamp(pid) {
  try { process.kill(pid, 0); }
  catch (error) { return error.code === 'ESRCH' ? null : undefined; }
  try {
    if (process.platform === 'linux') {
      const [info, boot] = await Promise.all([
        fs.readFile('/proc/' + pid + '/stat', 'utf8'), fs.readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
      ]);
      const fields = info.slice(info.lastIndexOf(')') + 2).split(' ');
      return fields[0] === 'Z' ? null : boot.trim() + ':' + fields[19];
    }
    if (process.platform === 'darwin') {
      const { stdout } = await exec('/bin/ps', ['-p', String(pid), '-o', 'state=', '-o', 'lstart='], {
        timeout: 1500, maxBuffer: 4096, env: { ...process.env, LC_ALL: 'C' },
      });
      const match = /^(\S+)\s+(.+)$/m.exec(stdout.trim());
      return !match || match[1].startsWith('Z') ? null : match[2];
    }
    if (process.platform === 'win32') {
      const command = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const { stdout } = await exec(command, ['-NoProfile', '-NonInteractive', '-Command',
        '$p=Get-Process -Id ' + pid + ' -ErrorAction SilentlyContinue; if($p){$p.StartTime.ToUniversalTime().Ticks}'],
      { timeout: 3000, maxBuffer: 4096, windowsHide: true });
      const stamp = stdout.trim();
      return /^\d+$/.test(stamp) ? stamp : undefined;
    }
  } catch {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return null; }
  }
  return undefined;
}

export async function readOwner(directory) {
  try {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || uid !== undefined && (stat.uid !== uid || stat.mode & 0o077)) throw failure('AI_MANAGER_OWNERSHIP');
    const names = await fs.readdir(directory);
    if (!names.length) {
      // An owner publishes a nonempty directory atomically. An empty one can
      // only be the tail of ownership cleanup and rmdir cannot remove a new owner.
      await fs.rmdir(directory).catch(error => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
      });
      return null;
    }
    if (names.length !== 1 || !ownerName.test(names[0])) throw failure('AI_MANAGER_OWNERSHIP');
    const file = path.join(directory, names[0]);
    const fileStat = await fs.lstat(file);
    if (!fileStat.isFile() || fileStat.size > 1024 || uid !== undefined && (fileStat.uid !== uid || fileStat.mode & 0o077)) {
      throw failure('AI_MANAGER_OWNERSHIP');
    }
    const record = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!Number.isSafeInteger(record.pid) || record.pid < 1 || record.nonce !== names[0].slice(0, -5) ||
        !/^[a-f0-9]{64}$/.test(record.key) || record.stamp !== null && typeof record.stamp !== 'string') {
      throw failure('AI_MANAGER_OWNERSHIP');
    }
    return record;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'AI_MANAGER_OWNERSHIP') throw error;
    throw failure('AI_MANAGER_OWNERSHIP');
  }
}

async function releaseOwner(directory, record) {
  // Atomically published generations contain different filenames. Deleting only
  // this generation's entry, then rmdir, can never remove a replacement owner.
  await fs.unlink(path.join(directory, record.nonce + '.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  await fs.rmdir(directory).catch(error => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  });
}

export async function discardDeadOwner(directory, record, beforeRelease) {
  const stamp = await processStamp(record.pid);
  if (stamp !== null && !(record.stamp && stamp !== undefined && record.stamp !== stamp)) return false;
  await beforeRelease?.(record);
  await releaseOwner(directory, record);
  return true;
}

export async function claimOwner(directory) {
  const record = {
    pid: process.pid, nonce: randomUUID().replaceAll('-', ''), key: randomBytes(32).toString('hex'),
    stamp: await processStamp(process.pid) ?? null,
  };
  const candidate = await fs.mkdtemp(path.join(path.dirname(directory), '.lease-'));
  try {
    await fs.writeFile(path.join(candidate, record.nonce + '.json'), JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    try { await fs.rename(candidate, directory); }
    catch (error) {
      if (['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code) && await readOwner(directory)) return null;
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      return null;
    }
    return { record, release: () => releaseOwner(directory, record) };
  } finally {
    await fs.rm(candidate, { recursive: true, force: true });
  }
}

export async function cleanEndpoint(locations, record) {
  if (process.platform !== 'darwin') return;
  const endpoint = managerEndpoint(locations, record.nonce);
  try {
    const stat = await fs.lstat(endpoint);
    if (!stat.isSocket() || stat.uid !== uid) throw failure('AI_MANAGER_OWNERSHIP');
    await fs.unlink(endpoint);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.rmdir(path.dirname(endpoint)).catch(error => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  });
}
