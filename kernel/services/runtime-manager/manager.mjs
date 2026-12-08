import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { terminateOwned } from '../../contracts/local-process.mjs';
import { randomUUID } from 'node:crypto';
import { portKeys,selectRuntimePorts } from './ports.mjs';
import { loadProjectServices, assignProjectPorts, serviceCommand, servicePortEnv } from './services.mjs';
import {prepareProviderTools,runtimeEngines} from '../../tooling/providers.mjs';
import {buildStaticFrontend, frontendSettings} from './static-frontend.mjs';
import { readMcpAccess } from '../../contracts/mcp-access.mjs';
import { alive as capsuleAlive, storedSession } from '../../configuration/session.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const failure = (code, message, service) => Object.assign(new Error(message), { code, service });
const aiBusy = () => Object.assign(failure('RUNTIME_BUSY', 'Finish the current AI operation before changing settings or restarting.'), { status: 409 });
const alive = child => child && child.exitCode === null && child.signalCode === null && !child.spawnFailed;
const bindConflict = /\bEADDRINUSE\b|listen EACCES|Port \d+ is already in use/i;
const readinessGraceMs = 200;
const listenerPreload = new URL('./listener-ready.mjs', import.meta.url).href;
export async function availablePort(port) {
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(failure('PORT_OCCUPIED', `Port ${port} was claimed during startup. Retry the restart to select another available port.`)));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}
export class RuntimeManager {
  constructor({ root, token, definitions, frontDefinition, healthTimeout = 20000, stopTimeout = 4000, output = true }) {
    Object.assign(this, { root, token, definitions, frontDefinition, healthTimeout, stopTimeout, output });
    this.instanceId = randomUUID(); this.generation = 0; this.phase = 'starting'; this.children = new Map();
    this.readyChildren = new WeakSet();
    this.intentional = new Set(); this.error = null; this.operation = null; this.closed = false;
    this.gatewayWrites = 0; this.activeDefinitions = definitions; this.projectPorts = {};
    this.controlAbort = new AbortController();
  }
  state() {
    return { applicationRoot:path.resolve(this.root),instanceId: this.instanceId, generation: this.generation, phase: this.phase, busy: !!this.operation || !!this.maintenance, canRestart: !this.operation && !this.maintenance && !this.aiHold && !this.closed, jobId: this.jobId || null, scope: this.scope || 'all', error: this.error,
      frontendMode: this.config?.frontendMode || 'development',
      aiConfiguring: Boolean(this.aiHold),
      aiConnection: this.config?.externalMcpOnly ? 'external-mcp' : 'builtin',
      ports: this.config ? Object.fromEntries(portKeys.map(key => [key, this.config[key]])) : null,
      services: [...this.children].map(([name, child]) => {
        const definition = name === 'front' ? this.frontDefinition : this.activeDefinitions.find(x => x.name === name);
        const portKey = definition?.portKey || (name === 'front' ? 'frontPort' : null);
        const port = portKey ? this.config?.[portKey] : definition?.port;
        return { name, pid: child.pid || null, running: !!alive(child), healthCheck: definition?.healthCheck || 'http', ...(Number.isInteger(port) ? { port } : {}), ...(definition?.project ? { project: true } : {}) };
      }) };
  }
  async log(event, fields = {}) {
    try {
      const directory = path.join(this.root, 'logs/runtime-manager'); await fs.mkdir(directory, { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      if (day !== this.logDay) {
        this.logDay = day;
        for (const file of await fs.readdir(directory)) if (/^runtime-manager-\d{4}-\d{2}-\d{2}\.log$/.test(file) && (await fs.stat(path.join(directory, file))).mtimeMs < Date.now() - 30 * 86400000) await fs.unlink(path.join(directory, file));
      }
      await fs.appendFile(path.join(directory, `runtime-manager-${day}.log`), JSON.stringify({ time: new Date().toISOString(), event, ...fields }) + '\n', { mode: 0o600 });
    } catch { /* Metadata logging must not prevent lifecycle operations. */ }
  }
  endpointEnv(config) {
    const projectEnv = Object.fromEntries(Object.entries(this.projectPorts).map(([name, port]) => [servicePortEnv(name), String(port)]));
    return { SEED_ROOT: this.root, SEED_FRONT_PORT: String(config.frontPort), SEED_VITE_PORT: String(config.vitePort), SEED_RUNTIME_MANAGER_PORT: String(config.runtimeManagerPort), SEED_AGENT_PORT: String(config.agentPort), SEED_WORKSPACE_PORT: String(config.workspacePort), SEED_BUILDER_PORT: String(config.builderPort), SEED_PDF_EDITOR_PORT: String(config.pdfEditorPort), SEED_OPENCODE_PORT: String(config.openCodePort), SEED_SERVICE_PORTS: JSON.stringify(this.projectPorts), ...projectEnv };
  }
  launch(definition, config) {
    if (this.closed) throw failure('MANAGER_STOPPED', 'Runtime manager is stopping.');
    const spec = definition.launchSpec;
    const env = { ...process.env, ...this.endpointEnv(config), ...(spec?.env || definition.env), ...(definition.project && definition.port ? { PORT: String(definition.port), SEED_SERVICE_PORT: String(definition.port) } : {}) };
    const ownsListener = !definition.project && !!definition.port;
    const argv = spec?.args || [path.join(this.root, definition.file), ...(definition.args || [])];
    const args = ownsListener ? ['--import', listenerPreload, ...argv] : argv;
    const stdio = ownsListener ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'];
    if (ownsListener) env.SAPLING_EXPECTED_LISTENER_PORT = String(definition.port);
    const child = spawn(spec?.command || process.execPath, args, { cwd: spec?.cwd || this.root, env, detached: process.platform !== 'win32', stdio });
    this.children.set(definition.name, child);
    if (ownsListener) {
      child.listenerPort = definition.port;
      child.on('message', message => {
        if (message?.port !== child.listenerPort) return;
        if (message.type === 'sapling-listener-ready') child.listenerBound = true;
        else if (message.type === 'sapling-listener-conflict') child.listenerConflict = true;
        else return;
        if (child.connected) child.disconnect();
      });
    }
    child.outputClosed = new Promise(resolve => child.once('close', resolve));
    for (const [source, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      let tail = '';
      source.on('data', chunk => {
        if (!child.bindConflict) {
          const text = tail + chunk;
          child.bindConflict = bindConflict.test(text);
          tail = text.slice(-96);
        }
        if (this.output) output.write(`[${definition.name}] ${chunk}`);
      });
    }
    const failed = () => {
      if (this.closed || this.intentional.has(child)) return;
      this.error = { code: 'SERVICE_EXITED', message: `${definition.name} stopped. Check its local terminal diagnostics and retry.`, service: definition.name };
      this.phase = 'failed'; void this.log('service_exited', { service: definition.name });
    };
    child.once('error', () => { child.spawnFailed = true; failed(); }); child.once('exit', failed);
    return child;
  }
  upstreamReady(name) {
    const child = this.children.get(name);
    return !!alive(child) && this.readyChildren.has(child);
  }
  async requireLiveChild(name, message = `${name} could not start. Check its local terminal diagnostics.`) {
    const child = this.children.get(name);
    if (child?.listenerConflict) throw failure('PORT_OCCUPIED', message, name);
    if (alive(child)) return child;
    // 'exit' can arrive before the bind error on a child pipe. Drain briefly,
    // with a bound for wrappers whose descendants inherit the output pipes.
    if (child?.outputClosed && !child.bindConflict) await Promise.race([child.outputClosed, delay(100)]);
    throw failure(child?.listenerConflict || child?.bindConflict ? 'PORT_OCCUPIED' : 'SERVICE_EXITED', message, name);
  }
  async confirmReadiness(name) {
    if (this.upstreamReady(name)) return;
    // Custom command registration can dispatch to a separate server process
    // or a different runtime. Keep its existing readiness contract.
    if (!this.children.get(name)?.listenerBound) await delay(readinessGraceMs);
    this.readyChildren.add(await this.requireLiveChild(name));
  }
  async json(port, route, method = 'GET', timeout = 1500) {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.any([AbortSignal.timeout(timeout), this.controlAbort.signal]) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(failure(data.error?.code || 'SERVICE_ERROR', data.error?.code === 'RUNTIME_BUSY' ? 'A task or file operation is still running. Wait or stop it before restarting.' : 'A service could not prepare for restart. Check its local diagnostics.'), { status: response.status });
    return data;
  }
  async waitHealth(definition, timeout) {
    if (definition.project && definition.healthCheck === 'process') {
      await delay(100);
      await this.requireLiveChild(definition.name);
      return;
    }
    const end = Date.now() + timeout;
    while (!this.closed && Date.now() < end) {
      const child = await this.requireLiveChild(definition.name);
      if (child.listenerPort && !child.listenerBound) { await delay(25); continue; }
      let ready = false;
      try {
        if (definition.project) {
          if (definition.healthCheck === 'tcp') {
            ready = await new Promise(resolve => {
              const socket = net.connect({ host: '127.0.0.1', port: definition.port });
              const finish = ready => { socket.destroy(); resolve(ready); };
              socket.setTimeout(500, () => finish(false)); socket.once('error', () => finish(false)); socket.once('connect', () => finish(true));
            });
          } else {
            const response = await fetch(`http://127.0.0.1:${definition.port}${definition.healthPath}`, { signal: AbortSignal.any([AbortSignal.timeout(1000), this.controlAbort.signal]) });
            if (response.ok && (response.headers.get('content-type') || '').includes('json')) ready = (await response.json())?.ready !== false;
            else { ready = response.ok; await response.body?.cancel(); }
          }
        } else {
          const data = await this.json(definition.port, '/health');
          ready = data?.ready === true;
        }
      } catch {}
      if (ready) { await this.confirmReadiness(definition.name); return; }
      await delay(definition.project ? 100 : 150);
    }
    throw failure('SERVICE_NOT_READY', `${definition.name} did not become ready. Check installation and its local diagnostics.`, definition.name);
  }
  async stopChild(name) {
    const child = this.children.get(name); if (!child) return;
    this.intentional.add(child);
    try { await terminateOwned(child, { graceMs: this.stopTimeout }); }
    catch { throw failure('SERVICE_STOP_FAILED', `${name} did not stop. Check local diagnostics and retry Restart app.`, name); }
    this.children.delete(name);
  }
  async stopOwnedServices({includeFront = false} = {}) {
    const names = [...this.children.keys()].reverse().filter(name => name !== 'front');
    if (includeFront && this.children.has('front')) names.push('front');
    const pending = [];
    for (const name of names) {
      try { await this.stopChild(name); }
      catch { pending.push(name); }
    }
    if (pending.length) throw failure('SERVICE_STOP_FAILED', `Could not confirm shutdown of: ${pending.join(', ')}. Retry Stop app.`, pending.join(', '));
  }
  async stopBackends() { await this.stopOwnedServices(); }
  async loadConfig() {
    let config;
    try { config = JSON.parse(await fs.readFile(path.join(this.root, 'config/runtime.json'), 'utf8')); }
    catch { throw failure('INVALID_CONFIG', 'Runtime configuration could not be read. Repair config/runtime.json and retry.'); }
    const ports = ['frontPort','agentPort','workspacePort','builderPort','pdfEditorPort','runtimeManagerPort','vitePort','openCodePort'];
    config.vitePort ??= 5174; config.pdfEditorPort ??= 4313; config.runtimeManagerPort ??= 4314; config.openCodePort ??= 4315;
    if (ports.some(key => !Number.isInteger(config[key]) || config[key] < 1024 || config[key] > 65535) || new Set(ports.map(key => config[key])).size !== ports.length) throw failure('INVALID_CONFIG', 'Service ports must be distinct integers from 1024 to 65535.');
    this.nextSourcePorts = Object.fromEntries(ports.map(key => [key, config[key]]));
    const overrides = Object.fromEntries(Object.entries(this.portOverrides || {}).filter(([key]) => ['frontPort', 'runtimeManagerPort'].includes(key) || !this.sourcePorts || config[key] === this.sourcePorts[key]));
    this.sourcePorts ??= Object.fromEntries(ports.map(key => [key, config[key]]));
    const mcp = await readMcpAccess(this.root);
    const effective = { ...config, ...frontendSettings(config), ...overrides, externalMcpOnly: mcp.enabled && mcp.externalOnly };
    // Effective preferences may collide with a previously allocated public port.
    // Resolve these after owned shutdown, while retaining the live listeners.
    return effective;
  }
  async servicePlan(config) {
    const plan = await loadProjectServices(this.root, this.definitions);
    const old = new Map(this.activeDefinitions.filter(x => x.project).map(x => [x.name, x]));
    const ownedPorts = new Set(this.activeDefinitions.filter(x => alive(this.children.get(x.name))).map(x => x.port));
    await assignProjectPorts(plan, config, old, ownedPorts);
    for (const definition of plan) {
      if (!definition.project) definition.port = config[definition.portKey];
      else definition.launchSpec = await serviceCommand(this.root, definition, definition.port);
    }
    return plan;
  }
  activatePlan(plan) {
    this.projectPorts = Object.fromEntries(plan.filter(x => x.project && x.port).map(x => [x.name, x.port]));
  }
  async startBackends(config, plan) {
    this.activeDefinitions = [];
    for (const definition of plan) {
      this.activeDefinitions.push(definition);
      if (definition.port) await availablePort(definition.port);
      this.phase = 'starting'; this.launch(definition, config);
      // The Agent's HTTP service can serve project requests while its model is offline.
      await this.waitHealth(definition, definition.timeoutMs || this.healthTimeout);
    }
    for (const definition of this.activeDefinitions) await this.requireLiveChild(definition.name);
    if (this.closed) throw failure('MANAGER_STOPPED', 'Runtime manager is stopping.');
    this.config = config;
  }
  startOperation(work) {
    if (this.operation) return this.jobId;
    this.jobId = randomUUID(); this.error = null;
    // Defer execution until the job/lock are visible to all HTTP requests.
    this.operation = Promise.resolve().then(work).catch(error => {
      if (this.closed) return;
      this.phase = 'failed'; this.error = { code: error.code || 'RESTART_FAILED', message: error.code ? error.message : 'Services could not restart. Check local diagnostics.', ...(error.service ? { service: error.service } : {}) };
      return this.log('restart_failed', { code: this.error.code, service: error.service, jobId: this.jobId });
    }).finally(() => { this.operation = null; });
    return this.jobId;
  }
  async start() {
    const config = await this.loadConfig(); this.config = config;
    this.scope = 'all';
    this.startOperation(() => this.startServices(config, 'all', 'startup_port_retry'));
  }
  async startServices(config, scope, retryEvent = 'restart_port_retry') {
    await prepareProviderTools(this.root,await runtimeEngines(this.root),{signal:this.controlAbort.signal});
    // Both startup and restart use the same allocation and bounded race recovery.
    // Call only after the backends have stopped; never probe our own listeners
    // as if they belonged to a competing project.
    const previousConfig = this.config;
    const frontKey = this.frontDefinition?.portKey || 'frontPort';
    const isStatic = config.frontendMode === 'static';
    const frontReady = isStatic
      ? !this.staticBuildRequired && this.staticSite && this.staticSite.base === config.frontendBase && this.staticSite.dist === config.frontendDist
      : this.upstreamReady('front');
    let restartFront = scope === 'all' || !frontReady || config[frontKey] !== previousConfig[frontKey];
    if (restartFront) await this.stopChild('front');
    const previousProjectPorts = this.projectPorts;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (this.closed) throw failure('MANAGER_STOPPED', 'Runtime manager is stopping.');
      const fixed = { frontPort: config.frontPort, runtimeManagerPort: config.runtimeManagerPort };
      if (!restartFront && this.frontDefinition && !isStatic) {
        const key = this.frontDefinition.portKey || 'frontPort';
        fixed[key] = previousConfig[key];
      }
      const ports = await selectRuntimePorts(config, { fixed });
      const current = { ...config, ...ports };
      const plan = await this.servicePlan(current);
      const projectPorts = Object.fromEntries(plan.filter(x => x.project && x.port).map(x => [x.name, x.port]));
      const changed = portKeys.some(key => current[key] !== previousConfig[key]) ||
        Object.keys({ ...previousProjectPorts, ...projectPorts }).some(key => previousProjectPorts[key] !== projectPorts[key]);
      if (!restartFront && changed) {
        // Vite/custom frontends capture backend endpoints in their startup env.
        // Refresh them in this job if any mapping changed, keeping the gateway.
        await this.stopChild('front'); restartFront = true; this.scope = 'all';
        await this.log('restart_scope_expanded', { reason: 'ports_changed', jobId: this.jobId });
      }
      if (restartFront) this.scope = 'all';
      this.config = current; this.activatePlan(plan); this.error = null;
      try {
        if (restartFront && retryEvent === 'startup_port_retry') await this.startFrontend(current);
        await this.startBackends(current, plan);
        if (restartFront && retryEvent !== 'startup_port_retry') await this.startFrontend(current);
        await this.ready(); return;
      } catch (error) {
        if (error.code !== 'PORT_OCCUPIED') throw error;
        // A listener can win the gap between probing and child binding. Release
        // only this manager's partial attempt, then rebuild all endpoint env/argv.
        await this.stopBackends();
        await this.stopChild('front'); restartFront = true; this.scope = 'all';
        if (attempt === 7) throw error;
        config = current;
        await this.log(retryEvent, { attempt: attempt + 1, ports, jobId: this.jobId });
      }
    }
  }
  async startFrontend(config) {
    if (config.frontendMode === 'static') {
      this.staticBuildRequired = true;
      const next = await buildStaticFrontend(this.root, config, {
        signal: this.controlAbort.signal,
        endpointEnv: this.endpointEnv(config),
        onOutput: chunk => { if (this.output) process.stdout.write(chunk); }
      });
      const previous = this.staticSite;
      this.staticSite = next;
      this.staticBuildRequired = false;
      await previous?.retire();
      return;
    }
    if (!this.frontDefinition) return;
    const port = config[this.frontDefinition.portKey || 'frontPort'];
    await availablePort(port);
    const definition = { ...this.frontDefinition, port, args: typeof this.frontDefinition.args === 'function' ? this.frontDefinition.args(config) : this.frontDefinition.args };
    this.launch(definition, config);
    const end = Date.now() + this.healthTimeout;
    while (!this.closed && Date.now() < end) {
      const child = await this.requireLiveChild('front', 'Frontend could not start. Check its local diagnostics.');
      if (!child.listenerBound) { await delay(25); continue; }
      let ready = false;
      try {
        const response = await fetch(`http://127.0.0.1:${port}/`, {headers: {Authorization: `Bearer ${this.token}`}, signal: AbortSignal.timeout(1000)});
        await response.body?.cancel();
        ready = response.ok;
      } catch {}
      if (ready) {
        await this.confirmReadiness('front');
        const previous = this.staticSite;
        this.staticSite = null;
        await previous?.retire();
        return;
      }
      await delay(100);
    }
    throw failure('SERVICE_NOT_READY', 'Frontend did not become ready. Repair dependencies and retry.', 'front');
  }
  async ready() {
    for (const name of this.children.keys()) await this.requireLiveChild(name);
    if (this.closed) throw failure('MANAGER_STOPPED', 'Runtime manager is stopping.');
    this.phase = 'ready'; this.error = null; this.generation++;
    this.sourcePorts = this.nextSourcePorts;
    this.portOverrides = Object.fromEntries(portKeys.map(key => [key, this.config[key]]));
    const file = path.join(this.root, '.runtime/runtime-address.json');
    try {
      const record = JSON.parse(await fs.readFile(file, 'utf8'));
      if (record.instanceId === this.instanceId) {
        const temporary = `${file}.${this.instanceId}.tmp`;
        await fs.writeFile(temporary, JSON.stringify({ ...record, ports: this.portOverrides }) + '\n', { mode: 0o600 }); await fs.rename(temporary, file);
      }
    } catch (error) { if (error.code !== 'ENOENT') await this.log('discovery_update_failed', { code: error.code || 'INVALID_DISCOVERY' }); }
    await this.log('ready', { generation: this.generation, jobId: this.jobId, scope: this.scope });
  }
  async prepareLegacy(definition) {
    if (definition.name !== 'agent') return;
    const data = await this.json(definition.port, '/api/sessions');
    if (!Array.isArray(data.sessions)) throw failure('LEGACY_STATUS_UNAVAILABLE', 'Legacy Agent session status could not be verified. Stop with the launcher.');
    for (const session of data.sessions) {
      const saved = await this.json(definition.port, `/api/sessions/${encodeURIComponent(session.id)}`);
      if (saved.session?.running) throw failure('RUNTIME_BUSY', 'An AI task is still running. Wait or stop it before restarting.');
    }
  }
  restart({ scope = 'all' } = {}) {
    if (this.closed) throw failure('MANAGER_STOPPED', 'Runtime manager is stopping.');
    if (this.maintenance) throw failure('KERNEL_BUSY', 'Kernel maintenance is active.');
    if (this.aiHold) throw aiBusy();
    if (this.operation) return this.jobId;
    this.scope = scope;
    return this.startOperation(async () => {
      const previousPhase = this.phase;
      this.phase = 'preparing';
      const prepared = [];
      let config;
      try {
        if (this.gatewayWrites) throw failure('RUNTIME_BUSY', 'A browser operation is still running. Wait before restarting.');
        // Gate Agent first so new AI/proxy/Git work cannot race the downstream gates.
        const gates = [...this.activeDefinitions.filter(x => x.name === 'agent'), ...this.activeDefinitions.filter(x => x.name !== 'agent').reverse()];
        for (const definition of gates) {
          if (!alive(this.children.get(definition.name))) continue;
          if (definition.project && (!definition.drain || !definition.port)) continue;
          prepared.push(definition);
          try { await this.json(definition.port, '/internal/runtime/prepare', 'POST'); }
          catch (error) { if (error.status === 404) { prepared.pop(); await this.prepareLegacy(definition); } else { error.service = definition.name; throw error; } }
        }
        config = await this.loadConfig();
        // Validate registrations/commands before stopping working services.
        // Rebuild their allocated ports and argv after shutdown on every attempt.
        await this.servicePlan(config);
      } catch (error) {
        let released = true;
        for (const definition of prepared.reverse()) try { await this.json(definition.port, '/internal/runtime/release', 'POST'); } catch { released = false; }
        if (error.code === 'RUNTIME_BUSY' && released && previousPhase === 'ready') {
          this.phase = 'ready'; this.error = { code: error.code, message: error.message }; return;
        }
        throw error;
      }
      this.phase = 'stopping'; await this.log('restart', { jobId: this.jobId, scope });
      if (scope === 'all') await this.stopChild('front');
      await this.stopBackends();
      await this.startServices(config, scope);
    });
  }
  async prepareAgentForConfiguration(ownerPid) {
    if (this.aiHold?.ownerPid === ownerPid) return this.aiHold.pending;
    if (this.closed || this.phase !== 'ready' || this.operation || this.maintenance || this.gatewayWrites || this.aiHold) throw aiBusy();
    const agent = this.activeDefinitions.find(definition => definition.name === 'agent');
    if (!agent) throw failure('AI_CONFIG_RELOAD_FAILED', 'The project has no managed Agent to reload.');
    const hold = { ownerPid, agent };
    this.aiHold = hold;
    hold.pending = (async () => {
      let drainRequested = false;
      try {
        const session = await storedSession(this.root);
        if (session?.configurationMode !== 'ai' || session.pid !== ownerPid || !capsuleAlive(ownerPid))
          throw Object.assign(failure('CONFIGURATION_OWNERSHIP', 'The AI configuration session no longer owns this project.'), { status: 409 });
        if (alive(this.children.get('agent'))) {
          drainRequested = true;
          await this.json(agent.port, '/internal/runtime/prepare', 'POST');
          await this.stopChild('agent');
        }
        hold.watch = setInterval(() => {
          let running;
          try { running = capsuleAlive(ownerPid); } catch { return; }
          if (running || hold.releasing) return;
          clearInterval(hold.watch);
          void this.releaseAgentForConfiguration(ownerPid).catch(error => {
            if (this.aiHold === hold) this.aiHold = null;
            void this.log('ai_config_recovery_failed', { code: error.code || 'AI_CONFIG_RELOAD_FAILED' });
          });
        }, 500);
        hold.watch.unref();
      } catch (error) {
        if (drainRequested && error.code !== 'RUNTIME_BUSY' && error.status !== 404 && alive(this.children.get('agent')))
          await this.json(agent.port, '/internal/runtime/release', 'POST').catch(() => {});
        if (this.aiHold === hold) this.aiHold = null;
        if (error.status === 404) throw Object.assign(failure('AI_CONFIG_RELOAD_UNSUPPORTED', 'Stop this project before editing its AI settings.'), { status: 409 });
        throw error;
      }
    })();
    return hold.pending;
  }
  async releaseAgentForConfiguration(ownerPid) {
    const hold = this.aiHold;
    if (!hold) return;
    if (hold.ownerPid !== ownerPid) throw aiBusy();
    await hold.pending;
    if (this.aiHold !== hold) return;
    hold.releasing ||= (async () => {
      try {
        const mcp = await readMcpAccess(this.root);
        this.config.externalMcpOnly = mcp.enabled && mcp.externalOnly;
        await this.stopChild('agent');
        await availablePort(hold.agent.port);
        this.launch(hold.agent, this.config);
        await this.waitHealth(hold.agent, hold.agent.timeoutMs || this.healthTimeout);
        clearInterval(hold.watch);
        this.aiHold = null;
        if (this.error?.code === 'AI_CONFIG_RELOAD_FAILED') this.error = null;
        await this.log('ai_config_reloaded');
      } catch (error) {
        await this.stopChild('agent').catch(() => {});
        if (this.phase === 'failed' && this.error?.service === 'agent') this.phase = 'ready';
        this.error = { code: 'AI_CONFIG_RELOAD_FAILED', message: 'AI settings were saved. The Agent could not resume. Check local diagnostics and retry.', service: 'agent' };
        await this.log('ai_config_reload_failed', { code: error.code || 'AI_CONFIG_RELOAD_FAILED' });
        throw failure(this.error.code, this.error.message, this.error.service);
      }
    })().finally(() => { hold.releasing = null; });
    return hold.releasing;
  }
  async prepareMaintenance() {
    if (this.aiHold) throw aiBusy();
    if (this.closed || this.operation || this.maintenance || this.gatewayWrites) throw Object.assign(failure('KERNEL_BUSY', 'Wait for active work before kernel maintenance.'), {status:409});
    this.maintenance = true;
    const previous = this.phase, prepared = [];
    const undo = async () => {
      let released = true;
      for (const definition of prepared.reverse()) try { await this.json(definition.port, '/internal/runtime/release', 'POST'); } catch { released = false; }
      this.maintenance = false; this.phase = released ? previous : 'failed';
      if (!released) this.error = {code:'DRAIN_RELEASE_FAILED',message:'A service gate could not be released. Restart from runtime recovery.'};
    };
    try {
      this.phase = 'preparing';
      const gates = [...this.activeDefinitions.filter(x => x.name === 'agent'), ...this.activeDefinitions.filter(x => x.name !== 'agent').reverse()];
      for (const definition of gates) {
        if (!alive(this.children.get(definition.name))) continue;
        if (definition.project && (!definition.drain || !definition.port)) continue;
        prepared.push(definition);
        try { await this.json(definition.port, '/internal/runtime/prepare', 'POST'); }
        catch(error) { if(error.status === 404) { prepared.pop(); await this.prepareLegacy(definition); } else throw error; }
      }
      return undo;
    } catch(error) { await undo(); error.status ||= 409; throw error; }
  }
  async close() {
    if (this.closing) return this.closing;
    this.closed = true; this.phase = 'stopping'; this.controlAbort.abort();
    this.closing = (async () => {
      await this.operation;
      const hold = this.aiHold;
      await hold?.pending.catch(() => {});
      clearInterval(hold?.watch);
      await hold?.releasing?.catch(() => {});
      this.aiHold = null;
      await this.stopOwnedServices({includeFront:true});
      await this.staticSite?.retire(); this.staticSite = null;
      this.phase = 'stopped'; this.error = null;
      await this.log('stop');
    })().catch(error => {
      // Keep failed shutdown observable and retryable; never claim a live child stopped.
      this.phase = 'failed'; this.error = { code: 'SERVICE_STOP_FAILED', message: 'An owned service could not stop. Retry Stop app or inspect local logs.', services: [...this.children.keys()] };
      this.closing = null;
      throw error;
    });
    return this.closing;
  }
}
