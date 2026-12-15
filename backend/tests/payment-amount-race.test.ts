import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';

import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {hashPassword} from '../src/utils/security.js';
import type {Gateway} from '../src/modules/payments/gateway.js';

if(
 !process.env.TEST_DATABASE_URL ||
 process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL
){
 throw new Error('Use an isolated test database.');
}

const origin='http://localhost:5173';

test('payment setup quarantines a concurrent stored amount change',async()=>{
 const tag=randomUUID();
 const email=tag+'@example.invalid';
 const password='Synthetic payment race password 123';
 const previousEnvironment=process.env.NODE_ENV;

 process.env.NODE_ENV='test';

 let orderId:string|undefined;
 let calls=0;

 try{
  const user=await db.user.create({
   data:{
    email,
    name:'Payment race fixture',
    mobile:'9999999999',
    passwordHash:await hashPassword(password),
    termsAcceptedAt:new Date(),
    emailVerifiedAt:new Date()
   }
  });

  const order=await db.order.create({
   data:{
    userId:user.id,
    requestKey:tag,
    transactionMode:'TEST',
    paymentMethod:'ONLINE',
    addressSnapshot:{recipient:'Synthetic fixture'},
    subtotalPaise:149900,
    shippingPaise:0,
    totalPaise:149900
   }
  });

  orderId=order.id;

  const gateway:Gateway={
   keyId:'rzp_test_fixture',

   createOrder:async(amount,receipt)=>{
    calls++;

    assert.equal(amount,149900);
    assert.equal(receipt,order.id);

    await db.order.update({
     where:{id:order.id},
     data:{
      subtotalPaise:159900,
      totalPaise:159900
     }
    });

    return {
     id:'order_'+tag.replaceAll('-',''),
     amount,
     currency:'INR'
    };
   },

   fetchPayment:async()=>{
    throw new Error('Unexpected payment fetch');
   },

   verifyCheckout:()=>false,
   verifyWebhook:()=>false
  };

  const agent=request.agent(createApp(origin,undefined,gateway));

  await agent.post('/api/auth/login')
   .set('Origin',origin)
   .send({email,password})
   .expect(200);

  const setup=()=>agent.post('/api/orders/'+order.id+'/payment')
   .set('Origin',origin)
   .send({});

  await setup().expect(502);

  const latest=await db.order.findUniqueOrThrow({
   where:{id:order.id}
  });

  assert.equal(latest.totalPaise,159900);
  assert.equal(latest.gatewayState,'REVIEW');
  assert.equal(latest.status,'PENDING_PAYMENT');
  assert.equal(latest.providerOrderId,null);
  assert.equal(latest.providerPaymentId,null);
  assert.equal(latest.paidAt,null);

  await setup().expect(409);

  assert.equal(calls,1);

  assert.equal(await db.orderNotification.count({
   where:{orderId:order.id,event:'CONFIRMED'}
  }),0);

  console.log('PAYMENT AMOUNT RACE PROTECTION PASSED');

 }finally{
  try{
   if(orderId){
    await db.orderNotification.deleteMany({
     where:{orderId}
    });

    await db.order.deleteMany({
     where:{id:orderId}
    });
   }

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
