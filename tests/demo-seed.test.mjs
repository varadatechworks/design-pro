import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {openDb} from '../apps/api/db.mjs';

test('local demo seeder fills every DesignPro table and is idempotent',()=>{
 const dir=mkdtempSync(join(tmpdir(),'designpro-demo-seed-'));
 const database=join(dir,'demo.sqlite');
 const env={...process.env,DATABASE_FILE:database,BOOTSTRAP_EMAIL:'admin@designpro.local',BOOTSTRAP_PASSWORD:'LocalDemoAdmin!2026'};
 const run=(file)=>spawnSync(process.execPath,[file],{cwd:process.cwd(),env,encoding:'utf8'});
 try{
  const bootstrap=run('apps/api/bootstrap.mjs');
  assert.equal(bootstrap.status,0,bootstrap.stderr||bootstrap.stdout);
  const first=run('scripts/seed-demo.mjs');
  assert.equal(first.status,0,first.stderr||first.stdout);
  const db=openDb(database);
  const tables=['users','custom_roles','sessions','quotes','orders','proofs','payments','refunds','shipments','shipment_events','work_orders','inventory','audit_events','webhooks','settings','order_destinations','qc_inspections','tickets','ticket_messages','catalog_categories','catalog_products','pricing_rate_cards','pricing_cost_components','cms_pages','site_content','media_assets'];
  const counts=Object.fromEntries(tables.map(name=>[name,db.prepare('SELECT COUNT(*) AS count FROM '+name).get().count]));
  db.close();
  for(const [name,count] of Object.entries(counts))assert.ok(count>0, name+' should contain sample rows');
  const second=run('scripts/seed-demo.mjs');
  assert.equal(second.status,0,second.stderr||second.stdout);
  assert.match(second.stdout,/already present/);
  const verify=openDb(database);
  for(const [name,count] of Object.entries(counts))assert.equal(verify.prepare('SELECT COUNT(*) AS count FROM '+name).get().count,count,name+' should not duplicate on rerun');
  verify.close();
 }finally{rmSync(dir,{recursive:true,force:true});}
});
