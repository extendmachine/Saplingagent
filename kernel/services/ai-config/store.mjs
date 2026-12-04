import {publishConfigurationFiles,connectionsFile,ledgerFile,codexAuthFile,grokAuthFile} from '../../contracts/configuration-transaction.mjs';
import {withConfigurationWrite} from '../../contracts/configuration-write.mjs';
import {ensureManagedDirectory} from '../../contracts/local-storage.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { credentialPath, withAIConnections, readConnections, readCredential, codexCredentialStatus } from '../../contracts/ai-configuration.mjs';
import { grokAccountId, grokAccountScope, grokAppAvailable, requireGrokApp } from '../../contracts/grok-auth.mjs';
import {codexFileSourceAvailable} from '../../contracts/credential-sources.mjs';
export const failure = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const text = (value, field, max = 240) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw failure('INVALID_CONFIG', `Enter a valid ${field}.`);
  return value.trim();
};
export function validateProfile(input, previous) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('INVALID_CONFIG', 'Enter a configuration scheme.');
  const engine = input.engine, kind = input.kind || 'api';
  if (!['codex','opencode','claude'].includes(engine) || !['api','chatgpt','subscription'].includes(kind)) throw failure('INVALID_CONFIG','Select a supported engine and authentication method.');
  const id = input.id || (kind === 'chatgpt' ? 'codex-account' : randomUUID());
  if (!/^[a-z0-9-]{1,80}$/.test(id) || (id === 'codex-account' && kind !== 'chatgpt') || id === grokAccountId) throw failure('INVALID_CONFIG', 'Invalid scheme ID.');
  if (kind === 'chatgpt') {
    if (engine !== 'codex') throw failure('INVALID_CONFIG', 'ChatGPT account login uses Codex.');
    return { id, label: text(input.label || 'ChatGPT account', 'scheme name',80), engine, kind };
  }
  if (kind === 'subscription') {
    if (engine !== 'claude') throw failure('INVALID_CONFIG', 'Subscription tokens use Claude Agent.');
    if (['noAuth','baseUrl','protocol','contextWindow','maxOutput'].some(field => Object.hasOwn(input,field))) throw failure('INVALID_CONFIG', 'Subscription schemes do not accept API endpoint, protocol, no-auth or token-limit settings.');
    if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length > 8192 || /[\x00-\x1f\x7f]/.test(input.apiKey) || /\s/.test(input.apiKey.trim()))) throw failure('INVALID_CONFIG', 'Subscription token contains invalid characters.');
    if (!input.apiKey?.trim() && (previous?.kind !== 'subscription' || previous.engine !== 'claude')) throw failure('KEY_REQUIRED', 'Paste the token printed by claude setup-token.');
    return { id, label: text(input.label || 'Claude subscription', 'scheme name',80), engine, kind, model: text(input.model,'model ID') };
  }
  const protocol = input.protocol;
  if (!['chat','responses','anthropic'].includes(protocol) || (engine === 'codex' && protocol !== 'responses') || (engine === 'claude' && protocol !== 'anthropic')) throw failure('INVALID_CONFIG', 'Codex requires Responses API; Claude Agent requires Anthropic Messages; OpenCode supports all three protocols.');
  let url;
  try { url = new URL(text(input.baseUrl,'API Base URL',2000)); } catch { throw failure('INVALID_CONFIG','Enter a complete http:// or https:// API Base URL.'); }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.hash || [...url.searchParams.keys()].some(key => /^(api[_-]?key|key|token|access_token)$/i.test(key))) throw failure('INVALID_CONFIG','Use an HTTP(S) API Base URL without embedded credentials or fragments.');
  if (/\/(chat\/completions|responses|messages|models)\/?$/.test(url.pathname)) throw failure('INVALID_CONFIG','Enter the API Base URL, without /responses, /chat/completions, /messages or /models.');
  const noAuth = input.noAuth === true;
  if (input.apiKey !== undefined && typeof input.apiKey !== 'string') throw failure('INVALID_CONFIG', 'API key must be text.');
  if (typeof input.apiKey === 'string' && (input.apiKey.length > 8192 || /[\r\n\x00]/.test(input.apiKey))) throw failure('INVALID_CONFIG', 'API key contains invalid characters.');
  if (!noAuth && !input.apiKey?.trim() && (!previous || previous.noAuth || previous.kind !== 'api')) throw failure('KEY_REQUIRED','Enter an API key, or select an endpoint that requires no authentication.');
  if (!noAuth && !input.apiKey?.trim() && new URL(previous.baseUrl).origin!==url.origin) throw failure('KEY_ORIGIN_CHANGED','Enter a new API key for the changed provider address.');
  const contextWindow = input.contextWindow === undefined ? 128000 : Number(input.contextWindow);
  const maxOutput = input.maxOutput === undefined ? 16384 : Number(input.maxOutput);
  if (!Number.isInteger(contextWindow) || contextWindow < 4096 || contextWindow > 4000000 || !Number.isInteger(maxOutput) || maxOutput < 1 || maxOutput > contextWindow) throw failure('INVALID_CONFIG','Enter valid context and output token limits (output must not exceed context).');
  return { id, label: text(input.label,'scheme name',80), engine, kind, protocol, baseUrl: url.href.replace(/\/$/,''), model: text(input.model,'model ID'), noAuth, contextWindow, maxOutput };
}
export async function privateDirectory(folder) {
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(folder)).isDirectory() || (await fs.lstat(folder)).isSymbolicLink()) throw failure('CONFIG_STORAGE_ERROR','Configuration folder must be a normal directory.',500);
  await fs.chmod(folder,0o700);
}
export class ConfigurationStore {
  constructor(root,sourceOptions) { this.root = root; this.sourceOptions=sourceOptions; }
  async state() {
    return withAIConnections(this.root,async (data, secret, accountStatus, grokStatus) => {
      const publicFields=['id','label','engine','kind','protocol','baseUrl','model','noAuth','contextWindow','maxOutput','credentialSource'];
      const profiles=await Promise.all(data.profiles.map(async profile => {
        const metadata=Object.fromEntries(publicFields.filter(key=>profile[key]!==undefined).map(key=>[key,profile[key]]));
        const needsKey=profile.kind==='subscription'||(profile.kind==='api'&&!profile.noAuth);
        return {...metadata,hasKey:needsKey && await secret(profile).then(()=>true,()=>false)};
      }));
      const grokAvailable=await grokAppAvailable(this.root);
      return {revision:data.revision, activeId:data.activeId, profiles, codex:await accountStatus(),
        grok:{...await grokStatus(),available:grokAvailable},
        credentialSources:{codex:await codexFileSourceAvailable(this.root),grok:grokAvailable,claude:true}};
    },undefined,this.sourceOptions);
  }
  async write(work, revision) {
    for (const folder of ['local-secrets','local-secrets/ai-config','local-secrets/api-keys','local-secrets/notes']) await ensureManagedDirectory(this.root,folder);
    return withConfigurationWrite(this.root,async()=>{
    try {
      const data = await readConnections(this.root);
      if (revision !== undefined && revision !== data.revision) throw failure('CONFIG_CHANGED','Configuration changed. Reload it before saving.',409);
      const ledgerPath=path.join(this.root,'local-secrets',ledgerFile);
      let ledger = { schema_version:1, project:{ name:'Saplingagent',root:this.root },credentials:[] };
      try { ledger = JSON.parse(await fs.readFile(ledgerPath,'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw failure('CONFIG_STORAGE_ERROR','Credential ledger cannot be read; preserve and repair it.',500); }
      if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || (ledger.credentials !== undefined && !Array.isArray(ledger.credentials))) throw failure('CONFIG_STORAGE_ERROR','Credential ledger has an invalid structure.',500);
      ledger.credentials ||= [];
      const changes=new Map();
      await work(data,ledger,changes);
      data.revision++;
      const credentialSources={};
      const profiles=data.profiles.map(({credentialSource,...profile})=>{
        if (credentialSource) credentialSources[profile.id]=credentialSource;
        return profile;
      });
      changes.set(ledgerFile,ledger);
      // Keep the original profile records readable by a restored older kernel.
      changes.set(connectionsFile,{...data,profiles,...(Object.keys(credentialSources).length?{credentialSources}:{})});
      await publishConfigurationFiles(this.root,changes);
      return this.state();
    } catch (error) { if (error.code && error.status) throw error; throw failure('CONFIG_STORAGE_ERROR','Unable to save configuration. Check the project folder and reload the page to inspect its state.',500); }
    });
  }
  async save(input) {
    return this.write((data,ledger,changes)=>this.saveProfile(data,ledger,changes,input),input.revision);
  }
  async saveProfile(data,ledger,changes,input) {
      const previous = data.profiles.find(p=>p.id===input.id);
      if (input.id && !previous && input.id !== 'codex-account') throw failure('NOT_FOUND','Saved scheme no longer exists.',404);
      const profile = validateProfile(input,previous);
      if (profile.kind==='api' && !profile.noAuth && !input.apiKey?.trim() && previous?.credentialSource)
        profile.credentialSource=previous.credentialSource;
      if (profile.kind === 'chatgpt' && !changes.has(codexAuthFile) && !(await codexCredentialStatus(this.root)).chatgpt) throw failure('LOGIN_REQUIRED','Sign in with your ChatGPT account first. API-key credentials are a separate method.');
      if (profile.kind === 'subscription') {
        // A blank edit may retain only a valid credential of the same kind.
        if (input.apiKey?.trim()) {
          changes.set('api-keys/'+path.basename(credentialPath(this.root,profile.id)),{oauthToken:input.apiKey.trim()});
        } else await readCredential(this.root,previous).catch(()=>{throw failure('KEY_REQUIRED','The saved subscription token is unavailable. Paste the token printed by claude setup-token.');});
        const entry = { id:`ai-${profile.id}`,category:'oauth-token',service:'agent-runtime/Claude Agent',environment:'local',purpose:`${profile.label} (claude setup-token, personal local use)`,credential_file:`../api-keys/ai-${profile.id}.json`,official_reference:'kernel/services/ai-config/REFERENCES.md',status:'configured',updated_at:new Date().toISOString() };
        const index=ledger.credentials.findIndex(e=>e.id===entry.id);if(index<0)ledger.credentials.push(entry);else ledger.credentials[index]={...ledger.credentials[index],...entry};
      } else if (profile.kind === 'api') {
        const file = credentialPath(this.root,profile.id);
        if (!profile.noAuth && input.apiKey?.trim()) changes.set('api-keys/'+path.basename(file),{apiKey:input.apiKey.trim()});
        else if (!profile.noAuth) await readCredential(this.root,previous);
        const entry = { id:`ai-${profile.id}`, category:'api-key',service:profile.engine === 'codex' ? 'agent-runtime/Codex' : profile.engine === 'claude' ? 'agent-runtime/Claude Agent' : 'agent-runtime/OpenCode',environment:'local',purpose:profile.label,credential_file:profile.credentialSource?'../ai-config/connections.json':`../api-keys/ai-${profile.id}.json`,official_reference:'kernel/services/ai-config/REFERENCES.md',status:profile.noAuth ? 'disabled' : 'configured',updated_at:new Date().toISOString() };
        const index=ledger.credentials.findIndex(e=>e.id===entry.id);if(index<0)ledger.credentials.push(entry);else ledger.credentials[index]={...ledger.credentials[index],...entry};
        // Turning off authentication retains the old private key as a disabled
        // reference rather than deleting credentials during scheme editing.
      } else {
        const entry={id:'codex-account',category:'account-login',service:'agent-runtime/Codex',environment:'local',purpose:'Project-local ChatGPT account login',credential_file:'../codex/auth.json',official_reference:'kernel/services/ai-config/REFERENCES.md',status:'configured',updated_at:new Date().toISOString()};
        const index=ledger.credentials.findIndex(e=>e.id===entry.id);if(index<0)ledger.credentials.push(entry);else ledger.credentials[index]={...ledger.credentials[index],...entry};
      }
      const index=data.profiles.findIndex(p=>p.id===profile.id);if(index<0)data.profiles.push(profile);else data.profiles[index]=profile;
      if(input.activate !== false)data.activeId=profile.id;
  }
  async bindCredentialSource(input,source,metadata) {
    return this.write(async (data,ledger) => {
      const engine=input.engine;
      const id=engine==='codex'?'codex-account':engine==='grok'?grokAccountId:input.profile?.id;
      const previous=data.profiles.find(profile=>profile.id===id);
      if (input.profile?.id && (!previous || previous.engine!==engine || previous.kind!=='api'))
        throw failure('INVALID_CONFIG','Select an existing API profile for this engine.');
      const profile=engine==='claude'
        ? validateProfile({...input.profile,id,label:input.profile?.label?.trim()||'Claude API',engine,kind:'api',
          protocol:'anthropic',baseUrl:input.profile?.baseUrl?.trim()||metadata.baseUrl,model:input.profile?.model?.trim()||metadata.model,
          noAuth:false,apiKey:metadata.apiKey},previous)
        : {id,label:engine==='codex'?'ChatGPT account':'Grok account',engine,kind:engine==='codex'?'chatgpt':'grok-account'};
      if (engine==='claude' && new URL(profile.baseUrl).origin!==new URL(metadata.baseUrl).origin)
        throw failure('KEY_ORIGIN_CHANGED','The selected file belongs to a different API origin.');
      profile.credentialSource=source;
      const index=data.profiles.findIndex(item=>item.id===profile.id);
      if (index<0) data.profiles.push(profile); else data.profiles[index]=profile;
      data.activeId=profile.id;
      const entry={id:engine==='claude'?'ai-'+profile.id:profile.id,category:engine==='claude'?'api-key':'account-login',
        service:'agent-runtime/'+engine,environment:'local',purpose:'Read-only provider credential source',
        credential_file:'../ai-config/connections.json',official_reference:'kernel/services/ai-config/REFERENCES.md',
        status:'configured',updated_at:new Date().toISOString()};
      const entryIndex=ledger.credentials.findIndex(item=>item.id===entry.id);
      if (entryIndex<0) ledger.credentials.push(entry); else ledger.credentials[entryIndex]=entry;
    },input.revision);
  }
  async importCodex(input, credential) {
    return this.write(async(data,ledger,changes)=> {
      await privateDirectory(path.join(this.root,'local-secrets/codex'));
      const file=path.join(this.root,'local-secrets/codex/auth.json');
      let exists=true;try{await fs.lstat(file);}catch(error){if(error.code==='ENOENT')exists=false;else throw error;}
      if((exists||data.profiles.some(profile=>profile.id==='codex-account'&&profile.credentialSource))&&!input.replace)throw failure('CREDENTIAL_EXISTS','This project already has Codex credentials. Select Replace existing credentials to import a different account.',409);
      changes.set(codexAuthFile,credential);
      await this.saveProfile(data,ledger,changes,{id:'codex-account',engine:'codex',kind:'chatgpt',label:'ChatGPT account',activate:true});
    },input.revision);
  }
  async importGrok(input, credential) {
    return this.write(async(data,ledger,changes)=> {
      await ensureManagedDirectory(this.root,'local-secrets/grok');
      const file=path.join(this.root,'local-secrets',grokAuthFile);
      const exists=await fs.lstat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
      if((exists||data.profiles.some(profile=>profile.id===grokAccountId&&profile.credentialSource))&&!input.replace)throw failure('CREDENTIAL_EXISTS','This project already has Grok credentials. Select Replace existing credentials to import a new login.',409);
      changes.set(grokAuthFile,{[grokAccountScope]:credential});
      const profile={id:grokAccountId,label:'Grok account',engine:'grok',kind:'grok-account'};
      const index=data.profiles.findIndex(value=>value.id===grokAccountId);
      if(index<0)data.profiles.push(profile);else data.profiles[index]=profile;
      data.activeId=grokAccountId;
      const entry={id:grokAccountId,category:'account-login',service:'agent-runtime/Grok Build',environment:'local',purpose:'Project-local Grok Build access credential',credential_file:'../grok/auth.json',official_reference:'kernel/services/ai-config/REFERENCES.md',status:'configured',updated_at:new Date().toISOString()};
      const previous=ledger.credentials.findIndex(value=>value.id===grokAccountId);
      if(previous<0)ledger.credentials.push(entry);else ledger.credentials[previous]={...ledger.credentials[previous],...entry};
    },input.revision);
  }
  async importClaude(input, credential) {
    return this.write(async(data,ledger,changes)=> {
      const draft=input.profile||{};
      const previous=data.profiles.find(p=>p.id===draft.id);
      if(previous&&previous.engine!=='claude')throw failure('INVALID_CONFIG','Choose a Claude API scheme to import credentials.');
      // Replacement is explicit even when the editor would normally retain a key.
      if(previous){
        let exists=true;try{await fs.lstat(credentialPath(this.root,previous.id));}catch(error){if(error.code==='ENOENT')exists=false;else throw error;}
        if((exists||previous.credentialSource)&&!input.replace)throw failure('CREDENTIAL_EXISTS','This scheme already has a key. Select Replace existing credentials or create a new scheme.',409);
      }
      await this.saveProfile(data,ledger,changes,{...draft,label:draft.label?.trim()||'Claude API',baseUrl:draft.baseUrl?.trim()||credential.baseUrl||'https://api.anthropic.com/v1',model:draft.model?.trim()||credential.model,engine:'claude',kind:'api',protocol:'anthropic',apiKey:credential.apiKey,noAuth:false,activate:true});
    },input.revision);
  }
  async activate(input) {
    return this.write(async data=>{
      const profile=data.profiles.find(p=>p.id===input.id);
      if(!profile)throw failure('NOT_FOUND','Scheme not found.',404);
      if(profile.kind==='chatgpt'){
        if(!(await withAIConnections(this.root,(_data,_secret,account)=>account(),undefined,this.sourceOptions)).chatgpt)throw failure('LOGIN_REQUIRED','Sign in with ChatGPT or replace the saved login.');
      }else if(profile.kind==='grok-account'){
        await requireGrokApp(this.root);
        const status=await withAIConnections(this.root,(_data,_secret,_account,grok)=>grok(),undefined,this.sourceOptions);
        if(status.expired)throw failure('GROK_AUTH_EXPIRED','The Grok account access token expired. Sign in to Grok Build and import the renewed login.');
        if(!status.ready)throw failure('GROK_AUTH_NOT_FOUND','Import a valid Grok Build login before selecting this scheme.',404);
      }else await readCredential(this.root,profile).catch(error=>{
        if(error.code==='CREDENTIAL_UNAVAILABLE')throw failure('KEY_REQUIRED','Replace the unavailable credential before selecting this scheme.');
        throw error;
      });
      data.activeId=input.id;
    },input.revision);
  }
  async models(input) {
    if (input?.kind === 'subscription') throw failure('INVALID_CONFIG','Model discovery is not available for subscription tokens. Enter a Claude model ID.');
    const data=await readConnections(this.root); const previous=data.profiles.find(p=>p.id===input.id);
    const profile=validateProfile({ ...input,model:input.model || 'model-discovery' },previous);
    const key=profile.noAuth ? null : input.apiKey?.trim() || await readCredential(this.root,previous);
    const headers=key ? profile.protocol==='anthropic' ? {'x-api-key':key,'anthropic-version':'2023-06-01'} : {Authorization:`Bearer ${key}`} : {};
    const url=new URL(profile.baseUrl);url.pathname=url.pathname.replace(/\/$/,'')+'/models';
    let response;
    try {response=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(8000)});}catch{throw failure('PROVIDER_UNREACHABLE','Cannot reach the model catalog. Check the API Base URL, network and TLS configuration.',502);}
    if(!response.ok){await response.body?.cancel();throw failure('PROVIDER_HTTP_ERROR',`Model catalog returned HTTP ${response.status}. Check the API URL and credentials, or enter a model ID manually.`,502);}
    const chunks=[];let bytes=0;
    try {for await(const chunk of response.body){bytes+=chunk.length;if(bytes>1024*1024)throw Error();chunks.push(chunk);}
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!Array.isArray(body.data))throw Error();
      return { models:body.data.filter(m=>typeof m?.id==='string'&&m.id.length<=240&&!/[\x00-\x1f]/.test(m.id)).slice(0,200).map(m=>({id:m.id,name:typeof m.display_name==='string'?m.display_name:m.id})) };
    }catch{throw failure('INVALID_MODEL_CATALOG','The endpoint did not return a supported model list. Enter a model ID manually.',502);}
  }
}
