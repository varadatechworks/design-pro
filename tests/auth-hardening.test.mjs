import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../apps/api/db.mjs';
import {createUser,hashPassword,verifyPassword} from '../apps/api/auth.mjs';

test('password verification rejects oversized, undersized and malformed credentials safely',()=>{
 const password='A strong test password !';
 const encoded=hashPassword(password);
 assert.equal(verifyPassword(password,encoded),true);
 assert.equal(verifyPassword('A different strong password !',encoded),false);
 assert.equal(verifyPassword('short',encoded),false);
 assert.equal(verifyPassword('x'.repeat(80_000),encoded),false);
 for(const malformed of ['scrypt:', 'scrypt:bad:bad', 'scrypt:'+ 'a'.repeat(32)+':'+ 'z'.repeat(128), null, 42]){
  assert.equal(verifyPassword(password,malformed),false);
 }
});

test('user creation normalizes valid strings and rejects non-string or oversized identity fields',()=>{
 const db=migrate(openDb(':memory:'));
 try{
  const user=createUser(db,{email:'  Buyer@Example.com  ',displayName:'  Buyer One  ',password:'A strong test password !'});
  assert.equal(user.email,'buyer@example.com');
  assert.equal(user.displayName,'Buyer One');
  for(const input of [
   {email:42,displayName:'Buyer One'},
   {email:'buyer@example.com',displayName:42},
   {email:'x'.repeat(250)+'@example.com',displayName:'Buyer One'},
   {email:'buyer@example.com',displayName:'x'.repeat(121)}
  ]){
   assert.throws(()=>createUser(db,{...input,password:'A strong test password !'}),error=>error.status===400);
  }
 }finally{db.close();}
});
