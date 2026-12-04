import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {migrateAdmin} from '../apps/api/admin-management.mjs';
import {createUser} from '../apps/api/auth.mjs';

test('production mode enforces verified checkout, secure cookies, live asset caching and disables UAT routes',async()=>{
 const keys=['NODE_ENV','UAT_DEMO_ENABLED','PAYMENTS_ENABLED','AI_PROVIDER'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 process.env.NODE_ENV='production';process.env.UAT_DEMO_ENABLED='true';process.env.PAYMENTS_ENABLED='true';process.env.AI_PROVIDER='ollama';
 const db=migrate(openDb(':memory:'));migrateAdmin(db);
 const buyer=createUser(db,{email:'production-buyer@example.test',displayName:'Production Buyer',password:'Strong Production Password 123!',verified:false});
 createUser(db,{email:'production-admin@example.test',displayName:'Production Admin',password:'Strong Production Password 123!',role:'SUPER_ADMIN',verified:true});
 const stamp=new Date().toISOString();
 db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('production-quote',buyer.id,'firm',JSON.stringify({categoryId:'rigid-box',quantity:2}),JSON.stringify({totalMinor:50000}),new Date(Date.now()+86400000).toISOString(),stamp,stamp);
 const {createServer}=await import('../apps/api/server.mjs?designpro-production-test');
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'production-buyer@example.test',password:'Strong Production Password 123!'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0],auth=await login.json();
  assert.match(login.headers.get('set-cookie'),/; Secure/);
  const health=await fetch(base+'/api/v1/health').then(response=>response.json());
  assert.equal(health.uatDemoEnabled,false);assert.equal(health.aiProvider,'ollama');
  const staticPage=await fetch(base+'/');
  assert.equal(staticPage.status,200);assert.equal(staticPage.headers.get('cache-control'),'public, max-age=300');
  const accept=await fetch(base+'/api/v1/quotes/production-quote/accept',{method:'POST',headers:{cookie,'x-csrf-token':auth.csrf,'Content-Type':'application/json'},body:'{}'});
  assert.equal(accept.status,403);
  const uat=await fetch(base+'/api/v1/admin/uat/capture-payment',{method:'POST',headers:{cookie,'x-csrf-token':auth.csrf,'Content-Type':'application/json'},body:JSON.stringify({orderId:'missing',amountMinor:1000})});
  assert.equal(uat.status,404);
 }finally{
  await new Promise(resolve=>server.close(resolve));db.close();
  for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
