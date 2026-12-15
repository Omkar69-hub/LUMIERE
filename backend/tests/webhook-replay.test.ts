import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import request from 'supertest';

import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {signatureMatches,type Gateway,type GatewayPayment} from '../src/modules/payments/gateway.js';
import {hashPassword} from '../src/utils/security.js';

if(
 !process.env.TEST_DATABASE_URL||
 process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL
){
 throw new Error('Use an isolated test database.');
}

const origin='http://localhost:5173';
const secret='synthetic-webhook-replay-secret';

test('webhook identity binding, concurrent delivery and atomic rollback',async()=>{
 const tag=randomUUID().replaceAll('-','');
 const email=tag+'@example.invalid';
 const prefix='event_'+tag+'_';
 const orderIds:string[]=[];
 const previousEnvironment=process.env.NODE_ENV;

 process.env.NODE_ENV='test';

 try{
  const user=await db.user.create({
   data:{
    email,
    name:'Webhook replay fixture',
    mobile:'9999999999',
    passwordHash:await hashPassword('Synthetic fixture password 123'),
    termsAcceptedAt:new Date(),
    emailVerifiedAt:new Date()
   }
  });

  async function makeOrder(suffix:string){
   const order=await db.order.create({
    data:{
     userId:user.id,
     requestKey:randomUUID(),
     transactionMode:'TEST',
     paymentMethod:'ONLINE',
     gatewayState:'READY',
     providerOrderId:'order_'+tag+suffix,
     addressSnapshot:{recipient:'Synthetic fixture'},
     subtotalPaise:149900,
     shippingPaise:0,
     totalPaise:149900
    }
   });

   orderIds.push(order.id);
   return order;
  }

  const first=await makeOrder('A');
  const second=await makeOrder('B');

  const firstPayment:GatewayPayment={
   id:'pay_'+tag+'A',
   order_id:first.providerOrderId!,
   amount:149900,
   currency:'INR',
   status:'captured'
  };

  const secondPayment:GatewayPayment={
   ...firstPayment,
   id:'pay_'+tag+'B',
   order_id:second.providerOrderId!
  };

  const payments=new Map([
   [firstPayment.id,firstPayment],
   [secondPayment.id,secondPayment]
  ]);

  const gateway:Gateway={
   keyId:'rzp_test_fixture',

   createOrder:async()=>{
    throw new Error('Unexpected provider order creation');
   },

   fetchPayment:async id=>{
    const payment=payments.get(id);

    if(!payment)
     throw new Error('Unknown synthetic payment');

    return payment;
   },

   verifyCheckout:()=>false,

   verifyWebhook:(raw,signature)=>
    signatureMatches(secret,raw,signature)
  };

  const app=createApp(origin,undefined,gateway);

  const body=(id:string,event='payment.captured')=>
   JSON.stringify({
    event,
    payload:{payment:{entity:{id}}}
   });

  const send=(raw:string,id:string)=>
   request(app)
    .post('/api/payments/webhook')
    .set('Content-Type','application/json')
    .set('x-razorpay-event-id',id)
    .set(
     'x-razorpay-signature',
     createHmac('sha256',secret).update(raw).digest('hex')
    )
    .send(raw);

  const eventId=prefix+'first';
  const raw=body(firstPayment.id);

  // Concurrent delivery of the same authenticated event.
  await Promise.all(
   Array.from({length:4},()=>send(raw,eventId).expect(200))
  );

  const stored=await db.paymentEvent.findUniqueOrThrow({
   where:{id:eventId}
  });

  assert.equal(stored.orderId,first.id);
  assert.equal(stored.providerOrderId,firstPayment.order_id);
  assert.equal(stored.providerPaymentId,firstPayment.id);
  assert.equal(stored.amountPaise,149900);
  assert.equal(stored.currency,'INR');
  assert.equal(stored.transactionMode,'TEST');
  assert.equal(
   stored.bodySha256,
   createHash('sha256').update(raw).digest('hex')
  );

  const paid=await db.order.findUniqueOrThrow({
   where:{id:first.id}
  });

  assert.equal(paid.status,'PAID');
  assert.equal(paid.providerPaymentId,firstPayment.id);
  assert.ok(paid.paidAt);

  async function verifyFirst(){
   const current=await db.order.findUniqueOrThrow({
    where:{id:first.id}
   });

   assert.equal(current.status,'PAID');
   assert.equal(current.paidAt?.getTime(),paid.paidAt?.getTime());

   assert.equal(await db.paymentEvent.count({
    where:{orderId:first.id}
   }),1);

   assert.equal(await db.orderNotification.count({
    where:{orderId:first.id,event:'CONFIRMED'}
   }),1);
  }

  await verifyFirst();

  // Exact replay and same signed body with a changed header.
  await send(raw,eventId).expect(200);
  await send(raw,prefix+'alternate').expect(200);

  await verifyFirst();

  // Same event identifier, different body.
  await send(raw+' ',eventId).expect(409);

  // Same event identifier, different payment and order.
  await send(body(secondPayment.id),eventId).expect(409);

  async function verifySecondPending(){
   const current=await db.order.findUniqueOrThrow({
    where:{id:second.id}
   });

   assert.equal(current.status,'PENDING_PAYMENT');
   assert.equal(current.providerPaymentId,null);
   assert.equal(current.paidAt,null);

   assert.equal(await db.paymentEvent.count({
    where:{orderId:second.id}
   }),0);

   assert.equal(await db.orderNotification.count({
    where:{orderId:second.id,event:'CONFIRMED'}
   }),0);
  }

  await verifySecondPending();

  // Force a provider payment uniqueness conflict.
  // The attempted event insertion must roll back too.
  payments.set(firstPayment.id,{
   ...firstPayment,
   order_id:secondPayment.order_id
  });

  const rollbackId=prefix+'rollback';

  await send(raw+' ',rollbackId).expect(409);

  assert.equal(await db.paymentEvent.count({
   where:{id:rollbackId}
  }),0);

  await verifySecondPending();

  payments.set(firstPayment.id,firstPayment);

  // A distinct legitimate event can still succeed.
  await send(body(secondPayment.id),prefix+'second').expect(200);

  const secondPaid=await db.order.findUniqueOrThrow({
   where:{id:second.id}
  });

  assert.equal(secondPaid.status,'PAID');
  assert.equal(secondPaid.providerPaymentId,secondPayment.id);

  assert.equal(await db.paymentEvent.count({
   where:{orderId:second.id}
  }),1);

  assert.equal(await db.orderNotification.count({
   where:{orderId:second.id,event:'CONFIRMED'}
  }),1);

  // A delayed authorization must not downgrade a paid order.
  await send(
   body(firstPayment.id,'payment.authorized'),
   prefix+'delayed'
  ).expect(200);

  await verifyFirst();

  console.log('WEBHOOK REPLAY AND ATOMICITY CHECKS PASSED');

 }finally{
  try{
   await db.paymentEvent.deleteMany({
    where:{orderId:{in:orderIds}}
   });

   await db.orderNotification.deleteMany({
    where:{orderId:{in:orderIds}}
   });

   await db.order.deleteMany({
    where:{id:{in:orderIds}}
   });

   await db.user.deleteMany({where:{email}});
  }finally{
   if(previousEnvironment===undefined)
    delete process.env.NODE_ENV;
   else
    process.env.NODE_ENV=previousEnvironment;

   await db.$disconnect();
  }
 }
});
