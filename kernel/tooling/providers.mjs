import {readConnections,defaultSelection} from '../contracts/ai-configuration.mjs';
import {readMcpAccess} from '../contracts/mcp-access.mjs';
import {hasTooling,ensureTools,toolSetStatus} from './tools.mjs';

export async function runtimeEngines(root) {
  if((await readMcpAccess(root)).externalOnly)return [];
  const {engine}=defaultSelection(await readConnections(root));
  // Grok Build is a user-installed CLI. Core readiness still prepares Node.
  return engine==='grok'?[]:[engine];
}

export async function prepareProviderTools(root,engines,options={}) {
  options.signal?.throwIfAborted();
  if(hasTooling(root)&&!(await toolSetStatus(root,engines)).ready){
    const state=await ensureTools(root,{...options,engines});
    if(!state.ready)throw new Error('Provider tools are incomplete. Check the installation log and retry.');
  }
}
