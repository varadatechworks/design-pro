import {randomBytes,createHash} from 'node:crypto';
import {openDb,migrate as migrateCore,now,newId} from '../apps/api/db.mjs';
import {migrateAdmin} from '../apps/api/admin-management.mjs';
import {createUser,getUser} from '../apps/api/auth.mjs';
import {CATEGORIES} from '../packages/core/catalog.mjs';

const db=migrateAdmin(migrateCore(openDb()));
const timestamp=now();
const marker='local-demo-seed-v1';
const exists=db.prepare('SELECT value FROM settings WHERE key=?').get('demo_seed_version');
if(exists?.value===marker){
 console.log('DesignPro demo data is already present. No changes made.');
 db.close();
 process.exit(0);
}
const adminEmail=String(process.env.BOOTSTRAP_EMAIL||'').trim().toLowerCase();
const admin=(adminEmail&&getUser(db,adminEmail))||db.prepare("SELECT * FROM users WHERE role='SUPER_ADMIN' AND status='active' ORDER BY created_at LIMIT 1").get();
if(!admin||admin.role!=='SUPER_ADMIN'){
 console.error('Bootstrap a local Super Admin first with npm run admin:bootstrap, then rerun this command.');
 db.close();
 process.exit(1);
}
const customerEmail='demo.customer@designpro.local';
const salesEmail='demo.sales@designpro.local';
let customer=getUser(db,customerEmail);
let sales=getUser(db,salesEmail);
const password=process.env.DEMO_USER_PASSWORD||randomBytes(24).toString('base64url');
const id=(prefix)=>newId(prefix);
const insert=(sql,...values)=>db.prepare(sql).run(...values);
const date=(daysAgo=0)=>new Date(Date.now()-daysAgo*86400000).toISOString();
try{
 db.exec('BEGIN IMMEDIATE');
 if(!customer)customer=createUser(db,{email:customerEmail,password,displayName:'Aarav Demo Customer',role:'CUSTOMER',verified:true});
 if(!sales)sales=createUser(db,{email:salesEmail,password,displayName:'Meera Demo Sales',role:'SALES',verified:true});

 // Expired, deliberately unusable session row demonstrates the session schema without creating a login.
 insert('INSERT OR IGNORE INTO sessions VALUES (?,?,?,?,?)',id('ses'),customer.id,createHash('sha256').update(randomBytes(32)).digest('hex'),date(2),date(9));
 insert('INSERT OR IGNORE INTO custom_roles VALUES (?,?,?,?,?,?)','DEMO_SUPPORT','Demo Support',JSON.stringify({tickets:['view','create','edit'],orders:['view']}),'active',admin.id,timestamp);

 for(let i=0;i<CATEGORIES.length;i++){
  const c=CATEGORIES[i],productId='demo-product-'+c.id,slug='demo-'+c.id;
  insert('INSERT OR IGNORE INTO catalog_products (id,category_id,name,slug,description,sku,image_url,specifications,active,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
   productId,c.id,'Demo '+c.name,'demo-'+slug,'Sample catalogue item for local admin UAT. Replace with approved product details.','DEMO-'+String(i+1).padStart(3,'0'),'https://images.unsplash.com/photo-1544816155-12df9643f363?w=900',JSON.stringify({sample:true,dimensionsMm:{length:240,width:180,height:80},note:'Illustrative data only'}),1,100+i,timestamp,timestamp);
  insert('INSERT OR IGNORE INTO pricing_rate_cards (id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,discount_bps,discount_min_qty,effective_from,active,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
   'demo-rate-'+c.id,c.id,Math.max(100,c.base),Math.max(0,c.setup),2500,1800,500,100,'2026-01-01',1,admin.id,timestamp);
 }
 const components=[
  ['DEMO-MATERIAL','Demo board material','material','sqm',12500,'always'],
  ['DEMO-KIT','Demo kit assembly','kit','piece',4500,'always'],
  ['DEMO-PRESS','Demo press operation','production','hour',18000,'always'],
  ['DEMO-PACK','Demo protective packing','packing','carton',2200,'always'],
  ['DEMO-OVERHEAD','Demo production overhead','overhead','flat',7500,'always'],
  ['DEMO-FREIGHT','Demo freight allowance','shipping','destination',35000,'always']
 ];
 for(const [code,label,scope,basis,rate,condition] of components){
  insert('INSERT OR IGNORE INTO pricing_cost_components (id,code,label,scope,category_id,material_id,option_id,condition,basis,rate_minor,factor_milli,waste_bps,effective_from,active,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
   'demo-cost-'+code,code,label,scope,null,null,null,condition,basis,rate,1000,300,'2026-01-01',1,admin.id,timestamp);
 }
 const pages=[
  ['about','About DesignPro','A local demonstration page for the DesignPro admin console.'],
  ['faq','Frequently asked questions','Sample FAQ content. Confirm all commercial, production and delivery commitments before publishing.'],
  ['shipping-policy','Shipping policy','Illustrative shipping policy for local UAT only. Replace with approved business terms.']
 ];
 for(const [slug,title,body] of pages)insert('INSERT OR IGNORE INTO cms_pages (id,slug,title,body,meta_title,meta_description,published,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
  'demo-page-'+slug,slug,title,body,title,'Local demonstration content',1,admin.id,timestamp);
 insert('INSERT OR IGNORE INTO media_assets (id,name,url,alt_text,created_by,created_at,data_url,mime_type,size_bytes) VALUES (?,?,?,?,?,?,?,?,?)',
  'demo-media-box','Demo packaging photograph','https://images.unsplash.com/photo-1544816155-12df9643f363?w=1200','Illustrative stationery and packaging photograph',admin.id,timestamp,null,'image/jpeg',0);

 const config={categoryId:'education-kit',material:'kraft',finish:'matte',length:240,width:180,height:80,quantity:100,deliveryState:'Karnataka',destinations:1,includeShipping:true};
 const estimate={status:'indicative',currency:'INR',subtotalMinor:1250000,setupMinor:95000,shippingMinor:35000,taxMinor:248400,totalMinor:1628400,validUntil:new Date(Date.now()+14*86400000).toISOString(),config};
 const quoteIds=[id('qte'),id('qte'),id('qte')];
 const orderIds=[id('ord'),id('ord'),id('ord')];
 const proofIds=[id('prf'),id('prf'),id('prf')];
 const statuses=['firm','accepted','accepted'];
 for(let i=0;i<3;i++){
  const t=date(3-i),qStatus=statuses[i];
  insert('INSERT INTO quotes (id,user_id,organization_id,status,configuration,estimate,version,firm_total_minor,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
   quoteIds[i],customer.id,null,qStatus,JSON.stringify({...config,quantity:100+i*50}),JSON.stringify({...estimate,totalMinor:estimate.totalMinor+i*125000}),i===0?1:2,i===0?null:estimate.totalMinor+i*125000,new Date(Date.now()+14*86400000).toISOString(),t,t);
  const orderStatus=['pending_payment','pending_proof','shipped'][i];
  insert('INSERT INTO orders (id,quote_id,user_id,status,total_minor,currency,proof_id,address,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
   orderIds[i],quoteIds[i],customer.id,orderStatus,estimate.totalMinor+i*125000,'INR',proofIds[i],'Aarav Demo Customer, 12 Sample Road, Bengaluru, Karnataka 560001',t,t);
  insert('INSERT INTO proofs (id,order_id,version,status,notes,approved_by,approved_at,created_at) VALUES (?,?,?,?,?,?,?,?)',
   proofIds[i],orderIds[i],1,['draft','customer_pending','approved'][i],['Awaiting artwork preparation','Customer review requested','Approved sample artwork for UAT'][i],i===2?customer.id:null,i===2?t:null,t);
  insert('INSERT INTO order_destinations (id,order_id,recipient,address,phone,quantity,created_at) VALUES (?,?,?,?,?,?,?)',
   'demo-destination-'+i,orderIds[i],'Aarav Demo Customer','12 Sample Road, Bengaluru, Karnataka 560001','9000000000',100+i*50,t);
 }
 const pendingPaymentId=id('pay');
 insert('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)',pendingPaymentId,orderIds[1],'uat_simulator',null,null,250000,'initiated',date(1),date(1));
 const paymentId=id('pay');
 insert('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)',paymentId,orderIds[2],'uat_simulator',null,null,estimate.totalMinor,'captured',date(1),date(1));
 insert('INSERT INTO refunds (id,order_id,payment_id,requested_minor,fee_minor,refund_minor,status,requested_by,approved_by,reason,provider_refund_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  id('ref'),orderIds[2],paymentId,50000,5000,45000,'requested',customer.id,null,'Demo partial refund request — no real money movement',null,date(0),date(0));
 const shipmentId=id('shp');
 insert('INSERT INTO shipments (id,order_id,carrier,tracking_number,status,address,created_at,updated_at,destination_id,quantity) VALUES (?,?,?,?,?,?,?,?,?,?)',
  shipmentId,orderIds[2],'Demo Courier','DEMO-TRACK-0003','in_transit','12 Sample Road, Bengaluru, Karnataka 560001',date(1),date(0),'demo-destination-2',200);
 insert('INSERT INTO shipment_events VALUES (?,?,?,?,?,?)',id('evt'),shipmentId,'in_transit','Bengaluru, Karnataka','Demo tracking event; not a real carrier scan.',date(0));
 insert('INSERT INTO work_orders VALUES (?,?,?,?,?,?,?)',id('job'),orderIds[2],'Digital Press 01','completed',200,'Demo production job card for admin UAT.',date(1));
 const inventory=[
  ['demo-stock-greyboard','Greyboard 2 mm','sheets',1250,100],
  ['demo-stock-kraft','Kraft paper  kraft 120 GSM','kg',420,75],
  ['demo-stock-foil','Gold foil roll','rolls',18,5],
  ['demo-stock-adhesive','Packaging adhesive','litres',65,15]
 ];
 for(const [invId,name,unit,available,reorder] of inventory)insert('INSERT OR IGNORE INTO inventory VALUES (?,?,?,?,?,?,?)',invId,name,unit,available,0,reorder,timestamp);
 insert('INSERT INTO qc_inspections VALUES (?,?,?,?,?,?,?)',id('qc'),orderIds[2],admin.id,'passed',10,'Demo QC pass record. Validate against actual inspection criteria.',date(0));
 const ticketId=id('tkt');
 insert('INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?)',ticketId,orderIds[2],customer.id,'delivery','open','Demo delivery status enquiry',date(0),date(0));
 insert('INSERT INTO ticket_messages VALUES (?,?,?,?,?)',id('msg'),ticketId,customer.id,'Could you please confirm the expected delivery date?',date(0));
 insert('INSERT INTO webhooks VALUES (?,?,?,?)','demo-webhook-uat-001','uat_simulator',createHash('sha256').update('designpro-local-demo-webhook').digest('hex'),timestamp);
 for(const [key,value] of Object.entries({company_name:'DesignPro Demo Studio',company_email:'hello@designpro.local',company_phone:'+91 90000 00000',company_address:'Bengaluru, Karnataka, India',gstin:'29ABCDE1234F1Z5',fulfilment_default:'Karnataka'}))
  insert('INSERT OR IGNORE INTO settings VALUES (?,?,?)',key,value,timestamp);
 insert('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?)',id('aud'),admin.id,'demo.seed.completed','demo','local-demo-seed-v1',JSON.stringify({source:'local-only',sample:true}),timestamp);
 insert('INSERT INTO settings VALUES (?,?,?)','demo_seed_version',marker,timestamp);
 db.exec('COMMIT');
 console.log('Seeded local DesignPro demo records across all 26 tables.');
 console.log('Admin: use your existing Super Admin login at http://localhost:8787/admin');
 console.log('Demo customer record:',customerEmail,'(account created for linked sample records; password is not displayed).');
 console.log('All payment, refund, shipment, QC and webhook rows are illustrative UAT data only.');
}catch(error){
 try{db.exec('ROLLBACK');}catch{}
 console.error('Demo seeding failed:',error.message);
 process.exitCode=1;
}finally{db.close();}
