import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
 configuredGateway
} from '../src/modules/payments/gateway.js';

const gateway=configuredGateway({
 NODE_ENV:'test',
 RAZORPAY_KEY_ID:'rzp_test_fixture',
 RAZORPAY_KEY_SECRET:'synthetic-secret',
 RAZORPAY_WEBHOOK_SECRET:'synthetic-webhook-secret'
})!;

const validOrder={
 id:'order_fixture123',
 amount:149900,
 currency:'INR'
};

const validPayment={
 id:'pay_fixture123',
 order_id:'order_fixture123',
 amount:149900,
 currency:'INR',
 status:'captured'
};

const validRefund={
 id:'rfnd_fixture123',
 payment_id:'pay_fixture123',
 amount:149900,
 currency:'INR',
 status:'processed',
 receipt:'synthetic-receipt'
};

const json=(value:unknown)=>new Response(
 JSON.stringify(value),
 {
  status:200,
  headers:{'Content-Type':'application/json'}
 }
);

test('valid INR order response is accepted without following redirects',async t=>{
 const fetchMock=t.mock.method(
  globalThis,
  'fetch',
  async(_url:unknown,options?:RequestInit)=>{
   assert.equal(options?.redirect,'error');
   assert.equal(options?.method,'POST');

   const body=JSON.parse(String(options?.body));

   assert.equal(body.amount,149900);
   assert.equal(body.currency,'INR');
   assert.equal(body.partial_payment,false);

   return json(validOrder);
  }
 );

 assert.deepEqual(
  await gateway.createOrder(149900,'fixture-receipt'),
  validOrder
 );

 assert.equal(fetchMock.mock.callCount(),1);
});

test('provider orders reject invalid amount ranges',async t=>{
 let amount:number=0;

 t.mock.method(globalThis,'fetch',async()=>
  json({...validOrder,amount})
 );

 for(const invalid of [
  -1,0,1,99,100.5,2000000001,
  Number.MAX_SAFE_INTEGER
 ]){
  amount=invalid;

  await assert.rejects(
   gateway.createOrder(149900,'fixture-receipt'),
   /Payment provider returned invalid data/
  );
 }

 for(const valid of [100,149900,2000000000]){
  amount=valid;

  assert.equal(
   (await gateway.createOrder(valid,'fixture-receipt')).amount,
   valid
  );
 }
});

test('provider order responses reject foreign currencies and malformed identifiers',async t=>{
 let response:unknown;

 t.mock.method(globalThis,'fetch',async()=>json(response));

 for(const invalid of [
  {...validOrder,currency:'USD'},
  {...validOrder,currency:'inr'},
  {...validOrder,amount:'149900'},
  {...validOrder,id:'invalid-order'},
  {...validOrder,id:''},
  null,
  {}
 ]){
  response=invalid;

  await assert.rejects(
   gateway.createOrder(149900,'fixture-receipt'),
   /Payment provider returned invalid data/
  );
 }
});

test('valid captured INR payment response is accepted',async t=>{
 t.mock.method(globalThis,'fetch',async()=>json(validPayment));

 assert.deepEqual(
  await gateway.fetchPayment('pay_fixture123'),
  validPayment
 );
});

test('payment responses reject invalid financial data',async t=>{
 let response:unknown;

 t.mock.method(globalThis,'fetch',async()=>json(response));

 for(const invalid of [
  {...validPayment,amount:-1},
  {...validPayment,amount:0},
  {...validPayment,amount:149900.5},
  {...validPayment,amount:2000000001},
  {...validPayment,amount:'149900'},
  {...validPayment,currency:'USD'},
  {...validPayment,id:'invalid-payment'},
  {...validPayment,order_id:null},
  {...validPayment,status:null}
 ]){
  response=invalid;

  await assert.rejects(
   gateway.fetchPayment('pay_fixture123'),
   /Payment provider returned invalid data/
  );
 }
});

test('refund responses require positive integer INR amounts',async t=>{
 let response:unknown=validRefund;

 t.mock.method(globalThis,'fetch',async()=>json(response));

 assert.deepEqual(
  await gateway.fetchRefund!('pay_fixture123','rfnd_fixture123'),
  validRefund
 );

 assert.deepEqual(
  await gateway.createRefund!(
   'pay_fixture123',149900,'synthetic-receipt'
  ),
  validRefund
 );

 for(const invalid of [
  {...validRefund,amount:-1},
  {...validRefund,amount:0},
  {...validRefund,amount:149900.5},
  {...validRefund,amount:2000000001},
  {...validRefund,currency:'USD'},
  {...validRefund,status:'invalid'}
 ]){
  response=invalid;

  await assert.rejects(
   gateway.fetchRefund!('pay_fixture123','rfnd_fixture123'),
   /Payment provider returned invalid data/
  );

  await assert.rejects(
   gateway.createRefund!(
    'pay_fixture123',149900,'synthetic-receipt'
   ),
   /Payment provider returned invalid data/
  );
 }
});


test('outgoing order amounts are validated before fetch',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>
  json(validOrder)
 );

 for(const amount of [
  -1,0,1,99,100.5,2000000001,
  Number.MAX_SAFE_INTEGER,NaN,Infinity
 ]){
  await assert.rejects(
   gateway.createOrder(amount,'fixture-receipt'),
   {
    status:409,
    message:'Payment amount outside supported range.'
   }
  );
 }

 assert.equal(mock.mock.callCount(),0);
});

test('outgoing refund amounts are validated before fetch',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>
  json(validRefund)
 );

 for(const amount of [
  -1,0,1.5,2000000001,
  Number.MAX_SAFE_INTEGER,NaN,Infinity
 ]){
  await assert.rejects(
   gateway.createRefund!(
    'pay_fixture123',amount,'synthetic-receipt'
   ),
   {
    status:409,
    message:'Payment amount outside supported range.'
   }
  );
 }

 assert.equal(mock.mock.callCount(),0);
});

test('provider network failures are controlled without retries',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{
  throw new Error('Synthetic internal network error');
 });

 await assert.rejects(
  gateway.createOrder(149900,'fixture-receipt'),
  {
   status:502,
   message:'Payment provider unavailable. Check order status before retrying.'
  }
 );

 assert.equal(mock.mock.callCount(),1);
});

test('malformed provider JSON is a controlled upstream error',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>
  new Response('Invalid JSON',{
   status:200,
   headers:{'Content-Type':'application/json'}
  })
 );

 await assert.rejects(
  gateway.fetchPayment('pay_fixture123'),
  {
   status:502,
   message:'Payment provider returned invalid data. Check order status before retrying.'
  }
 );

 assert.equal(mock.mock.callCount(),1);
});

test('provider HTTP failure is controlled without retries',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>
  new Response('Synthetic provider failure',{
   status:503
  })
 );

 await assert.rejects(
  gateway.createRefund!(
   'pay_fixture123',149900,'synthetic-receipt'
  ),
  {
   status:502,
   message:'Payment provider unavailable. Check order status before retrying.'
  }
 );

 assert.equal(mock.mock.callCount(),1);
});
