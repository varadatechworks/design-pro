import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {migrateAdmin,getRateCard,publicCatalog} from '../apps/api/admin-management.mjs';

test('rate-card selection ignores inactive and future versions and picks the latest effective record',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  migrateAdmin(db);
  assert.deepEqual(getRateCard(db)._components,[]);
  const category='rigid-box',stamp='2026-01-01T00:00:00.000Z';
  const insert=db.prepare('INSERT INTO pricing_rate_cards(id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,discount_bps,discount_min_qty,effective_from,active,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  insert.run('rate-old',category,1000,100,2500,1800,0,1,'2024-01-01',1,'tester',stamp);
  insert.run('rate-latest',category,2000,200,3000,1200,500,10,'2025-01-01',1,'tester',stamp);
  insert.run('rate-inactive',category,3000,300,3500,1800,0,1,'2025-06-01',0,'tester',stamp);
  insert.run('rate-future',category,4000,400,4000,1800,0,1,'2999-01-01',1,'tester',stamp);
  const rates=getRateCard(db);
  assert.deepEqual(rates[category],{baseUnitMinor:2000,setupMinor:200,marginBps:3000,gstBps:1200,discountBps:500,discountMinQty:10});
 }finally{db.close();}
});

test('public catalog excludes inactive products and products belonging to archived categories',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  migrateAdmin(db);
  const stamp=new Date().toISOString();
  db.prepare('INSERT INTO catalog_categories(id,name,tag,icon,base_minor,setup_minor,lead_days,materials,finishes,kind,active,sort_order,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .run('hidden-category','Hidden','', 'box',0,0,1,'["greyboard"]','["matte"]','box',0,99,stamp);
  const insert=db.prepare('INSERT INTO catalog_products(id,category_id,name,slug,description,sku,image_url,specifications,active,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  insert.run('visible-product','rigid-box','Visible','visible-product','','','','{}',1,1,stamp,stamp);
  insert.run('inactive-product','rigid-box','Inactive','inactive-product','','','','{}',0,2,stamp,stamp);
  insert.run('archived-category-product','hidden-category','Archived category','archived-category-product','','','','{}',1,3,stamp,stamp);
  const catalog=publicCatalog(db);
  const ids=catalog.products.map(item=>item.id);
  assert.ok(ids.includes('visible-product'));
  assert.ok(!ids.includes('inactive-product'));
  assert.ok(!ids.includes('archived-category-product'));
  assert.ok(!catalog.categories.some(item=>item.id==='hidden-category'));
 }finally{db.close();}
});
