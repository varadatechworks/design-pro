import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {openDb,migrate,now} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';
const secret='whsec_test_no_real_value_123456';
async function withWebhook(fn){
 const keys=['PAYMENTS_ENABLED','RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','RAZORPAY_WEBHOOK_SECRET'];
 const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{PAYMENTS_ENABLED:'true',RAZORPAY_KEY_ID:'rzp_test_example',RAZORPAY_KEY_SECRET:'not-a-real-secret-123456',RAZORPAY_WEBHOOK_SECRET:secret});
 const db=migrate(openDb(':memory:'));
 const user=createUser(db,{email:'refund-edge@example.test',displayName:'Refund Edge',password:'Example stronger password 123!',verified:true});
 db.prepare("INSERT INTO quotes(id,user_id,status,configuration,estimate,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run('q-edge',user.id,'accepted','{}','{}','2030-01-01T00:00:00Z',now(),now());
 db.prepare('INSERT INTO orders(id,quote_id,user_id,status,total_minor,address,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run('o-edge','q-edge',user.id,'pending_payment',100000,'10 Main Road, Bengaluru 560040',now(),now());
 db.prepare('INSERT INTO payments(id,order_id,provider,provider_order_id,provider_payment_id,amount_minor,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run('pay-edge','o-edge','razorpay','provider-order','provider-payment',100000,'captured',now(),now());
 db.prepare("INSERT INTO refunds(id,order_id,payment_id,requested_minor,fee_minor,refund_minor,status,requested_by,approved_by,reason,provider_refund_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run('refund-edge','o-edge','pay-edge',25000,2500,22500,'submitted',user.id,'finance-1','Approved customer refund','provider-refund',now(),now());
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await fn('http://127.0.0.1:'+server.address().port+'/api/v1/payments/webhook',db);}
 finally{await new Promise(resolve=>server.close(resolve));db.close();for(const k of keys){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}}
}
async function send(url,eventName,entity,id){
 const raw=JSON.stringify({event:eventName,payload:{refund:{entity}}});
 const signature=createHmac('sha256',secret).update(raw).digest('hex');
 const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-event-id':id,'x-razorpay-signature':signature},body:raw});
 return {status:response.status,body:await response.json()};
}
test('refund webhook failure, unknown events and mismatched entities are handled idempotently',async()=>withWebhook(async(url,db)=>{
 const valid={id:'provider-refund',payment_id:'provider-payment',amount:22500,currency:'INR',status:'failed'};
 const invalid=[
  ['refund.failed',{...valid,currency:'USD'},'edge-currency'],
  ['refund.failed',{...valid,id:''},'edge-no-id'],
  ['refund.failed',{...valid,id:'unmatched-refund'},'edge-unmatched'],
  ['refund.failed',{...valid,payment_id:'another-payment'},'edge-payment'],
  ['refund.failed',{...valid,amount:22501},'edge-amount']
 ];
 for(const [name,entity,id] of invalid)assert.equal((await send(url,name,entity,id)).status,200);
 assert.equal((await send(url,'refund.dispute.created',valid,'edge-unknown-event')).status,200);
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-edge').status,'submitted');
 assert.equal((await send(url,'refund.failed',valid,'edge-valid-failed')).status,200);
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-edge').status,'failed');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type='refund.failed.webhook'").get().n,1);
 assert.equal((await send(url,'refund.failed',valid,'edge-repeat-after-failure')).status,200);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type='refund.failed.webhook'").get().n,1);
}));


test('refund processed webhook settles a submitted refund once and ignores empty or late entities',async()=>withWebhook(async(url,db)=>{
 const valid={id:'provider-refund',payment_id:'provider-payment',amount:22500,currency:'INR',status:'processed'};
 assert.equal((await send(url,'refund.processed',null,'edge-processed-empty')).status,200);
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-edge').status,'submitted');
 assert.equal((await send(url,'refund.processed',valid,'edge-processed-valid')).status,200);
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-edge').status,'succeeded');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type='refund.succeeded.webhook'").get().n,1);
 assert.equal((await send(url,'refund.processed',valid,'edge-processed-valid')).status,200);
 assert.equal((await send(url,'refund.failed',{...valid,status:'failed'},'edge-failed-after-settlement')).status,200);
 assert.equal(db.prepare('SELECT status FROM refunds WHERE id=?').get('refund-edge').status,'succeeded');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type='refund.succeeded.webhook'").get().n,1);
}));
