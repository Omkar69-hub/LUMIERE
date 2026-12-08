import 'dotenv/config';
import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import {createAuthMailer} from '../src/config/mail.js';
const origin='http://localhost:5173';
if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use an isolated migrated test database: DATABASE_URL must equal TEST_DATABASE_URL.');
const delivered:{purpose:string;url:string}[]=[];
const app=createApp(origin,createAuthMailer(origin,async(to,message)=>{
 const url=message.text.split('\n\n').find(
  part=>part.startsWith(origin+'/')
 );
 assert.ok(url);

 const parsed=new URL(url);
 const purpose=parsed.pathname==='/verify-email'
  ? 'VERIFY_EMAIL'
  : 'RESET_PASSWORD';

 assert.ok(message.html.includes(url));
 assert.match(
  message.subject,
  purpose==='VERIFY_EMAIL'?/Verify/:/Reset/
 );

 assert.match(
  message.html,
  purpose==='VERIFY_EMAIL'
   ? /VERIFY MY EMAIL/
   : /RESET PASSWORD/
 );

 delivered.push({purpose,url});
 return [to];
}));
const email='test-'+randomUUID()+'@example.invalid';
const password='A long test password 123';
const nextPassword='Another long test password 456';
const agent=request.agent(app);
const post=(path:string,body:unknown)=>agent.post(path).set('Origin',origin).send(body);
after(async()=>{await db.user.deleteMany({where:{email}});await db.$disconnect();});
test('database-backed authentication, recovery and access controls',async()=>{
 const reg=await post('/api/auth/register',{name:'Test Customer',email,mobile:'9999999999',password,confirmPassword:password,terms:true}).expect(201);
 assert.equal(reg.body.user.email,email);assert.equal(reg.body.user.passwordHash,undefined);
 assert.match(String(reg.headers['set-cookie']),/HttpOnly/i);
 const user=await db.user.findUniqueOrThrow({where:{email}});assert.match(user.passwordHash,/^\$argon2id\$/);
 await post('/api/auth/register',{name:'Test Customer',email,mobile:'9999999999',password,confirmPassword:password,terms:true}).expect(409);
 await agent.patch('/api/users/me').send({name:'Bad origin'}).expect(403);
 await agent.patch('/api/users/me').set('Origin',origin).send({name:'Updated Customer'}).expect(200);
 await agent.post('/api/addresses').set('Origin',origin).send({recipient:'Test Customer',line1:'Test street',city:'Pune',state:'Maharashtra',postalCode:'411001'}).expect(201);
 await agent.get('/api/admin/access').expect(403);
 const overview=await agent.get('/api/users/me/overview').expect(200);assert.deepEqual(overview.body,{orders:0,delivered:0,saved:0,returns:0,recent:null});
 const returnList=await agent.get('/api/users/me/returns').expect(200);assert.deepEqual(returnList.body,{items:[],hasMore:false});
 await request(app).get('/api/users/me/overview').expect(401);await request(app).get('/api/users/me/returns').expect(401);
 const verify=new URL(delivered.find(x=>x.purpose==='VERIFY_EMAIL')!.url).hash.slice(7);
 await post('/api/auth/verify-email',{token:verify}).expect(200);
 await post('/api/auth/verify-email',{token:verify}).expect(400);
 const oldCookie=reg.headers['set-cookie'][0].split(';')[0];
 await post('/api/auth/logout',{}).expect(204);
 await request(app).get('/api/users/me').set('Cookie',oldCookie).expect(401);
 await agent.get('/api/users/me').expect(401);
 await post('/api/auth/login',{email,password:'wrong password'}).expect(401);
 await post('/api/auth/login',{email,password,remember:true}).expect(200);
 const profile=await agent.get('/api/users/me').expect(200);assert.equal(profile.body.user.name,'Updated Customer');
 const addresses=await agent.get('/api/addresses').expect(200);assert.equal(addresses.body.length,1);
 await post('/api/auth/forgot-password',{email}).expect(202);
 const reset=new URL(delivered.find(x=>x.purpose==='RESET_PASSWORD')!.url).hash.slice(7);
 await post('/api/auth/reset-password',{token:reset,password:nextPassword,confirmPassword:nextPassword}).expect(200);
 await agent.get('/api/users/me').expect(401);
 await post('/api/auth/reset-password',{token:reset,password:password,confirmPassword:password}).expect(400);
 await post('/api/auth/login',{email,password}).expect(401);
 const newSession=await post('/api/auth/login',{email,password:nextPassword}).expect(200);
 const cookie=newSession.headers['set-cookie'][0].split(';')[0];
 await db.session.updateMany({where:{userId:user.id},data:{expiresAt:new Date(Date.now()-1000)}});
 await request(app).get('/api/users/me').set('Cookie',cookie).expect(401);
});
