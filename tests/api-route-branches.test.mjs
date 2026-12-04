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


test('firm quote acceptance enforces verified email, ownership and expiry before order creation',async()=>serve(async(base,db)=>{
 const prior=process.env.REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT;
 try{
  const unverified=createUser(db,{email:'unverified-accept@example.test',displayName:'Unverified Buyer',password:PASSWORD,verified:false});
  const buyer=await login(base,'unverified-accept@example.test'),admin=await login(base);
  const quote=await request(base,'/api/v1/quotes',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{categoryId:'rigid-box',quantity:10}});
  assert.equal(quote.status,201);
  const firm=await request(base,'/api/v1/quotes/'+quote.body.id+'/firm',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{firmTotalMinor:50000,reviewNotes:'Reviewed stock, manufacturing tolerances and delivery requirements'}});
  assert.equal(firm.status,200);
  process.env.REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT='true';
  assert.equal((await request(base,'/api/v1/quotes/'+quote.body.id+'/accept',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{}})).status,403);
  db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(unverified.id);
  db.prepare('UPDATE quotes SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',quote.body.id);
  assert.equal((await request(base,'/api/v1/quotes/'+quote.body.id+'/accept',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{}})).status,409);
  db.prepare('UPDATE quotes SET expires_at=? WHERE id=?').run(new Date(Date.now()+86400000).toISOString(),quote.body.id);
  assert.equal((await request(base,'/api/v1/quotes/'+quote.body.id+'/accept',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{}})).status,200);
 }finally{if(prior===undefined)delete process.env.REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT;else process.env.REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT=prior;}
}));

test('order cancellation is blocked until captured payment obligations are fully refunded',async()=>serve(async(base,db)=>{
 const admin=await login(base),stamp=new Date().toISOString(),expires=new Date(Date.now()+86400000).toISOString();
 const insertQuote=db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
 const insertOrder=db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
 const user=db.prepare("SELECT id FROM users WHERE email='route-admin@example.test'").get();
 for(const [quoteId,orderId] of [['cancel-q1','cancel-o1'],['cancel-q2','cancel-o2']]){
  insertQuote.run(quoteId,user.id,'accepted',JSON.stringify({quantity:2,destinationCount:1}),JSON.stringify({totalMinor:100000}),expires,stamp,stamp);
  insertOrder.run(orderId,quoteId,user.id,'pending_payment',100000,'42 Main Road, Bengaluru Karnataka 560040',stamp,stamp);
 }
 db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)').run('cancel-pay','cancel-o1','uat_simulator',null,null,100000,'captured',stamp,stamp);
 const cancel=(id)=>request(base,'/api/v1/orders/'+id+'/transition',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{to:'cancelled',reason:'Customer cancellation approved'}});
 assert.equal((await cancel('cancel-o1')).status,409);
 db.prepare('INSERT INTO refunds(id,order_id,payment_id,requested_minor,fee_minor,refund_minor,status,requested_by,approved_by,reason,provider_refund_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .run('cancel-refund','cancel-o1','cancel-pay',100000,0,100000,'succeeded',user.id,'finance-1','Full approved settlement',null,stamp,stamp);
 assert.equal((await cancel('cancel-o1')).status,200);
 assert.equal((await cancel('cancel-o2')).status,200);
}));


test('administrative dashboard and user directory enforce staff access and return stable collections',async()=>serve(async base=>{
 const admin=await login(base),buyer=await login(base,'route-buyer@example.test');
 assert.equal((await request(base,'/api/v1/admin/dashboard',{cookie:buyer.cookie})).status,403);
 const dashboard=await request(base,'/api/v1/admin/dashboard',{cookie:admin.cookie});
 assert.equal(dashboard.status,200);
 assert.ok(dashboard.body.counts);
 assert.equal((await request(base,'/api/v1/admin/users',{cookie:buyer.cookie})).status,403);
 const users=await request(base,'/api/v1/admin/users',{cookie:admin.cookie});
 assert.equal(users.status,200);
 assert.ok(users.body.users.some(user=>user.email==='route-buyer@example.test'));
}));

test('database faults return a generic 500 response with a traceable request ID',async()=>serve(async(base,db)=>{
 const admin=await login(base);
 db.exec('DROP TABLE settings');
 const response=await request(base,'/api/v1/admin/management/settings',{cookie:admin.cookie});
 assert.equal(response.status,500);
 assert.equal(response.body.error,'Something went wrong while processing your request. Please try again or contact support.');
 assert.match(response.body.requestId,/^req_/);
 assert.equal(JSON.stringify(response.body).includes('no such table'),false);
}));


test('shipment allocation requires explicit destinations for split orders and excludes cancelled allocations',async()=>serve(async(base,db)=>{
 const admin=await login(base),stamp=new Date().toISOString(),expires=new Date(Date.now()+86400000).toISOString();
 db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('shipment-q',admin.user.id,'accepted',JSON.stringify({quantity:10,destinationCount:2}),JSON.stringify({totalMinor:100000}),expires,stamp,stamp);
 db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('shipment-o','shipment-q',admin.user.id,'ready_to_ship',100000,'Multiple delivery locations',stamp,stamp);
 const addDestination=db.prepare('INSERT INTO order_destinations(id,order_id,recipient,address,phone,quantity,created_at) VALUES(?,?,?,?,?,?,?)');
 addDestination.run('shipment-d1','shipment-o','Buyer One','42 Main Road, Bengaluru Karnataka 560040',null,10,stamp);
 addDestination.run('shipment-d2','shipment-o','Buyer Two','18 Lake Road, Mysuru Karnataka 570001',null,10,stamp);
 const create=(body)=>request(base,'/api/v1/shipments',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{orderId:'shipment-o',carrier:'Test Courier',trackingNumber:'DP-TEST-01',...body}});
 assert.equal((await create({})).status,400,'Split delivery requires an explicit destination');
 assert.equal((await create({destinationId:'missing-destination'})).status,400);
 const first=await create({destinationId:'shipment-d1',quantity:6});
 assert.equal(first.status,201);assert.equal(first.body.quantity,6);
 assert.equal((await create({destinationId:'shipment-d1',quantity:5})).status,409);
 const remainder=await create({destinationId:'shipment-d1',quantity:4});
 assert.equal(remainder.status,201);assert.equal(remainder.body.quantity,4);
 const cancelled=await create({destinationId:'shipment-d2',quantity:4});
 assert.equal(cancelled.status,201);
 assert.equal((await request(base,'/api/v1/shipments/'+cancelled.body.id+'/events',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{status:'cancelled',notes:'Allocation cancelled before dispatch'}})).status,200);
 const replacement=await create({destinationId:'shipment-d2'});
 assert.equal(replacement.status,201);assert.equal(replacement.body.quantity,10);
}));


test('payment initiation validates ownership, verified checkout, amount limits and gateway balance',async()=>{
 const keys=['PAYMENTS_ENABLED','RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 const originalFetch=globalThis.fetch;
 Object.assign(process.env,{PAYMENTS_ENABLED:'true',RAZORPAY_KEY_ID:'rzp_test_key',RAZORPAY_KEY_SECRET:'test_secret_value_123456',REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT:'true'});
 try{
  await serve(async(base,db)=>{
   const buyer=await login(base,'route-buyer@example.test'),admin=await login(base);
   const stamp=new Date().toISOString(),expires=new Date(Date.now()+86400000).toISOString();
   const quoteId='initiate-q',orderId='initiate-o';
   db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(quoteId,buyer.user.id,'accepted','{"quantity":10,"destinationCount":1}','{}',expires,stamp,stamp);
   db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(orderId,quoteId,buyer.user.id,'pending_payment',100000,'42 Main Road, Bengaluru Karnataka 560040',stamp,stamp);
   globalThis.fetch=async(input,init)=>{
    if(String(input)==='https://api.razorpay.com/v1/orders')return new Response(JSON.stringify({id:'gateway-order-1'}),{status:200,headers:{'Content-Type':'application/json'}});
    return originalFetch(input,init);
   };
   const initiate=(session,body)=>request(base,'/api/v1/payments/initiate',{method:'POST',cookie:session.cookie,csrf:session.csrf,body:{orderId,...body}});
   assert.equal((await initiate(admin,{})).status,403);
   assert.equal((await initiate(buyer,{amountMinor:50})).status,400);
   assert.equal((await initiate(buyer,{amountMinor:100001})).status,400);
   const created=await initiate(buyer,{amountMinor:60000});
   assert.equal(created.status,201);assert.equal(created.body.providerOrderId,'gateway-order-1');
   assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(created.body.id).status,'initiated');
   assert.equal((await initiate(buyer,{amountMinor:50000})).status,409);
   db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(orderId);
   assert.equal((await initiate(buyer,{})).status,409);
   const unverified=createUser(db,{email:'unverified-pay@example.test',displayName:'Unverified Pay',password:PASSWORD,verified:false});
   const unverifiedSession=await login(base,'unverified-pay@example.test');
   db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run('unverified-pay-q',unverified.id,'accepted','{"quantity":1,"destinationCount":1}','{}',expires,stamp,stamp);
   db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run('unverified-pay-o','unverified-pay-q',unverified.id,'pending_payment',10000,'42 Main Road, Bengaluru Karnataka 560040',stamp,stamp);
   assert.equal((await initiate(unverifiedSession,{})).status,403);
  });
 }finally{
  globalThis.fetch=originalFetch;
  for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});


test('expired firm quotes cannot be accepted or converted into orders',async()=>serve(async(base,db)=>{
 const buyer=await login(base,'route-buyer@example.test'),admin=await login(base);
 const q1=(await request(base,'/api/v1/quotes',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{categoryId:'rigid-box',quantity:4}})).body;
 assert.ok(q1.id);
 assert.equal((await request(base,`/api/v1/quotes/${q1.id}/firm`,{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{firmTotalMinor:50000,reviewNotes:'Reviewed materials and production plan'}})).status,200);
 db.prepare('UPDATE quotes SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',q1.id);
 assert.equal((await request(base,`/api/v1/quotes/${q1.id}/accept`,{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{}})).status,409);
 const q2=(await request(base,'/api/v1/quotes',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{categoryId:'rigid-box',quantity:4}})).body;
 assert.ok(q2.id);
 assert.equal((await request(base,`/api/v1/quotes/${q2.id}/firm`,{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{firmTotalMinor:50000,reviewNotes:'Reviewed materials and production plan'}})).status,200);
 assert.equal((await request(base,`/api/v1/quotes/${q2.id}/accept`,{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{}})).status,200);
 db.prepare('UPDATE quotes SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',q2.id);
 assert.equal((await request(base,'/api/v1/orders',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{quoteId:q2.id,address:'25 Main Road, Bengaluru Karnataka 560040'}})).status,409);
}));


test('refund rejection and fully deducted refunds follow distinct finance review paths',async()=>serve(async(base,db)=>{
 const admin=await login(base),stamp=new Date().toISOString(),expires=new Date(Date.now()+86400000).toISOString();
 const buyer=db.prepare("SELECT id FROM users WHERE email='route-buyer@example.test'").get();
 db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('refund-review-q',buyer.id,'accepted','{"quantity":1,"destinationCount":1}','{}',expires,stamp,stamp);
 db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('refund-review-o','refund-review-q',buyer.id,'pending_payment',10000,'42 Main Road, Bengaluru Karnataka 560040',stamp,stamp);
 db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)')
  .run('refund-review-p','refund-review-o','uat_simulator',null,null,10000,'captured',stamp,stamp);
 const insert=db.prepare('INSERT INTO refunds(id,order_id,payment_id,requested_minor,fee_minor,refund_minor,status,requested_by,reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 insert.run('refund-reject','refund-review-o','refund-review-p',5000,0,5000,'requested',buyer.id,'Customer request',stamp,stamp);
 const post=(id,action,body={})=>request(base,'/api/v1/refunds/'+id+'/'+action,{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body});
 const rejected=await post('refund-reject','reject',{reviewNotes:'Request rejected after order policy review'});
 assert.equal(rejected.status,200);assert.equal(rejected.body.status,'rejected');
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-reject').status,'rejected');
 insert.run('refund-zero','refund-review-o','refund-review-p',5000,0,5000,'requested',buyer.id,'Full deduction review',stamp,stamp);
 assert.equal((await post('refund-zero','approve',{feeMinor:5000})).status,400,'A deduction needs a meaningful explanation');
 const approved=await post('refund-zero','approve',{feeMinor:5000,reviewNotes:'Full deduction agreed under the documented cancellation terms'});
 assert.equal(approved.status,200);assert.equal(approved.body.refundMinor,0);
 const submitted=await post('refund-zero','submit');
 assert.equal(submitted.status,409,'Zero-value refunds must not be sent to a gateway');
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-zero').status,'approved');
}));


test('staff collection and detail views span customer records while customer views remain scoped',async()=>serve(async(base,db)=>{
 const admin=await login(base),buyer=await login(base,'route-buyer@example.test'),stamp=new Date().toISOString(),expires=new Date(Date.now()+86400000).toISOString();
 db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('staff-view-q',buyer.user.id,'accepted','{"quantity":5,"destinationCount":1}','{}',expires,stamp,stamp);
 db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('staff-view-o','staff-view-q',buyer.user.id,'ready_to_ship',50000,'42 Main Road, Bengaluru Karnataka 560040',stamp,stamp);
 db.prepare('INSERT INTO order_destinations(id,order_id,recipient,address,phone,quantity,created_at) VALUES(?,?,?,?,?,?,?)')
  .run('staff-view-d','staff-view-o','Buyer One','42 Main Road, Bengaluru Karnataka 560040',null,5,stamp);
 db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)')
  .run('staff-view-p','staff-view-o','uat_simulator',null,null,50000,'captured',stamp,stamp);
 db.prepare('INSERT INTO refunds(id,order_id,payment_id,requested_minor,fee_minor,refund_minor,status,requested_by,reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .run('staff-view-r','staff-view-o','staff-view-p',10000,0,10000,'requested',buyer.user.id,'Customer refund request',stamp,stamp);
 const ticket=await request(base,'/api/v1/tickets',{method:'POST',cookie:buyer.cookie,csrf:buyer.csrf,body:{orderId:'staff-view-o',category:'delivery',subject:'Delivery status update',message:'Please confirm the planned dispatch date'}});
 assert.equal(ticket.status,201);
 assert.equal((await request(base,'/api/v1/quotes',{cookie:admin.cookie})).body.quotes.length,1);
 assert.equal((await request(base,'/api/v1/quotes',{cookie:buyer.cookie})).body.quotes.length,1);
 assert.equal((await request(base,'/api/v1/orders',{cookie:admin.cookie})).body.orders.length,1);
 assert.equal((await request(base,'/api/v1/orders',{cookie:buyer.cookie})).body.orders.length,1);
 assert.equal((await request(base,'/api/v1/orders/staff-view-o',{cookie:admin.cookie})).status,200);
 assert.equal((await request(base,'/api/v1/orders/staff-view-o/timeline',{cookie:admin.cookie})).status,200);
 assert.equal((await request(base,'/api/v1/refunds',{cookie:admin.cookie})).body.refunds.length,1);
 assert.equal((await request(base,'/api/v1/refunds',{cookie:buyer.cookie})).body.refunds.length,1);
 assert.equal((await request(base,'/api/v1/tickets',{cookie:admin.cookie})).body.tickets.length,1);
 assert.equal((await request(base,'/api/v1/tickets',{cookie:buyer.cookie})).body.tickets.length,1);
 assert.equal((await request(base,'/api/v1/tickets/'+ticket.body.id,{cookie:admin.cookie})).status,200);
 const shipment=await request(base,'/api/v1/shipments',{method:'POST',cookie:admin.cookie,csrf:admin.csrf,body:{orderId:'staff-view-o',carrier:'Test Courier',trackingNumber:'STAFF-VIEW-1'}});
 assert.equal(shipment.status,201);
 assert.equal((await request(base,'/api/v1/shipments/'+shipment.body.id+'/track',{cookie:admin.cookie})).status,200);
}));
