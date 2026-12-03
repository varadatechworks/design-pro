import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate,runAtomic,record,now} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';
import {migrateAdmin} from '../apps/api/admin-management.mjs';
import {estimate} from '../packages/core/estimate.mjs';
import {normalizeDestinations,shipmentCoverage} from '../packages/core/fulfillment.mjs';
import {remainingRefundableMinor,planRefund,nextRefundState} from '../packages/skeleton/refunds.mjs';
import {verifyWebhook,verifyCheckoutSignature} from '../packages/skeleton/signatures.mjs';
import {createWorkflow,transition} from '../packages/skeleton/workflow.mjs';

test('shared workflow definitions reject invalid contracts and preserve authorized transition metadata',()=>{
 assert.throws(()=>createWorkflow({initial:'',transitions:{}}),/definition required/);
 assert.throws(()=>createWorkflow({initial:'draft',transitions:null}),/definition required/);
 const workflow=createWorkflow({initial:'draft',transitions:{draft:['submitted'],submitted:[]}});
 assert.deepEqual(workflow.statuses,['draft','submitted']);
 assert.throws(()=>transition(workflow,'draft','submitted'),/not authorized/);
 assert.throws(()=>transition(workflow,'draft','approved',{actorId:'staff',allowed:true}),/Invalid status/);
 const result=transition(workflow,'draft','submitted',{actorId:'staff',allowed:true,reason:'  Ready for review  '});
 assert.deepEqual({from:result.from,to:result.to,actorId:result.actorId,reason:result.reason},{from:'draft',to:'submitted',actorId:'staff',reason:'Ready for review'});
 assert.ok(Number.isFinite(Date.parse(result.at)));
});

test('gateway signature helpers fail closed for malformed bodies, signatures and secrets',()=>{
 const secret='unit-test-secret-with-at-least-16-chars';
 assert.equal(verifyWebhook({},'a'.repeat(64),secret),false);
 assert.equal(verifyWebhook('body','bad',secret),false);
 assert.equal(verifyWebhook('body','a'.repeat(64),'short'),false);
 assert.equal(verifyCheckoutSignature({orderId:'',paymentId:'p',signature:'a'.repeat(64),secret}),false);
 assert.equal(verifyCheckoutSignature({orderId:'o',paymentId:'',signature:'a'.repeat(64),secret}),false);
 assert.equal(verifyCheckoutSignature({orderId:'o',paymentId:'p',signature:'a'.repeat(64),secret:'short'}),false);
 assert.equal(verifyCheckoutSignature({orderId:'o',paymentId:'p',signature:'a'.repeat(64),secret}),false);
});

test('refund ledger rejects invalid balances, deductions, actors and terminal transitions',()=>{
 assert.equal(remainingRefundableMinor({capturedMinor:1000}),1000);
 assert.throws(()=>remainingRefundableMinor({capturedMinor:1000,settledRefundsMinor:1001}),/exceeds/);
 assert.throws(()=>remainingRefundableMinor({capturedMinor:-1}),/Invalid captured amount/);
 assert.throws(()=>planRefund({capturedMinor:1000,requestedMinor:0,reason:'Valid reason',actorId:'staff'}),/exceeds/);
 assert.throws(()=>planRefund({capturedMinor:1000,requestedMinor:100,feeDeductionMinor:101,reason:'Valid reason',actorId:'staff'}),/exceeds/);
 assert.throws(()=>planRefund({capturedMinor:1000,requestedMinor:100,reason:'no',actorId:'staff'}),/reason/);
 assert.throws(()=>planRefund({capturedMinor:1000,requestedMinor:100,reason:'Valid reason',actorId:''}),/reason/);
 assert.equal(nextRefundState('failed','approved'),'approved');
 assert.throws(()=>nextRefundState('succeeded','failed'),/Invalid refund transition/);
});

test('fulfilment validates all optional destination and shipment edge cases',()=>{
 assert.throws(()=>normalizeDestinations({quantity:0,expectedCount:1,address:'123 Main Street Bengaluru'}),/Invalid quote/);
 assert.throws(()=>normalizeDestinations({quantity:2,expectedCount:2,address:'123 Main Street Bengaluru'}),/requires destination/);
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,address:'short'}),/Complete delivery address/);
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:'bad'}),/Destination count/);
 const base={recipient:'Buyer One',address:'123 Main Road, Bengaluru 560001',quantity:1};
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[null]}),/Invalid destination/);
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,phone:'bad'}]}),/Invalid contact/);
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,quantity:2}]}),/exceed/);
 assert.throws(()=>normalizeDestinations({quantity:2,expectedCount:1,destinations:[base]}),/must equal/);
 assert.equal(shipmentCoverage({destinations:[],shipments:[]}),false);
 assert.equal(shipmentCoverage({destinations:[{id:'a',quantity:2}],shipments:[{destination_id:'a',quantity:2,status:'unknown'}]}),false);
});

test('design studio normalization supports legacy face text and validates artwork metadata',()=>{
 const result=estimate({categoryId:'rigid-box',quantity:10,designStudio:{
  shape:'cube',faceTexts:{front:'  Front panel  '},artworkFiles:{front:{fileName:'front.png',sizeBytes:128,mimeType:'image/png'}},aiConcept:'Chocolate direction'
 }});
 assert.equal(result.config.designStudio.shape,'cube');
 assert.equal(result.config.designStudio.faceTexts.front,'Front panel');
 assert.equal(result.config.designStudio.textLayers.front[0].text,'Front panel');
 assert.equal(result.config.designStudio.artworkFiles.front.sizeBytes,128);
 assert.equal(result.config.designStudio.aiConcept,'Chocolate direction');
 assert.throws(()=>estimate({categoryId:'rigid-box',quantity:10,designStudio:[]}),/must be an object/);
 assert.throws(()=>estimate({categoryId:'rigid-box',quantity:10,designStudio:{faceTypography:{front:{fontFamily:'unknown'}}}}),/font family/);
 assert.throws(()=>estimate({categoryId:'rigid-box',quantity:10,designStudio:{artworkFiles:{front:{fileName:'',sizeBytes:0}}}}),/filename/);
});

test('SQLite admin migration upgrades a legacy unique-category rate table without losing rates',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  migrateAdmin(db);
  db.exec('DROP TABLE pricing_rate_cards');
  db.exec(`CREATE TABLE pricing_rate_cards(
   id TEXT PRIMARY KEY,category_id TEXT NOT NULL UNIQUE,base_unit_minor INTEGER NOT NULL,setup_minor INTEGER NOT NULL,
   margin_bps INTEGER NOT NULL DEFAULT 2500,gst_bps INTEGER NOT NULL DEFAULT 1800,effective_from TEXT NOT NULL,
   active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL
  )`);
  db.prepare('INSERT INTO pricing_rate_cards(id,category_id,base_unit_minor,setup_minor,effective_from,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)')
   .run('legacy-rate','rigid-box',12345,6789,'2026-01-01','migration-test','2026-01-01T00:00:00.000Z');
  migrateAdmin(db);
  const upgraded=db.prepare('SELECT * FROM pricing_rate_cards WHERE id=?').get('legacy-rate');
  assert.equal(upgraded.base_unit_minor,12345);
  assert.equal(upgraded.setup_minor,6789);
  assert.equal(upgraded.discount_bps,0);
  assert.equal(upgraded.discount_min_qty,1);
  const unique=db.prepare("PRAGMA index_list('pricing_rate_cards')").all().filter(x=>x.unique);
  assert.ok(unique.some(index=>db.prepare('PRAGMA index_info('+JSON.stringify(index.name)+')').all().map(x=>x.name).join(',')==='category_id,effective_from'));
 }finally{db.close();}
});

test('SQLite helpers preserve null records and roll back failed atomic operations',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  assert.equal(record(null),null);
  assert.deepEqual(record({id:'x',configuration:'{"ok":true}'},['configuration']),{id:'x',configuration:{ok:true}});
  assert.throws(()=>record({configuration:'not-json'},['configuration']));
  assert.throws(()=>runAtomic(db,()=>{db.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)').run('rollback','yes','now');throw new Error('abort');}),/abort/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM settings WHERE key=?').get('rollback').n,0);
  runAtomic(db,()=>db.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)').run('commit','yes','now'));
  assert.equal(db.prepare('SELECT value FROM settings WHERE key=?').get('commit').value,'yes');
 }finally{db.close();}
});


async function withEnvironment(values,run){
 const previous=Object.fromEntries(Object.keys(values).map(key=>[key,process.env[key]]));
 for(const [key,value] of Object.entries(values)){if(value===null)delete process.env[key];else process.env[key]=value;}
 try{return await run();}finally{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
}

test('customer quote listing deserializes stored configuration and estimate snapshots',async()=>{
 const db=migrate(openDb(':memory:'));
 const user=createUser(db,{email:'quote-list@test.example',displayName:'Quote List Buyer',password:'A strong test password !',verified:true});
 const stamp=new Date().toISOString();
 db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('quote-list-1',user.id,'indicative',JSON.stringify({categoryId:'rigid-box',quantity:10}),JSON.stringify({totalMinor:12000}),new Date(Date.now()+86400000).toISOString(),stamp,stamp);
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'quote-list@test.example',password:'A strong test password !'})});
  assert.equal(login.status,200);const auth=await login.json(),cookie=login.headers.get('set-cookie').split(';')[0];
  const response=await fetch(base+'/api/v1/quotes',{headers:{cookie}});
  assert.equal(response.status,200);const data=await response.json();
  assert.equal(data.quotes[0].configuration.categoryId,'rigid-box');
  assert.equal(data.quotes[0].estimate.totalMinor,12000);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});

test('payment confirmation validates intent, signature, provider capture and duplicate settlement',async()=>{
 const settings={PAYMENTS_ENABLED:'true',RAZORPAY_KEY_ID:'rzp_test_key',RAZORPAY_KEY_SECRET:'test_payment_secret_123456',REQUIRE_VERIFIED_EMAIL_FOR_CHECKOUT:'true'};
 await withEnvironment(settings,async()=>{
  const db=migrate(openDb(':memory:'));
  const user=createUser(db,{email:'confirm@test.example',displayName:'Payment Buyer',password:'A strong test password !',verified:true});
  const stamp=new Date().toISOString();
  db.prepare('INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
   .run('confirm-quote',user.id,'accepted','{}','{}',new Date(Date.now()+86400000).toISOString(),stamp,stamp);
  db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
   .run('confirm-order','confirm-quote',user.id,'pending_payment',100000,'10 Main Road, Bengaluru 560040',stamp,stamp);
  db.prepare('INSERT INTO payments(id,order_id,provider,provider_order_id,amount_minor,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
   .run('confirm-intent','confirm-order','razorpay','provider-order-1',100000,'initiated',stamp,stamp);
  const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port,originalFetch=globalThis.fetch;
  try{
   const login=await originalFetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'confirm@test.example',password:'A strong test password !'})});
   assert.equal(login.status,200);const auth=await login.json(),cookie=login.headers.get('set-cookie').split(';')[0];
   const post=async body=>originalFetch(base+'/api/v1/payments/confirm',{method:'POST',headers:{cookie,'Content-Type':'application/json','x-csrf-token':auth.csrf},body:JSON.stringify(body)});
   const missing=await post({intentId:'missing',providerPaymentId:'provider-payment-1',signature:'0'.repeat(64)});
   assert.equal(missing.status,404);
   const invalid=await post({intentId:'confirm-intent',providerPaymentId:'provider-payment-1',signature:'0'.repeat(64)});
   assert.equal(invalid.status,400);
   globalThis.fetch=async(input,init)=>{
    if(String(input).startsWith('https://api.razorpay.com/v1/payments/'))return new Response(JSON.stringify({id:'provider-payment-1',order_id:'provider-order-1',amount:100000,currency:'INR',status:'captured'}),{status:200,headers:{'Content-Type':'application/json'}});
    return originalFetch(input,init);
   };
   const {createHmac}=await import('node:crypto');
   const signature=createHmac('sha256',settings.RAZORPAY_KEY_SECRET).update('provider-order-1|provider-payment-1').digest('hex');
   const confirmed=await post({intentId:'confirm-intent',providerPaymentId:'provider-payment-1',signature});
   assert.equal(confirmed.status,200);assert.deepEqual(await confirmed.json(),{status:'captured'});
   const duplicate=await post({intentId:'confirm-intent',providerPaymentId:'provider-payment-1',signature});
   assert.equal(duplicate.status,409);
   assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get('confirm-intent').status,'captured');
  }finally{globalThis.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));db.close();}
 });
});

test('local AI reports provider timeouts separately from connection failures',async()=>{
 await withEnvironment({AI_PROVIDER:'ollama',OLLAMA_BASE_URL:'http://127.0.0.1:11434',OLLAMA_MODEL:'llama3.2:3b'},async()=>{
  const db=migrate(openDb(':memory:')),server=createServer(db),originalFetch=globalThis.fetch;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try{
   const post=()=>originalFetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:'A premium rigid box for artisan chocolate packaging',categoryId:'rigid-box'})});
   globalThis.fetch=async(input,init)=>{if(String(input)==='http://127.0.0.1:11434/api/generate')throw new Error('connection refused');return originalFetch(input,init);};
   const offline=await post();assert.equal(offline.status,503);
   globalThis.fetch=async(input,init)=>{if(String(input)==='http://127.0.0.1:11434/api/generate'){const error=new Error('timeout');error.name='TimeoutError';throw error;}return originalFetch(input,init);};
   const timeout=await post();assert.equal(timeout.status,504);
  }finally{globalThis.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));db.close();}
 });
});
