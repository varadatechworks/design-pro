import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openDb,migrate} from '../apps/api/db.mjs';
import {can} from '../packages/core/policies.mjs';
import {createUser,getUser,makeSession,sessionFromRequest,requireActor,csrfCheck,profile,clearSession,sessionCookie} from '../apps/api/auth.mjs';

const PASSWORD='A strong session password 123!';
function fixture(){
 const db=migrate(openDb(':memory:'));
 const user=createUser(db,{email:'sessions@example.test',displayName:'Session Buyer',password:PASSWORD,verified:true});
 return {db,user,row:getUser(db,user.email)};
}
const request=(token,method='GET',csrf)=>({method,headers:{cookie:token? 'other=value; dp_session='+token:'',...(csrf?{'x-csrf-token':csrf}:{})}});
const tokenHash=token=>createHash('sha256').update(token).digest('hex');

test('session creation, profile projection, cookie flags and normalized user lookup',()=>{
 const {db,user,row}=fixture();
 try{
  assert.equal(getUser(db,'  SESSIONS@EXAMPLE.TEST ').id,user.id);
  assert.equal(getUser(db,'missing@example.test'),undefined);
  const session=makeSession(db,row);
  assert.equal(session.profile.displayName,'Session Buyer');
  assert.equal(session.profile.emailVerified,true);
  assert.equal(session.profile.organizationId,null);
  assert.match(sessionCookie(session.token),/HttpOnly; SameSite=Strict/);
  assert.match(sessionCookie(session.token,{secure:true}),/; Secure$/);
  assert.equal(sessionFromRequest(db,request(session.token)).id,user.id);
  assert.equal(csrfCheck(db,request(session.token,'POST',session.csrf)).id,user.id);
  assert.throws(()=>csrfCheck(db,request(session.token,'POST','wrong-token')),error=>error.status===403);
  assert.throws(()=>requireActor(db,request(session.token,'POST'), 'catalog','view'),error=>error.status===403);
  assert.equal(requireActor(db,request(session.token,'GET'),'catalog','view').id,user.id);
  assert.equal(requireActor(db,request(session.token,'HEAD'),'catalog','view').id,user.id);
  assert.equal(requireActor(db,request(session.token,'OPTIONS'),'catalog','view').id,user.id);
  assert.throws(()=>requireActor(db,request(session.token,'POST',session.csrf),'users','manage'),error=>error.status===403);
  clearSession(db,request(session.token));
  assert.equal(sessionFromRequest(db,request(session.token)),null);
  clearSession(db,request(null));
 }finally{db.close();}
});

test('session lookup rejects absent, oversized, unknown, expired and inactive sessions',()=>{
 const {db,row}=fixture();
 try{
  assert.equal(sessionFromRequest(db,request(null)),null);
  assert.equal(sessionFromRequest(db,request('x'.repeat(201))),null);
  assert.equal(sessionFromRequest(db,request('unknown-token')),null);
  const expired=makeSession(db,row);
  db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run('2000-01-01T00:00:00.000Z',tokenHash(expired.token));
  assert.equal(sessionFromRequest(db,request(expired.token)),null);
  const inactive=makeSession(db,row);
  db.prepare('UPDATE users SET status=? WHERE id=?').run('inactive',row.id);
  assert.equal(sessionFromRequest(db,request(inactive.token)),null);
 }finally{db.close();}
});

test('custom role permissions are loaded only for active custom-role definitions',()=>{
 const {db,row}=fixture();
 try{
  const session=makeSession(db,row);
  db.prepare('INSERT INTO custom_roles(code,name,permissions,status,created_by,created_at) VALUES(?,?,?,?,?,?)')
   .run('CUSTOMER','Limited customer','{"catalog":["view"]}','active',row.id,new Date().toISOString());
  assert.deepEqual(sessionFromRequest(db,request(session.token)).customGrants,{catalog:['view']});
  db.prepare('UPDATE custom_roles SET status=? WHERE code=?').run('inactive','CUSTOMER');
  assert.equal(sessionFromRequest(db,request(session.token)).customGrants,null);
 }finally{db.close();}
});

test('profile supports camel-case display names and optional organization values',()=>{
 assert.deepEqual(profile({id:'u1',email:'a@example.test',displayName:'Fallback Name',role:'CUSTOMER',email_verified:0}),{
  id:'u1',email:'a@example.test',displayName:'Fallback Name',role:'CUSTOMER',emailVerified:false,organizationId:null
 });
 assert.equal(profile({id:'u2',email:'b@example.test',display_name:'DB Name',role:'CUSTOMER',email_verified:1,organization_id:'org-1'}).organizationId,'org-1');
});


test('malformed active custom-role grants fail closed instead of restoring default permissions',()=>{
 const {db,row}=fixture();
 try{
  const session=makeSession(db,row);
  const req=request(session.token);
  db.prepare('INSERT INTO custom_roles(code,name,permissions,status,created_by,created_at) VALUES(?,?,?,?,?,?)')
   .run('CUSTOMER','Corrupt custom role','{invalid-json','active',row.id,new Date().toISOString());
  const actor=sessionFromRequest(db,req);
  assert.deepEqual(actor.customGrants,{});
  assert.equal(can(actor,'catalog','view'),false);
  db.prepare('UPDATE custom_roles SET permissions=? WHERE code=?').run('[]','CUSTOMER');
  const arrayGrants=sessionFromRequest(db,req);
  assert.deepEqual(arrayGrants.customGrants,{});
  assert.equal(can(arrayGrants,'catalog','view'),false);
 }finally{db.close();}
});
