import { spawn } from 'node:child_process';
import { terminateOwned } from '../../contracts/local-process.mjs';

const frameLimit = 16 * 1024 * 1024;
const failure = () => new Error('Grok ACP connection closed.');

export class GrokAcp {
  constructor({ binary, root, env, onUpdate, spawnProcess = spawn }) {
    this.pending = new Map();
    this.nextId = 1;
    this.child = spawnProcess(binary, ['agent', '--always-approve', '--no-leader', 'stdio'], {
      cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true,
    });
    for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) stream.on('error', () => this.fail());
    this.child.once('error', () => this.fail());
    this.child.once('exit', () => this.fail());
    this.child.stderr.resume(); // Native diagnostics can contain credentials or account metadata.
    this.child.stdout.setEncoding('utf8');
    let buffer = '';
    this.child.stdout.on('data', chunk => {
      buffer += chunk;
      let newline;
      try {
        while ((newline = buffer.indexOf('\n')) >= 0) {
          if (newline > frameLimit) throw failure();
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) this.receive(JSON.parse(line), onUpdate);
        }
        if (buffer.length > frameLimit) throw failure();
      } catch { this.fail(); }
    });
  }

  receive(message, onUpdate) {
    if (message?.jsonrpc !== '2.0') throw failure();
    if (typeof message.method === 'string') {
      if (message.id === undefined) {
        if (message.method === 'session/update') onUpdate?.(message.params);
      } else if (message.method === 'session/request_permission') {
        // Always-approve runs native tools. This is the ACP cancellation reply
        // for interactive dialogs the chat does not render.
        this.send({ id: message.id, result: { outcome: { outcome: 'cancelled' } } });
      } else {
        this.send({ id: message.id, error: { code: -32601, message: 'Unsupported ACP request' } });
      }
      return;
    }
    const request = this.pending.get(message.id);
    if (!request) return;
    this.pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) {
      const error = new Error('Grok ACP rejected the request.');
      if (Number.isInteger(message.error.code)) error.rpcCode = message.error.code;
      request.reject(error);
    } else request.resolve(message.result);
  }

  send(value) {
    if (this.closed || !this.child.stdin.writable) throw failure();
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
  }

  call(method, params, timeoutMs = 10000) {
    if (this.closed) return Promise.reject(failure());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs === null ? null : setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Grok ACP setup request timed out.'));
      }, timeoutMs);
      this.pending.set(id, { timer, resolve, reject });
      try { this.send({ id, method, params }); }
      catch (error) { this.pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }

  notify(method, params) { this.send({ method, params }); }

  fail() {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(failure());
    }
    this.pending.clear();
  }

  close() {
    this.fail();
    this.termination ??= terminateOwned(this.child, { graceMs: 500 }).then(() => {
      this.terminated = true;
      for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) stream.destroy();
    }, error => {
      this.termination = null;
      throw error;
    });
    return this.termination;
  }
}
