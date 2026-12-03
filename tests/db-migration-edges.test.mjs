import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDb,migrate,audit,record,json} from '../apps/api/db.mjs';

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
