import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  claimOwner, cleanEndpoint, defaultManagerHome, discardDeadOwner, failure, managerEndpoint, managerLocations,
  managerProtocol, readOwner,
} from './local.mjs';
import { authenticProof, frames, handshakeTimeout, hexNonce, identityProof, secureChannel } from './ipc.mjs';
import { prepareManagerRuntime } from './runtime.mjs';
import { managerEntry } from './server.mjs';

const callerHome = () => os.homedir();
const disconnected = () => failure('AI_MANAGER_DISCONNECTED', 'The local AI manager disconnected.');

function connect(locations, owner, signal) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(managerEndpoint(locations, owner.nonce));
    const nonce = randomBytes(16).toString('hex');
    const pending = new Map();
    let sequence = 0, channel, attached = false;
    const abort = () => socket.destroy();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => socket.destroy(), handshakeTimeout);
    const detachAbort = () => signal?.removeEventListener('abort', abort);
    const client = {
      get closed() { return socket.destroyed; },
      generation: owner.nonce,
      pid: owner.pid,
      close() { socket.destroy(); },
      call(method, args = {}) {
        if (!attached || socket.destroyed) return Promise.reject(disconnected());
        return request(method, args);
      },
    };
    function request(method, args) {
      return new Promise((yes, no) => {
        const id = ++sequence;
        const timeout = setTimeout(() => {
          pending.delete(id);
          no(failure('AI_MANAGER_REQUEST_TIMEOUT', 'The local AI manager did not complete the request.'));
        }, 25000);
        pending.set(id, { yes, no, timeout });
        try { channel.write({ id, method, args }); }
        catch (error) {
          clearTimeout(timeout);
          pending.delete(id);
          no(error);
        }
      });
    }

    socket.once('connect', () => socket.write(JSON.stringify({ nonce }) + '\n'));
    socket.once('close', () => {
      clearTimeout(timer);
      detachAbort();
      reject(signal?.aborted ? signal.reason : disconnected());
      for (const { timeout, no } of pending.values()) { clearTimeout(timeout); no(disconnected()); }
      pending.clear();
    });
    frames(socket, line => {
      if (!channel) {
        const hello = JSON.parse(line);
        if (!hexNonce.test(hello?.nonce) || !Number.isSafeInteger(hello.protocol) ||
            !authenticProof(hello.proof, identityProof(owner, nonce, hello.nonce, hello.protocol))) {
          reject(failure('AI_MANAGER_IDENTITY', 'The local AI manager endpoint could not be authenticated.'));
          socket.destroy();
          return;
        }
        if (hello.protocol !== managerProtocol) {
          reject(failure('AI_MANAGER_VERSION', 'The local AI manager protocol is incompatible. Close other Saplingagent projects and retry.'));
          socket.destroy();
          return;
        }
        channel = secureChannel(socket, owner, nonce, hello.nonce);
        void request('attach', {}).then(() => {
          attached = true;
          clearTimeout(timer);
          detachAbort();
          resolve(client);
        }).catch(error => { reject(error); socket.destroy(); });
        return;
      }
      const message = channel.read(line);
      const current = pending.get(message.id);
      if (!current) return;
      pending.delete(message.id);
      clearTimeout(current.timeout);
      if (message.error) current.no(failure(message.error.code, 'The AI manager could not complete the credential operation.', message.error.status));
      else current.yes(message.result);
    });
    if (signal?.aborted) abort();
  });
}

async function ownerAt(directory, beforeRelease) {
  const owner = await readOwner(directory);
  return !owner || await discardDeadOwner(directory, owner, beforeRelease) ? null : owner;
}

function startProcess(runtime, locations, sourceHome, env) {
  const childEnv = { ...env };
  delete childEnv.NODE_OPTIONS;
  delete childEnv.NODE_PATH;
  const handoff = process.platform === 'win32';
  const args = [runtime.script, locations.home, sourceHome];
  if (handoff) args.push('--detach-windows');
  const child = spawn(runtime.node, args, {
    cwd: runtime.root, env: childEnv, detached: true, windowsHide: true, stdio: 'ignore',
  });
  const state = { exited: false };
  child.once('error', () => { state.exited = true; });
  child.once('exit', code => {
    if (handoff && code === 0) state.handoffDeadline = Date.now() + 5000;
    else state.exited = true;
  });
  child.unref();
  return state;
}

export async function openAIManager({ home, sourceHome, env = process.env, signal } = {}) {
  const osHome = path.resolve(sourceHome || callerHome());
  const locations = await managerLocations(home || defaultManagerHome(env, process.platform, osHome));
  const deadline = Date.now() + 12000;
  const cleanup = owner => cleanEndpoint(locations, owner);
  let attempts = 0;
  let starting = null;

  async function attach() {
    const owner = await readOwner(locations.daemon);
    if (!owner) return null;
    try { return await connect(locations, owner, signal); }
    catch (error) {
      if (error.code !== 'AI_MANAGER_DISCONNECTED') throw error;
      await discardDeadOwner(locations.daemon, owner, cleanup);
      return null;
    }
  }
  try {
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      const attached = await attach();
      if (attached) return attached;
      if (!starting && !await readOwner(locations.daemon) && !await ownerAt(locations.starter)) {
        const claim = await claimOwner(locations.starter);
        if (claim) {
          starting = { claim, process: null };
          if (!await readOwner(locations.daemon)) {
            if (++attempts > 2) throw failure('AI_MANAGER_START_FAILED', 'The local AI manager did not start. Retry after checking the local runtime.');
            const runtime = await prepareManagerRuntime(locations, managerEntry);
            signal?.throwIfAborted();
            starting.process = startProcess(runtime, locations, osHome, env);
          }
        }
      }
      if (starting && (!starting.process || starting.process.exited || Date.now() >= starting.process.handoffDeadline)) {
        await starting.claim.release();
        starting = null;
      }
      await delay(65, undefined, { signal });
    }
    throw failure('AI_MANAGER_START_TIMEOUT', 'The local AI manager is still starting or shutting down. Retry shortly.');
  } finally {
    await starting?.claim.release().catch(() => {});
  }
}
