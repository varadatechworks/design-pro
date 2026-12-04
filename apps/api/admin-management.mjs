import {newId,now,audit,runAtomic} from './db.mjs';
import {CATEGORIES,MATERIALS,FINISHES,KIT_ITEMS} from '../../packages/core/catalog.mjs';
import {requireActor} from './auth.mjs';

const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));return true;};
const fail=(status,message)=>Object.assign(new Error(message),{status});
async function read(req,max=50000){const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>max)throw fail(413,'Request is too large');chunks.push(c);}let x;try{x=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw fail(400,'Send a valid JSON object');}if(!x||Array.isArray(x)||typeof x!=='object')throw fail(400,'Send a JSON object');return x;}
const text=(v,label,max=180,required=true)=>{if(typeof v!=='string'||(required&&!v.trim())||v.length>max)throw fail(400,label+' is required and must be at most '+max+' characters');return v.trim();};
const int=(v,label,min=0,max=100000000)=>{if(!Number.isSafeInteger(v)||v<min||v>max)throw fail(400,label+' must be an integer between '+min+' and '+max);return v;};
const validDateOnly=value=>{if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))return false;const [year,month,day]=value.split('-').map(Number);const date=new Date(Date.UTC(year,month-1,day));return date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day;};
const slug=v=>{const s=text(v,'Slug',80).toLowerCase().replace(/[^a-z0-9-]/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'');if(!s)throw fail(400,'Slug must contain letters or numbers');return s;};
const list=(v,allowed,label)=>{if(!Array.isArray(v)||!v.length||v.some(x=>typeof x!=='string'||!allowed.includes(x)))throw fail(400,'Choose valid '+label);return [...new Set(v)];};
const categoryRow=r=>({...r,base:r.base_minor,setup:r.setup_minor,days:r.lead_days,baseMinor:r.base_minor,setupMinor:r.setup_minor,leadDays:r.lead_days,materials:JSON.parse(r.materials),finishes:JSON.parse(r.finishes),active:!!r.active});
function seed(db){
 const n=now(),ins=db.prepare('INSERT OR IGNORE INTO catalog_categories (id,name,tag,icon,base_minor,setup_minor,lead_days,materials,finishes,kind,active,sort_order,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<CATEGORIES.length;i++){const c=CATEGORIES[i];ins.run(c.id,c.name,c.tag,c.icon,c.base,c.setup,c.days,JSON.stringify(c.materials),JSON.stringify(c.finishes),c.kind,1,i,n);}
 const page=db.prepare('INSERT OR IGNORE INTO site_content (content_key,value,updated_at) VALUES (?,?,?)');
 for(const [k,v] of Object.entries({heroEyebrow:'CRAFTED WITH INTENTION · MADE TO IMPRESS',heroTitle:'Beyond ordinary. Made for wonder.',heroDescription:'Custom packaging, premium gift boxes, corporate welcome kits and precision printing — designed by you, thoughtfully made by us.',footerDescription:'Thoughtful design. Exceptional craftsmanship. A little bit of magic in every box.',contactEmail:'',contactPhone:'',announcement:''}))page.run(k,v,n);
}
function rows(db,sql,...args){return db.prepare(sql).all(...args);}
export function migrateAdmin(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS catalog_categories(id TEXT PRIMARY KEY,name TEXT NOT NULL,tag TEXT NOT NULL DEFAULT '',icon TEXT NOT NULL DEFAULT 'box',base_minor INTEGER NOT NULL DEFAULT 0,setup_minor INTEGER NOT NULL DEFAULT 0,lead_days INTEGER NOT NULL DEFAULT 0,materials TEXT NOT NULL,finishes TEXT NOT NULL,kind TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,sort_order INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS catalog_products(id TEXT PRIMARY KEY,category_id TEXT NOT NULL REFERENCES catalog_categories(id),name TEXT NOT NULL,slug TEXT NOT NULL UNIQUE,description TEXT NOT NULL DEFAULT '',sku TEXT NOT NULL DEFAULT '',image_url TEXT NOT NULL DEFAULT '',specifications TEXT NOT NULL DEFAULT '{}',active INTEGER NOT NULL DEFAULT 1,sort_order INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS pricing_rate_cards(id TEXT PRIMARY KEY,category_id TEXT NOT NULL REFERENCES catalog_categories(id),base_unit_minor INTEGER NOT NULL,setup_minor INTEGER NOT NULL,margin_bps INTEGER NOT NULL DEFAULT 2500,gst_bps INTEGER NOT NULL DEFAULT 1800,discount_bps INTEGER NOT NULL DEFAULT 0,discount_min_qty INTEGER NOT NULL DEFAULT 1,effective_from TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(category_id,effective_from));
 CREATE TABLE IF NOT EXISTS pricing_cost_components(id TEXT PRIMARY KEY,code TEXT NOT NULL,label TEXT NOT NULL,scope TEXT NOT NULL CHECK(scope IN ('material','kit','production','packing','overhead','shipping')),category_id TEXT REFERENCES catalog_categories(id),material_id TEXT,option_id TEXT,condition TEXT NOT NULL DEFAULT 'always' CHECK(condition IN ('always','finish','printing','rush')),basis TEXT NOT NULL CHECK(basis IN ('sqm','piece','1000_impressions','meter','hour','kg','carton','destination','flat')),rate_minor INTEGER NOT NULL CHECK(rate_minor>=0),factor_milli INTEGER NOT NULL DEFAULT 1000 CHECK(factor_milli>=0 AND factor_milli<=1000000),waste_bps INTEGER NOT NULL DEFAULT 0 CHECK(waste_bps>=0 AND waste_bps<=5000),effective_from TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_pricing_components_active ON pricing_cost_components(active,effective_from,scope,category_id,material_id);
 CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_component_version ON pricing_cost_components(code,scope,IFNULL(category_id,''),IFNULL(material_id,''),IFNULL(option_id,''),condition,effective_from);
 CREATE TABLE IF NOT EXISTS cms_pages(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,title TEXT NOT NULL,body TEXT NOT NULL,meta_title TEXT NOT NULL DEFAULT '',meta_description TEXT NOT NULL DEFAULT '',published INTEGER NOT NULL DEFAULT 0,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS site_content(content_key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS media_assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,alt_text TEXT NOT NULL DEFAULT '',created_by TEXT NOT NULL,created_at TEXT NOT NULL,data_url TEXT,mime_type TEXT,size_bytes INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS idx_products_category ON catalog_products(category_id,active,sort_order);
 CREATE INDEX IF NOT EXISTS idx_pages_published ON cms_pages(published,slug);
 `);
 // Expand legacy basis constraints to match the production cost calculator's supported units.
 const componentSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='pricing_cost_components'").get()?.sql||'';
 if(!componentSchema.includes("'destination'")){
  db.exec(`DROP INDEX IF EXISTS idx_pricing_components_active;
   DROP INDEX IF EXISTS idx_pricing_component_version;
   ALTER TABLE pricing_cost_components RENAME TO pricing_cost_components_legacy;
   CREATE TABLE pricing_cost_components(
    id TEXT PRIMARY KEY,code TEXT NOT NULL,label TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('material','kit','production','packing','overhead','shipping')),
    category_id TEXT REFERENCES catalog_categories(id),material_id TEXT,option_id TEXT,
    condition TEXT NOT NULL DEFAULT 'always' CHECK(condition IN ('always','finish','printing','rush')),
    basis TEXT NOT NULL CHECK(basis IN ('sqm','piece','1000_impressions','meter','hour','kg','carton','destination','flat')),
    rate_minor INTEGER NOT NULL CHECK(rate_minor>=0),factor_milli INTEGER NOT NULL DEFAULT 1000 CHECK(factor_milli>=0 AND factor_milli<=1000000),
    waste_bps INTEGER NOT NULL DEFAULT 0 CHECK(waste_bps>=0 AND waste_bps<=5000),effective_from TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL
   );
   INSERT INTO pricing_cost_components(id,code,label,scope,category_id,material_id,option_id,condition,basis,rate_minor,factor_milli,waste_bps,effective_from,active,updated_by,updated_at)
    SELECT id,code,label,scope,category_id,material_id,option_id,condition,basis,rate_minor,factor_milli,waste_bps,effective_from,active,updated_by,updated_at FROM pricing_cost_components_legacy;
   DROP TABLE pricing_cost_components_legacy;
   CREATE INDEX idx_pricing_components_active ON pricing_cost_components(active,effective_from,scope,category_id,material_id);
   CREATE UNIQUE INDEX idx_pricing_component_version ON pricing_cost_components(code,scope,IFNULL(category_id,''),IFNULL(material_id,''),IFNULL(option_id,''),condition,effective_from);
  `);
 }
 // Additive compatibility for databases created by an earlier admin-console preview.
 const mediaCols=db.prepare('PRAGMA table_info(media_assets)').all().map(c=>c.name);
 if(!mediaCols.includes('data_url'))db.exec('ALTER TABLE media_assets ADD COLUMN data_url TEXT');
 if(!mediaCols.includes('mime_type'))db.exec('ALTER TABLE media_assets ADD COLUMN mime_type TEXT');
 if(!mediaCols.includes('size_bytes'))db.exec('ALTER TABLE media_assets ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0');
 const rateCols=db.prepare('PRAGMA table_info(pricing_rate_cards)').all().map(c=>c.name);
 if(!rateCols.includes('discount_bps'))db.exec('ALTER TABLE pricing_rate_cards ADD COLUMN discount_bps INTEGER NOT NULL DEFAULT 0');
 if(!rateCols.includes('discount_min_qty'))db.exec('ALTER TABLE pricing_rate_cards ADD COLUMN discount_min_qty INTEGER NOT NULL DEFAULT 1');
 const rateIndexes=db.prepare("PRAGMA index_list('pricing_rate_cards')").all().filter(x=>x.unique);
 for(const idx of rateIndexes){const cols=db.prepare('PRAGMA index_info('+JSON.stringify(idx.name)+')').all().map(c=>c.name);if(cols.length===1&&cols[0]==='category_id'){
  db.exec("ALTER TABLE pricing_rate_cards RENAME TO pricing_rate_cards_legacy; CREATE TABLE pricing_rate_cards(id TEXT PRIMARY KEY,category_id TEXT NOT NULL REFERENCES catalog_categories(id),base_unit_minor INTEGER NOT NULL,setup_minor INTEGER NOT NULL,margin_bps INTEGER NOT NULL DEFAULT 2500,gst_bps INTEGER NOT NULL DEFAULT 1800,discount_bps INTEGER NOT NULL DEFAULT 0,discount_min_qty INTEGER NOT NULL DEFAULT 1,effective_from TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(category_id,effective_from)); INSERT INTO pricing_rate_cards(id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,effective_from,active,updated_by,updated_at) SELECT id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,effective_from,active,updated_by,updated_at FROM pricing_rate_cards_legacy; DROP TABLE pricing_rate_cards_legacy;");
  break;
 }}
 seed(db);return db;
}
export function publicCatalog(db){
 const categories=rows(db,'SELECT * FROM catalog_categories WHERE active=1 ORDER BY sort_order,name').map(categoryRow);
 const products=rows(db,'SELECT p.id,p.category_id,p.name,p.slug,p.description,p.sku,p.image_url,p.specifications FROM catalog_products p JOIN catalog_categories c ON c.id=p.category_id WHERE p.active=1 AND c.active=1 ORDER BY p.sort_order,p.name').map(p=>({...p,specifications:JSON.parse(p.specifications)}));
 return {categories,products,materials:MATERIALS,finishes:FINISHES,kitItems:KIT_ITEMS};
}
export function getRateCard(db){const out={};for(const r of rows(db,'SELECT p.* FROM pricing_rate_cards p JOIN (SELECT category_id,MAX(effective_from) effective_from FROM pricing_rate_cards WHERE active=1 AND effective_from<=? GROUP BY category_id) latest ON latest.category_id=p.category_id AND latest.effective_from=p.effective_from',now()))out[r.category_id]={baseUnitMinor:r.base_unit_minor,setupMinor:r.setup_minor,marginBps:r.margin_bps,gstBps:r.gst_bps,discountBps:r.discount_bps,discountMinQty:r.discount_min_qty};out._components=rows(db,`SELECT c.* FROM pricing_cost_components c JOIN (SELECT code,scope,COALESCE(category_id,'' ) category_key,COALESCE(material_id,'') material_key,COALESCE(option_id,'') option_key,condition,MAX(effective_from) effective_from FROM pricing_cost_components WHERE active=1 AND effective_from<=? GROUP BY code,scope,category_key,material_key,option_key,condition) latest ON latest.code=c.code AND latest.scope=c.scope AND latest.category_key=COALESCE(c.category_id,'') AND latest.material_key=COALESCE(c.material_id,'') AND latest.option_key=COALESCE(c.option_id,'') AND latest.condition=c.condition AND latest.effective_from=c.effective_from WHERE c.active=1`,now());return out;}
export async function handleAdminApi({db,req,res,pathname}){
 if(pathname==='/api/v1/site-content'&&req.method==='GET'){
  return send(res,200,{content:Object.fromEntries(rows(db,'SELECT content_key,value FROM site_content').map(x=>[x.content_key,x.value])),pages:rows(db,'SELECT slug,title,body,meta_title,meta_description FROM cms_pages WHERE published=1 ORDER BY title')});
 }
 if(pathname==='/api/v1/catalog/products'&&req.method==='GET')return send(res,200,{products:publicCatalog(db).products});
 const root='/api/v1/admin/management';
 if(!pathname.startsWith(root))return false;
 const actor=requireActor(db,req,'catalog','view',{csrf:req.method!=='GET'});
 const parts=pathname.slice(root.length).split('/').filter(Boolean),resource=parts[0]||'overview',id=parts[1];
 const grants={overview:'reports',categories:'catalog',products:'catalog',pages:'settings',content:'settings',rates:'pricing','cost-components':'pricing',media:'catalog',settings:'settings'};
 const permission=grants[resource];if(!permission)throw fail(404,'Management resource not found');
 const action=req.method==='GET'?'view':req.method==='POST'?'create':req.method==='DELETE'?'delete':'edit';
 const allowedActor=requireActor(db,req,permission,action,{csrf:req.method!=='GET'});
 if(allowedActor.role==='CUSTOMER')throw fail(403,'Staff permission required');
 if(['pages','content','settings','rates'].includes(resource)&&allowedActor.role!=='SUPER_ADMIN')throw fail(403,'Super Admin permission is required for this configuration');
 if(resource==='overview'&&req.method==='GET')return send(res,200,{counts:{categories:db.prepare('SELECT COUNT(*) n FROM catalog_categories WHERE active=1').get().n,products:db.prepare('SELECT COUNT(*) n FROM catalog_products WHERE active=1').get().n,pages:db.prepare('SELECT COUNT(*) n FROM cms_pages').get().n,media:db.prepare('SELECT COUNT(*) n FROM media_assets').get().n},recentAudit:rows(db,"SELECT event_type,entity_type,entity_id,at FROM audit_events WHERE entity_type IN ('category','product','cms_page','pricing','site_content','media') ORDER BY at DESC LIMIT 8")});
 if(resource==='categories'){
  if(req.method==='GET')return send(res,200,{categories:rows(db,'SELECT * FROM catalog_categories ORDER BY sort_order,name').map(categoryRow)});
  if(req.method==='POST'||req.method==='PUT'){
   const x=await read(req),key=id||slug(x.id||x.name);const name=text(x.name,'Category name',100),kind=text(x.kind,'Category type',20);if(!['box','kit','print','gift','uv','laser','rfq'].includes(kind))throw fail(400,'Invalid category type');
   const materials=list(x.materials,Object.keys(MATERIALS),'materials'),finishes=list(x.finishes,Object.keys(FINISHES),'finishes'),n=now();
   const data=[name,text(x.tag||'','Tagline',120,false),text(x.icon||'box','Icon',30),int(x.baseMinor,'Base rate'),int(x.setupMinor,'Setup rate'),int(x.leadDays,'Lead days',0,365),JSON.stringify(materials),JSON.stringify(finishes),kind,x.active===false?0:1,int(x.sortOrder??0,'Sort order',0,100000),n];
   if(req.method==='POST'){if(db.prepare('SELECT id FROM catalog_categories WHERE id=?').get(key))throw fail(409,'Category ID already exists');db.prepare('INSERT INTO catalog_categories(id,name,tag,icon,base_minor,setup_minor,lead_days,materials,finishes,kind,active,sort_order,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(key,...data);audit(db,actor.id,'catalog.category.created','category',key);}
   else{if(!db.prepare('SELECT id FROM catalog_categories WHERE id=?').get(key))throw fail(404,'Category not found');db.prepare('UPDATE catalog_categories SET name=?,tag=?,icon=?,base_minor=?,setup_minor=?,lead_days=?,materials=?,finishes=?,kind=?,active=?,sort_order=?,updated_at=? WHERE id=?').run(...data,key);audit(db,actor.id,'catalog.category.updated','category',key);}
   return send(res,req.method==='POST'?201:200,{id:key});
  }
  if(req.method==='DELETE'){if(!id)throw fail(400,'Category ID required');if(!db.prepare('SELECT id FROM catalog_categories WHERE id=?').get(id))throw fail(404,'Category not found');if(db.prepare('SELECT id FROM catalog_products WHERE category_id=? AND active=1 LIMIT 1').get(id))throw fail(409,'Move or delete products in this category first');db.prepare('UPDATE catalog_categories SET active=0,updated_at=? WHERE id=?').run(now(),id);audit(db,actor.id,'catalog.category.archived','category',id);return send(res,200,{id,archived:true});}
 }
 if(resource==='products'){
  if(req.method==='GET')return send(res,200,{products:rows(db,'SELECT * FROM catalog_products ORDER BY sort_order,name').map(p=>({...p,specifications:JSON.parse(p.specifications)}))});
  if(req.method==='POST'||req.method==='PUT'){
   const x=await read(req),key=id||newId('prd'),category=text(x.categoryId,'Category',80);if(!db.prepare('SELECT id FROM catalog_categories WHERE id=? AND active=1').get(category))throw fail(400,'Choose an active category');
   const productSlug=slug(x.slug||x.name);if(db.prepare('SELECT id FROM catalog_products WHERE slug=? AND id<>?').get(productSlug,id||''))throw fail(409,'Product URL slug already exists');const data=[category,text(x.name,'Product name',120),productSlug,text(x.description||'','Description',3000,false),text(x.sku||'','SKU',80,false),text(x.imageUrl||'','Image URL',1000,false),JSON.stringify(x.specifications&&typeof x.specifications==='object'&&!Array.isArray(x.specifications)?x.specifications:{}),x.active===false?0:1,int(x.sortOrder??0,'Sort order',0,100000),now()];
   if(data[5]&&!/^https:\/\//i.test(data[5])&&!/^\/api\/v1\/media\/[a-zA-Z0-9_-]+$/.test(data[5]))throw fail(400,'Product image must be HTTPS or a DesignPro media asset');
   if(req.method==='POST')db.prepare('INSERT INTO catalog_products(id,category_id,name,slug,description,sku,image_url,specifications,active,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(key,...data.slice(0,9),data[9],data[9]);
   else{if(!db.prepare('SELECT id FROM catalog_products WHERE id=?').get(key))throw fail(404,'Product not found');db.prepare('UPDATE catalog_products SET category_id=?,name=?,slug=?,description=?,sku=?,image_url=?,specifications=?,active=?,sort_order=?,updated_at=? WHERE id=?').run(...data,key);}
   audit(db,actor.id,'catalog.product.'+(req.method==='POST'?'created':'updated'),'product',key);return send(res,req.method==='POST'?201:200,{id:key});
  }
  if(req.method==='DELETE'){if(!id)throw fail(400,'Product ID required');if(!db.prepare('SELECT id FROM catalog_products WHERE id=?').get(id))throw fail(404,'Product not found');db.prepare('UPDATE catalog_products SET active=0,updated_at=? WHERE id=?').run(now(),id);audit(db,actor.id,'catalog.product.archived','product',id);return send(res,200,{id,archived:true});}
 }
 if(resource==='cost-components'){
  if(req.method==='GET')return send(res,200,{components:rows(db,'SELECT * FROM pricing_cost_components ORDER BY scope,label,effective_from DESC')});
  if(req.method==='POST'||req.method==='PUT'){
   const x=await read(req),key=id||newId('cost'),scope=text(x.scope,'Cost scope',20),condition=text(x.condition||'always','Cost condition',20),basis=text(x.basis,'Cost basis',30);
   if(!['material','kit','production','packing','overhead','shipping'].includes(scope))throw fail(400,'Choose a supported cost scope');
   if(!['always','finish','printing','rush'].includes(condition))throw fail(400,'Choose a supported cost condition');
   if(!['sqm','piece','1000_impressions','meter','hour','kg','carton','destination','flat'].includes(basis))throw fail(400,'Choose a supported cost basis');
   const categoryId=x.categoryId?text(x.categoryId,'Category',80):null,materialId=x.materialId?text(x.materialId,'Material',40):null,optionId=x.optionId?text(x.optionId,'Option',60):null;
   if(categoryId&&!db.prepare('SELECT id FROM catalog_categories WHERE id=?').get(categoryId))throw fail(400,'Unknown category');
   if(['material','kit'].includes(scope)&&!materialId)throw fail(400,'Select the raw material or kit item for this cost');
   if(scope==='material'&&!Object.hasOwn(MATERIALS,materialId))throw fail(400,'Choose a supported raw material');
   if(scope==='kit'&&!Object.hasOwn(KIT_ITEMS,materialId))throw fail(400,'Choose a supported kit item');
   if(condition==='finish'&&!optionId)throw fail(400,'Select the finish this cost applies to');
   if(condition==='finish'&&!Object.hasOwn(FINISHES,optionId))throw fail(400,'Choose a supported finish ID');
   if(condition!=='finish'&&optionId)throw fail(400,'Option ID is only used for finish-specific costs');
   const code=slug(x.code||x.label),label=text(x.label,'Cost label',120),rate=int(x.rateMinor,'Rate',0,10000000000),factor=int(x.factorMilli??1000,'Consumption factor (milli-units)',1,1000000),waste=int(x.wasteBps??0,'Wastage',0,5000),effective=text(x.effectiveFrom||now().slice(0,10),'Effective date',40);
   if(!validDateOnly(effective))throw fail(400,'Effective date must use a real YYYY-MM-DD calendar date');
   const existing=req.method==='POST'?db.prepare("SELECT id FROM pricing_cost_components WHERE code=? AND scope=? AND IFNULL(category_id,'')=IFNULL(?,'') AND IFNULL(material_id,'')=IFNULL(?,'') AND IFNULL(option_id,'')=IFNULL(?,'') AND condition=? AND effective_from=?").get(code,scope,categoryId,materialId,optionId,condition,effective):null;
   const saveId=existing?.id||key;
   if(req.method==='PUT'&&!db.prepare('SELECT id FROM pricing_cost_components WHERE id=?').get(key))throw fail(404,'Cost component not found');
   const values=[code,label,scope,categoryId,materialId,optionId,condition,basis,rate,factor,waste,effective,actor.id,now()];
   if(req.method==='POST'&&existing)db.prepare('UPDATE pricing_cost_components SET code=?,label=?,scope=?,category_id=?,material_id=?,option_id=?,condition=?,basis=?,rate_minor=?,factor_milli=?,waste_bps=?,effective_from=?,active=1,updated_by=?,updated_at=? WHERE id=?').run(...values,saveId);
   else if(req.method==='POST')db.prepare('INSERT INTO pricing_cost_components(id,code,label,scope,category_id,material_id,option_id,condition,basis,rate_minor,factor_milli,waste_bps,effective_from,active,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)').run(saveId,...values);
   else db.prepare('UPDATE pricing_cost_components SET code=?,label=?,scope=?,category_id=?,material_id=?,option_id=?,condition=?,basis=?,rate_minor=?,factor_milli=?,waste_bps=?,effective_from=?,active=1,updated_by=?,updated_at=? WHERE id=?').run(...values,key);
   audit(db,actor.id,'pricing.cost_component.saved','pricing_cost_component',saveId,{code,scope,basis,rateMinor:rate,effectiveFrom:effective});return send(res,req.method==='POST'?201:200,{id:saveId});
  }
  if(req.method==='DELETE'){if(!id)throw fail(400,'Cost component ID required');const item=db.prepare('SELECT id FROM pricing_cost_components WHERE id=?').get(id);if(!item)throw fail(404,'Cost component not found');db.prepare('UPDATE pricing_cost_components SET active=0,updated_by=?,updated_at=? WHERE id=?').run(actor.id,now(),id);audit(db,actor.id,'pricing.cost_component.archived','pricing_cost_component',id);return send(res,200,{id,archived:true});}
 }
 if(resource==='rates'){
  if(req.method==='GET')return send(res,200,{rates:rows(db,'SELECT * FROM pricing_rate_cards ORDER BY category_id')});
  if(req.method==='POST'||req.method==='PUT'){
   const x=await read(req),category=text(x.categoryId,'Category',80);if(!db.prepare('SELECT id FROM catalog_categories WHERE id=? AND active=1').get(category))throw fail(400,'Choose an active category');
   const base=int(x.baseUnitMinor,'Unit rate',0,10000000),setup=int(x.setupMinor,'Setup rate',0,100000000),margin=int(x.marginBps,'Margin',100,6500),gst=int(x.gstBps,'GST',0,2800),discount=int(x.discountBps??0,'Discount',0,5000),discountMinQty=int(x.discountMinQty??1,'Discount minimum quantity',1,100000),effective=text(x.effectiveFrom||now().slice(0,10),'Effective date',40);if(!validDateOnly(effective))throw fail(400,'Effective date must use a real YYYY-MM-DD calendar date');
   const existing=db.prepare('SELECT id FROM pricing_rate_cards WHERE category_id=? AND effective_from=?').get(category,effective),key=existing?.id||newId('rate');
   if(existing)db.prepare('UPDATE pricing_rate_cards SET base_unit_minor=?,setup_minor=?,margin_bps=?,gst_bps=?,discount_bps=?,discount_min_qty=?,active=1,updated_by=?,updated_at=? WHERE id=?').run(base,setup,margin,gst,discount,discountMinQty,actor.id,now(),key);
   else db.prepare('INSERT INTO pricing_rate_cards(id,category_id,base_unit_minor,setup_minor,margin_bps,gst_bps,discount_bps,discount_min_qty,effective_from,active,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(key,category,base,setup,margin,gst,discount,discountMinQty,effective,1,actor.id,now());
   audit(db,actor.id,'pricing.rate_card.updated','pricing',category,{baseUnitMinor:base,setupMinor:setup,marginBps:margin,gstBps:gst,discountBps:discount,discountMinQty,effectiveFrom:effective});return send(res,200,{id:key});
  }
 }
 if(resource==='content'){
  if(req.method==='GET')return send(res,200,{content:Object.fromEntries(rows(db,'SELECT content_key,value FROM site_content').map(x=>[x.content_key,x.value]))});
  if(req.method==='PUT'){const x=await read(req),entries=x.content;if(!entries||typeof entries!=='object'||Array.isArray(entries))throw fail(400,'Content object required');const allowed=['heroEyebrow','heroTitle','heroDescription','footerDescription','contactEmail','contactPhone','announcement'];runAtomic(db,()=>{for(const key of allowed)if(key in entries){const limits={heroEyebrow:90,heroTitle:100,heroDescription:600,footerDescription:400,contactEmail:254,contactPhone:32,announcement:180};const value=text(String(entries[key]),key,limits[key],false);if(key==='contactEmail'&&value&&(!value.includes('@')||value.indexOf('@')===0||value.slice(value.indexOf('@')+1).indexOf('.')<1||value.includes(' ')))throw fail(400,'Contact email must be valid');if(key==='contactPhone'&&value&&(value.length<7||Array.from(value).some(char=>!'+0123456789() .-'.includes(char))))throw fail(400,'Contact phone contains unsupported characters');db.prepare('INSERT INTO site_content(content_key,value,updated_at) VALUES (?,?,?) ON CONFLICT(content_key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(key,value,now());}audit(db,actor.id,'site.content.updated','site_content','homepage',{keys:Object.keys(entries).filter(k=>allowed.includes(k))});});return send(res,200,{saved:true});}
 }
 if(resource==='pages'){
  if(req.method==='GET')return send(res,200,{pages:rows(db,'SELECT * FROM cms_pages ORDER BY updated_at DESC')});
  if(req.method==='POST'||req.method==='PUT'){const x=await read(req),key=id||newId('page'),s=slug(x.slug),title=text(x.title,'Page title',140),body=text(x.body,'Page content',15000),metaTitle=text(x.metaTitle||title,'SEO title',160,false),meta=text(x.metaDescription||'','SEO description',320,false),published=x.published===true?1:0;
   if(req.method==='POST')db.prepare('INSERT INTO cms_pages(id,slug,title,body,meta_title,meta_description,published,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(key,s,title,body,metaTitle,meta,published,actor.id,now());
   else{if(!db.prepare('SELECT id FROM cms_pages WHERE id=?').get(key))throw fail(404,'Page not found');db.prepare('UPDATE cms_pages SET slug=?,title=?,body=?,meta_title=?,meta_description=?,published=?,updated_by=?,updated_at=? WHERE id=?').run(s,title,body,metaTitle,meta,published,actor.id,now(),key);}
   audit(db,actor.id,'cms.page.saved','cms_page',key,{slug:s,published:!!published});return send(res,req.method==='POST'?201:200,{id:key});
  }
  if(req.method==='DELETE'){if(!db.prepare('SELECT id FROM cms_pages WHERE id=?').get(id))throw fail(404,'Page not found');db.prepare('DELETE FROM cms_pages WHERE id=?').run(id);audit(db,actor.id,'cms.page.deleted','cms_page',id);return send(res,200,{id});}
 }
 if(resource==='media'){
  if(req.method==='GET')return send(res,200,{assets:rows(db,'SELECT id,name,url,alt_text,created_by,created_at,mime_type,size_bytes FROM media_assets ORDER BY created_at DESC')});
  if(req.method==='POST'){const x=await read(req,3000000),name=text(x.name,'Asset name',120),alt=text(x.altText||'','Alt text',240,false);let url=text(x.url||'','Media URL',1000,false),dataUrl=null,mime=null,size=0;
   if(x.dataUrl){const m=String(x.dataUrl).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);if(!m)throw fail(400,'Upload a PNG, JPEG or WebP image');mime=m[1];const bin=Buffer.from(m[2],'base64'),valid=mime==='image/png'?bin.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):mime==='image/jpeg'?bin[0]===255&&bin[1]===216&&bin[2]===255:bin.length>=12&&bin.toString('ascii',0,4)==='RIFF'&&bin.toString('ascii',8,12)==='WEBP';if(!bin.length||bin.length>2*1024*1024||bin.toString('base64')!==m[2]||!valid)throw fail(400,'Image content does not match PNG, JPEG or WebP format (max 2 MB)');dataUrl=x.dataUrl;size=bin.length;}
   else if(!/^https:\/\//i.test(url))throw fail(400,'Provide an HTTPS image URL or upload an image');
   const key=newId('med');if(dataUrl)url='/api/v1/media/'+key;db.prepare('INSERT INTO media_assets(id,name,url,alt_text,created_by,created_at,data_url,mime_type,size_bytes) VALUES (?,?,?,?,?,?,?,?,?)').run(key,name,url,alt,actor.id,now(),dataUrl,mime,size);audit(db,actor.id,'media.asset.created','media',key,{sizeBytes:size,mimeType:mime});return send(res,201,{id:key,url});}
  if(req.method==='DELETE'){if(!db.prepare('SELECT id FROM media_assets WHERE id=?').get(id))throw fail(404,'Media asset not found');db.prepare('DELETE FROM media_assets WHERE id=?').run(id);audit(db,actor.id,'media.asset.deleted','media',id);return send(res,200,{id});}
 }
 if(resource==='settings'){
  if(req.method==='GET')return send(res,200,{settings:Object.fromEntries(rows(db,'SELECT key,value FROM settings'))});
  if(req.method==='PUT'){const x=await read(req);const values=x.settings;if(!values||typeof values!=='object'||Array.isArray(values))throw fail(400,'Settings object required');const allowed=['business_name','business_email','business_phone','business_address','gstin','currency','default_lead_days','shipping_note','terms_url'];runAtomic(db,()=>{for(const k of allowed)if(k in values){const v=text(String(values[k]),k,1000,false);db.prepare('INSERT INTO settings(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(k,v,now());}audit(db,actor.id,'business.settings.updated','settings','business',{keys:Object.keys(values).filter(k=>allowed.includes(k))});});return send(res,200,{saved:true});}
 }
 return send(res,405,{error:'Method not allowed'});
}
