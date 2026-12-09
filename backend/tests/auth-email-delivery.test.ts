import 'dotenv/config';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';

import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {
  configuredMailer,
  createAuthMailer
} from '../src/config/mail.js';

if(
  !process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL
){
  throw new Error('Use an isolated migrated test database');
}

const origin='http://localhost:5173';
const password='Synthetic test password 123';
const nextPassword='Synthetic replacement password 456';
const emails:string[]=[];

function fixtureEmail(){
  const email='delivery-'+randomUUID()+'@example.invalid';
  emails.push(email);
  return email;
}

function registration(email:string){
  return {
    name:'Email delivery fixture',
    email,
    mobile:'9999999999',
    password,
    confirmPassword:password,
    terms:true
  };
}

function disabledApp(){
  return createApp(origin,configuredMailer(origin,{
    NODE_ENV:'production',
    AUTH_EMAIL_PRODUCTION_ENABLED:'false'
  }));
}

after(async()=>{
  try{
    await db.user.deleteMany({
      where:{email:{in:emails}}
    });
  }finally{
    await db.$disconnect();
  }
});

test('disabled authentication email creates no tokens and safely rejects recovery',async()=>{
  const email=fixtureEmail();
  const app=disabledApp();
  const agent=request.agent(app);

  const post=(path:string,body:unknown)=>
    agent.post('/api/auth/'+path)
      .set('Origin',origin).send(body);

  const reg=await post('register',registration(email)).expect(201);

  assert.equal(reg.body.emailConfigured,false);
  assert.equal(reg.body.verificationRequested,false);
  assert.equal(reg.body.user.emailVerifiedAt,null);
  assert.equal(reg.body.user.passwordHash,undefined);

  const user=await db.user.findUniqueOrThrow({
    where:{email}
  });

  assert.equal(await db.authToken.count({
    where:{userId:user.id}
  }),0);

  const existing=await post('forgot-password',{email}).expect(503);

  const missing=await post('forgot-password',{
    email:fixtureEmail()
  }).expect(503);

  assert.deepEqual(existing.body,missing.body);

  await post('resend-verification',{}).expect(503);

  assert.equal(await db.authToken.count({
    where:{userId:user.id}
  }),0);

  await post('logout',{}).expect(204);
  await post('login',{email,password}).expect(200);
});

test('failed email submission removes new tokens and keeps recovery responses generic',async()=>{
  const email=fixtureEmail();
  let attempts=0;

  const app=createApp(origin,createAuthMailer(origin,async()=>{
    attempts++;
    throw new Error('Synthetic SMTP rejection');
  }));

  const agent=request.agent(app);

  const post=(path:string,body:unknown)=>
    agent.post('/api/auth/'+path)
      .set('Origin',origin).send(body);

  const reg=await post('register',registration(email)).expect(201);

  assert.equal(reg.body.emailConfigured,true);
  assert.equal(reg.body.verificationRequested,false);

  const user=await db.user.findUniqueOrThrow({
    where:{email}
  });

  const tokenCount=()=>db.authToken.count({
    where:{userId:user.id}
  });

  assert.equal(attempts,1);
  assert.equal(await tokenCount(),0);

  const existing=await post('forgot-password',{email}).expect(202);

  assert.equal(attempts,2);
  assert.equal(await tokenCount(),0);

  const missing=await post('forgot-password',{
    email:fixtureEmail()
  }).expect(202);

  assert.deepEqual(existing.body,missing.body);
  assert.equal(attempts,2);

  await post('resend-verification',{}).expect(503);

  assert.equal(attempts,3);
  assert.equal(await tokenCount(),0);
});

test('previously issued valid tokens remain usable after email delivery is disabled',async()=>{
  const email=fixtureEmail();
  const links:string[]=[];

  const enabled=createApp(origin,createAuthMailer(
    origin,
    async(to,message)=>{
      const link=message.text.split('\n\n').find(
        part=>part.startsWith(origin+'/')
      );

      assert.ok(link);
      links.push(link);
      return [to];
    }
  ));

  await request(enabled)
    .post('/api/auth/register')
    .set('Origin',origin)
    .send(registration(email))
    .expect(201);

  await request(enabled)
    .post('/api/auth/forgot-password')
    .set('Origin',origin)
    .send({email})
    .expect(202);

  assert.equal(links.length,2);

  const verify=links.find(
    link=>new URL(link).pathname==='/verify-email'
  );

  const reset=links.find(
    link=>new URL(link).pathname==='/reset-password'
  );

  assert.ok(verify);
  assert.ok(reset);

  const app=disabledApp();

  const post=(path:string,body:unknown)=>
    request(app).post('/api/auth/'+path)
      .set('Origin',origin).send(body);

  await post('verify-email',{
    token:new URL(verify).hash.slice(7)
  }).expect(200);

  await post('reset-password',{
    token:new URL(reset).hash.slice(7),
    password:nextPassword,
    confirmPassword:nextPassword
  }).expect(200);

  const user=await db.user.findUniqueOrThrow({
    where:{email}
  });

  assert.ok(user.emailVerifiedAt);

  assert.equal(await db.authToken.count({
    where:{userId:user.id}
  }),0);

  await post('login',{
    email,password:nextPassword
  }).expect(200);
});
