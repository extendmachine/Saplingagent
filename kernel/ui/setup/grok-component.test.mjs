import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './app-test-fixture.mjs';

test('Grok setup imports by local file or explicit upload without a custom endpoint',async t=>{
  const h=await fixture({lang:'zh',grok:{available:true}});
  t.after(()=>h.cleanup());
  await h.click('Grok');
  assert.equal(h.field('API 基础网址'),undefined);
  assert.match(h.text(),/安装官方 Grok Build CLI/);
  assert.match(h.text(),/尚未保存 Grok 登录/);
  await h.language('en');
  assert.match(h.text(),/No Grok login saved yet/);
  h.credential('grok').onImport('local');
  await h.settle();
  assert.deepEqual(h.calls.filter(call=>call.route==='credentials/import').map(call=>call.body),[{engine:'grok',source:'local',revision:4,replace:false}]);
  assert.match(h.text(),/Grok login saved in this project/);
  assert.equal(h.project().aiReady,true);
  h.credential('grok').onReplace(true);
  await h.settle();
  h.credential('grok').onImport('upload',{});
  await h.settle();
  assert.deepEqual(h.calls.findLast(call=>call.route==='credentials/import').body,{engine:'grok',source:'upload',revision:5,replace:true,json:'{}'});
  assert.equal(h.credential('grok').replace,false);
});

test('expired Grok account has replacement guidance and does not finish new project setup',async t=>{
  const h=await fixture({grok:{available:true,saved:true,ready:false,expired:true,repairRequired:false},profiles:[{id:'grok-account',label:'Grok account',engine:'grok',kind:'grok-account'}]});
  t.after(()=>h.cleanup());
  await h.click('Grok account');
  assert.ok(h.credential('grok'));
  assert.equal(h.project().aiReady,false);
  assert.match(h.text(),/The imported Grok login has expired/);
  h.fail('GROK_AUTH_EXPIRED');
  h.credential('grok').onImport('local');
  await h.settle();
  assert.equal(h.credential('grok').error.code,'GROK_AUTH_EXPIRED');
});

test('Grok settings are absent when the application has not declared support',async t=>{
  const h=await fixture({grok:{available:false}});
  t.after(()=>h.cleanup());
  assert.equal(h.button('Grok'),undefined);
  assert.equal(h.credential('grok'),undefined);
  assert.ok(h.button('ChatGPT account'));
});


test('Grok keeps a linked path and explicit file upload as separate settings',async t=>{
 const h=await fixture({configurationMode:'ai',credentialSources:{grok:true},grok:{available:true}});
 t.after(()=>h.cleanup());
 await h.click('Grok');
 assert.equal(h.credential('grok').references,true);
 const path='C:\\Users\\Example User\\Grok\\auth.json';
 h.credential('grok').onImport('path',path);
 await h.settle();
 assert.deepEqual(h.calls.findLast(call=>call.route==='credentials/import').body,{engine:'grok',source:'path',path,revision:4,replace:false});
 assert.equal(h.credential('grok').source.path,path);
 assert.match(h.text(),/Linked credentials are available/);
 h.credential('grok').onReplace(true);
 await h.settle();
 h.credential('grok').onImport('upload',{});
 await h.settle();
 assert.deepEqual(h.calls.findLast(call=>call.route==='credentials/import').body,{engine:'grok',source:'upload',revision:5,replace:true,json:'{}'});
 assert.equal(h.credential('grok').source,undefined);
});
