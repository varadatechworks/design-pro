import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';

async function withServer(run){
 const db=migrate(openDb(':memory:'));
 const server=createServer(db);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{return await run(base);}finally{await new Promise(resolve=>server.close(resolve));db.close();}
}

test('JSON endpoints reject unsupported media types with an actionable 415 response',async()=>{
 await withServer(async base=>{
  const response=await fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'text/plain'},body:'{}'});
  assert.equal(response.status,415);
  assert.match((await response.json()).error,/Content-Type: application\\/json/);
 });
});

test('JSON endpoints reject malformed UTF-8 without crashing the request handler',async()=>{
 await withServer(async base=>{
  const response=await fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:Buffer.from([0xc3,0x28])});
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/valid UTF-8/);
 });
});

test('bounded AI request bodies return 413 and the API remains responsive afterwards',async()=>{
 await withServer(async base=>{
  const oversized=await fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:'x'.repeat(7000)})});
  assert.equal(oversized.status,413);
  const health=await fetch(base+'/api/v1/health');
  assert.equal(health.status,200);
  assert.equal((await health.json()).status,'ok');
 });
});

test('unknown routes and unpublished or missing CMS pages return safe not-found responses',async()=>{
 await withServer(async base=>{
  const route=await fetch(base+'/api/v1/not-a-real-endpoint');
  assert.equal(route.status,404);
  assert.match((await route.json()).error,/Endpoint not found/);
  const page=await fetch(base+'/pages/does-not-exist');
  assert.equal(page.status,404);
  assert.match((await page.json()).error,/Page not found/);
 });
});
