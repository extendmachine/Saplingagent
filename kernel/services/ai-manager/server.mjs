import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  claimOwner, cleanEndpoint, failure, managerEndpoint, managerLocations, managerProtocol, privateDirectory,
} from './local.mjs';
import { frames, handshakeTimeout, hexNonce, identityProof, secureChannel } from './ipc.mjs';

const operations = new Set([
  'list', 'resolve', 'saveApi', 'setDefault', 'discover', 'startCodexLogin', 'getCodexLogin', 'cancelCodexLogin',
]);
const validArgs = args => args !== null && typeof args === 'object' && !Array.isArray(args);
const checkedCode = error => typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{2,54}$/.test(error.code)
  ? error.code : 'AI_MANAGER_REQUEST_FAILED';

export async function serveAIManager({ home, sourceHome, createAccounts, idleMs = 1000 }) {
  const locations = await managerLocations(home);
  const owned = await claimOwner(locations.daemon);
  if (!owned) return null;
  const endpoint = managerEndpoint(locations, owned.record.nonce);
  const sockets = new Set(), clients = new Set(), pending = new Set();
  let accepting = false, idle, stopping, accounts;
  let resolveDone;
  const finished = new Promise(resolve => { resolveDone = resolve; });
  const stop = () => {
    if (stopping) return stopping;
    accepting = false;
    clearTimeout(idle);
    stopping = (async () => {
      try {
        const closed = server.listening ? new Promise((resolve, reject) =>
          server.close(error => error ? reject(error) : resolve())) : Promise.resolve();
        for (const socket of sockets) socket.destroy();
        await closed;
        await Promise.allSettled([...pending]);
      } finally {
        try { await accounts?.close?.(); }
        finally {
          try { await cleanEndpoint(locations, owned.record); }
          finally {
            await owned.release();
            resolveDone();
          }
        }
      }
    })();
    return stopping;
  };
  const considerIdle = () => {
    clearTimeout(idle);
    if (accepting && !clients.size && !pending.size) {
      idle = setTimeout(() => { void stop().catch(() => {}); }, idleMs);
    }
  };

  function servePeer(socket) {
    if (!accepting || sockets.size >= 128) return socket.destroy();
    sockets.add(socket);
    let channel, attached = false, inFlight = 0;
    const timer = setTimeout(() => socket.destroy(), handshakeTimeout);
    socket.once('close', () => {
      clearTimeout(timer);
      sockets.delete(socket);
      if (clients.delete(socket)) considerIdle();
    });
    frames(socket, line => {
      if (!accepting) return socket.destroy();
      if (!channel) {
        const request = JSON.parse(line);
        if (!hexNonce.test(request?.nonce)) return socket.destroy();
        const serverNonce = randomBytes(16).toString('hex');
        socket.write(JSON.stringify({
          protocol: managerProtocol, nonce: serverNonce,
          proof: identityProof(owned.record, request.nonce, serverNonce, managerProtocol),
        }) + '\n');
        channel = secureChannel(socket, owned.record, request.nonce, serverNonce, true);
        return;
      }
      const request = channel.read(line);
      if (!Number.isSafeInteger(request?.id) || request.id <= 0 || !validArgs(request.args)) return socket.destroy();
      if (!attached) {
        if (request.method !== 'attach') return socket.destroy();
        attached = true;
        clearTimeout(timer);
        clearTimeout(idle);
        clients.add(socket);
        channel.write({ id: request.id, result: null });
        return;
      }
      if (!operations.has(request.method) || typeof accounts[request.method] !== 'function') {
        channel.write({ id: request.id, error: { code: 'AI_MANAGER_METHOD', status: 400 } });
        return;
      }
      if (inFlight >= 16) {
        channel.write({ id: request.id, error: { code: 'AI_MANAGER_BUSY', status: 503 } });
        return;
      }
      inFlight++;
      const task = Promise.resolve().then(() => accounts[request.method](request.args));
      pending.add(task);
      const reply = value => { if (!socket.destroyed) channel.write(value); };
      void task.then(
        result => reply({ id: request.id, result: result ?? null }),
        error => reply({
          id: request.id,
          error: { code: checkedCode(error), status: [400, 401, 403, 404, 409, 422, 429, 500, 502, 503].includes(error?.status) ? error.status : 503 },
        }),
      ).catch(() => socket.destroy()).finally(() => {
        inFlight--;
        pending.delete(task);
        considerIdle();
      });
    });
  }

  const server = net.createServer(servePeer);
  try {
    accounts = await createAccounts({ home: locations.home, sourceHome, env: process.env });
    if (process.platform === 'darwin') await privateDirectory(path.dirname(endpoint));
    const ready = once(server, 'listening');
    server.listen(endpoint);
    await ready;
    server.on('error', () => { void stop().catch(() => {}); });
    accepting = true;
    considerIdle();
    return { pid: owned.record.pid, generation: owned.record.nonce, stop, finished };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function main() {
  const [home, sourceHome, mode, launcherPid] = process.argv.slice(2);
  if (!home || !path.isAbsolute(home) || !sourceHome || !path.isAbsolute(sourceHome)) throw failure('AI_MANAGER_HOME');
  if (process.platform === 'win32' && mode === '--detach-windows') {
    // Detached Windows children still have a parent in taskkill /T's tree.
    // Start through a short-lived intermediary and finish adoption before serving.
    const child = spawn(process.execPath, [process.argv[1], home, sourceHome, '--await-launcher', String(process.pid)], {
      detached: true, windowsHide: true, stdio: 'ignore',
    });
    await once(child, 'spawn');
    child.unref();
    return;
  }
  if (process.platform === 'win32' && mode === '--await-launcher') {
    const parent = Number(launcherPid), deadline = Date.now() + 3000;
    if (!Number.isSafeInteger(parent) || parent < 1) throw failure('AI_MANAGER_OWNERSHIP');
    for (;;) {
      try { process.kill(parent, 0); }
      catch (error) { if (error.code === 'ESRCH') break; throw error; }
      if (Date.now() >= deadline) throw failure('AI_MANAGER_OWNERSHIP');
      await delay(40);
    }
  }
  // Load external providers only in the manager process. This static specifier
  // also declares the complete executable closure for the configuration capsule.
  const { createAccounts } = await import('./accounts.mjs');
  const instance = await serveAIManager({ home, sourceHome, createAccounts, idleMs: 1200 });
  if (!instance) return;
  const shutdown = () => { void instance.stop().catch(() => { process.exitCode = 1; }); };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await instance.finished;
  process.removeListener('SIGTERM', shutdown);
  process.removeListener('SIGINT', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch { process.exitCode = 1; }
}

export { managerEntry } from './local.mjs';
