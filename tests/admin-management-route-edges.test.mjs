import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';

const PASSWORD='Strong Management Edge Password 123!';
async function setup(){
 const db=migrate(openDb(':memory:'));
 createUser(db,{email:'edge-admin@example.test',displayName:'Edge Admin',password:PASSWORD,role:'SUPER_ADMIN',verified:true});
 const staff=createUser(db,{email:'edge-staff@example.test',displayName:'Catalog Staff',password:PASSWORD,role:'CATALOG_STAFF',verified:true});
 const customer=createUser(db,{email:'edge-customer@example.test',displayName:'Catalog Customer',password:PASSWORD,role:'CUSTOMER',verified:true});
 db.prepare('INSERT INTO custom_roles(code,name,permissions,status,created_by,created_at) VALUES(?,?,?,?,?,?)')
  .run('CUSTOMER','Customer test grants',JSON.stringify({catalog:['view']}),'active',customer.id,new Date().toISOString());
 db.prepare('INSERT INTO custom_roles(code,name,permissions,status,created_by,created_at) VALUES(?,?,?,?,?,?)')
  .run('CATALOG_STAFF','Catalog staff',JSON.stringify({catalog:['view']}),'active',staff.id,new Date().toISOString());
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 async function call(path,{method='GET',session,body,raw,csrf=true}={}){
  const headers={...(session?{cookie:session.cookie,...(csrf?{'x-csrf-token':session.csrf}:{})}:{})};
  if(body!==undefined){headers['Content-Type']='application/json';}
  if(raw!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,headers,body:raw!==undefined?raw:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
 }
 async function login(email){const r=await call('/api/v1/auth/login',{method:'POST',body:{email,password:PASSWORD}});assert.equal(r.status,200);const response=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:PASSWORD})});return {cookie:response.headers.get('set-cookie').split(';')[0],csrf:(await response.json()).csrf};}
 return {db,server,call,login,base};
}

test('public catalogue and CMS endpoints remain separate from staff management permissions',async()=>{
 const x=await setup();
 try{
  const admin=await x.login('edge-admin@example.test'),staff=await x.login('edge-staff@example.test'),customer=await x.login('edge-customer@example.test');
  assert.equal((await x.call('/api/v1/site-content')).status,200);
  assert.equal((await x.call('/api/v1/catalog/products')).status,200);
  assert.equal((await x.call('/api/v1/admin/management/categories',{session:staff})).status,200);
  assert.equal((await x.call('/api/v1/admin/management/categories',{session:customer})).status,403,'Customer role remains blocked even if a malformed grant is present');
  assert.equal((await x.call('/api/v1/admin/management/categories',{method:'POST',session:staff,body:{id:'blocked',name:'Blocked',kind:'box',materials:['greyboard'],finishes:['matte'],baseMinor:1,setupMinor:1,leadDays:1}})).status,403);
  assert.equal((await x.call('/api/v1/admin/management/pages',{session:staff})).status,403);
  assert.equal((await x.call('/api/v1/admin/management/not-a-resource',{session:admin})).status,404);
  assert.equal((await x.call('/api/v1/admin/management/overview',{method:'PATCH',session:admin,body:{}})).status,405);
  assert.equal((await x.call('/api/v1/admin/management/content',{method:'POST',session:admin,body:{}})).status,405);
  assert.equal((await x.call('/api/v1/admin/management/settings',{method:'POST',session:admin,body:{}})).status,405);
 }finally{await new Promise(resolve=>x.server.close(resolve));x.db.close();}
});

test('management collection readers reject malformed and oversized request bodies',async()=>{
 const x=await setup();
 try{
  const admin=await x.login('edge-admin@example.test');
  assert.equal((await x.call('/api/v1/admin/management/categories',{method:'POST',session:admin,raw:'{bad-json'})).status,400);
  assert.equal((await x.call('/api/v1/admin/management/categories',{method:'POST',session:admin,raw:'x'.repeat(50001)})).status,413);
  assert.equal((await x.call('/api/v1/admin/management/categories',{method:'POST',session:admin,body:[]})).status,400);
 }finally{await new Promise(resolve=>x.server.close(resolve));x.db.close();}
});

test('management item update and archive routes distinguish missing records and invalid requests',async()=>{
 const x=await setup();
 try{
  const admin=await x.login('edge-admin@example.test');
  const call=(path,method,body)=>x.call(path,{method,session:admin,body});
  const category={name:'Edge Box',kind:'box',materials:['greyboard'],finishes:['matte'],baseMinor:100,setupMinor:200,leadDays:2};
  assert.equal((await call('/api/v1/admin/management/categories/missing','PUT',category)).status,404);
  assert.equal((await call('/api/v1/admin/management/categories','DELETE')).status,400);
  assert.equal((await call('/api/v1/admin/management/categories/missing','DELETE')).status,404);
  assert.equal((await call('/api/v1/admin/management/products/missing','PUT',{categoryId:'rigid-box',name:'Missing',slug:'missing-product'})).status,404);
  assert.equal((await call('/api/v1/admin/management/products','DELETE')).status,400);
  assert.equal((await call('/api/v1/admin/management/products/missing','DELETE')).status,404);
  assert.equal((await call('/api/v1/admin/management/cost-components/missing','PUT',{code:'x',label:'X',scope:'shipping',condition:'always',basis:'flat',rateMinor:10})).status,404);
  assert.equal((await call('/api/v1/admin/management/cost-components','DELETE')).status,400);
  assert.equal((await call('/api/v1/admin/management/pages/missing','PUT',{slug:'missing',title:'Missing',body:'A page body long enough'})).status,404);
  assert.equal((await call('/api/v1/admin/management/pages/missing','DELETE')).status,404);
 }finally{await new Promise(resolve=>x.server.close(resolve));x.db.close();}
});


test('pricing rate and cost-component APIs reject impossible calendar effective dates',async()=>{
 const x=await setup();
 try{
  const admin=await x.login('edge-admin@example.test');
  const call=(path,body)=>x.call(path,{method:'POST',session:admin,body});
  const rate={categoryId:'rigid-box',baseUnitMinor:100,setupMinor:200,marginBps:2500,gstBps:1800,effectiveFrom:'2026-02-31'};
  assert.equal((await call('/api/v1/admin/management/rates',rate)).status,400);
  const cost={code:'date-test',label:'Date test',scope:'shipping',condition:'always',basis:'flat',rateMinor:10,effectiveFrom:'2026-13-01'};
  assert.equal((await call('/api/v1/admin/management/cost-components',cost)).status,400);
  assert.equal((await call('/api/v1/admin/management/rates',{...rate,effectiveFrom:'2026-12-04'})).status,200);
  assert.equal((await call('/api/v1/admin/management/cost-components',{...cost,effectiveFrom:'2026-12-04'})).status,201);
 }finally{await new Promise(resolve=>x.server.close(resolve));x.db.close();}
});


test('catalog, CMS and site configuration routes cover create, conflict, archive and validation branches',async()=>{
 const x=await setup();
 try{
  const admin=await x.login('edge-admin@example.test');
  const call=(path,method,body)=>x.call(path,{method,session:admin,body});
  const category={name:'Route Edge Box',kind:'box',materials:['greyboard'],finishes:['matte'],baseMinor:100,setupMinor:200,leadDays:3};
  assert.equal((await call('/api/v1/admin/management/categories','POST',{...category,id:'route-edge-box'})).status,201);
  assert.equal((await call('/api/v1/admin/management/categories','POST',{...category,id:'route-edge-box'})).status,409);
  assert.equal((await call('/api/v1/admin/management/categories/route-edge-box','PUT',{...category,name:'Updated Edge Box'})).status,200);
  assert.equal((await call('/api/v1/admin/management/categories/route-edge-box','PUT',{...category,kind:'unsupported'})).status,400);
  assert.equal((await call('/api/v1/admin/management/products','POST',{categoryId:'route-edge-box',name:'Route Product',slug:'route-product',imageUrl:'javascript:alert(1)'})).status,400);
  assert.equal((await call('/api/v1/admin/management/products','POST',{categoryId:'missing-category',name:'Route Product',slug:'route-product'})).status,400);
  const product=await call('/api/v1/admin/management/products','POST',{categoryId:'route-edge-box',name:'Route Product',slug:'route-product'});
  assert.equal(product.status,201);
  assert.equal((await call('/api/v1/admin/management/products','POST',{categoryId:'route-edge-box',name:'Duplicate Product',slug:'route-product'})).status,409);
  assert.equal((await call('/api/v1/admin/management/categories/route-edge-box','DELETE')).status,409);
  assert.equal((await call('/api/v1/admin/management/products/'+product.body.id,'DELETE')).status,200);
  assert.equal((await call('/api/v1/admin/management/categories/route-edge-box','DELETE')).status,409,'Archived products remain linked for historical references and keep their category intact');
  assert.equal((await call('/api/v1/admin/management/content','PUT',{content:{contactEmail:'not-an-email'}})).status,400);
  assert.equal((await call('/api/v1/admin/management/content','PUT',{content:{contactPhone:'123ABC'}})).status,400);
  assert.equal((await call('/api/v1/admin/management/content','PUT',{content:{heroTitle:'Updated DesignPro',contactEmail:'hello@example.test',contactPhone:'+91 9876543210',ignored:'not persisted'}})).status,200);
  assert.equal((await call('/api/v1/admin/management/settings','PUT',{settings:[]})).status,400);
  assert.equal((await call('/api/v1/admin/management/settings','PUT',{settings:{business_name:'DesignPro Test',untrusted:'ignored'}})).status,200);
  assert.equal((await call('/api/v1/admin/management/pages','POST',{slug:'edge-page',title:'Edge Page',body:'A complete page body for this route test',published:true})).status,201);
  assert.equal((await call('/api/v1/admin/management/pages/edge-page','PUT',{slug:'edge-page',title:'Updated Edge Page',body:'Updated page body for this route test',published:false})).status,404);
  const pageId=x.db.prepare("SELECT id FROM cms_pages WHERE slug='edge-page'").get().id;
  assert.equal((await call('/api/v1/admin/management/pages/'+pageId,'PUT',{slug:'edge-page',title:'Updated Edge Page',body:'Updated page body for this route test',published:false})).status,200);
  assert.equal((await call('/api/v1/admin/management/pages/'+pageId,'DELETE')).status,200);
 }finally{await new Promise(resolve=>x.server.close(resolve));x.db.close();}
});
