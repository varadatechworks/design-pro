import test from 'node:test';
import assert from 'node:assert/strict';
import {consumeRateLimit} from '../packages/core/rate-limit.mjs';

test('rate limit allows only the configured number of requests in a rolling window',()=>{
 const store=new Map();
 assert.equal(consumeRateLimit(store,'client:login',2,{now:1000}),true);
 assert.equal(consumeRateLimit(store,'client:login',2,{now:1100}),true);
 assert.equal(consumeRateLimit(store,'client:login',2,{now:1200}),false);
 assert.equal(consumeRateLimit(store,'client:login',2,{now:62_001}),true);
});

test('rate limit isolates route groups and expires stale timestamps',()=>{
 const store=new Map();
 assert.equal(consumeRateLimit(store,'client:login',1,{now:10_000}),true);
 assert.equal(consumeRateLimit(store,'client:register',1,{now:10_000}),true);
 assert.equal(consumeRateLimit(store,'client:login',1,{now:70_001}),true);
 assert.equal(store.size,2);
});

test('rate limit storage stays bounded without clearing active clients',()=>{
 const store=new Map();
 consumeRateLimit(store,'active-client',2,{now:10_000,maxKeys:2});
 consumeRateLimit(store,'stale-client',2,{now:-100_000,maxKeys:2});
 consumeRateLimit(store,'new-client',2,{now:10_001,maxKeys:2});
 assert.equal(store.size,2);
 assert.equal(store.has('active-client'),true);
 assert.equal(store.has('new-client'),true);
 assert.equal(consumeRateLimit(store,'active-client',2,{now:10_002,maxKeys:2}),true);
 assert.equal(consumeRateLimit(store,'active-client',2,{now:10_003,maxKeys:2}),false);
});

test('rate limit rejects invalid contracts rather than silently bypassing throttling',()=>{
 assert.throws(()=>consumeRateLimit({},'client',1),TypeError);
 assert.throws(()=>consumeRateLimit(new Map(),' ',1),TypeError);
 assert.throws(()=>consumeRateLimit(new Map(),'client',0),TypeError);
 assert.throws(()=>consumeRateLimit(new Map(),'client',1,{maxKeys:0}),TypeError);
 assert.throws(()=>consumeRateLimit(new Map(),'client',1,{windowMs:0}),TypeError);
});
