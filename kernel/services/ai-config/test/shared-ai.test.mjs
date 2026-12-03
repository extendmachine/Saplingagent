import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createConfigurationServer} from '../server.mjs';

const source = fileURLToPath(new URL('../../../../', import.meta.url));
const localProfile = {label:'Synthetic local',engine:'opencode',kind:'api',protocol:'chat',baseUrl:'https://example.invalid/v1',model:'fixture',apiKey:'fixture-local'};
const sharedProfile = {label:'Synthetic shared',engine:'opencode',protocol:'chat',baseUrl:'https://example.invalid/v1',model:'fixture',apiKey:'fixture-unsafe-api'};
const sharedAccount = {id:'shared-fixture',label:'Synthetic shared',engine:'codex',kind:'chatgpt',status:'ready',accessToken:'fixture-unsafe-access',refreshToken:'fixture-unsafe-refresh'};

async function fixture(t,{supported=true,mode='ai'}={}) {
  const parent = path.join(source, '.cache/shared-ai-setup-tests');
  await fs.mkdir(parent,{recursive:true});
  const root = await fs.mkdtemp(path.join(parent,'project-'));
  const marker = path.join(root,'backend/agent-runtime');
  await fs.mkdir(marker,{recursive:true});
  if (supported) await fs.writeFile(path.join(marker,'capabilities.json'),JSON.stringify({schemaVersion:1,sharedAI:true}));
  const calls = [];
  let login = {phase:'idle'}, defaultId=sharedAccount.id;
  const client = {
    async call(method,args) {
      calls.push([method,args]);
      if (method === 'setDefault') defaultId=args.id;
      if (method === 'saveApi' && args.model === 'fail') throw Object.assign(new Error('provider returned fixture-unsafe-api'),{code:'UNKNOWN_UPSTREAM',status:500});
      if (method === 'getCodexLogin') return login;
      if (method === 'startCodexLogin') return login = {phase:'pending',authUrl:args.id ? 'https://trap.invalid/' : 'https://auth.openai.com/authorize?state=synthetic',accessToken:'fixture-unsafe-access'};
      if (method === 'cancelCodexLogin') return login={phase:'cancelled'};
      return {accounts:[sharedAccount],defaultId,discovery:{codex:true,grok:false,claude:false,extra:'fixture-unsafe-discovery'}};
    },
    close() { calls.push(['lease-close']); },
  };
  const project = {root,busy:false,configurationMode:mode,configurationHost:'external',
    async state() { return {settingsSaved:true,exportReady:true}; },
    async prepareAIChange() { calls.push(['prepare']); },
    async prepareAIFinish() { calls.push(['finish']); },
    async cancel() {},
    async invalidateSetup() { calls.push(['invalidate']); },
    async finalizeSetup() { calls.push(['finalize']);return {id:'fixture-build',kind:'configure',phase:'completed'}; },
  };
  const server=createConfigurationServer({root,projectController:project,token:'fixture-token',
    sharedAIOptions:{async open(){calls.push(['lease-open']);return client;}},
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{await server.shutdown();await fs.rm(root,{recursive:true,force:true});});
  function request(route,body,headers={}) {
    return fetch(base+'/api/config/'+route,{
      method:body===undefined?'GET':'POST',
      headers:{Origin:base,'Content-Type':'application/json','X-Sapling-Config':'fixture-token',...headers},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
  }
  return {server,request,calls,root};
}

test('old application Agents cannot open a shared-manager lease',async t=>{
  const {request,calls}=await fixture(t,{supported:false});
  assert.equal((await(await request('state')).json()).sharedAIAvailable,false);
  assert.equal((await request('shared-ai')).status,409);
  assert.equal((await request('shared-ai/default',{id:'shared-fixture'})).status,409);
  assert.deepEqual(calls,[]);
});

test('list sanitizes shared account metadata and same-origin auth protects every command',async t=>{
  const {request,calls}=await fixture(t);
  assert.equal((await(await request('state')).json()).sharedAIAvailable,true);
  assert.equal((await request('shared-ai',undefined,{'X-Sapling-Config':'wrong'})).status,401);
  assert.equal((await request('shared-ai/discover',{}, {Origin:'https://outside.invalid'})).status,403);
  assert.deepEqual(calls,[]);
  const list=await(await request('shared-ai')).json();
  assert.deepEqual(list.accounts,[{id:sharedAccount.id,label:sharedAccount.label,engine:'codex',kind:'chatgpt',status:'ready',model:''}]);
  assert.deepEqual(list.discovery,{codex:true,grok:false,claude:false});
  assert.equal((await request('shared-ai/api',sharedProfile)).status,200);
  assert.equal(calls.some(([name,args])=>name==='saveApi'&&args.apiKey===sharedProfile.apiKey),true);
  const rejected=await request('shared-ai/api',{...sharedProfile,model:'fail'});
  assert.equal(rejected.status,503);
  const body=await rejected.text();
  assert.match(body,/SHARED_AI_UNAVAILABLE/);
  assert.doesNotMatch(body,/fixture-unsafe/);
});

test('use shared default clears local activation but keeps the saved scheme and key',async t=>{
  const {request,calls}=await fixture(t);
  const saved=await(await request('profiles',localProfile)).json();
  assert.ok(saved.activeId);
  assert.equal((await request('shared-ai/use',{revision:saved.revision-1})).status,409);
  const used=await(await request('shared-ai/use',{revision:saved.revision})).json();
  assert.equal(used.activeId,null);
  assert.equal(used.profiles[0].id,saved.activeId);
  assert.equal(used.profiles[0].hasKey,true);
  assert.deepEqual(calls.slice(0,4).map(([effect])=>effect),['prepare','lease-open','list','prepare']);
});

test('OAuth status never exposes credentials or an unexpected provider URL and blocks Finish until settled',async t=>{
  const {request,calls,server}=await fixture(t);
  const begin=await(await request('shared-ai/login',{})).json();
  assert.deepEqual(begin.login,{phase:'pending',authUrl:'https://auth.openai.com/authorize?state=synthetic'});
  assert.equal((await request('close',{})).status,409);
  assert.equal((await request('shared-ai/default',{id:sharedAccount.id})).status,409);
  assert.equal((await request('shared-ai/login/cancel',{})).status,200);
  const unsafe=await(await request('shared-ai/login',{id:sharedAccount.id})).json();
  assert.deepEqual(unsafe.login,{phase:'pending'});
  await request('shared-ai/login/cancel',{});
  assert.equal((await request('close',{})).status,200);
  await server.shutdown();
  assert.equal(calls.filter(([name])=>name==='lease-open').length,1);
  assert.equal(calls.filter(([name])=>name==='lease-close').length,1);
});

test('ready machine default satisfies full setup with no local profile or credential file',async t=>{
  const {request,calls,root}=await fixture(t,{mode:'setup'});
  const result=await request('project/finalize',{});
  assert.equal(result.status,202);
  assert.equal((await result.json()).job.id,'fixture-build');
  assert.equal(calls.some(([name])=>name==='finalize'),true);
  assert.equal(await fs.stat(path.join(root,'local-secrets')).then(()=>true,error=>error.code!=='ENOENT'),false);
});
