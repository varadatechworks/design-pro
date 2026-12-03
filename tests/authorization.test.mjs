import test from 'node:test';
import assert from 'node:assert/strict';
import {ACTIONS,allowedSimple,requireSimple} from '../packages/skeleton/authorization.mjs';

const grants={ADMIN:{catalog:['view','create','edit'],orders:['view']},CUSTOMER:{catalog:['view']}};

test('allows only an explicitly granted action for one of the supplied roles',()=>{
 assert.equal(allowedSimple({roles:['CUSTOMER'],roleGrants:grants,resource:'catalog',action:'view'}),true);
 assert.equal(allowedSimple({roles:['CUSTOMER','ADMIN'],roleGrants:grants,resource:'catalog',action:'edit'}),true);
 assert.equal(allowedSimple({roles:['CUSTOMER'],roleGrants:grants,resource:'catalog',action:'edit'}),false);
});
test('rejects missing, malformed and non-object authorization input without throwing',()=>{
 for(const input of [null,undefined,[],{},{roles:'ADMIN',roleGrants:grants,resource:'catalog',action:'view'},{roles:['ADMIN'],roleGrants:[],resource:'catalog',action:'view'},{roles:['ADMIN'],roleGrants:null,resource:'catalog',action:'view'}])assert.equal(allowedSimple(input),false);
});
test('rejects unknown actions, empty resources and unsupported resource values',()=>{
 for(const action of ['read','owner','',null,{},'VIEW'])assert.equal(allowedSimple({roles:['ADMIN'],roleGrants:grants,resource:'catalog',action}),false);
 for(const resource of ['',null,{},42])assert.equal(allowedSimple({roles:['ADMIN'],roleGrants:grants,resource,action:'view'}),false);
 assert.deepEqual(ACTIONS,['view','create','edit','delete','approve','export','manage']);
});
test('does not inherit role or resource grants from object prototypes',()=>{
 const inherited=Object.create({ADMIN:{catalog:['view']}});
 assert.equal(allowedSimple({roles:['ADMIN'],roleGrants:inherited,resource:'catalog',action:'view'}),false);
 const nested={ADMIN:Object.create({catalog:['view']})};
 assert.equal(allowedSimple({roles:['ADMIN'],roleGrants:nested,resource:'catalog',action:'view'}),false);
});
test('requireSimple returns true only for an allowed operation and denies every other shape',()=>{
 assert.equal(requireSimple({roles:['ADMIN'],roleGrants:grants,resource:'catalog',action:'edit'}),true);
 for(const input of [null,{}, {roles:['CUSTOMER'],roleGrants:grants,resource:'orders',action:'delete'}])assert.throws(()=>requireSimple(input),/Access denied/);
});
