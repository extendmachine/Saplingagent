import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ConfigurationController} from '../controller.mjs';
import {saveSession,readSession} from '../session.mjs';
import {finishConfiguration} from '../handoff.mjs';
import {resumeAIConfiguration} from '../ai-lifecycle.mjs';
const repo=fileURLToPath(new URL('../../../',import.meta.url));
const exists=file=>fs.access(file).then(()=>true,()=>false);
const read=file=>fs.readFile(file,'utf8').then(JSON.parse);
async function fixture(t,{identity=true}={}){
 const parent=path.join(repo,'.cache/configuration-ai-tests');await fs.mkdir(parent,{recursive:true});
 const base=await fs.mkdtemp(path.join(parent,'flow-')),root=path.join(base,'Application'),directory=path.join(base,'sapling-config-fixture');await fs.mkdir(root);await fs.mkdir(directory);
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const projectId=identity?randomUUID():null;
 if(identity){await fs.mkdir(path.join(root,'config'));await fs.writeFile(path.join(root,'config/project.json'),JSON.stringify({schemaVersion:1,projectId,name:'Application',folderName:'Application',icon:null}));}
 const session={id:randomUUID(),nonce:'a'.repeat(64),pid:process.pid,root,directory,projectId,configurationMode:'ai',bootstrapPids:[]};await saveSession(session);
 const manager=new ConfigurationController(root,{session,closeNative:async()=>assert.fail('AI configuration must never close the native app'),compiler:async()=>assert.fail('AI configuration must never compile')});
 manager.stop=async()=>assert.fail('AI configuration must never stop the project');
 return {base,root,directory,session,manager};
}
async function runtimeFixture(t,root,{prepareStatus=200,releaseStatus=()=>200}={}){
 const file=path.join(root,'local-secrets/runtime/service-token');
 await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(file,'test-control-token', {mode:0o600});
 const instanceId=randomUUID(),events=[];
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/api/runtime/status')return res.end(JSON.stringify({phase:'ready',instanceId,applicationRoot:root}));
  let body='';
  for await(const chunk of req)body+=chunk;
  const action=req.url.split('/').at(-1);
  assert.equal(req.method,'POST');
  assert.deepEqual(JSON.parse(body),{instanceId,ownerPid:process.pid});
  assert.equal(req.headers.authorization,'Bearer test-control-token');
  assert.ok(['prepare','release'].includes(action));
  events.push(action);
  res.statusCode=action==='prepare'?prepareStatus:releaseStatus();
  res.end(JSON.stringify(res.statusCode===200?{instanceId,prepared:action==='prepare'}:{error:{code:res.statusCode===409?'RUNTIME_BUSY':'FIXTURE_RELOAD_FAILED'}}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 await fs.writeFile(path.join(root,'.runtime/runtime-address.json'),JSON.stringify({root,pid:process.pid,instanceId,ports:{runtimeManagerPort:server.address().port}}));
 return events;
}
test('AI configuration pauses and reloads one Agent without stopping the app or changing identity',async t=>{
 const {root,manager}=await fixture(t);
 const events=await runtimeFixture(t,root);
 await fs.writeFile(path.join(root,'business.txt'),'application');await fs.mkdir(path.join(root,'local-secrets/codex/sessions'),{recursive:true});await fs.writeFile(path.join(root,'local-secrets/codex/sessions/history'),'retained');
 await fs.mkdir(path.join(root,'Application.app'));await fs.writeFile(path.join(root,'Application.app/sentinel'),'native');
 const originals=await Promise.all(['config/project.json','business.txt','local-secrets/codex/sessions/history','Application.app/sentinel'].map(async f=>[f,await fs.readFile(path.join(root,f))]));
 await Promise.all([manager.prepareAIChange(),manager.prepareAIChange()]);
 await manager.prepareAIChange();
 assert.deepEqual(events,['prepare']);
 assert.equal(await exists(path.join(root,'.runtime/kernel-operation.lock')),false);
 assert.equal((await manager.verifiedRuntime()).phase,'ready');
 await assert.rejects(manager.stageSetup({name:'Changed'}),{code:'AI_CONFIGURATION_ONLY'});await assert.rejects(manager.build(),{code:'AI_CONFIGURATION_ONLY'});
 assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});
 assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});await assert.rejects(manager.prepareAIChange(),{code:'CONFIGURATION_CLOSING'});
 assert.deepEqual(events,['prepare','release']);
 assert.equal((await manager.verifiedRuntime()).phase,'ready');
 for(const [f,b]of originals)assert.deepEqual(await fs.readFile(path.join(root,f)),b);
 assert.equal(await exists(path.join(root,'.runtime/setup-finalization.json')),false);
});
test('AI state and read-only close do not create project identity, stop services or request restart',async t=>{
 const {root,manager}=await fixture(t,{identity:false});const events=await runtimeFixture(t,root);
 assert.equal((await manager.state()).configurationMode,'ai');assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});
 assert.deepEqual(events,[]);
 assert.equal(await exists(path.join(root,'config/project.json')),false);assert.equal(await exists(path.join(root,'.runtime/kernel-operation.lock')),false);
});
test('offline AI changes own the kernel lease and keep the project stopped',async t=>{
 const {root,manager}=await fixture(t);
 const lock=path.join(root,'.runtime/kernel-operation.lock');
 await manager.prepareAIChange();assert.ok(await exists(lock));
 assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});
 assert.equal(await exists(lock),false);
});
test('busy or older runtime refuses the edit and can still finish without restarting',async t=>{
 for (const [prepareStatus,code] of [[409,'RUNTIME_BUSY'],[404,'AI_RUNTIME_CONFIGURATION_UNAVAILABLE']]){
   const {root,manager}=await fixture(t);
   const events=await runtimeFixture(t,root,{prepareStatus});
   await assert.rejects(manager.prepareAIChange(),{code});
   assert.equal(manager.aiPrepared,false);
   assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});
   assert.deepEqual(events,['prepare']);
 }
});
test('offline configuration preserves a foreign operation receipt',async t=>{
 const {root,manager}=await fixture(t);
 const lock=path.join(root,'.runtime/kernel-operation.lock');await fs.writeFile(lock,'foreign');
 await assert.rejects(manager.prepareAIChange(),{code:'KERNEL_BUSY'});assert.equal(await fs.readFile(lock,'utf8'),'foreign');await manager.prepareAIFinish();assert.equal(await fs.readFile(lock,'utf8'),'foreign');
});
test('an Agent reload error leaves Finish retryable using the same owner',async t=>{
 const {root,manager}=await fixture(t);
 let status=503;
 const events=await runtimeFixture(t,root,{releaseStatus:()=>status});
 await manager.prepareAIChange();
 await assert.rejects(manager.prepareAIFinish(),{code:'AI_RUNTIME_CONFIGURATION_FAILED'});
 assert.equal((await read(path.join(root,'.runtime/ai-configuration.json'))).phase,'saved');
 status=200;
 assert.deepEqual(await manager.prepareAIFinish(),{restartAfterClose:'none'});
 assert.deepEqual(events,['prepare','release','release']);
});
test('AI finish only refreshes an already valid ready receipt and preserves its other evidence',async t=>{
 const {root,manager}=await fixture(t),file=path.join(root,'.runtime/setup-finalization.json');
 const ready={schemaVersion:1,phase:'ready',root,connectionsFingerprint:'old',artifact:'Application.app',finishedAt:'old-time',id:'previous-setup'};await fs.writeFile(file,JSON.stringify(ready));
 manager.settingsSaved=async()=>true;manager.directoryReady=async()=>true;manager.connectionsFingerprint=async()=>'new';
 await manager.prepareAIChange();await manager.prepareAIFinish();assert.deepEqual(await read(file),{...ready,connectionsFingerprint:'new'});
});
test('mode defaults remain compatible while mismatched or unknown session modes are rejected',async t=>{
 const {root,directory,session}=await fixture(t);const files=[path.join(root,'.runtime/configuration-session.json'),path.join(directory,'session.json')];
 for(const f of files){const record=await read(f);delete record.configurationMode;await fs.writeFile(f,JSON.stringify(record));}
 assert.equal((await readSession(directory,root)).configurationMode,'setup');
 await saveSession(session);const record=await read(files[0]);record.configurationMode='setup';await fs.writeFile(files[0],JSON.stringify(record));await assert.rejects(readSession(directory,root),{code:'CONFIGURATION_OWNERSHIP'});
 await assert.rejects(saveSession({...session,configurationMode:'other'}),{code:'CONFIGURATION_MODE_INVALID'});
});
async function realReturningA(t,{fail=false,unwritableLog=false}={}){
 const f=await fixture(t);const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});await once(child,'spawn');t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}});
 f.session.pid=child.pid;f.session.restartAfterClose='runtime';await saveSession(f.session);
 await fs.writeFile(path.join(f.directory,'process.json'),JSON.stringify({id:f.session.id,nonce:f.session.nonce,pid:child.pid}));
 await fs.writeFile(path.join(f.root,'.runtime/management-address.json'),JSON.stringify({pid:child.pid}));
 if(unwritableLog){await fs.mkdir(path.join(f.root,'logs'),{recursive:true});await fs.writeFile(path.join(f.root,'logs/project-launcher'),'synthetic obstacle');}
 let resumed=0;
 const done=finishConfiguration(f.root,f.directory,{timeout:10000,resume:async(root,session)=>{resumed++;assert.equal(root,f.root);assert.equal(session.restartAfterClose,'runtime');assert.equal(await exists(f.directory),false);assert.equal(await exists(path.join(root,'.runtime/kernel-operation.lock')),false);assert.equal(await exists(path.join(root,'.runtime/management-address.json')),false);if(fail)throw Object.assign(Error('Synthetic startup failure'),{code:'CONFIGURATION_RESTART_FAILED'});return {restarted:true,url:'http://127.0.0.1:61234/'};}});
 const outcome=done.then(value=>({value}),error=>({error}));
 for(let i=0;i<200&&!await exists(path.join(f.directory,'takeover.json'));i++)await delay(10);
 assert.equal(await exists(path.join(f.directory,'takeover.json')),true);assert.equal(resumed,0);const exited=once(child,'exit');child.kill();await exited;
 const result=await outcome;assert.equal(resumed,1);return {...f,result};
}
test('returning A observes real B exit and cleans all owned discovery before restart',async t=>{
 const {root,result}=await realReturningA(t);assert.equal(result.value.restarted,true);assert.equal((await read(path.join(root,'.runtime/configuration-complete.json'))).phase,'complete');assert.equal((await read(path.join(root,'.runtime/ai-configuration.json'))).phase,'complete');
});
test('restart failure after cleanup preserves saved status and never reports ready',async t=>{
 const {root,result}=await realReturningA(t,{fail:true});assert.equal(result.error.code,'CONFIGURATION_RESTART_FAILED');assert.equal((await read(path.join(root,'.runtime/configuration-complete.json'))).phase,'restart-failed');assert.equal((await read(path.join(root,'.runtime/ai-configuration.json'))).saved,true);
});
test('resume starts a plain runtime when no native app existed and does not compile',async t=>{
 const {root,session}=await fixture(t);const opened=[];let starts=0;
 const result=await resumeAIConfiguration(root,{...session,restartAfterClose:'runtime'},{open:async url=>opened.push(url),launcher:{startConfiguredProject:async({onRuntime})=>{starts++;const state={phase:'ready',url:'http://127.0.0.1:61234/'};await onRuntime(state);return state;}}});
 assert.equal(starts,1);assert.equal(result.restarted,true);assert.equal(opened.length,1);
});
test('legacy native restart intent reuses a validated existing app',{skip:process.platform!=='darwin'},async t=>{
 const {root,session}=await fixture(t);await fs.mkdir(path.join(root,'Application.app'));await fs.writeFile(path.join(root,'.runtime/launcher.json'),JSON.stringify({projectId:session.projectId,artifact:'Application.app'}));
 const opened=[];
 const result=await resumeAIConfiguration(root,{...session,restartAfterClose:'native',restartArtifact:'Application.app'},{open:async file=>opened.push(file),launcher:{runtime:async()=>({phase:'ready',url:'http://127.0.0.1:61235/'})}});
 assert.equal(result.restarted,true);assert.deepEqual(opened,[path.join(root,'Application.app')]);
 await assert.rejects(resumeAIConfiguration(root,{...session,restartAfterClose:'native',restartArtifact:'../Other.app'}),{code:'CONFIGURATION_RESTART_FAILED'});
});

test('unwritable diagnostic logs preserve cleanup and the actual AI restart outcome',async t=>{
 for(const fail of [false,true]){
   const {root,result}=await realReturningA(t,{fail,unwritableLog:true});
   if(fail)assert.equal(result.error.code,'CONFIGURATION_RESTART_FAILED');
   else assert.equal(result.value.restarted,true);
   for(const name of ['configuration-complete','ai-configuration']){
     assert.equal((await read(path.join(root,'.runtime',name+'.json'))).phase,fail?'restart-failed':'complete');
   }
 }
});
