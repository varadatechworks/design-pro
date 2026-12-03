import test from 'node:test';import assert from 'node:assert/strict';
import {estimate,formatINR} from '../packages/core/estimate.mjs';
import {CATEGORIES} from '../packages/core/catalog.mjs';
const base={categoryId:'welcome-kit',quantity:100,length:240,width:180,height:80,material:'premium',finish:'softtouch',kitItems:{bottle:true,diary:true,pen:true,id:true,card:true}};
test('catalog has 16 defined product families',()=>assert.equal(CATEGORIES.length,16));
test('estimate returns itemized rounded tax and sale total',()=>{const q=estimate(base);assert.equal(q.status,'indicative');assert.ok(q.totalMinor>q.costMinor);assert.equal(q.totalMinor,q.netMinor+q.taxMinor);assert.equal(q.breakdown.reduce((s,x)=>s+x.costMinor,0),q.costMinor);assert.ok(q.cartons>0);});
test('one unit is supported but setup fee does not disappear',()=>{const a=estimate({...base,quantity:1}),b=estimate({...base,quantity:100});assert.equal(a.quantity,1);assert.equal(a.breakdown.find(x=>x.code==='setup').costMinor,b.breakdown.find(x=>x.code==='setup').costMinor);assert.ok(a.unitInclTaxMinor>b.unitInclTaxMinor)});
test('unreviewed laser cut requires technical confirmation',()=>assert.equal(estimate({categoryId:'laser-cut',quantity:5}).status,'technical_review'));
test('unreviewed custom manufacturing requires a technical review',()=>assert.equal(estimate({categoryId:'custom',quantity:2}).status,'technical_review'));
test('compatibility rejects unlisted materials and finishes',()=>{assert.throws(()=>estimate({...base,material:'metal'}),/not compatible/);assert.throws(()=>estimate({...base,finish:'engrave'}),/not compatible/)});
test('incompatible quantity, negative dimensions and over-large size rejected',()=>{for(const x of [{quantity:0},{quantity:100001},{length:-1},{height:999999}])assert.throws(()=>estimate({...base,...x}),/must be between/)});
test('urgent production and multiple destinations affect estimate',()=>{const standard=estimate(base),urgent=estimate({...base,rush:true,destinationCount:5});assert.ok(urgent.totalMinor>standard.totalMinor)});
test('in-state tax split and interstate IGST',()=>{const a=estimate(base),b=estimate({...base,destinationState:'MH'});assert.deepEqual(a.taxes.map(x=>x.component),['CGST','SGST']);assert.deepEqual(b.taxes.map(x=>x.component),['IGST']);assert.equal(a.taxMinor,b.taxMinor)});
test('quote snapshot includes expiry and approximations',()=>{const a=estimate(base);assert.ok(a.validUntil);assert.match(a.warnings.join(' '),/Indicative/)});

test('destination count cannot exceed the number of units',()=>assert.throws(()=>estimate({categoryId:'digital-print',quantity:1,destinationCount:2}),/Destination count/));

test('configured raw material and production components drive the design estimate',()=>{
 const components=[
  {id:'mat-1',code:'greyboard',label:'Greyboard',scope:'material',material_id:'greyboard',condition:'always',basis:'sqm',rate_minor:50000,factor_milli:1000,waste_bps:1000},
  {id:'cut-1',code:'cutting',label:'Die cutting',scope:'production',condition:'always',basis:'meter',rate_minor:1000,factor_milli:1000,waste_bps:0},
  {id:'print-1',code:'printing',label:'Printing',scope:'production',condition:'printing',basis:'1000_impressions',rate_minor:5000,factor_milli:1000,waste_bps:0},
  {id:'pack-1',code:'packing',label:'Packing',scope:'packing',condition:'always',basis:'piece',rate_minor:500,factor_milli:1000,waste_bps:0},
  {id:'ship-1',code:'shipping',label:'Freight',scope:'shipping',condition:'always',basis:'flat',rate_minor:2000,factor_milli:1000,waste_bps:0}
 ];
 const q=estimate({...base,categoryId:'rigid-box',quantity:10,material:'greyboard',finish:'matte'}, {_components:components});
 assert.ok(q.breakdown.some(x=>x.code==='component-mat-1'&&x.costMinor===84480));
 assert.ok(q.breakdown.some(x=>x.code==='component-cut-1'));
 assert.ok(q.breakdown.some(x=>x.code==='component-print-1'));
 assert.ok(q.breakdown.some(x=>x.code==='component-pack-1'));
 assert.ok(q.breakdown.some(x=>x.code==='component-ship-1'));
 assert.equal(q.breakdown.reduce((sum,x)=>sum+x.costMinor,0),q.costMinor-q.discountMinor);
 assert.match(q.warnings.join(' '),/active Admin production cost components/);
});
test('configured material wastage and shipping opt-out are applied once',()=>{
 const components=[
  {id:'mat-2',code:'kraft',label:'Kraft board',scope:'material',material_id:'kraft',condition:'always',basis:'sqm',rate_minor:10000,factor_milli:1000,waste_bps:1000},
  {id:'ship-2',code:'shipping',label:'Shipping',scope:'shipping',condition:'always',basis:'flat',rate_minor:10000,factor_milli:1000,waste_bps:0}
 ];
 const q=estimate({...base,categoryId:'rigid-box',quantity:10,material:'kraft',shipping:false},{_components:components});
 assert.equal(q.breakdown.some(x=>x.code==='component-ship-2'),false);
 const mat=q.breakdown.find(x=>x.code==='component-mat-2');
 assert.ok(mat.costMinor>0);
 assert.equal(q.breakdown.reduce((sum,x)=>sum+x.costMinor,0),q.costMinor-q.discountMinor);
});

test('selected kit item costs use admin-managed kit component rates',()=>{
 const components=[
  {id:'board',code:'premium',label:'Premium board',scope:'material',material_id:'premium',condition:'always',basis:'sqm',rate_minor:25000,factor_milli:1000,waste_bps:500},
  {id:'bottle',code:'bottle',label:'Bottle',scope:'kit',material_id:'bottle',condition:'always',basis:'piece',rate_minor:30000,factor_milli:1000,waste_bps:0},
  {id:'diary',code:'diary',label:'Diary',scope:'kit',material_id:'diary',condition:'always',basis:'piece',rate_minor:15000,factor_milli:1000,waste_bps:0},
  {id:'cut',code:'cutting',label:'Cutting',scope:'production',condition:'always',basis:'meter',rate_minor:1000,factor_milli:1000,waste_bps:0},
  {id:'print',code:'printing',label:'Printing',scope:'production',condition:'printing',basis:'1000_impressions',rate_minor:2000,factor_milli:1000,waste_bps:0},
  {id:'finish',code:'matte',label:'Matte lamination',scope:'production',condition:'finish',option_id:'softtouch',basis:'sqm',rate_minor:4000,factor_milli:1000,waste_bps:0},
  {id:'freight',code:'freight',label:'Freight',scope:'shipping',condition:'always',basis:'flat',rate_minor:1000,factor_milli:1000,waste_bps:0}
 ];
 const q=estimate({...base,categoryId:'welcome-kit',quantity:4,material:'premium',finish:'softtouch',kitItems:{bottle:true,diary:true,pen:false,id:false,card:false}},{_components:components});
 assert.ok(q.breakdown.some(x=>x.code==='component-bottle'&&x.costMinor===120000));
 assert.ok(q.breakdown.some(x=>x.code==='component-diary'&&x.costMinor===60000));
 assert.equal(q.breakdown.some(x=>x.code==='kit-items'),false);
 assert.equal(q.status,'indicative');
});


test('component pricing evaluates production bases, rush and optional finishing conditions',()=>{
 const components=[
  {id:'mat-basis',code:'board',label:'Board',scope:'material',material_id:'premium',condition:'always',basis:'sqm',rate_minor:12000,factor_milli:1000,waste_bps:500},
  {id:'setup-flat',code:'setup',label:'Setup',scope:'production',condition:'always',basis:'flat',rate_minor:10000,factor_milli:1000,waste_bps:0},
  {id:'press-hour',code:'press',label:'Press time',scope:'production',condition:'rush',basis:'hour',rate_minor:1500,factor_milli:1200,waste_bps:0},
  {id:'print-run',code:'print',label:'Print run',scope:'production',condition:'printing',basis:'1000_impressions',rate_minor:5000,factor_milli:1000,waste_bps:0},
  {id:'soft-touch',code:'finish',label:'Soft touch',scope:'production',condition:'finish',option_id:'softtouch',basis:'meter',rate_minor:500,factor_milli:1000,waste_bps:0},
  {id:'kit-bottle',code:'bottle',label:'Bottle',scope:'kit',material_id:'bottle',condition:'always',basis:'piece',rate_minor:25000,factor_milli:1000,waste_bps:0},
  {id:'packing-carton',code:'carton',label:'Carton packing',scope:'packing',condition:'always',basis:'carton',rate_minor:800,factor_milli:1000,waste_bps:0},
  {id:'admin-overhead',code:'overhead',label:'Overhead',scope:'overhead',condition:'always',basis:'piece',rate_minor:100,factor_milli:1000,waste_bps:0},
  {id:'freight-destination',code:'freight',label:'Destination freight',scope:'shipping',condition:'always',basis:'destination',rate_minor:1200,factor_milli:1000,waste_bps:0}
 ];
 const q=estimate({...base,quantity:10,unitsPerCarton:5,destinationCount:2,printSides:2,rush:true,kitItems:{bottle:true,diary:false,pen:false,id:false,card:false}}, {_components:components});
 for(const id of ['mat-basis','setup-flat','press-hour','print-run','soft-touch','kit-bottle','packing-carton','admin-overhead','freight-destination']){
  assert.ok(q.breakdown.some(item=>item.code==='component-'+id),id+' should contribute a configured cost line');
 }
 assert.equal(q.status,'indicative');
});

test('incomplete component rates remain provisional and report every missing cost scope',()=>{
 const components=[{id:'only-material',code:'board',label:'Board',scope:'material',material_id:'premium',condition:'always',basis:'sqm',rate_minor:10000,factor_milli:1000,waste_bps:0}];
 const q=estimate({...base,rush:true,kitItems:{bottle:true,diary:false,pen:false,id:false,card:false}}, {_components:components});
 assert.equal(q.status,'technical_review');
 assert.match(q.warnings.join(' '),/production operation, printing, selected finish, shipping, kit item/);
 assert.ok(q.breakdown.some(item=>item.code==='rush'));
});

test('large production quantities, custom materials and optional review flags remain explicit',()=>{
 const q=estimate({...base,quantity:500,destinationState:'MH',customerSuppliedMaterial:true,customDie:true,designNotes:'x'.repeat(1200)});
 assert.equal(q.status,'technical_review');
 assert.equal(q.config.destinationState,'MH');
 assert.equal(q.config.designNotes.length,1000);
 assert.ok(q.breakdown.some(item=>item.code==='spoilage'));
 assert.ok(q.totalMinor>q.costMinor);
 assert.throws(()=>estimate({...base,destinationState:'KARN'}),/Invalid destination state/);
});

test('INR formatting is stable for zero and paise values',()=>{assert.match(formatINR(0),/₹/);assert.match(formatINR(12345),/123\.45/);});
