import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';
import {createUser} from '../apps/api/auth.mjs';

function setup(){const db=migrate(openDb(':memory:'));createUser(db,{email:'root@designpro.test',displayName:'Root Admin',password:'Strong Admin Password 123!',role:'SUPER_ADMIN',verified:true});const server=createServer(db);return {db,server};}
async function request(base,path,{method='GET',cookie,csrf,body}={}){const response=await fetch(base+path,{method,headers:{...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});const contentType=response.headers.get('content-type')||'';const data=contentType.includes('text/html')?await response.text():contentType.includes('application/json')?await response.json():await response.arrayBuffer();return {code:response.status,body:data,cookie:response.headers.get('set-cookie')?.split(';')[0],type:response.headers.get('content-type')};}
test('admin CMS, catalogue, product, media and effective-dated pricing management',async()=>{
 const {db,server}=setup();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const adminPage=await request(base,'/admin');assert.equal(adminPage.code,200);assert.match(adminPage.body,/DesignPro · Admin Console/);
  assert.equal((await request(base,'/api/v1/admin/management/categories')).code,401);
  const login=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'root@designpro.test',password:'Strong Admin Password 123!'}});
  assert.equal(login.code,200);const cookie=login.cookie,csrf=login.body.csrf;
  assert.equal((await request(base,'/api/v1/admin/management/categories',{method:'POST',cookie,body:{id:'no-csrf',name:'Blocked',kind:'box',materials:['greyboard'],finishes:['matte']}})).code,403);
  const category=await request(base,'/api/v1/admin/management/categories',{method:'POST',cookie,csrf,body:{id:'test-box',name:'Test Box',tag:'Test category',icon:'box',kind:'box',baseMinor:12500,setupMinor:20000,leadDays:4,materials:['greyboard'],finishes:['matte'],active:true,sortOrder:50}});
  assert.equal(category.code,201);
  const product=await request(base,'/api/v1/admin/management/products',{method:'POST',cookie,csrf,body:{categoryId:'test-box',name:'Sample Product',slug:'sample-product',description:'Managed product',sku:'DP-001',imageUrl:'https://example.test/product.png',specifications:{size:'A5'},active:true,sortOrder:1}});
  assert.equal(product.code,201);
  const rate=await request(base,'/api/v1/admin/management/rates',{method:'POST',cookie,csrf,body:{categoryId:'test-box',baseUnitMinor:15000,setupMinor:25000,marginBps:2500,gstBps:1800,discountBps:500,discountMinQty:5,effectiveFrom:new Date().toISOString().slice(0,10)}});
  assert.equal(rate.code,200);
  assert.equal((await request(base,'/api/v1/admin/management/cost-components')).code,401);
  const materialCost=await request(base,'/api/v1/admin/management/cost-components',{method:'POST',cookie,csrf,body:{code:'greyboard-sheet',label:'Greyboard sheet',scope:'material',categoryId:'test-box',materialId:'greyboard',condition:'always',basis:'sqm',rateMinor:50000,factorMilli:1000,wasteBps:800,effectiveFrom:new Date().toISOString().slice(0,10)}});
  assert.equal(materialCost.code,201);
  const cuttingCost=await request(base,'/api/v1/admin/management/cost-components',{method:'POST',cookie,csrf,body:{code:'die-cutting',label:'Die cutting',scope:'production',categoryId:'test-box',condition:'always',basis:'meter',rateMinor:1200,factorMilli:1000,wasteBps:0,effectiveFrom:new Date().toISOString().slice(0,10)}});
  assert.equal(cuttingCost.code,201);
  const invalidCost=await request(base,'/api/v1/admin/management/cost-components',{method:'POST',cookie,csrf,body:{code:'bad',label:'Invalid',scope:'material',materialId:'greyboard',condition:'always',basis:'unknown',rateMinor:100,effectiveFrom:new Date().toISOString().slice(0,10)}});
  assert.equal(invalidCost.code,400);
  const costEstimate=await request(base,'/api/v1/estimate',{method:'POST',body:{categoryId:'test-box',quantity:10,material:'greyboard',finish:'matte'}});
  assert.equal(costEstimate.code,200);const costList=await request(base,'/api/v1/admin/management/cost-components',{cookie});const greyboardRecord=costList.body.components.find(c=>c.code==='greyboard-sheet');assert.ok(greyboardRecord);assert.ok(costEstimate.body.breakdown.some(x=>x.code==='component-'+greyboardRecord.id));
  createUser(db,{email:'buyer@designpro.test',displayName:'Buyer',password:'Strong Buyer Password 123!',role:'CUSTOMER',verified:true});
  const buyerLogin=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'buyer@designpro.test',password:'Strong Buyer Password 123!'}});
  assert.equal(buyerLogin.code,200);
  const savedQuote=await request(base,'/api/v1/quotes',{method:'POST',cookie:buyerLogin.cookie,csrf:buyerLogin.body.csrf,body:{categoryId:'test-box',quantity:10,material:'greyboard',finish:'matte'}});
  assert.equal(savedQuote.code,201);assert.ok(savedQuote.body.breakdown.some(x=>x.code==='component-'+greyboardRecord.id),'Saved quote must use the same active cost model as the preview estimate');

  const estimate=await request(base,'/api/v1/estimate',{method:'POST',body:{categoryId:'test-box',quantity:10,material:'greyboard',finish:'matte'}});
  assert.equal(estimate.code,200);assert.ok(estimate.body.breakdown.some(x=>x.code==='setup'&&x.costMinor===25000));assert.equal(estimate.body.marginBps,2500);assert.equal(estimate.body.taxes[0].rateBps,900);assert.equal(estimate.body.discountBps,500);assert.ok(estimate.body.discountMinor>0);assert.ok(estimate.body.breakdown.some(x=>x.code==='discount'&&x.costMinor<0));
  const content=await request(base,'/api/v1/admin/management/content',{method:'PUT',cookie,csrf,body:{content:{heroDescription:'Updated storefront message',announcement:'New launch'}}});
  assert.equal(content.code,200);
  const publicContent=await request(base,'/api/v1/site-content');assert.equal(publicContent.body.content.heroDescription,'Updated storefront message');
  const page=await request(base,'/api/v1/admin/management/pages',{method:'POST',cookie,csrf,body:{slug:'about-test',title:'About DesignPro',body:'A managed content page.',metaTitle:'About',metaDescription:'About us',published:true}});
  assert.equal(page.code,201);
  const publicPage=await request(base,'/pages/about-test');assert.equal(publicPage.code,200);assert.match(publicPage.body,/A managed content page/);
  assert.doesNotMatch(publicPage.body,/<script>/i);
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2sAAAAASUVORK5CYII=';
  const media=await request(base,'/api/v1/admin/management/media',{method:'POST',cookie,csrf,body:{name:'Pixel',altText:'One pixel',dataUrl:image}});
  assert.equal(media.code,201);
  const invalidMedia=await request(base,'/api/v1/admin/management/media',{method:'POST',cookie,csrf,body:{name:'Fake',dataUrl:'data:image/png;base64,SGVsbG8='}});assert.equal(invalidMedia.code,400);
  const imageResponse=await request(base,media.body.url);assert.equal(imageResponse.code,200);assert.match(imageResponse.type,/image\/png/);
  const publicCatalog=await request(base,'/api/v1/catalog');assert.ok(publicCatalog.body.categories.some(x=>x.id==='test-box'));assert.ok(publicCatalog.body.products.some(x=>x.id===product.body.id));
  assert.equal((await request(base,'/api/v1/admin/management/overview',{cookie})).code,200);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});


test('admin management edit, archive, validation and empty-state API contracts',async()=>{
 const {db,server}=setup();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'root@designpro.test',password:'Strong Admin Password 123!'}});
  assert.equal(login.code,200);const cookie=login.cookie,csrf=login.body.csrf;
  const call=(path,method='GET',body)=>request(base,path,{method,cookie,csrf,body});
  assert.equal((await call('/api/v1/admin/management/categories')).code,200);
  assert.equal((await call('/api/v1/admin/management/products')).code,200);
  assert.equal((await call('/api/v1/admin/management/cost-components')).code,200);
  assert.equal((await call('/api/v1/admin/management/rates')).code,200);
  assert.equal((await call('/api/v1/admin/management/content')).code,200);
  assert.equal((await call('/api/v1/admin/management/pages')).code,200);
  assert.equal((await call('/api/v1/admin/management/media')).code,200);
  assert.equal((await call('/api/v1/admin/management/settings')).code,200);

  const categoryBody={name:'Operations Box',tag:'Managed',icon:'box',kind:'box',baseMinor:1000,setupMinor:2000,leadDays:3,materials:['greyboard'],finishes:['matte'],active:true,sortOrder:12};
  const category=await call('/api/v1/admin/management/categories','POST',{id:'ops-box',...categoryBody});
  assert.equal(category.code,201);
  assert.equal((await call('/api/v1/admin/management/categories/ops-box','PUT',categoryBody)).code,200);
  assert.equal((await call('/api/v1/admin/management/categories/ops-box','DELETE')).code,200);

  const invalidCategory=await call('/api/v1/admin/management/categories','POST',{...categoryBody,id:'bad-kind',kind:'invalid'});
  assert.equal(invalidCategory.code,400);
  const invalidContent=await call('/api/v1/admin/management/content','PUT',{content:{contactEmail:'not-an-email'}});
  assert.equal(invalidContent.code,400);
  const invalidPhone=await call('/api/v1/admin/management/content','PUT',{content:{contactPhone:'123<script>'}});
  assert.equal(invalidPhone.code,400);
  assert.equal((await call('/api/v1/admin/management/content','PUT',{content:[]})).code,400);

  assert.equal((await call('/api/v1/admin/management/settings','PUT',{settings:{business_name:'Manu Graphics',currency:'INR'}})).code,200);
  assert.equal((await call('/api/v1/admin/management/settings','PUT',{settings:[]})).code,400);

  const page=await call('/api/v1/admin/management/pages','POST',{slug:'operations-guide',title:'Operations Guide',body:'Internal operations guidance',published:false});
  assert.equal(page.code,201);
  assert.equal((await call('/api/v1/admin/management/pages/'+page.body.id,'PUT',{slug:'operations-guide',title:'Operations Guide v2',body:'Updated guidance',published:true})).code,200);
  assert.equal((await call('/api/v1/admin/management/pages/'+page.body.id,'DELETE')).code,200);

  const externalMedia=await call('/api/v1/admin/management/media','POST',{name:'External image',url:'https://example.test/asset.webp',altText:'Product image'});
  assert.equal(externalMedia.code,201);
  assert.equal((await call('/api/v1/admin/management/media/'+externalMedia.body.id,'DELETE')).code,200);
  assert.equal((await call('/api/v1/admin/management/media','POST',{name:'Unsafe URL',url:'http://example.test/image.png'})).code,400);

  const categoryForProduct=await call('/api/v1/admin/management/categories','POST',{id:'product-category',...categoryBody});
  assert.equal(categoryForProduct.code,201);
  const product=await call('/api/v1/admin/management/products','POST',{categoryId:'product-category',name:'Ops Product',slug:'ops-product'});
  assert.equal(product.code,201);
  assert.equal((await call('/api/v1/admin/management/products/'+product.body.id,'PUT',{categoryId:'product-category',name:'Ops Product Updated',slug:'ops-product-updated',active:false})).code,200);
  assert.equal((await call('/api/v1/admin/management/products/'+product.body.id,'DELETE')).code,200);
  assert.equal((await call('/api/v1/admin/management/categories/product-category','DELETE')).code,409,'Archived products remain linked and prevent category deletion');
  assert.equal((await call('/api/v1/admin/management/products','POST',{categoryId:'missing',name:'Invalid',slug:'invalid-product'})).code,400);

  const today=new Date().toISOString().slice(0,10);
  const rateBody={categoryId:'test-category',baseUnitMinor:1000,setupMinor:2000,marginBps:2500,gstBps:1800,discountBps:0,discountMinQty:1,effectiveFrom:today};
  const seededCategory=await call('/api/v1/admin/management/categories','POST',{id:'rate-category',...categoryBody});
  assert.equal(seededCategory.code,201);
  rateBody.categoryId='rate-category';
  assert.equal((await call('/api/v1/admin/management/rates','POST',rateBody)).code,200);
  assert.equal((await call('/api/v1/admin/management/rates','PUT',{...rateBody,baseUnitMinor:1500})).code,200);
  const costBody={code:'ops-material',label:'Operations material',scope:'material',categoryId:'rate-category',materialId:'greyboard',condition:'always',basis:'sqm',rateMinor:450,factorMilli:1000,wasteBps:250,effectiveFrom:today};
  const cost=await call('/api/v1/admin/management/cost-components','POST',costBody);
  assert.equal(cost.code,201);
  const upserted=await call('/api/v1/admin/management/cost-components','POST',{...costBody,rateMinor:500});
  assert.equal(upserted.code,201);
  assert.equal(upserted.body.id,cost.body.id,'same effective-dated component should be updated, not duplicated');
  assert.equal((await call('/api/v1/admin/management/cost-components/'+cost.body.id,'PUT',{...costBody,label:'Updated material'})).code,200);
  assert.equal((await call('/api/v1/admin/management/cost-components/'+cost.body.id,'DELETE')).code,200);
  assert.equal((await call('/api/v1/admin/management/cost-components/not-found','DELETE')).code,404);


  assert.equal((await call('/api/v1/admin/management/not-a-resource')).code,404);
  assert.equal((await call('/api/v1/admin/management/overview','PATCH',{})).code,405);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});


test('admin pricing and product validation rejects unsupported combinations without persisting partial records',async()=>{
 const {db,server}=setup();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'root@designpro.test',password:'Strong Admin Password 123!'}});
  assert.equal(login.code,200);const cookie=login.cookie,csrf=login.body.csrf;
  const call=(path,body)=>request(base,path,{method:'POST',cookie,csrf,body});
  const category=await call('/api/v1/admin/management/categories',{id:'validation-box',name:'Validation Box',kind:'box',materials:['greyboard'],finishes:['matte'],baseMinor:100,setupMinor:100,leadDays:2});
  assert.equal(category.code,201);
  const badImage=await call('/api/v1/admin/management/products',{categoryId:'validation-box',name:'Unsafe Product',slug:'unsafe-product',imageUrl:'javascript:alert(1)',specifications:['not','an','object']});
  assert.equal(badImage.code,400);
  const noMaterial=await call('/api/v1/admin/management/cost-components',{code:'missing-material',label:'Missing material',scope:'material',condition:'always',basis:'sqm',rateMinor:100});
  assert.equal(noMaterial.code,400);
  const unknownMaterial=await call('/api/v1/admin/management/cost-components',{code:'unknown-material',label:'Unknown material',scope:'material',materialId:'made-up',condition:'always',basis:'sqm',rateMinor:100});
  assert.equal(unknownMaterial.code,400);
  const noFinish=await call('/api/v1/admin/management/cost-components',{code:'missing-finish',label:'Missing finish',scope:'production',condition:'finish',basis:'piece',rateMinor:100});
  assert.equal(noFinish.code,400);
  const unknownFinish=await call('/api/v1/admin/management/cost-components',{code:'unknown-finish',label:'Unknown finish',scope:'production',condition:'finish',optionId:'made-up',basis:'piece',rateMinor:100});
  assert.equal(unknownFinish.code,400);
  const misplacedOption=await call('/api/v1/admin/management/cost-components',{code:'misplaced-option',label:'Misplaced option',scope:'production',condition:'always',optionId:'matte',basis:'piece',rateMinor:100});
  assert.equal(misplacedOption.code,400);
  const invalidCategory=await call('/api/v1/admin/management/cost-components',{code:'bad-category',label:'Bad category',scope:'shipping',condition:'always',basis:'destination',categoryId:'missing-category',rateMinor:100});
  assert.equal(invalidCategory.code,400);
  const invalidDate=await call('/api/v1/admin/management/cost-components',{code:'bad-date',label:'Bad date',scope:'shipping',condition:'always',basis:'destination',rateMinor:100,effectiveFrom:'not-a-date'});
  assert.equal(invalidDate.code,400);
  const valid=await call('/api/v1/admin/management/cost-components',{code:'flat-shipping',label:'Flat shipping',scope:'shipping',condition:'always',basis:'flat',rateMinor:100});
  assert.equal(valid.code,201);
  const stored=db.prepare("SELECT COUNT(*) AS n FROM pricing_cost_components WHERE code IN ('missing-material','unknown-material','missing-finish','unknown-finish','misplaced-option','bad-category','bad-date')").get().n;
  assert.equal(stored,0);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});


test('managed media accepts genuine JPEG and WebP signatures and rejects mismatched or oversized bytes',async()=>{
 const {db,server}=setup();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'root@designpro.test',password:'Strong Admin Password 123!'}});
  assert.equal(login.code,200);const cookie=login.cookie,csrf=login.body.csrf;
  const upload=async(name,dataUrl)=>request(base,'/api/v1/admin/management/media',{method:'POST',cookie,csrf,body:{name,dataUrl}});
  const jpeg='data:image/jpeg;base64,'+Buffer.from([0xff,0xd8,0xff,0xd9]).toString('base64');
  const jpegResult=await upload('JPEG asset',jpeg);assert.equal(jpegResult.code,201);
  const jpegRead=await request(base,jpegResult.body.url);assert.equal(jpegRead.code,200);assert.match(jpegRead.type,/image\/jpeg/);
  const webp='data:image/webp;base64,'+Buffer.from('RIFFxxxxWEBP').toString('base64');
  const webpResult=await upload('WebP asset',webp);assert.equal(webpResult.code,201);
  const webpRead=await request(base,webpResult.body.url);assert.equal(webpRead.code,200);assert.match(webpRead.type,/image\/webp/);
  const badJpeg='data:image/jpeg;base64,'+Buffer.from('not-a-jpeg').toString('base64');
  assert.equal((await upload('Bad JPEG',badJpeg)).code,400);
  const oversized='data:image/png;base64,'+Buffer.alloc(2*1024*1024+1,1).toString('base64');
  assert.equal((await upload('Oversized asset',oversized)).code,400);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});


test('cost component API validates every scope-specific reference and supports idempotent upsert, edit and archive',async()=>{
 const {db,server}=setup();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const login=await request(base,'/api/v1/auth/login',{method:'POST',body:{email:'root@designpro.test',password:'Strong Admin Password 123!'}});
  assert.equal(login.code,200);const cookie=login.cookie,csrf=login.body.csrf;
  const post=body=>request(base,'/api/v1/admin/management/cost-components',{method:'POST',cookie,csrf,body});
  const common={label:'Configured cost',rateMinor:1000,effectiveFrom:new Date().toISOString().slice(0,10)};
  assert.equal((await post({...common,code:'bad-scope',scope:'unknown',basis:'flat'})).code,400);
  assert.equal((await post({...common,code:'bad-condition',scope:'shipping',condition:'unknown',basis:'destination'})).code,400);
  assert.equal((await post({...common,code:'bad-basis',scope:'shipping',basis:'unknown'})).code,400);
  assert.equal((await post({...common,code:'bad-category',scope:'shipping',categoryId:'missing-category',basis:'destination'})).code,400);
  assert.equal((await post({...common,code:'missing-material',scope:'material',basis:'sqm'})).code,400);
  assert.equal((await post({...common,code:'bad-material',scope:'material',materialId:'unobtainium',basis:'sqm'})).code,400);
  assert.equal((await post({...common,code:'missing-kit',scope:'kit',basis:'piece'})).code,400);
  assert.equal((await post({...common,code:'bad-kit',scope:'kit',materialId:'unknown-kit-item',basis:'piece'})).code,400);
  assert.equal((await post({...common,code:'missing-finish',scope:'production',condition:'finish',basis:'meter'})).code,400);
  assert.equal((await post({...common,code:'bad-finish',scope:'production',condition:'finish',optionId:'unknown-finish',basis:'meter'})).code,400);
  assert.equal((await post({...common,code:'wrong-option',scope:'production',condition:'rush',optionId:'softtouch',basis:'hour'})).code,400);
  const kit=await post({...common,code:'kit-bottle-cost',scope:'kit',materialId:'bottle',basis:'piece'});
  assert.equal(kit.code,201);
  const finish=await post({...common,code:'softtouch-cost',scope:'production',condition:'finish',optionId:'softtouch',basis:'meter'});
  assert.equal(finish.code,201);
  const upsert=await post({...common,code:'kit-bottle-cost',scope:'kit',materialId:'bottle',basis:'piece',rateMinor:1250});
  assert.equal(upsert.code,201);assert.equal(upsert.body.id,kit.body.id);
  assert.equal((await request(base,'/api/v1/admin/management/cost-components/missing',{method:'PUT',cookie,csrf,body:{...common,code:'missing-edit',scope:'shipping',basis:'destination'}})).code,404);
  const edited=await request(base,`/api/v1/admin/management/cost-components/${finish.body.id}`,{method:'PUT',cookie,csrf,body:{...common,code:'softtouch-cost-updated',scope:'production',condition:'finish',optionId:'softtouch',basis:'meter',rateMinor:1500}});
  assert.equal(edited.code,200);
  assert.equal((await request(base,'/api/v1/admin/management/cost-components',{method:'DELETE',cookie,csrf})).code,400);
  assert.equal((await request(base,'/api/v1/admin/management/cost-components/missing',{method:'DELETE',cookie,csrf})).code,404);
  assert.equal((await request(base,`/api/v1/admin/management/cost-components/${kit.body.id}`,{method:'DELETE',cookie,csrf})).code,200);
 }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});
