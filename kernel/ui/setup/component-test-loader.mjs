import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {transformSync} from 'rolldown/utils';

// Execute real TSX helpers/catalogs while substituting only explicit browser/React adapters.
export async function loadComponentModule(entry,{context,mocks}) {
 const modules=new Map();
 async function load(name,referrer=new URL('./',import.meta.url).href){
  if(Object.hasOwn(mocks,name)){
   const id='mock:'+name;if(modules.has(id))return modules.get(id);
   const value=mocks[name],module=new vm.SyntheticModule(Object.keys(value),function(){for(const [key,item]of Object.entries(value))this.setExport(key,item);},{context,identifier:id});modules.set(id,module);return module;
  }
  let url=new URL(name,referrer);if(!/\.(?:[cm]?js|tsx?)$/.test(url.pathname))url=new URL(url.href+(['./localization','./SharedAI'].includes(name)?'.tsx':'.ts'));
  const existing=modules.get(url.href);if(existing)return existing;
  const loaded=readFile(url,'utf8').then(source=>{
    const code=/\.mjs$/.test(url.pathname)?source:transformSync(url.pathname,source,{jsx:{runtime:'automatic'}}).code;
    return new vm.SourceTextModule(code,{context,identifier:url.href});
  });
  modules.set(url.href,loaded);
  return loaded;
 }
 const root=await load(entry);
 // Let the VM link the complete graph so a dependency shared by sibling
 // imports is instantiated once and never observed halfway through linking.
 await root.link((specifier,referencing)=>load(specifier,referencing.identifier));
 return root;
}
