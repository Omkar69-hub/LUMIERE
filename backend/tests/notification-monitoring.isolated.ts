import 'dotenv/config';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {randomUUID} from 'node:crypto';
import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {cookieName} from '../src/modules/auth/session.js';
import {digest,randomToken} from '../src/utils/security.js';

if (
 !process.env.TEST_DATABASE_URL ||
 process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
) {
 throw new Error('Use an isolated test database.');
}

const origin='http://localhost:5173';
const app=createApp(origin);
const path='/api/admin/notifications';
const tag=randomUUID();
const emails=[
 tag+'-admin@example.invalid',
 tag+'-customer@example.invalid'
];

const statuses=[
 'PENDING','SENDING','ACCEPTED','REVIEW','SKIPPED'
] as const;

after(async()=>{
 const where={email:{in:emails}};
 await db.order.deleteMany({where:{user:where}});
 await db.session.deleteMany({where:{user:where}});
 await db.user.deleteMany({where});
 await db.$disconnect();
});

async function session(
 userId:string,
 mfaVerifiedAt:Date|null,
 expired=false
){
 const token=randomToken();

 await db.session.create({data:{
  userId,
  tokenHash:digest(token),
  expiresAt:new Date(Date.now()+(expired?-3600000:3600000)),
  mfaVerifiedAt
 }});

 return cookieName()+'='+token;
}

test('notification monitoring authorization, privacy, filters and pagination',async()=>{

 assert.equal(
  await db.orderNotification.count(),0,
  'Use a fresh isolated test database for this test.'
 );

 const [admin,customer]=await Promise.all(
  emails.map((email,i)=>db.user.create({data:{
   email,
   name:'Notification fixture',
   mobile:'9999999999',
   passwordHash:'fixture-only',
   termsAcceptedAt:new Date(),
   role:i===0?'ADMIN':'CUSTOMER',
   emailVerifiedAt:new Date(),
   ...(i===0?{mfaSecret:'fixture-only'}:{})
  }}))
 );

 const valid=await session(admin.id,new Date());
 const unverified=await session(admin.id,null);
 const stale=await session(
  admin.id,new Date(Date.now()-13*3600000)
 );
 const expired=await session(admin.id,new Date(),true);
 const customerCookie=await session(customer.id,null);

 await request(app).get(path).expect(401);
 await request(app).get(path)
  .set('Cookie',customerCookie).expect(403);
 await request(app).get(path)
  .set('Cookie',unverified).expect(403);
 await request(app).get(path)
  .set('Cookie',stale).expect(403);
 await request(app).get(path)
  .set('Cookie',expired).expect(401);

 const get=(query:Record<string,string|number>={})=>
  request(app).get(path).set('Cookie',valid).query(query);

 const empty=(await get().expect(200)).body;
 assert.deepEqual(empty.summary,{
  PENDING:0,SENDING:0,ACCEPTED:0,REVIEW:0,SKIPPED:0
 });
 assert.deepEqual(empty.items,[]);
 assert.equal(empty.hasMore,false);

 for(let i=0;i<30;i++){
  const order=await db.order.create({data:{
   userId:customer.id,
   requestKey:randomUUID(),
   addressSnapshot:{recipient:'Private fixture address'},
   subtotalPaise:1000,
   shippingPaise:0,
   totalPaise:1000
  }});

  await db.orderNotification.create({data:{
   orderId:order.id,
   channel:i%2===0?'EMAIL':'WHATSAPP',
   event:'CONFIRMED',
   status:statuses[i%5]
  }});
 }

 const before=await db.orderNotification.findMany({
  orderBy:{id:'asc'}
 });

 const response=await get().expect(200);
 const first=response.body;

 assert.match(response.headers['cache-control'],/no-store/);
 assert.equal(first.testMode,true);
 assert.equal(first.page,1);
 assert.equal(first.pageSize,25);
 assert.equal(first.items.length,25);
 assert.equal(first.hasMore,true);

 assert.deepEqual(first.summary,{
  PENDING:6,SENDING:6,ACCEPTED:6,REVIEW:6,SKIPPED:6
 });

 const second=(await get({page:2}).expect(200)).body;

 assert.equal(second.items.length,5);
 assert.equal(second.hasMore,false);

 assert.equal(new Set(
  [...first.items,...second.items]
   .map((row:{id:string})=>row.id)
 ).size,30);

 const allowed=[
  'id','orderId','channel','event','status',
  'createdAt','updatedAt'
 ].sort();

 for(const row of [...first.items,...second.items]){
  assert.deepEqual(Object.keys(row).sort(),allowed);
 }

 const email=(await get({channel:'EMAIL'}).expect(200)).body;
 assert.equal(email.items.length,15);
 assert.ok(email.items.every(
  (row:{channel:string})=>row.channel==='EMAIL'
 ));
 assert.deepEqual(email.summary,{
  PENDING:3,SENDING:3,ACCEPTED:3,REVIEW:3,SKIPPED:3
 });

 const whatsapp=(await get({channel:'WHATSAPP'}).expect(200)).body;
 assert.equal(whatsapp.items.length,15);
 assert.ok(whatsapp.items.every(
  (row:{channel:string})=>row.channel==='WHATSAPP'
 ));

 const review=(await get({
  channel:'EMAIL',status:'REVIEW'
 }).expect(200)).body;

 assert.equal(review.items.length,3);
 assert.ok(review.items.every(
  (row:{status:string})=>row.status==='REVIEW'
 ));
 assert.deepEqual(review.summary,email.summary);

 for(const query of [
  {page:'0'},{page:'-1'},{page:'1.5'},
  {page:'401'},{page:'abc'},
  {status:'DELIVERED'},{channel:'SMS'},
  {unexpected:'value'}
 ]){
  await get(query).expect(400);
 }

 await request(app).post(path)
  .set('Cookie',valid)
  .set('Origin',origin)
  .send({status:'ACCEPTED'})
  .expect(404);

 const after=await db.orderNotification.findMany({
  orderBy:{id:'asc'}
 });

 assert.deepEqual(after,before);

 const serialized=JSON.stringify(first);
 assert.ok(!serialized.includes(customer.email));
 assert.ok(!serialized.includes(admin.email));
 assert.ok(!serialized.includes('Private fixture address'));
 assert.ok(!serialized.includes('passwordHash'));
 assert.ok(!serialized.includes('mfaSecret'));
 assert.ok(!serialized.includes('tokenHash'));
});
