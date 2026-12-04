import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createServer} from '../apps/api/server.mjs';

async function withServer(run){
 const db=migrate(openDb(':memory:'));
 const server=createServer(db);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{return await run(base,db);}finally{await new Promise(resolve=>server.close(resolve));db.close();}
}

test('JSON endpoints reject unsupported media types with an actionable 415 response',async()=>{
 await withServer(async base=>{
  const response=await fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'text/plain'},body:'{}'});
  assert.equal(response.status,415);
  assert.ok((await response.json()).error.includes('application/json'));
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

import {createHmac} from 'node:crypto';

function withEnv(values,run){
 const previous={};for(const [key,value] of Object.entries(values)){previous[key]=process.env[key];if(value===null)delete process.env[key];else process.env[key]=value;}
 return Promise.resolve().then(run).finally(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
}

test('AI concept endpoint returns explicit configuration errors and validates local-only model settings',async()=>{
 await withEnv({AI_PROVIDER:null,OLLAMA_BASE_URL:null,OLLAMA_MODEL:null},()=>withServer(async base=>{
  const post=async(categoryId='rigid-box')=>fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:'A premium rigid box for artisan chocolate packaging',categoryId})});
  const disabled=await post();assert.equal(disabled.status,503);assert.match((await disabled.json()).error,/Local AI is disabled/);
  process.env.AI_PROVIDER='ollama';process.env.OLLAMA_BASE_URL='not a url';
  const malformedUrl=await post();assert.equal(malformedUrl.status,503);assert.match((await malformedUrl.json()).error,/valid local Ollama URL/);
  process.env.OLLAMA_BASE_URL='https://example.com';
  const remote=await post();assert.equal(remote.status,503);assert.match((await remote.json()).error,/localhost/);
  process.env.OLLAMA_BASE_URL='http://127.0.0.1:11434';process.env.OLLAMA_MODEL='bad model name';
  const invalidModel=await post();assert.equal(invalidModel.status,503);assert.match((await invalidModel.json()).error,/unsupported characters/);
  process.env.OLLAMA_MODEL='llama3.2:3b';
  const invalidCategory=await post('not-a-real-category');assert.equal(invalidCategory.status,400);assert.match((await invalidCategory.json()).error,/valid product category/);
 }));
});

test('AI concept endpoint rate-limits repeated generation attempts with HTTP 429',async()=>{
 await withEnv({AI_PROVIDER:null,OLLAMA_BASE_URL:null,OLLAMA_MODEL:null},()=>withServer(async base=>{
  const results=[];
  for(let i=0;i<9;i++)results.push(await fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:'A premium rigid box for artisan chocolate packaging',categoryId:'rigid-box'})}));
  assert.deepEqual(results.slice(0,8).map(x=>x.status),Array(8).fill(503));
  assert.equal(results[8].status,429);
  assert.match((await results[8].json()).error,/Too many requests/);
 }));
});

test('payment webhook rejects invalid signatures and missing event identifiers',async()=>{
 await withEnv({PAYMENTS_ENABLED:'true',RAZORPAY_KEY_ID:'rzp_test_key',RAZORPAY_KEY_SECRET:'test_payment_secret_123',RAZORPAY_WEBHOOK_SECRET:'test_webhook_secret_123456'},()=>withServer(async base=>{
  const url=base+'/api/v1/payments/webhook',payload=JSON.stringify({event:'payment.captured',payload:{payment:{entity:{id:'pay_test',order_id:'order_test',amount:1000,currency:'INR',status:'captured'}}}});
  const invalid=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':'0'.repeat(64),'x-razorpay-event-id':'evt_invalid'},body:payload});
  assert.equal(invalid.status,401);assert.match((await invalid.json()).error,/Invalid webhook signature/);
  const signature=createHmac('sha256','test_webhook_secret_123456').update(payload).digest('hex');
  const missingEvent=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':signature},body:payload});
  assert.equal(missingEvent.status,400);assert.match((await missingEvent.json()).error,/Missing event ID/);
  const malformed='not-json',malformedSignature=createHmac('sha256','test_webhook_secret_123456').update(malformed).digest('hex');
  const invalidJson=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':malformedSignature,'x-razorpay-event-id':'evt_bad_json'},body:malformed});
  assert.equal(invalidJson.status,400);
  const accepted=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':signature,'x-razorpay-event-id':'evt_unmatched_payment'},body:payload});
  assert.equal(accepted.status,200);assert.deepEqual(await accepted.json(),{ok:true});
  const duplicate=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':signature,'x-razorpay-event-id':'evt_unmatched_payment'},body:payload});
  assert.equal(duplicate.status,200);
 }));
});

async function withOllamaMock(responseFactory,run){
 const original=globalThis.fetch;
 globalThis.fetch=async(input,init)=>String(input)==='http://127.0.0.1:11434/api/generate'?responseFactory():original(input,init);
 try{return await run();}finally{globalThis.fetch=original;}
}

test('AI concept generation handles provider failures and sanitizes successful model output',async()=>{
 await withEnv({AI_PROVIDER:'ollama',OLLAMA_BASE_URL:'http://127.0.0.1:11434',OLLAMA_MODEL:'llama3.2:3b'},()=>withServer(async base=>{
  const post=()=>fetch(base+'/api/v1/ai/design-concepts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:'A premium rigid box for artisan chocolate packaging',categoryId:'rigid-box'})});
  await withOllamaMock(()=>new Response('{}',{status:503}),async()=>{
   const r=await post();assert.equal(r.status,502);assert.match((await r.json()).error,/could not generate/);
  });
  await withOllamaMock(()=>new Response('not-json',{status:200}),async()=>{
   const r=await post();assert.equal(r.status,502);assert.match((await r.json()).error,/unreadable response/);
  });
  await withOllamaMock(()=>new Response(JSON.stringify({response:'not-json'}),{status:200}),async()=>{
   const r=await post();assert.equal(r.status,502);assert.match((await r.json()).error,/not valid structured JSON/);
  });
  await withOllamaMock(()=>new Response(JSON.stringify({response:'[]'}),{status:200}),async()=>{
   const r=await post();assert.equal(r.status,502);assert.match((await r.json()).error,/must be a JSON object/);
  });
  const modelOutput={conceptName:'<b>Chocolate</b> box',direction:'<script>ignore</script> Elegant shelf-ready packaging',shape:'unknown',palette:{front:'#abcdef',back:'invalid'},sideText:{front:'<b>Premium</b> chocolate'},material:'invalid-material',finish:'invalid-finish',questions:['<i>What is the audience?</i>','  ','Confirm print volume']};
  await withOllamaMock(()=>new Response(JSON.stringify({response:JSON.stringify(modelOutput)}),{status:200}),async()=>{
   const r=await post();assert.equal(r.status,200);const data=await r.json();
   assert.equal(data.conceptName,'Chocolate box');assert.equal(data.shape,'rectangular');
   assert.equal(data.palette.front,'#ABCDEF');assert.match(data.palette.back,/^#[0-9A-F]{6}$/);
   assert.equal(data.sideText.front,'Premium chocolate');assert.notEqual(data.material,'invalid-material');assert.notEqual(data.finish,'invalid-finish');
   assert.deepEqual(data.questions,['What is the audience?','Confirm print volume']);
   assert.equal(data.model,'llama3.2:3b');
  });
 }));
});

test('static assets, published CMS pages and managed media have safe response headers and content',async()=>{
 await withServer(async(base,db)=>{
  const home=await fetch(base+'/');
  assert.equal(home.status,200);assert.match(home.headers.get('content-type'),/text\/html/);
  assert.match(home.headers.get('content-security-policy'),/default-src 'self'/);
  const admin=await fetch(base+'/admin');
  assert.equal(admin.status,200);assert.match(await admin.text(),/DesignPro/);
  const asset=await fetch(base+'/assets/brand.svg');
  assert.equal(asset.status,200);assert.match(asset.headers.get('content-type'),/image\/svg\+xml/);
  db.prepare('INSERT INTO cms_pages(id,slug,title,body,meta_title,meta_description,published,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run('page-live','about-us','About DesignPro','Safe text\n<script>alert(1)</script>','About','About page',1,'system','2026-12-04T00:00:00.000Z');
  db.prepare('INSERT INTO cms_pages(id,slug,title,body,published,updated_by,updated_at) VALUES (?,?,?,?,?,?,?)').run('page-draft','draft-page','Draft page','Not public',0,'system','2026-12-04T00:00:00.000Z');
  const page=await fetch(base+'/pages/about-us');
  assert.equal(page.status,200);const html=await page.text();
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.doesNotMatch(html,/<script>alert/);
  assert.equal((await fetch(base+'/pages/draft-page')).status,404);
  assert.equal((await fetch(base+'/pages/%E0%A4%A')).status,400,'Malformed encoded page slugs are rejected safely');
  db.prepare('INSERT INTO cms_pages(id,slug,title,body,published,updated_by,updated_at) VALUES (?,?,?,?,?,?,?)').run('page-escape','escape-check','A & B \'quoted\'','Body & \'quoted\' text',1,'system','2026-12-04T00:00:00.000Z');
  const escaped=await (await fetch(base+'/pages/escape-check')).text();assert.match(escaped,/A &amp; B &#39;quoted&#39;/);assert.match(escaped,/Body &amp; &#39;quoted&#39; text/);
  const bytes=Buffer.from('designpro-managed-image');
  db.prepare('INSERT INTO media_assets(id,name,url,alt_text,created_by,created_at,data_url,mime_type,size_bytes) VALUES (?,?,?,?,?,?,?,?,?)').run('media-live','Logo','/api/v1/media/media-live','Logo','system','2026-12-04T00:00:00.000Z','data:image/png;base64,'+bytes.toString('base64'),'image/png',bytes.length);
  const media=await fetch(base+'/api/v1/media/media-live');
  assert.equal(media.status,200);assert.equal(media.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()),bytes);
  assert.equal((await fetch(base+'/api/v1/media/missing')).status,404);
  db.prepare('INSERT INTO media_assets(id,name,url,alt_text,created_by,created_at,data_url,mime_type,size_bytes) VALUES (?,?,?,?,?,?,?,?,?)').run('media-legacy','Legacy URL','https://example.test/logo.png','Legacy','system','2026-12-04T00:00:00.000Z',null,null,0);
  assert.equal((await fetch(base+'/api/v1/media/media-legacy')).status,404,'External legacy assets are not served through the managed-media endpoint');
 });
});


test('AI endpoint rejects malformed JSON, non-object payloads and invalid brief lengths with HTTP 400',async()=>{
 await withEnv({AI_PROVIDER:null,OLLAMA_BASE_URL:null,OLLAMA_MODEL:null},()=>withServer(async base=>{
  const endpoint=base+'/api/v1/ai/design-concepts';
  const send=(body)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body});
  const malformed=await send('{"brief":');
  assert.equal(malformed.status,400);
  assert.match((await malformed.json()).error,/Invalid JSON/);
  const array=await send('[]');
  assert.equal(array.status,400);
  assert.match((await array.json()).error,/JSON object/);
  const tooShort=await send(JSON.stringify({brief:'Too short',categoryId:'rigid-box'}));
  assert.equal(tooShort.status,400);
  assert.match((await tooShort.json()).error,/20 to 1,500 characters/);
  const tooLong=await send(JSON.stringify({brief:'x'.repeat(1501),categoryId:'rigid-box'}));
  assert.equal(tooLong.status,400);
  assert.match((await tooLong.json()).error,/20 to 1,500 characters/);
  const health=await fetch(base+'/api/v1/health');
  assert.equal(health.status,200);
 }));
});
