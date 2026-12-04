import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkflow,transition} from '../packages/skeleton/workflow.mjs';
import {normalizeDestinations,shipmentCoverage} from '../packages/core/fulfillment.mjs';

test('workflow contracts cover non-object definitions, non-array transitions and optional reasons',()=>{
 assert.throws(()=>createWorkflow({initial:'draft',transitions:'invalid'}),/definition required/);
 const workflow=createWorkflow({initial:'draft',transitions:{draft:'not-an-array',submitted:null}});
 assert.deepEqual(workflow.statuses,['draft','submitted']);
 assert.throws(()=>transition(null,'draft','submitted',{actorId:'staff',allowed:true}),/Invalid status transition/);
 assert.throws(()=>transition(workflow,'draft','submitted',{actorId:'staff',allowed:false}),/not authorized/);
 const valid=createWorkflow({initial:'draft',transitions:{draft:['submitted'],submitted:[]}});
 const result=transition(valid,'draft','submitted',{actorId:'staff',allowed:true,reason:null});
 assert.equal(result.reason,'');
});

test('destination normalization covers null defaults, upper bounds and optional contact formats',()=>{
 const address='42 Main Road, Bengaluru Karnataka 560040';
 assert.equal(normalizeDestinations({destinations:null,address,quantity:1,expectedCount:1})[0].recipient,'Customer');
 for(const input of [
  {quantity:0,expectedCount:1,address},
  {quantity:100001,expectedCount:1,address},
  {quantity:1,expectedCount:0,address},
  {quantity:1,expectedCount:1001,address},
  {quantity:1,expectedCount:1,address:'x'.repeat(801)},
  {quantity:1,expectedCount:1,destinations:'not-an-array'},
  {quantity:1,expectedCount:1,destinations:[[]]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'Customer',address,quantity:1,phone:'bad'}]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'x'.repeat(101),address,quantity:1}]}
 ])assert.throws(()=>normalizeDestinations(input));
 const valid=normalizeDestinations({quantity:1,expectedCount:1,destinations:[{recipient:'Buyer One',address,quantity:1,phone:'+91 98765 43210'}]});
 assert.equal(valid[0].phone,'+91 98765 43210');
 const emptyPhone=normalizeDestinations({quantity:1,expectedCount:1,destinations:[{recipient:'Buyer One',address,quantity:1,phone:''}]});
 assert.equal(emptyPhone[0].phone,null);
});

test('shipment coverage safely handles absent plans and delivery-state filtering',()=>{
 assert.equal(shipmentCoverage({destinations:null,shipments:[]}),false);
 assert.equal(shipmentCoverage({destinations:[{id:'d1',quantity:2}],shipments:[]}),false);
 const shipments=[{destination_id:'d1',quantity:2,status:'in_transit'}];
 assert.equal(shipmentCoverage({destinations:[{id:'d1',quantity:2}],shipments}),true);
 assert.equal(shipmentCoverage({destinations:[{id:'d1',quantity:2}],shipments,delivered:true}),false);
 shipments[0].status='delivered';
 assert.equal(shipmentCoverage({destinations:[{id:'d1',quantity:2}],shipments,delivered:true}),true);
});


test('destination validation covers scalar types, short fields and contact boundaries',()=>{
 const address='42 Main Road, Bengaluru Karnataka 560040';
 for(const input of [
  {quantity:1.5,expectedCount:1,address},
  {quantity:1,expectedCount:1.5,address},
  {quantity:1,expectedCount:'1',address},
  {quantity:1,expectedCount:1,destinations:[null]},
  {quantity:1,expectedCount:1,destinations:['not-an-object']},
  {quantity:1,expectedCount:1,destinations:[{recipient:'A',address,quantity:1}]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'Buyer',address:'short address',quantity:1}]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'Buyer',address:'x'.repeat(801),quantity:1}]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'Buyer',address,quantity:1,phone:'1234567'}]},
  {quantity:1,expectedCount:1,destinations:[{recipient:'Buyer',address,quantity:1,phone:'1'.repeat(19)}]}
 ])assert.throws(()=>normalizeDestinations(input));
 const noPhone=normalizeDestinations({quantity:1,expectedCount:1,destinations:[{recipient:'Buyer One',address,quantity:1}]});
 assert.equal(noPhone[0].phone,null);
 const minPhone=normalizeDestinations({quantity:1,expectedCount:1,destinations:[{recipient:'Buyer One',address,quantity:1,phone:'12345678'}]});
 assert.equal(minPhone[0].phone,'12345678');
 assert.equal(shipmentCoverage({destinations:undefined,shipments:[]}),false);
});
