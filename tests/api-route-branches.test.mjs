import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';

const PASSWORD='Strong Route Coverage Password 123!';
function fixture(){
 const db=migrate(openDb(':memory:'));
 const admin=createUser(db,{email:'route-admin@example.test',displayName:'Route Admin',password:PASSWORD,role:'SUPER_ADMIN',verified:true});
 createUser(db,{email:'route-buyer@example.test',displayName:'Route Buyer',password:PASSWORD,verified:true});
 const server=createServer(db);
 return {db,server,admin};
}
async function serve(run){
 const {db,server,admin}=fixture();
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{return await run(base,db,admin);}finally{await new Promise(resolve=>server.close(resolve));db.close();}
}
async function request(base,path,{method='GET',cookie,csrf,body}={}){
 const response=await fetch(base+path,{method,headers:{...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function login(base,email='route-admin@example.test'){
 const result=await request(base,'/api/v1/auth/login',{method:'POST',body:{email,password:PASSWORD}});
 assert.equal(result.status,200);
 return {cookie:result.cookie,csrf:result.body.csrf,user:result.body.user};
}

test('registration, current-session, CSRF rotation and logout route branches',async()=>serve(async base=>{
 assert.equal((await request(base,'/api/v1/auth/me')).status,401);
 const registered=await request(base,'/api/v1/auth/register',{method:'POST',body:{email:'new-route-user@example.test',displayName:'New Route User',password:PASSWORD}});
 assert.equal(registered.status,201);
 assert.equal((await request(base,'/api/v1/auth/register',{method:'POST',body:{email:'new-route-user@example.test',displayName:'New Route User',password:PASSWORD}})).status,409);
 const session=await login(base,'new-route-user@example.test');
 assert.equal((await request(base,'/api/v1/auth/me',{cookie:session.cookie})).body.user.email,'new-route-user@example.test');
 const rotated=await request(base,'/api/v1/auth/csrf',{cookie:session.cookie});
 assert.equal(rotated.status,200);assert.ok(rotated.body.csrf);
 assert.equal((await request(base,'/api/v1/auth/logout',{method:'POST',cookie:session.cookie,csrf:session.csrf})).status,403);
 assert.equal((await request(base,'/api/v1/auth/logout',{method:'POST',cookie:session.cookie,csrf:rotated.body.csrf})).status,200);
 assert.equal((await request(base,'/api/v1/auth/me',{cookie:session.cookie})).status,401);
 assert.equal((await request(base,'/api/v1/auth/logout',{method:'POST'})).status,401);
}));

test('inventory routes validate input, persist stock and expose staff-only reads',async()=>serve(async base=>{
 const admin=await login(base);
 const buyer=await login(base,'route-buyer@example.test');
 assert.equal((await request(base,'/api/v1/admin/inventory',{cookie:buyer.cookie})).status,403);
 assert.equal((await request(base,'/api/v1/admin/inventory',{cookie:admin.cookie})).status,200);
 assert.equal((await request(base,'/api/v1/admin/inventory',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{name:'   '}})).status,400);
 assert.equal((await request(base,'/api/v1/admin/inventory',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{name:'Greyboard',available:-1,reorderLevel:5}})).status,400);
 assert.equal((await request(base,'/api/v1/admin/inventory',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{name:'Greyboard',available:'not-a-number',reorderLevel:5}})).status,400);
 const created=await request(base,'/api/v1/admin/inventory',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{name:'Greyboard sheets',unit:'sheets',available:120,reorderLevel:20}});
 assert.equal(created.status,201);
 const inventory=await request(base,'/api/v1/admin/inventory',{cookie:admin.cookie});
 assert.equal(inventory.body.inventory.length,1);
 assert.equal(inventory.body.inventory[0].available,120);
}));

test('custom role validation and role assignment fail closed on privileged paths',async()=>serve(async (base,db,adminRecord)=>{
 const admin=await login(base),buyer=await login(base,'route-buyer@example.test');
 const post=(body)=>request(base,'/api/v1/admin/roles',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body});
 assert.equal((await request(base,'/api/v1/admin/roles',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{code:'OPS_VIEWER',permissions:{catalog:['view']}}})).status,403);
 assert.equal((await post({code:'bad-code',permissions:{catalog:['view']}})).status,400);
 assert.equal((await post({code:'OPS_VIEWER',permissions:{catalog:['invalid']}})).status,400);
 assert.equal((await post({code:'OPS_VIEWER',permissions:{roles:['view']}})).status,403);
 assert.equal((await post({code:'OPS_VIEWER',permissions:{catalog:['view','view']}})).status,201);
 assert.equal((await post({code:'OPS_VIEWER',permissions:{catalog:['view']}})).status,409);
 const roles=await request(base,'/api/v1/admin/roles',{cookie:admin.cookie});
 assert.equal(roles.status,200);
 assert.ok(roles.body.customRoles.some(role=>role.code==='OPS_VIEWER'));
 const assign=(userId,role)=>request(base,'/api/v1/admin/users/'+userId+'/role',{method:'PUT',cookie:admin.cookie,csrf:admin.csrf,body:{role}});
 assert.equal((await assign(adminRecord.id,'CUSTOMER')).status,403);
 assert.equal((await assign('missing-user','CUSTOMER')).status,404);
 assert.equal((await assign((await db.prepare('SELECT id FROM users WHERE email=?').get('route-buyer@example.test')).id,'NOT_A_ROLE')).status,400);
 assert.equal((await assign((await db.prepare('SELECT id FROM users WHERE email=?').get('route-buyer@example.test')).id,'SUPER_ADMIN')).status,403);
 const buyerId=db.prepare('SELECT id FROM users WHERE email=?').get('route-buyer@example.test').id;
 assert.equal((await assign(buyerId,'OPS_VIEWER')).status,200);
 const audit=await request(base,'/api/v1/admin/audit',{cookie:admin.cookie});
 assert.equal(audit.status,200);
 assert.ok(audit.body.events.length>0);
}));


test('health route reports feature switches accurately without leaking configuration',async()=>serve(async base=>{
 const keys=['PAYMENTS_ENABLED','UAT_DEMO_ENABLED','AI_PROVIDER'],previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 try{
  process.env.PAYMENTS_ENABLED='true';process.env.UAT_DEMO_ENABLED='true';process.env.AI_PROVIDER='ollama';
  const enabled=await request(base,'/api/v1/health');
  assert.equal(enabled.status,200);
  assert.deepEqual({payments:enabled.body.paymentsEnabled,uat:enabled.body.uatDemoEnabled,ai:enabled.body.aiProvider},{payments:true,uat:true,ai:'ollama'});
  process.env.PAYMENTS_ENABLED='false';process.env.UAT_DEMO_ENABLED='false';process.env.AI_PROVIDER='remote';
  const disabled=await request(base,'/api/v1/health');
  assert.deepEqual({payments:disabled.body.paymentsEnabled,uat:disabled.body.uatDemoEnabled,ai:disabled.body.aiProvider},{payments:false,uat:false,ai:'disabled'});
  assert.equal(JSON.stringify(disabled.body).includes('RAZORPAY_KEY_SECRET'),false);
 }finally{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
}));
