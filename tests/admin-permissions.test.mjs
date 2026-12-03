import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';

const PASSWORD='Strong Test Password 123!';
async function setup(){
 const db=migrate(openDb(':memory:'));
 for(const [email,role] of [['root@permissions.test','SUPER_ADMIN'],['manager@permissions.test','BUSINESS_ADMIN'],['buyer@permissions.test','CUSTOMER']]){
  createUser(db,{email,displayName:role,password:PASSWORD,role,verified:true});
 }
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {db,server,base:'http://127.0.0.1:'+server.address().port};
}
async function call(base,path,{cookie,csrf,method='GET',body}={}){
 const response=await fetch(base+path,{method,headers:{...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,body:await response.json()};
}
async function login(base,email){
 const result=await call(base,'/api/v1/auth/login',{method:'POST',body:{email,password:PASSWORD}});
 assert.equal(result.status,200);
 const cookie=result.body&&result.body.user?null:null;
 return result;
}
async function session(base,email){
 const response=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:PASSWORD})});
 assert.equal(response.status,200);
 return {cookie:response.headers.get('set-cookie').split(';')[0],csrf:(await response.json()).csrf};
}
test('management APIs enforce staff and super-admin boundaries and return consistent missing-resource statuses',async()=>{
 const {db,server,base}=await setup();
 try{
  const customer=await session(base,'buyer@permissions.test');
  const manager=await session(base,'manager@permissions.test');
  const admin=await session(base,'root@permissions.test');
  assert.equal((await call(base,'/api/v1/admin/management/categories',{cookie:customer.cookie})).status,403);
  assert.equal((await call(base,'/api/v1/admin/management/categories',{cookie:manager.cookie})).status,200);
  assert.equal((await call(base,'/api/v1/admin/management/pages',{cookie:manager.cookie})).status,403);
  assert.equal((await call(base,'/api/v1/admin/management/categories',{cookie:admin.cookie,csrf:admin.csrf,method:'PATCH',body:{}})).status,405);
  assert.equal((await call(base,'/api/v1/admin/management/categories/missing',{cookie:admin.cookie,method:'DELETE',csrf:admin.csrf})).status,404);
  assert.equal((await call(base,'/api/v1/admin/management/products/missing',{cookie:admin.cookie,method:'DELETE',csrf:admin.csrf})).status,404);
  assert.equal((await call(base,'/api/v1/admin/management/pages/missing',{cookie:admin.cookie,method:'DELETE',csrf:admin.csrf})).status,404);
  assert.equal((await call(base,'/api/v1/admin/management/media/missing',{cookie:admin.cookie,method:'DELETE',csrf:admin.csrf})).status,404);
  assert.equal((await call(base,'/api/v1/admin/management/not-a-resource',{cookie:admin.cookie})).status,404);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});
