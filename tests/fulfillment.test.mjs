import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDestinations,shipmentCoverage} from '../packages/core/fulfillment.mjs';
test('single destination default and strict multi-address quantity matching',()=>{
 const one=normalizeDestinations({address:'27 Main Road, Bengaluru Karnataka 560001',quantity:1,expectedCount:1});
 assert.equal(one[0].quantity,1);
 assert.throws(()=>normalizeDestinations({address:'26 Main Road Bengaluru 560001',quantity:1,expectedCount:2}),/destination/i);
 const two=[{recipient:'Customer A',quantity:3,address:'Bangalore Main Rd 560040'}, {recipient:'Customer B',quantity:5,address:'Mysuru Main Rd 570001'}];
 assert.equal(normalizeDestinations({destinations:two,quantity:8,expectedCount:2}).length,2);
 for(const invalid of [two.slice(0,1),[{...two[0],quantity:1},two[1]],[{...two[0],quantity:0},two[1]],[{...two[0],recipient:'X'},two[1]]]){
  assert.throws(()=>normalizeDestinations({destinations:invalid,quantity:8,expectedCount:2}));
 }
});
test('shipment coverage requires all delivered units, not merely a tracking number',()=>{
 const destinations=[{id:'a',quantity:3},{id:'b',quantity:4}];
 const shipments=[{destination_id:'a',quantity:3,status:'in_transit'},{destination_id:'b',quantity:1,status:'delivered'}];
 assert.equal(shipmentCoverage({destinations,shipments}),false);
 shipments.push({destination_id:'b',quantity:3,status:'collected'});
 assert.equal(shipmentCoverage({destinations,shipments}),true);
 assert.equal(shipmentCoverage({destinations,shipments,delivered:true}),false);
 shipments[0].status='delivered';shipments[2].status='delivered';
 assert.equal(shipmentCoverage({destinations,shipments,delivered:true}),true);
});


test('destination normalization handles optional contacts and malformed collection shapes',()=>{
 const base={recipient:'Customer One',address:'45 Residency Road, Bengaluru Karnataka 560025',quantity:4};
 assert.equal(normalizeDestinations({destinations:[{...base,phone:null}],quantity:4,expectedCount:1})[0].phone,null);
 assert.equal(normalizeDestinations({destinations:[{...base,phone:''}],quantity:4,expectedCount:1})[0].phone,null);
 assert.equal(normalizeDestinations({destinations:[{...base,phone:'+91 98765 43210'}],quantity:4,expectedCount:1})[0].phone,'+91 98765 43210');
 assert.equal(normalizeDestinations({destinations:[{...base,phone:1234567890}],quantity:4,expectedCount:1})[0].phone,'1234567890');
 for(const input of [
  {destinations:'not-an-array',quantity:4,expectedCount:1},
  {destinations:[null],quantity:4,expectedCount:1},
  {destinations:[{...base,phone:'abc'}],quantity:4,expectedCount:1},
  {destinations:[{...base,quantity:5}],quantity:4,expectedCount:1},
  {destinations:[{...base,address:'short'}],quantity:4,expectedCount:1},
  {destinations:[{...base,recipient:'x'}],quantity:4,expectedCount:1},
  {destinations:[{...base,quantity:1.5}],quantity:4,expectedCount:1},
  {destinations:[{...base}],quantity:4,expectedCount:0},
  {destinations:[{...base}],quantity:0,expectedCount:1}
 ])assert.throws(()=>normalizeDestinations(input));
 assert.throws(()=>normalizeDestinations({address:'',quantity:1,expectedCount:1}),/address/i);
});

test('shipment coverage treats missing destination and cancelled quantities as uncovered',()=>{
 assert.equal(shipmentCoverage({destinations:[],shipments:[]}),false);
 const destinations=[{id:'a',quantity:2}];
 assert.equal(shipmentCoverage({destinations,shipments:[]}),false);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:2,status:'cancelled'}]}),false);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:2,status:'prepared'}]}),false);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:2,status:'delivered'}],delivered:true}),true);
});


test('fulfilment rejects quantity ceilings, mismatched totals and fallback address boundaries',()=>{
 const base={recipient:'Buyer One',address:'42 Main Road, Bengaluru Karnataka 560040',quantity:1};
 assert.throws(()=>normalizeDestinations({quantity:100001,expectedCount:1,destinations:[base]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1001,destinations:[base]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:2,destinations:[base]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,recipient:'B'.repeat(101)}]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,address:'A'.repeat(801)}]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,quantity:100001}]}));
 assert.throws(()=>normalizeDestinations({quantity:2,expectedCount:1,destinations:[base]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{...base,quantity:2}]}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:2,destinations:null}));
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,address:'A'.repeat(801)}));
 const fallback=normalizeDestinations({quantity:1,expectedCount:1,address:'  42 Main Road, Bengaluru Karnataka 560040  '});
 assert.equal(fallback[0].address,'42 Main Road, Bengaluru Karnataka 560040');
});

test('shipment coverage distinguishes partial dispatch from fully delivered allocations',()=>{
 const destinations=[{id:'a',quantity:5}];
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:4,status:'in_transit'}]}),false);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:5,status:'delivered'}]}),true);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:5,status:'in_transit'}],delivered:true}),false);
 assert.equal(shipmentCoverage({destinations,shipments:[{destination_id:'a',quantity:5,status:'collected'}]}),true);
});


test('fulfilment accepts exact upper-bound destination counts and quantities while rejecting overflow',()=>{
 const address='42 Main Road, Bengaluru Karnataka 560040';
 const recipients=Array.from({length:1000},(_,index)=>({recipient:'Recipient '+index,address,quantity:1,phone:''}));
 const many=normalizeDestinations({quantity:1000,expectedCount:1000,destinations:recipients});
 assert.equal(many.length,1000);
 assert.equal(many.reduce((sum,item)=>sum+item.quantity,0),1000);
 assert.equal(many[0].phone,null);
 const maximum=normalizeDestinations({quantity:100000,expectedCount:1,destinations:[{recipient:'Maximum Quantity Buyer',address,quantity:100000,phone:null}]});
 assert.equal(maximum[0].quantity,100000);
 assert.throws(()=>normalizeDestinations({quantity:1000,expectedCount:1001,destinations:recipients}),/Invalid quote fulfilment quantity/);
 assert.throws(()=>normalizeDestinations({quantity:100001,expectedCount:1,destinations:[{recipient:'Too Much',address,quantity:100001}]}),/Invalid quote fulfilment quantity/);
 assert.throws(()=>normalizeDestinations({quantity:1,expectedCount:1,destinations:[{recipient:'R'.repeat(101),address,quantity:1}]}),/Check recipient/);
});
