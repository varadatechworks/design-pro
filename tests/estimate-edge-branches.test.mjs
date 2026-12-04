import test from 'node:test';
import assert from 'node:assert/strict';
import {estimate} from '../packages/core/estimate.mjs';
const base={categoryId:'welcome-kit',quantity:100,length:240,width:180,height:80,material:'premium',finish:'softtouch',kitItems:{bottle:true,diary:true,pen:true,id:true,card:true}};

test('design studio rejects malformed editor and artwork contracts',()=>{
 const invalid=[
  [{shape:'unknown'},/shape/],[{faceColors:[]},/side design/],[{faceTexts:{front:42}},/120 characters/],
  [{fontSize:9},/Preview text size/],[{textAlign:'justify'},/alignment/],[{faceTypography:[]},/typography/],
  [{faceTypography:{front:{fontStyle:'bold'}}},/font style/],[{faceTypography:{front:{fontWeight:'900'}}},/font weight/],
  [{faceTypography:{front:{fontColor:'white'}}},/font colour/],[{artworkPositions:[]},/Artwork positions/],
  [{artworkPositions:{front:{left:89}}},/left position/],[{textLayers:[]},/Text layers/],
  [{textLayers:{front:[{id:'bad id'}]}},/identifier/],[{textLayers:{front:[{id:'x'},{id:'x'}]}},/identifier/],
  [{textLayers:{front:[{id:'x',text:42}]}},/content/],[{textLayers:{front:[{id:'x',position:[]}]}},/position/],
  [{textLayers:{front:Array(9).fill({id:'layer'})}},/at most 8/],[{customShapeFileName:'x'.repeat(121)},/filename/],
  [{artworkFiles:[]},/metadata/],[{artworkFiles:{diagonal:{fileName:'x.png'}}},/metadata/],
  [{artworkFiles:{front:{fileName:' '}}},/filename/],[{aiConcept:42},/concept name/]
 ];
 for(const [designStudio,pattern] of invalid)assert.throws(()=>estimate({...base,designStudio}),pattern);
});

test('configured production rates support each cost basis and reject unknown basis values',()=>{
 const components=[
  {id:'raw',code:'raw',label:'Raw',scope:'material',material_id:'premium',condition:'always',basis:'sqm',rate_minor:10000,waste_bps:100},
  {id:'setup',code:'setup',label:'Setup',scope:'production',condition:'always',basis:'flat',rate_minor:5000},
  {id:'hour',code:'hour',label:'Machine time',scope:'production',condition:'always',basis:'hour',rate_minor:1000,factor_milli:2000},
  {id:'print',code:'print',label:'Print',scope:'production',condition:'printing',basis:'1000_impressions',rate_minor:1000},
  {id:'finish',code:'finish',label:'Finish',scope:'production',condition:'finish',option_id:'softtouch',basis:'piece',rate_minor:100},
  {id:'kit',code:'kit',label:'Bottle',scope:'kit',material_id:'bottle',condition:'always',basis:'piece',rate_minor:1000},
  {id:'packing',code:'packing',label:'Packing',scope:'packing',condition:'always',basis:'carton',rate_minor:2000},
  {id:'overhead',code:'overhead',label:'Overhead',scope:'overhead',condition:'always',basis:'destination',rate_minor:3000},
  {id:'freight',code:'freight',label:'Freight',scope:'shipping',condition:'always',basis:'kg',rate_minor:4000},
  {id:'rush',code:'rush',label:'Rush',scope:'production',condition:'rush',basis:'meter',rate_minor:1000},
  {id:'zero',code:'zero',label:'Zero',scope:'production',condition:'always',basis:'flat',rate_minor:0},
  {id:'wrong-cat',code:'skip',label:'Skip',scope:'production',condition:'always',basis:'flat',rate_minor:999999,category_id:'digital-print'},
  {id:'wrong-mat',code:'skip',label:'Skip',scope:'material',material_id:'kraft',condition:'always',basis:'flat',rate_minor:999999},
  {id:'wrong-kit',code:'skip',label:'Skip',scope:'kit',material_id:'diary',condition:'always',basis:'flat',rate_minor:999999}
 ];
 const q=estimate({...base,rush:true,printSides:2,destinationCount:2,kitItems:{bottle:true,diary:false,pen:false,id:false,card:false}},{_components:components});
 for(const id of ['raw','setup','hour','print','finish','kit','packing','overhead','freight','rush'])assert.ok(q.breakdown.some(x=>x.code==='component-'+id),id);
 assert.equal(q.breakdown.some(x=>x.code==='component-zero'),false);
 assert.equal(q.breakdown.some(x=>x.code==='component-wrong-cat'),false);
 assert.equal(q.breakdown.some(x=>x.code==='component-wrong-mat'),false);
 assert.equal(q.breakdown.some(x=>x.code==='component-wrong-kit'),false);
 assert.throws(()=>estimate(base,{_components:[components[0],{id:'bad',code:'bad',label:'Bad',scope:'production',condition:'always',basis:'bushel',rate_minor:100}]}),/Unsupported production cost basis/);
});

test('fallback pricing respects shipping opt-out, discount threshold and request validation',()=>{
 const q=estimate({...base,shipping:false},{discountMinQty:1000,discountBps:2500,gstBps:0});
 assert.equal(q.config.shipping,false);assert.equal(q.breakdown.find(x=>x.code==='shipping').costMinor,0);
 assert.equal(q.discountMinor,0);assert.equal(q.taxMinor,0);
 assert.ok(estimate({...base,quantity:1000},{discountMinQty:1000,discountBps:1000}).discountMinor>0);
 for(const input of [{destinationState:'IND'},{kitItems:[]},{kitItems:{unknown:true}},{kitItems:{bottle:1}}])assert.throws(()=>estimate({...base,...input}));
});
