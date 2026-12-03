import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createConfigurationServer} from '../server.mjs';
import {defaultSelection, readConnections} from '../../../contracts/ai-configuration.mjs';
import {grokAuthFile, ledgerFile} from '../../../contracts/configuration-transaction.mjs';
import {grokAccountScope, grokCredentialStatus} from '../../../contracts/grok-auth.mjs';

const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const account = (overrides = {}) => ({
  [grokAccountScope]:{
    auth_mode:'oidc', key:'synthetic-access', user_id:'synthetic-user',
    create_time:new Date().toISOString(), expires_at:new Date(Date.now()+3600000).toISOString(),
    oidc_issuer:'https://auth.x.ai', refresh_token:'synthetic-refresh', email:'synthetic-email',
    ...overrides,
  },
  'xai::api_key':{auth_mode:'api_key',key:'synthetic-other-key'},
});

async function fixture(t, {supported=true, configurationMode='setup'} = {}) {
  const cache = path.join(repository,'.cache/auth-tests');
  await fs.mkdir(cache,{recursive:true});
  const root = await fs.mkdtemp(path.join(cache,'grok-'));
  const home = path.join(root,'fixture-home');
  await fs.mkdir(path.join(home,'.grok'),{recursive:true});
  const capability = path.join(root,'backend/agent-runtime/capabilities.json');
  if(supported){
    await fs.mkdir(path.dirname(capability),{recursive:true});
    await fs.writeFile(capability,JSON.stringify({schemaVersion:1,accountEngines:['grok']}));
  }
  const credential = path.join(root,'local-secrets',grokAuthFile);
  const source = path.join(home,'.grok/auth.json');
  const token = 'synthetic-config-token';
  const calls=[];
  const projectController = {root, settingsSaved:true, configurationMode, async state(){return {settingsSaved:this.settingsSaved};},
    async invalidateSetup(){calls.push('invalidate');}, async prepareAIChange(){calls.push('stop');}, async prepareAIFinish(){}, async cancel(){}};
  const server = createConfigurationServer({root,projectController,configurationMode,token,importOptions:{home,env:{GROK_AUTH_PATH:credential,GROK_HOME:path.dirname(credential)}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await server.shutdown();await fs.rm(root,{recursive:true,force:true});});
  const base = 'http://127.0.0.1:'+server.address().port;
  const request = async (route,body,extra={})=>{
    const response = await fetch(base+'/api/config/'+route,{method:body?'POST':'GET',
      headers:{'X-Sapling-Config':token,...(body?{Origin:base,'Content-Type':'application/json'}:{}),...extra},
      ...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,value:await response.json()};
  };
  const save = (input,headers) => request('credentials/import',{engine:'grok',...input},headers);
  return {root,source,credential,capability,request,save,calls};
}

test('Grok import reads the official local AuthStore and projects a private access-only account',async t=>{
  const f=await fixture(t);
  const bytes=JSON.stringify(account());
  await fs.writeFile(f.source,bytes);
  const input={source:'local',revision:0};
  assert.equal((await f.save(input,{'X-Sapling-Config':'wrong'})).status,401);
  assert.equal((await f.save(input,{'Sec-Fetch-Site':'same-site'})).status,403);
  const {status,value}=await f.save(input);
  assert.equal(status,200);
  assert.equal(value.activeId,'grok-account');
  assert.deepEqual(value.grok,{saved:true,ready:true,expired:false,repairRequired:false,available:true});
  assert.deepEqual(value.profiles,[{id:'grok-account',label:'Grok account',engine:'grok',kind:'grok-account',hasKey:false}]);
  assert.doesNotMatch(JSON.stringify(value),/synthetic-|xai::api_key/);
  assert.deepEqual(defaultSelection(await readConnections(f.root)),{engine:'grok',providerId:'sapling-grok-account',modelId:'auto'});
  const saved=JSON.parse(await fs.readFile(f.credential));
  assert.deepEqual(Object.keys(saved),[grokAccountScope]);
  assert.equal(saved[grokAccountScope].key,'synthetic-access');
  assert.equal(saved[grokAccountScope].coding_data_retention_opt_out,true);
  assert.doesNotMatch(JSON.stringify(saved),/synthetic-(refresh|email|other)/);
  assert.equal(await fs.readFile(f.source,'utf8'),bytes);
  if(process.platform!=='win32')assert.equal((await fs.stat(f.credential)).mode&0o777,0o600);
  const ledger=await fs.readFile(path.join(f.root,'local-secrets',ledgerFile),'utf8');
  assert.doesNotMatch(ledger,/synthetic-/);
  assert.equal(JSON.parse(ledger).credentials[0].credential_file,'../grok/auth.json');
});

test('Grok rejects stale, unsupported and expired replacements without touching the current login',async t=>{
  const f=await fixture(t);
  const upload=(document,revision,replace=false)=>f.save({source:'upload',json:JSON.stringify(document),revision,replace});
  assert.equal((await f.save({source:'local',revision:0})).value.error.code,'GROK_AUTH_NOT_FOUND');
  assert.equal((await upload(account(),0)).status,200);
  const old=await fs.readFile(f.credential,'utf8');
  await fs.link(f.credential,f.source);
  assert.equal((await f.save({source:'local',revision:1,replace:true})).value.error.code,'GROK_AUTH_NOT_FOUND');
  assert.equal((await upload(account(),1)).value.error.code,'CREDENTIAL_EXISTS');
  assert.equal((await upload(account(),0,true)).value.error.code,'CONFIG_CHANGED');
  const foreign=await upload(account({oidc_issuer:'https://synthetic-foreign.invalid'}),1,true);
  assert.equal(foreign.value.error.code,'GROK_AUTH_UNSUPPORTED');
  assert.doesNotMatch(JSON.stringify(foreign.value),/synthetic-foreign/);
  assert.equal((await upload({'xai::api_key':account()[grokAccountScope]},1,true)).value.error.code,'GROK_AUTH_UNSUPPORTED');
  assert.equal((await upload(account({expires_at:'2020-01-01T00:00:00Z'}),1,true)).value.error.code,'GROK_AUTH_EXPIRED');
  assert.equal((await upload(account({expires_at:undefined,create_time:'2020-01-01T00:00:00Z'}),1,true)).value.error.code,'GROK_AUTH_EXPIRED');
  assert.equal((await f.request('profiles',{id:'grok-account',engine:'grok',kind:'grok-account',baseUrl:'https://synthetic-foreign.invalid',revision:1})).value.error.code,'INVALID_CONFIG');
  assert.equal(await fs.readFile(f.credential,'utf8'),old);
  assert.equal((await f.request('state')).value.revision,1);
  const result=await upload(account({key:'synthetic-replacement'}),1,true);
  assert.equal(result.status,200);
  assert.equal(result.value.revision,2);
  assert.equal(await fs.readFile(f.source,'utf8'),old);
  assert.equal(JSON.parse(await fs.readFile(f.credential))[grokAccountScope].key,'synthetic-replacement');
  await fs.writeFile(f.credential,JSON.stringify(account()));
  assert.deepEqual(await grokCredentialStatus(f.root),{saved:true,ready:false,expired:false,repairRequired:true});
});

test('a kernel-only update preserves the old app, and refuses Grok writes before stopping it',async t=>{
  const f=await fixture(t,{supported:false,configurationMode:'ai'});
  const state=await f.request('state');
  assert.equal(state.value.grok.available,false);
  const body={source:'local',revision:state.value.revision};
  const refused=await f.save(body);
  assert.equal(refused.status,409);
  assert.equal(refused.value.error.code,'GROK_APP_UNSUPPORTED');
  assert.equal((await f.request('activate',{id:'grok-account',revision:0})).value.error.code,'GROK_APP_UNSUPPORTED');
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.request('state')).value.revision,0);
  await assert.rejects(fs.stat(f.credential),{code:'ENOENT'});

  await fs.mkdir(path.dirname(f.capability),{recursive:true});
  await fs.writeFile(f.capability,JSON.stringify({schemaVersion:2,accountEngines:['grok']}));
  assert.equal((await f.request('state')).value.grok.available,false);
  await fs.writeFile(f.capability,JSON.stringify({schemaVersion:1,accountEngines:['grok']}));
  assert.equal((await f.request('state')).value.grok.available,true);
  await fs.writeFile(f.source,JSON.stringify(account()));
  assert.equal((await f.save(body)).status,200);
  assert.deepEqual(f.calls,['stop']);
});

test('Grok status refuses redirected local storage without reading auth through it',{skip:process.platform==='win32'},async t=>{
  const f=await fixture(t);
  const directory=path.dirname(f.credential);
  await fs.mkdir(path.dirname(directory),{recursive:true});
  await fs.mkdir(path.join(f.root,'redirect'));
  const external=path.join(f.root,'redirect/auth.json');
  const document=account();
  delete document[grokAccountScope].refresh_token;
  delete document['xai::api_key'];
  await fs.writeFile(external,JSON.stringify(document));
  await fs.symlink(path.dirname(external),directory);
  assert.deepEqual(await grokCredentialStatus(f.root),{saved:true,ready:false,expired:false,repairRequired:true});
});
