import 'dotenv/config';
import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {db} from '../src/config/database.js';
import {refundNoticeEvents,renderRefundEmail,type RefundNoticeEvent} from '../src/modules/commerce/refund-email.js';
import {processOrderNotificationBatch,queueOrderNotice,queueReturnNotice,queueRefundNotice} from '../src/modules/orders/notifications.js';
import type {RefundStatus} from '../src/generated/prisma/client.js';

if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use isolated test database.');
const origin='http://localhost:5173',tag=randomUUID();
const emails=['owner','other','unverified','admin'].map(name=>tag+'-'+name+'@example.invalid');

after(async()=>{
 const records=await db.user.findMany({where:{email:{in:emails}},select:{id:true}});
 const ids=records.map(user=>user.id),where={userId:{in:ids}};
 await db.refund.deleteMany({where:{order:where}});
 await db.returnRequest.deleteMany({where:{order:where}});
 await db.order.deleteMany({where});
 await db.user.deleteMany({where:{id:{in:ids}}});
 await db.$disconnect();
});

test('all six refund emails label test status, amount, order reference and next steps',()=>{
 const subjects:Record<RefundNoticeEvent,string>={
  REFUND_COD_APPROVED:'Simulated COD refund approved',
  REFUND_COD_SIMULATED_SETTLED:'Simulated COD settlement recorded',
  REFUND_PENDING:'Online test refund pending',
  REFUND_PROCESSED:'Online test refund processed',
  REFUND_FAILED:'Online test refund unsuccessful',
  REFUND_REVIEW:'Online test refund status being checked'
 };
 assert.equal(refundNoticeEvents.length,6);
 for(const event of refundNoticeEvents){
  const email=renderRefundEmail(event,'12345678-fixture','<img src=x>',origin,154800);
  assert.match(email.subject,/^\[TEST\]/);
  assert.ok(email.subject.includes(subjects[event]));
  assert.ok(email.text.includes('Refund status: '+subjects[event]));
  assert.match(email.text,/Order #12345678/);
  assert.match(email.text,/Refund amount: \u20b91,548\.00/);
  assert.match(email.text,/check your order|contact LUMI|No action is needed/i);
  assert.match(email.text,/No real money is transferred/);
  assert.match(email.html,/&lt;img src=x&gt;/);
  assert.doesNotMatch(email.html,/<img src=x>/);
  assert.match(email.html,/\/orders\/12345678-fixture#order-return/);
  assert.match(email.html,event.startsWith('REFUND_COD_')?/SIMULATED COD/:/TEST PAYMENT GATEWAY/);
 }
});

test('refund queue sends once to the verified owner and quarantines uncertain sends without changing the refund',async t=>{
 const [owner,other,unverified,admin]=await Promise.all(emails.map((email,index)=>db.user.create({
  data:{email,name:'Refund fixture '+index,mobile:'9999999999',passwordHash:'fixture',termsAcceptedAt:new Date(),
   role:index===3?'ADMIN':'CUSTOMER',emailVerifiedAt:index===2?null:new Date()}
 })));
 const base=(userId:string)=>({
  userId,requestKey:randomUUID(),addressSnapshot:{},subtotalPaise:149900,shippingPaise:4900,totalPaise:154800,
  status:'PAID' as const
 });
 async function online(userId:string,status:RefundStatus){
  return db.order.create({data:{...base(userId),refund:{create:{
   status,amountPaise:154800,providerRefundId:'rfnd_fixture_'+randomUUID()
  }}},include:{refund:true}});
 }
 async function queue(orderId:string,event:RefundNoticeEvent){
  return db.$transaction(tx=>queueRefundNotice(tx,orderId,event));
 }

 const now=new Date(),cod=await db.order.create({data:{...base(owner.id),paymentMethod:'COD',refund:{create:{
  status:'SIMULATED_SETTLED',channel:'COD_MANUAL',amountPaise:154800,method:'UPI',reason:'Private administrative reason',
  approvalKey:randomUUID(),approvedAt:now,approvedById:admin.id,
  payoutReference:'SIM-'+randomUUID(),settlementKey:randomUUID(),settledAt:now,settledById:admin.id
 }}},include:{refund:true}});
 const codes=[
  ['REFUND_PENDING','PENDING','ACCEPTED'],
  ['REFUND_PROCESSED','PROCESSED','ACCEPTED'],
  ['REFUND_FAILED','FAILED','REVIEW'],
  ['REFUND_REVIEW','REVIEW','REVIEW']
 ] as const;
 const expected=[
  {orderId:cod.id,event:'REFUND_COD_APPROVED',status:'ACCEPTED'},
  {orderId:cod.id,event:'REFUND_COD_SIMULATED_SETTLED',status:'ACCEPTED'}
 ];
 const fixtures=[cod];
 for(const [event,status,notificationStatus] of codes){
  const order=await online(owner.id,status);
  fixtures.push(order);
  await queue(order.id,event);
  expected.push({orderId:order.id,event,status:notificationStatus});
 }
 const historical=await online(owner.id,'PROCESSED');
 const wrongOwner=await online(other.id,'PROCESSED');
 const wrongChannel=await online(owner.id,'PROCESSED');
 const interrupted=await online(owner.id,'PROCESSED');
 await Promise.all([queue(cod.id,'REFUND_COD_APPROVED'),queue(cod.id,'REFUND_COD_APPROVED')]);
 await queue(cod.id,'REFUND_COD_SIMULATED_SETTLED');
 await queue(wrongOwner.id,'REFUND_PROCESSED');
 await queue(wrongChannel.id,'REFUND_COD_APPROVED');
 await db.orderNotification.create({data:{
  orderId:interrupted.id,event:'REFUND_PROCESSED',channel:'EMAIL',status:'SENDING',updatedAt:new Date(Date.now()-360000)
 }});
 await assert.rejects(db.$transaction(async tx=>{
  await queueRefundNotice(tx,historical.id,'REFUND_PROCESSED');
  throw new Error('Rollback fixture');
 }),/Rollback fixture/);
 assert.equal(await db.orderNotification.count({where:{orderId:historical.id}}),0);
 assert.equal(await db.orderNotification.count({where:{orderId:cod.id}}),2);

 const sent:{to:string;email:ReturnType<typeof renderRefundEmail>}[]=[];
 const send=async(to:string,email:ReturnType<typeof renderRefundEmail>)=>{
  sent.push({to,email});
  if(email.subject.includes('unsuccessful'))throw new Error('Mock SMTP failure');
  if(email.subject.includes('status being checked'))return [other.email];
  return [to];
 };
 const batch=()=>processOrderNotificationBatch(origin,{email:{testRecipient:owner.email.toUpperCase(),send}});
 const initialEnvironment=process.env.NODE_ENV;

 t.after(()=>{
  if(initialEnvironment===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=initialEnvironment;
 });

 // Unsafe environments must not process test notifications.
 for(const mode of ['production','prodution','staging',undefined]){
  if(mode===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=mode;

  await batch();
  assert.equal(sent.length,0);
  assert.equal(await db.orderNotification.count({
   where:{orderId:cod.id,status:'PENDING'}
  }),2);
 }

 // Positive delivery tests require an explicit approved environment.
 process.env.NODE_ENV='test';

 await Promise.all([batch(),batch()]);
 await batch();
 assert.equal(sent.length,6);
 assert.equal(new Set(sent.map(mail=>mail.email.subject)).size,6);
 for(const mail of sent){
  assert.equal(mail.to,owner.email);
  assert.doesNotMatch(mail.email.text+mail.email.html,/Private administrative reason|rfnd_fixture_|SIM-[\da-f-]{36}|UPI/);
 }
 expected.push(
  {orderId:wrongOwner.id,event:'REFUND_PROCESSED',status:'SKIPPED'},
  {orderId:wrongChannel.id,event:'REFUND_COD_APPROVED',status:'SKIPPED'},
  {orderId:interrupted.id,event:'REFUND_PROCESSED',status:'REVIEW'}
 );
 const actual=await db.orderNotification.findMany({
  where:{orderId:{in:expected.map(row=>row.orderId)}},select:{orderId:true,event:true,status:true,channel:true}
 });
 const sort=(entries:typeof expected)=>entries.slice().sort((a,b)=>(a.orderId+a.event).localeCompare(b.orderId+b.event));
 assert.ok(actual.every(row=>row.channel==='EMAIL'));
 assert.deepEqual(sort(actual.map(({orderId,event,status})=>({orderId,event,status}))),sort(expected));
 for(const order of fixtures)assert.deepEqual(await db.refund.findUnique({where:{orderId:order.id}}),order.refund);
 assert.equal(await db.orderNotification.count({where:{orderId:historical.id}}),0);

 const unverifiedOrder=await online(unverified.id,'PENDING');
 await queue(unverifiedOrder.id,'REFUND_PENDING');
 await processOrderNotificationBatch(origin,{email:{testRecipient:unverified.email,send}});
 assert.equal((await db.orderNotification.findFirstOrThrow({where:{orderId:unverifiedOrder.id}})).status,'SKIPPED');
 assert.equal(sent.length,6);

 const existing=await db.order.create({data:{...base(owner.id),returnRequest:{create:{reason:'Fixture return',status:'RECEIVED'}}}});
 await db.$transaction(async tx=>{
  await queueOrderNotice(tx,existing.id,'DELIVERED');
  await queueReturnNotice(tx,existing.id,'RETURN_RECEIVED');
 });
 await batch();
 assert.equal(sent.length,8);
 const subjects=sent.slice(6).map(mail=>mail.email.subject).join(' ');
 assert.match(subjects,/Order delivered/);
 assert.match(subjects,/Return received/);
 assert.equal(await db.orderNotification.count({where:{orderId:existing.id,status:'ACCEPTED',channel:'EMAIL'}}),2);
});
