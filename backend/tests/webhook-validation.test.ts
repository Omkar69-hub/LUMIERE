import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import request from 'supertest';

import {createApp} from '../src/app.js';
import {
 signatureMatches,
 type Gateway
} from '../src/modules/payments/gateway.js';

const secret='synthetic-webhook-secret';
const origin='http://localhost:5173';

const raw=JSON.stringify({
 event:'payment.authorized',
 payload:{}
});

const captured=JSON.stringify({
 event:'payment.captured',
 payload:{
  payment:{
   entity:{id:'pay_fixture123'}
  }
 }
});

const sign=(body:string|Buffer)=>
 createHmac('sha256',secret)
  .update(body)
  .digest('hex');

function fixture(){
 let calls=0;

 const gateway:Gateway={
  keyId:'rzp_test_fixture',

  createOrder:async()=>{
   throw new Error('Unexpected order creation');
  },

  fetchPayment:async()=>{
   calls++;

   return {
    id:'pay_fixture123',
    order_id:'order_fixture123',
    amount:149900,
    currency:'INR',
    status:'authorized'
   };
  },

  verifyCheckout:()=>false,

  verifyWebhook:(body,signature)=>
   signatureMatches(secret,body,signature)
 };

 const app=createApp(origin,undefined,gateway);

 const send=(body:string|Buffer)=>
  request(app)
   .post('/api/payments/webhook')
   .set('Content-Type','application/json')
   .set('x-razorpay-signature',sign(body))
   .set('x-razorpay-event-id','event_fixture123')
   .send(body);

 return {app,send,calls:()=>calls};
}

test('valid raw webhook bytes are accepted',async()=>{
 const f=fixture();

 const body='{\n "event": "payment.authorized",\n "payload": {}\n}';

 await f.send(body).expect(200);

 assert.equal(f.calls(),0);
});

test('missing malformed and incorrect signatures are rejected',async()=>{
 const f=fixture();

 await request(f.app)
  .post('/api/payments/webhook')
  .set('Content-Type','application/json')
  .set('x-razorpay-event-id','event_fixture123')
  .send(captured)
  .expect(400);

 for(const signature of [
  'invalid',
  '0'.repeat(64),
  'a'.repeat(65)
 ]){
  await f.send(captured)
   .set('x-razorpay-signature',signature)
   .expect(400);
 }

 assert.equal(f.calls(),0);
});

test('changing signed webhook bytes invalidates the signature',async()=>{
 const f=fixture();

 await f.send(captured+' ')
  .set('x-razorpay-signature',sign(captured))
  .expect(400);

 assert.equal(f.calls(),0);
});

test('duplicate security headers are rejected',async()=>{
 const f=fixture();

 await f.send(captured)
  .set(
   'x-razorpay-signature',
   [sign(captured),sign(captured)] as unknown as string
  )
  .expect(400);

 await f.send(captured)
  .set(
   'x-razorpay-event-id',
   ['event_fixture123','event_fixture123'] as unknown as string
  )
  .expect(400);

 assert.equal(f.calls(),0);
});

test('invalid webhook event identifiers are rejected',async()=>{
 const f=fixture();

 for(const id of [
  '',
  'event with spaces',
  'event,duplicate',
  'a'.repeat(201)
 ]){
  await f.send(captured)
   .set('x-razorpay-event-id',id)
   .expect(400);
 }

 assert.equal(f.calls(),0);
});

test('signed malformed JSON and invalid UTF8 are rejected',async()=>{
 const f=fixture();

 await f.send('{invalid').expect(400);

 await f.send(Buffer.from([0xff,0xfe])).expect(400);

 for(const body of [
  'null',
  '[]',
  '{}',
  '{"event":"","payload":{}}',
  '{"event":"payment.captured","payload":{}}',
  '{"event":"payment.captured","payload":null}'
 ]){
  await f.send(body).expect(400);
 }

 assert.equal(f.calls(),0);
});

test('unsupported media type compressed and oversized bodies are rejected',async()=>{
 const f=fixture();

 await f.send(raw)
  .set('Content-Type','text/plain')
  .expect(415);

 await f.send(gzipSync(Buffer.from(raw)))
  .set('Content-Encoding','gzip')
  .expect(415);

 const oversized=JSON.stringify({
  event:'payment.authorized',
  payload:{padding:'a'.repeat(65536)}
 });

 await f.send(oversized).expect(413);

 assert.equal(f.calls(),0);
});

test('signed capture event still requires provider captured status',async()=>{
 const f=fixture();

 await f.send(captured).expect(409);

 assert.equal(f.calls(),1);
});
