// AI-only maintenance keeps the existing identity, launcher and application source.
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {acquireKernelLock,assertKernelOffline} from '../contracts/kernel.mjs';
import {ensureManagedDirectory} from '../contracts/local-storage.mjs';
import {ProjectLauncher,readProject,openExternal} from '../launcher/manager.mjs';
import {json,writeJSON,issue} from '../launcher/io.mjs';
import {statusPageOpener} from '../launcher/status.mjs';
import {saveSession,readSession,waitForExit} from './session.mjs';

async function controlAgent(root, runtime, action) {
  const unavailable = () => issue('AI_RUNTIME_CONFIGURATION_UNAVAILABLE',
    'This running project does not support applying AI settings. Stop this project, then retry; other projects can stay open.');
  const failed = () => issue('AI_RUNTIME_CONFIGURATION_FAILED',
    'The project AI service did not confirm the operation. Check project status and retry.', 503);
  const directory = await ensureManagedDirectory(root, 'local-secrets/runtime');
  const file = path.join(directory, 'service-token');
  const stat = await fs.lstat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat?.isFile() || stat.size > 1024) throw failed();
  const token = (await fs.readFile(file, 'utf8')).trim();
  if (!token || /[^\x21-\x7e]/.test(token)) throw failed();
  const response = await fetch(`http://127.0.0.1:${runtime.controlPort}/api/runtime/ai-config/${action}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ instanceId: runtime.instanceId, ownerPid: process.pid }),
    redirect: 'error',
    signal: AbortSignal.timeout(90000)
  }).catch(() => { throw failed(); });
  if (response.status === 404) {
    await response.body?.cancel();
    throw unavailable();
  }
  const result = await response.json().catch(() => { throw failed(); });
  if (!response.ok) {
    const code = result?.error?.code;
    if (code === 'AI_CONFIG_RELOAD_UNSUPPORTED') throw unavailable();
    if (['RUNTIME_BUSY','RUNTIME_INSTANCE_CHANGED','KERNEL_BUSY'].includes(code))
      throw issue(code, 'The project AI service is busy or the project restarted. Finish current work and try again.', response.status);
    throw failed();
  }
  if (result?.instanceId !== runtime.instanceId || result?.prepared !== (action === 'prepare')) throw failed();
}

export async function prepareAIChange(controller) {
  if (controller.configurationMode !== 'ai') return;
  if (controller.aiFinishing) throw issue('CONFIGURATION_CLOSING', 'AI configuration is finishing. Reopen it after this page closes.');
  if (controller.aiPreparing) return controller.aiPreparing;
  controller.busy = true;
  controller.aiPreparing = (async () => {
    await waitForExit(controller.session.bootstrapPids || []);
    await readSession(controller.session.directory, controller.root);
    if (controller.aiRelease) return;
    const runtime = await controller.verifiedRuntime();
    if (runtime.phase === 'stopped') {
      const release = await acquireKernelLock(controller.root, 'ai-configuration');
      try {
        // Exclude an app startup between runtime discovery and this offline write.
        await assertKernelOffline(controller.root);
        controller.aiRelease = release;
        controller.aiRuntime = null;
      } catch (error) {
        await release();
        throw error;
      }
    } else if (runtime.instanceId !== controller.aiRuntime?.instanceId || !controller.aiPrepared) {
      // Preserve the attempted destination while the result is ambiguous, so
      // closing the capsule can release a hold accepted just before a timeout.
      controller.aiRuntime = runtime;
      try {
        await controlAgent(controller.root, runtime, 'prepare');
      } catch (error) {
        if (['AI_RUNTIME_CONFIGURATION_UNAVAILABLE', 'RUNTIME_BUSY', 'RUNTIME_INSTANCE_CHANGED', 'KERNEL_BUSY'].includes(error.code))
          controller.aiRuntime = null;
        controller.aiPrepared = false;
        throw error;
      }
    }
    controller.aiPrepared = true;
    controller.aiPhase = 'editing';
  })().finally(() => {
    controller.aiPreparing = null;
    controller.busy = false;
  });
  return controller.aiPreparing;
}

export async function prepareAIFinish(controller) {
  if (controller.configurationMode !== 'ai') return { restartAfterClose: 'none' };
  if (controller.aiFinished) return controller.aiFinished;
  if (controller.aiPreparing) await controller.aiPreparing;
  controller.aiFinishing = true;
  try {
    await readSession(controller.session.directory, controller.root);
    // A setup already marked ready need not become an unfinished rename/build
    // just because AI credentials changed. Preserve all its other evidence.
    if (controller.aiPhase === 'editing') {
      const file = path.join(controller.root, '.runtime/setup-finalization.json');
      const ready = await json(file);
      if (ready?.phase === 'ready' && ready.root === controller.root && await controller.settingsSaved() && await controller.directoryReady()) {
        await writeJSON(file, { ...ready, connectionsFingerprint: await controller.connectionsFingerprint() });
      }
    }
    const result = { restartAfterClose: 'none' };
    await saveSession(controller.session);
    await writeJSON(path.join(controller.root, '.runtime/ai-configuration.json'), {
      schemaVersion: 1, id: controller.session.id, root: controller.root, phase: 'saved',
      ...result, savedAt: new Date().toISOString()
    });
    if (controller.aiRuntime) {
      const runtime = await controller.verifiedRuntime();
      if (runtime.phase !== 'stopped' && runtime.instanceId === controller.aiRuntime.instanceId)
        await controlAgent(controller.root, runtime, 'release');
      controller.aiRuntime = null;
    }
    await controller.aiRelease?.();
    controller.aiRelease = null;
    controller.aiPhase = controller.aiPhase === 'editing' ? 'saved' : 'closed';
    controller.aiFinished = result;
    return result;
  } catch (error) {
    controller.aiPrepared = false;
    controller.aiFinishing = false;
    throw error;
  }
}

// Legacy capsules saved an explicit restart intent. Respect their handback
// while every new AI-only capsule leaves the existing project state in place.
export async function resumeAIConfiguration(root,session,{launcher=new ProjectLauncher(root),open=openExternal,timeout=120000}={}) {
  if(session.configurationMode!=='ai'||!session.restartAfterClose||session.restartAfterClose==='none')return {restarted:false};
  if(session.restartAfterClose==='native'){
    const project=await readProject(root),receipt=await json(path.join(root,'.runtime/launcher.json'));
    const artifact=session.restartArtifact;
    if(!artifact||artifact!==path.basename(artifact)||!artifact.endsWith('.app')||receipt?.artifact!==artifact||receipt.projectId!==project.projectId||project.projectId!==session.projectId)throw issue('CONFIGURATION_RESTART_FAILED','The existing app launcher changed. Open this project manually after checking its launcher.');
    const file=path.join(root,artifact),stat=await fs.lstat(file);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw issue('CONFIGURATION_RESTART_FAILED','The existing project app is unavailable. Reopen the project manually.');
    await open(file);
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){
      const state=await launcher.runtime();
      if(state.phase==='ready'&&!state.busy)return {restarted:true,url:state.url};
      if(state.phase==='failed')throw issue('CONFIGURATION_RESTART_FAILED','AI settings were saved, but the project did not start. Inspect logs/project-launcher and reopen the app.');
      await delay(100);
    }
    throw issue('CONFIGURATION_RESTART_FAILED','AI settings were saved. The app is still starting; inspect its status page or reopen it.');
  }
  const onRuntime=statusPageOpener(open);
  const state=await launcher.startConfiguredProject({onRuntime});
  await onRuntime(state);
  return {restarted:true,url:state.url};
}
