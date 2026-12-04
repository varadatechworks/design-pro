import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDb,migrate,audit,record,json} from '../apps/api/db.mjs';
import {migrateAdmin} from '../apps/api/admin-management.mjs';

function legacyDatabase(includeDestinationId=false){
 const db=openDb(':memory:');
 db.exec(`CREATE TABLE shipments(
  id TEXT PRIMARY KEY,order_id TEXT NOT NULL,carrier TEXT NOT NULL,tracking_number TEXT NOT NULL,
  status TEXT NOT NULL,address TEXT,created_at TEXT NOT NULL
  ${includeDestinationId?',destination_id TEXT':''}
 )`);
 return db;
}

test('file-backed database creates nested parent directories and remains usable',()=>{
 const root=mkdtempSync(join(tmpdir(),'designpro-db-'));
 const file=join(root,'nested','state','designpro.sqlite');
 try{
  const db=openDb(file);
  try{
   migrate(db);
   db.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)').run('probe','ok','now');
   assert.equal(db.prepare('SELECT value FROM settings WHERE key=?').get('probe').value,'ok');
  }finally{db.close();}
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('legacy shipment schemas receive both additive columns without losing records',()=>{
 const db=legacyDatabase();
 try{
  db.prepare('INSERT INTO shipments(id,order_id,carrier,tracking_number,status,created_at) VALUES(?,?,?,?,?,?)')
   .run('legacy-1','order-1','manual','track-1','prepared','2026-01-01');
  migrate(db);
  const columns=db.prepare('PRAGMA table_info(shipments)').all().map(x=>x.name);
  assert.ok(columns.includes('destination_id'));assert.ok(columns.includes('quantity'));
  assert.equal(db.prepare('SELECT id,quantity FROM shipments WHERE id=?').get('legacy-1').quantity,1);
  migrate(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shipments').get().n,1);
 }finally{db.close();}
});

test('partially upgraded shipment schema adds only the missing quantity column',()=>{
 const db=legacyDatabase(true);
 try{
  migrate(db);
  const columns=db.prepare('PRAGMA table_info(shipments)').all().map(x=>x.name);
  assert.ok(columns.includes('destination_id'));assert.ok(columns.includes('quantity'));
 }finally{db.close();}
});

test('audit and record helpers safely preserve nullable and falsey values',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  audit(db,null,'system.event','system',null,{safe:true});
  const event=db.prepare('SELECT actor_id,entity_id,detail FROM audit_events').get();
  assert.equal(event.actor_id,null);assert.equal(event.entity_id,null);assert.deepEqual(JSON.parse(event.detail),{safe:true});
  assert.deepEqual(record({zero:0,no:false,empty:'',valid:'{"ok":true}'},['zero','no','empty','valid']),{zero:0,no:false,empty:'',valid:{ok:true}});
  assert.throws(()=>json('{invalid'),SyntaxError);
 }finally{db.close();}
});


test('admin pricing migration preserves legacy components and enables all calculator cost bases',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  migrateAdmin(db);
  db.exec(`DROP TABLE pricing_cost_components;
   CREATE TABLE pricing_cost_components(
    id TEXT PRIMARY KEY,code TEXT NOT NULL,label TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('material','kit','production','packing','overhead','shipping')),
    category_id TEXT REFERENCES catalog_categories(id),material_id TEXT,option_id TEXT,
    condition TEXT NOT NULL DEFAULT 'always' CHECK(condition IN ('always','finish','printing','rush')),
    basis TEXT NOT NULL CHECK(basis IN ('sqm','piece','1000_impressions','meter','hour','flat')),
    rate_minor INTEGER NOT NULL CHECK(rate_minor>=0),factor_milli INTEGER NOT NULL DEFAULT 1000 CHECK(factor_milli>=0 AND factor_milli<=1000000),
    waste_bps INTEGER NOT NULL DEFAULT 0 CHECK(waste_bps>=0 AND waste_bps<=5000),effective_from TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL
   )`);
  db.prepare('INSERT INTO pricing_cost_components(id,code,label,scope,basis,rate_minor,effective_from,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .run('legacy-cost','legacy-cost','Legacy cost','shipping','flat',125,'2026-01-01','migration-test','2026-01-01T00:00:00.000Z');
  migrateAdmin(db);
  assert.equal(db.prepare('SELECT rate_minor FROM pricing_cost_components WHERE id=?').get('legacy-cost').rate_minor,125);
  const insert=db.prepare('INSERT INTO pricing_cost_components(id,code,label,scope,basis,rate_minor,effective_from,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
  for(const basis of ['kg','carton','destination']){
   insert.run('new-'+basis,'new-'+basis,'New '+basis,'shipping',basis,100,'2026-01-01','migration-test','2026-01-01T00:00:00.000Z');
   assert.equal(db.prepare('SELECT basis FROM pricing_cost_components WHERE id=?').get('new-'+basis).basis,basis);
  }
  migrateAdmin(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pricing_cost_components').get().n,4);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name='idx_pricing_component_version'").get().n,1);
 }finally{db.close();}
});


test('admin migration upgrades legacy media columns and category-only rate uniqueness without losing rates',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  migrateAdmin(db);
  db.exec('DROP TABLE media_assets');
  db.exec(`CREATE TABLE media_assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,alt_text TEXT NOT NULL DEFAULT '',created_by TEXT NOT NULL,created_at TEXT NOT NULL)`);
  db.exec('DROP TABLE pricing_rate_cards');
  db.exec(`CREATE TABLE pricing_rate_cards(
   id TEXT PRIMARY KEY,category_id TEXT NOT NULL UNIQUE,base_unit_minor INTEGER NOT NULL,
   setup_minor INTEGER NOT NULL,margin_bps INTEGER NOT NULL DEFAULT 2500,gst_bps INTEGER NOT NULL DEFAULT 1800,
   effective_from TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL
  )`);
  db.prepare('INSERT INTO pricing_rate_cards(id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,effective_from,active,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run('legacy-rate','rigid-box',12500,2500,3000,1200,'2025-01-01',1,'legacy-admin','2025-01-01T00:00:00.000Z');
  migrateAdmin(db);
  const mediaColumns=db.prepare('PRAGMA table_info(media_assets)').all().map(row=>row.name);
  assert.ok(mediaColumns.includes('data_url'));assert.ok(mediaColumns.includes('mime_type'));assert.ok(mediaColumns.includes('size_bytes'));
  const rateColumns=db.prepare('PRAGMA table_info(pricing_rate_cards)').all().map(row=>row.name);
  assert.ok(rateColumns.includes('discount_bps'));assert.ok(rateColumns.includes('discount_min_qty'));
  const legacy=db.prepare('SELECT * FROM pricing_rate_cards WHERE id=?').get('legacy-rate');
  assert.equal(legacy.base_unit_minor,12500);assert.equal(legacy.discount_bps,0);assert.equal(legacy.discount_min_qty,1);
  const indexes=db.prepare("PRAGMA index_list('pricing_rate_cards')").all();
  assert.ok(indexes.some(index=>index.unique&&db.prepare('PRAGMA index_info('+JSON.stringify(index.name)+')').all().map(row=>row.name).join(',')==='category_id,effective_from'));
 }finally{db.close();}
});
