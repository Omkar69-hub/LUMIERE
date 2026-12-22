import 'dotenv/config';
import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID,createHmac } from 'node:crypto';
import { db } from '../src/config/database.js';
import { hashPassword } from '../src/utils/security.js';
import { createApp } from '../src/app.js';
import { signatureMatches,type Gateway,type GatewayPayment } from '../src/modules/payments/gateway.js';
const origin='http://localhost:5173';
if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use isolated test database.');
const tag=randomUUID(),email=tag+'@example.invalid',password='Order fixture password 123',secret='test fixture secret';
const sign=(s:string)=>createHmac('sha256',secret).update(s).digest('hex');
let created=0,payment:GatewayPayment={id:'pay_fixture',order_id:'order_fixture',amount:200000,currency:'INR',status:'authorized'};
let paymentSetupGate:Promise<void>|undefined;
let onCreateOrder:(()=>void)|undefined;
const gateway:Gateway={keyId:'rzp_test_fixture',createOrder:async amount=>{created++;onCreateOrder?.();await paymentSetupGate;return {id:'order_fixture',amount,currency:'INR'};},fetchPayment:async()=>payment,verifyCheckout:(o,p,s)=>signatureMatches(secret,o+'|'+p,s),verifyWebhook:(raw,s)=>signatureMatches(secret,raw,s)};
const app=createApp(origin,undefined,gateway),a=request.agent(app);
const post=(path:string,body:unknown)=>a.post(path).set('Origin',origin).send(body);
after(async()=>{await db.paymentEvent.deleteMany({where:{id:tag}});const user=await db.user.findUnique({where:{email}});if(user){await db.orderItem.deleteMany({where:{order:{userId:user.id}}});await db.order.deleteMany({where:{userId:user.id}});await db.user.delete({where:{id:user.id}});}await db.product.deleteMany({where:{slug:tag}});await db.category.deleteMany({where:{slug:tag}});await db.brand.deleteMany({where:{slug:tag}});await db.$disconnect();});
test('checkout reservation, idempotency, cancellation and captured payment',async t=>{

 const originalNodeEnvironment=process.env.NODE_ENV;
 const originalCodFlag=process.env.COD_TEST_ENABLED;
 const originalMfaKey=process.env.ADMIN_MFA_ENCRYPTION_KEY;

 t.after(()=>{
  if(originalNodeEnvironment===undefined)
   delete process.env.NODE_ENV;
  else
   process.env.NODE_ENV=originalNodeEnvironment;

  if(originalCodFlag===undefined)
   delete process.env.COD_TEST_ENABLED;
  else
   process.env.COD_TEST_ENABLED=originalCodFlag;

  if(originalMfaKey===undefined)
   delete process.env.ADMIN_MFA_ENCRYPTION_KEY;
  else
   process.env.ADMIN_MFA_ENCRYPTION_KEY=originalMfaKey;
 });

 process.env.NODE_ENV='test';


 const originalShippingFlag=process.env.SHIPPING_TEST_ENABLED;
 process.env.SHIPPING_TEST_ENABLED='false';

 t.after(()=>{
  if(originalShippingFlag===undefined)
   delete process.env.SHIPPING_TEST_ENABLED;
  else
   process.env.SHIPPING_TEST_ENABLED=originalShippingFlag;
 });

 const c=await db.category.create({data:{slug:tag,name:'Test'}}),b=await db.brand.create({data:{slug:tag,name:'Test'}});
 const p=await db.product.create({data:{slug:tag,name:'Test',description:'Fixture',published:true,pricePaise:100000,categoryId:c.id,brandId:b.id,variants:{create:{sku:tag,size:'M',color:'Sand',stock:3}}},include:{variants:true}});
 const v=p.variants[0];
 const u=(await post('/api/auth/register',{name:'Test customer',email,mobile:'9999999999',password,confirmPassword:password,terms:true}).expect(201)).body.user;
 const address=(await post('/api/addresses',{recipient:'Test',line1:'Test street',city:'Pune',state:'Maharashtra',postalCode:'411001'}).expect(201)).body;
 await a.put('/api/cart/items').set('Origin',origin).send({variantId:v.id,quantity:2}).expect(200);
 const body={addressId:address.id,requestKey:randomUUID(),expectedTotalPaise:200000};
 const code='TEST'+tag.replaceAll('-','').slice(0,20).toUpperCase();
 await db.coupon.create({data:{code,percent:10,minimumPaise:100000,active:true}});
 try{const quote=await post('/api/orders/quote',{coupon:code}).expect(200);assert.equal(quote.body.discountPaise,20000);assert.equal(quote.body.totalPaise,180000);}finally{await db.coupon.delete({where:{code}});}
 await post('/api/orders',body).expect(403);
 await db.user.update({where:{id:u.id},data:{emailVerifiedAt:new Date()}});
 await post('/api/orders',{...body,expectedTotalPaise:1}).expect(409);
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,3);
 await post('/api/orders',{...body,transactionMode:'LIVE'}).expect(400);
 // Simulate four simultaneous submissions of one checkout.
 const submissions=await Promise.all(
  Array.from({length:4},()=>post('/api/orders',body).expect(201))
 );

 const order=submissions[0].body;

 for(const response of submissions){
  assert.equal(response.body.id,order.id);
 }

 assert.equal(await db.order.count({
  where:{userId:u.id,requestKey:body.requestKey}
 }),1);

 const storedRequest=await db.order.findUniqueOrThrow({
  where:{id:order.id}
 });

 assert.match(
  storedRequest.checkoutRequestSha256??'',
  /^[a-f0-9]{64}$/
 );

 assert.equal(await db.stockMovement.count({
  where:{
   orderId:order.id,
   kind:'ORDER_RESERVED'
  }
 }),1);

 assert.equal(await db.cartItem.count({
  where:{userId:u.id}
 }),0);

 // Explicit and default ONLINE payment methods are equivalent.
 assert.equal(
  (await post('/api/orders',{
   ...body,paymentMethod:'ONLINE'
  }).expect(201)).body.id,
  order.id
 );

 const alternativeAddress=(await post('/api/addresses',{
  recipient:'Alternative recipient',
  line1:'Alternative test street',
  city:'Mumbai',
  state:'Maharashtra',
  postalCode:'400001'
 }).expect(201)).body;

 // A reused request key must reject changed checkout intent.
 for(const changed of [
  {...body,addressId:alternativeAddress.id},
  {...body,expectedTotalPaise:199999},
  {...body,paymentMethod:'COD'},
  {...body,coupon:code},
  {...body,whatsappNumber:'+919999999999'}
 ]){
  const response=await post('/api/orders',changed).expect(409);

  assert.match(
   response.body.error,
   /already used with different details/
  );
 }

 // Historical requests without fingerprints fail closed.
 await db.order.update({
  where:{id:order.id},
  data:{checkoutRequestSha256:null}
 });

 try{
  const legacy=await post('/api/orders',body).expect(409);

  assert.match(
   legacy.body.error,
   /Historical checkout request cannot be verified/
  );
 }finally{
  await db.order.update({
   where:{id:order.id},
   data:{
    checkoutRequestSha256:storedRequest.checkoutRequestSha256
   }
  });
 }

 assert.equal(await db.order.count({
  where:{userId:u.id}
 }),1);

 assert.equal(await db.stockMovement.count({
  where:{orderId:order.id,kind:'ORDER_RESERVED'}
 }),1);

 assert.equal(
  (await db.productVariant.findUniqueOrThrow({
   where:{id:v.id}
  })).stock,
  1
 );

 console.log('CHECKOUT REQUEST IDENTITY AND CONCURRENCY CHECKS PASSED');
 assert.equal(order.totalPaise,200000);
 assert.equal(order.transactionMode,'TEST');
 assert.equal((await post('/api/orders',body).expect(201)).body.id,order.id);
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,1);
 await request(app).get('/api/orders/'+order.id).expect(401);
 await post('/api/orders/'+order.id+'/cancel',{}).expect(204);

 // Replaying a cancelled checkout must not create a new order.
 const cancelledRetry=await post('/api/orders',body).expect(201);

 assert.equal(cancelledRetry.body.id,order.id);
 assert.equal(cancelledRetry.body.status,'CANCELLED');

 assert.equal(await db.order.count({
  where:{userId:u.id}
 }),1);
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,3);
 await a.put('/api/cart/items').set('Origin',origin).send({variantId:v.id,quantity:2}).expect(200);
 const next=(await post('/api/orders',{...body,requestKey:randomUUID()}).expect(201)).body;
 const blockedOnline=await post('/api/orders',{...body,requestKey:randomUUID()}).expect(409);
 assert.match(blockedOnline.body.error,/pending online payment/);
 // Hold the mock provider while competing requests reach the API.
 let release=()=>{};
 let entered=()=>{};

 const providerEntered=new Promise<void>(resolve=>{
  entered=resolve;
 });

 paymentSetupGate=new Promise<void>(resolve=>{
  release=resolve;
 });

 onCreateOrder=entered;

 const paymentPath='/api/orders/'+next.id+'/payment';

 const first=post(paymentPath,{})
  .timeout({deadline:15000})
  .then(response=>response);

 try{
  await Promise.race([
   providerEntered,
   first.then(()=>{
    throw new Error('Payment setup did not reach provider');
   })
  ]);

  const creating=await db.order.findUniqueOrThrow({
   where:{id:next.id}
  });

  assert.equal(creating.gatewayState,'CREATING');
  assert.equal(created,1);

  await Promise.all(
   Array.from({length:3},()=>
    post(paymentPath,{})
     .timeout({deadline:5000})
     .expect(409)
   )
  );

  await post('/api/orders/'+next.id+'/cancel',{})
   .expect(409);

  assert.equal(created,1);
 }finally{
  release();
  paymentSetupGate=undefined;
  onCreateOrder=undefined;
  await first;
 }

 const initial=await first;
 assert.equal(initial.status,200);

 const retry=await post(paymentPath,{}).expect(200);

 assert.deepEqual(retry.body,initial.body);
 assert.equal(created,1);

 const ready=await db.order.findUniqueOrThrow({
  where:{id:next.id}
 });

 assert.equal(ready.gatewayState,'READY');
 assert.equal(ready.providerOrderId,'order_fixture');

 console.log('CONCURRENT PAYMENT SETUP CHECKS PASSED');
 await post('/api/orders/'+next.id+'/cancel',{}).expect(409);
 await post('/api/orders/'+next.id+'/verify',{paymentId:payment.id,signature:'0'.repeat(64)}).expect(400);
 const payload={paymentId:payment.id,signature:sign(payment.order_id+'|'+payment.id)};
 assert.equal((await post('/api/orders/'+next.id+'/verify',payload).expect(200)).body.status,'PENDING_PAYMENT');
 payment={...payment,status:'captured',amount:1};await post('/api/orders/'+next.id+'/verify',payload).expect(409);
 payment={...payment,amount:200000};

 const correctPayment={...payment};

 for(const invalid of [
  {...correctPayment,amount:199999},
  {...correctPayment,amount:200001},
  {...correctPayment,amount:0},
  {...correctPayment,amount:-1},
  {...correctPayment,amount:200000.5},
  {...correctPayment,currency:'USD'},
  {...correctPayment,currency:'inr'},
  {...correctPayment,id:'pay_different'},
  {...correctPayment,order_id:'order_different'}
 ]){
  payment=invalid;

  await post('/api/orders/'+next.id+'/verify',payload).expect(409);

  const unchanged=await db.order.findUniqueOrThrow({
   where:{id:next.id}
  });

  assert.equal(unchanged.status,'PENDING_PAYMENT');
  assert.equal(unchanged.paidAt,null);
  assert.equal(unchanged.providerPaymentId,null);

  assert.equal(await db.orderNotification.count({
   where:{orderId:next.id,event:'CONFIRMED'}
  }),0);
 }

 payment={...correctPayment,amount:199999};

 const invalidRaw=JSON.stringify({
  event:'payment.captured',
  payload:{payment:{entity:{id:payment.id}}}
 });

 await request(app).post('/api/payments/webhook')
  .set('Content-Type','application/json')
  .set('x-razorpay-event-id',tag)
  .set('x-razorpay-signature',sign(invalidRaw))
  .send(invalidRaw)
  .expect(409);

 assert.equal(await db.paymentEvent.count({
  where:{id:tag}
 }),0);

 assert.equal((await db.order.findUniqueOrThrow({
  where:{id:next.id}
 })).status,'PENDING_PAYMENT');

 payment=correctPayment;

 console.log('PAYMENT MANIPULATION CHECKS PASSED');
 const raw=JSON.stringify({event:'payment.captured',payload:{payment:{entity:{id:payment.id}}}});
 await request(app).post('/api/payments/webhook').set('Content-Type','application/json').set('x-razorpay-event-id',tag).set('x-razorpay-signature','0'.repeat(64)).send(raw).expect(400);
 const webhook=()=>request(app)
  .post('/api/payments/webhook')
  .set('Content-Type','application/json')
  .set('x-razorpay-event-id',tag)
  .set('x-razorpay-signature',sign(raw))
  .send(raw)
  .expect(200);

 const confirmations=await Promise.all([
  webhook(),
  webhook(),
  post('/api/orders/'+next.id+'/verify',payload).expect(200)
 ]);

 assert.equal(confirmations[2].body.status,'PAID');

 const settled=await db.order.findUniqueOrThrow({
  where:{id:next.id}
 });

 assert.ok(settled.paidAt);
 assert.equal(settled.providerPaymentId,payment.id);

 await post('/api/orders/'+next.id+'/verify',payload)
  .expect(200);

 const replayed=await db.order.findUniqueOrThrow({
  where:{id:next.id}
 });

 assert.deepEqual(replayed.paidAt,settled.paidAt);
 assert.equal(await db.paymentEvent.count({
  where:{id:tag}
 }),1);

 console.log('CONCURRENT PAYMENT CONFIRMATION CHECKS PASSED');
 assert.equal((await a.get('/api/orders/'+next.id).expect(200)).body.status,'PAID');
 assert.equal(await db.paymentEvent.count({where:{id:tag}}),1);
 const moves=await db.stockMovement.findMany({where:{variantId:v.id}});
 assert.equal(moves.filter(m=>m.kind==='ORDER_RESERVED').length,2);
 assert.equal(moves.filter(m=>m.kind==='ORDER_CANCELLED').length,1);
 assert.equal(moves.reduce((n,m)=>n+m.availableDelta,0),-2);
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,1);
 await post('/api/auth/logout',{}).expect(204);await post('/api/auth/login',{email,password}).expect(200);
 assert.equal((await a.get('/api/orders').expect(200)).body.items.length,2);
 const codApp=createApp(origin),customer=request.agent(codApp),admin=request.agent(codApp);
 const codPost=(path:string,body:unknown)=>customer.post(path).set('Origin',origin).send(body);
 const adminEmail='cod-'+email;
 const priorFlag=process.env.COD_TEST_ENABLED,priorShipping=process.env.SHIPPING_TEST_ENABLED;
 try{
  await codPost('/api/auth/login',{email,password}).expect(200);
  await customer.put('/api/cart/items').set('Origin',origin).send({variantId:v.id,quantity:1}).expect(200);
  const codBody={addressId:address.id,requestKey:randomUUID(),expectedTotalPaise:100000,paymentMethod:'COD'};
  process.env.COD_TEST_ENABLED='false';await codPost('/api/orders',codBody).expect(503);
  process.env.COD_TEST_ENABLED='true';
  assert.equal((await customer.get('/api/orders/configuration').expect(200)).body.codEnabled,true);
  process.env.SHIPPING_TEST_ENABLED='true';
  await codPost('/api/orders/quote',{}).expect(400);
  await codPost('/api/orders/quote',{addressId:randomUUID()}).expect(404);
  const shippingQuote=(await codPost('/api/orders/quote',{addressId:address.id}).expect(200)).body;
  assert.equal(shippingQuote.shippingPaise,4900);assert.equal(shippingQuote.totalPaise,104900);
  await codPost('/api/orders',codBody).expect(409);
  assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,1);
  const pricedBody={...codBody,expectedTotalPaise:shippingQuote.totalPaise};
  const co=(await codPost('/api/orders',pricedBody).expect(201)).body;
  assert.equal(co.shippingPaise,4900);assert.equal(co.address.shippingEstimate.zone,'A');
  assert.equal(co.transactionMode,'TEST');
   assert.equal(co.paymentMethod,'COD');assert.equal(co.status,'PENDING_PAYMENT');
  assert.equal((await codPost('/api/orders',pricedBody).expect(201)).body.id,co.id);

  // Disabling new COD orders must not prevent an exact retry
  // from retrieving an already-created order.
  process.env.COD_TEST_ENABLED='false';

  assert.equal(
   (await codPost('/api/orders',pricedBody).expect(201)).body.id,
   co.id
  );

  await codPost('/api/orders',{
   ...pricedBody,requestKey:randomUUID()
  }).expect(503);

  process.env.COD_TEST_ENABLED='true';

  console.log('CHECKOUT RETRY POLICY CHECKS PASSED');
  assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,0);
  await post('/api/orders/'+co.id+'/payment',{}).expect(404);
  await codPost('/api/orders/'+co.id+'/cancel',{}).expect(204);
  process.env.SHIPPING_TEST_ENABLED='false';
  assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:v.id}})).stock,1);
  await customer.put('/api/cart/items').set('Origin',origin).send({variantId:v.id,quantity:1}).expect(200);
  const delivery=(await codPost('/api/orders',{...codBody,requestKey:randomUUID()}).expect(201)).body;
  await db.user.create({data:{email:adminEmail,name:'COD admin',mobile:'9999999999',role:'ADMIN',passwordHash:await hashPassword(password),termsAcceptedAt:new Date()}});
  await admin.post('/api/auth/login').set('Origin',origin).send({email:adminEmail,password}).expect(200);
  // Separate size variant permits real concurrent COD orders without altering the original stock fixture.
  const secondVariant=await db.productVariant.create({data:{productId:p.id,sku:tag+'-L',size:'L',color:'Sand',stock:5}});
  const extraOrders:string[]=[];
  for(let n=0;n<4;n++){
   await customer.put('/api/cart/items').set('Origin',origin).send({variantId:secondVariant.id,quantity:1}).expect(200);
   const extraBody={...codBody,requestKey:randomUUID()};
   const extra=(await codPost('/api/orders',extraBody).expect(201)).body;
   assert.equal(extra.status,'PENDING_PAYMENT');assert.equal(extra.items[0].size,'L');
   assert.equal((await codPost('/api/orders',extraBody).expect(201)).body.id,extra.id);
   extraOrders.push(extra.id);
  }
  assert.equal(new Set([delivery.id,...extraOrders]).size,5);
  await customer.put('/api/cart/items').set('Origin',origin).send({variantId:secondVariant.id,quantity:1}).expect(200);
  const capped=await codPost('/api/orders',{...codBody,requestKey:randomUUID()}).expect(409);
  assert.match(capped.body.error,/five outstanding test COD orders/);
  assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:secondVariant.id}})).stock,1);
  const twoLabels=await admin.post('/api/admin/shipments/documents').set('Origin',origin).send({ids:[delivery.id,extraOrders[0]],kind:'shipping-label'}).buffer(true).parse((res,cb)=>{const chunks:Buffer[]=[];res.on('data',c=>chunks.push(Buffer.from(c)));res.on('end',()=>cb(null,Buffer.concat(chunks)));}).expect(200).expect('Content-Type',/application\/zip/);
  assert.equal(twoLabels.body.readUInt16LE(twoLabels.body.length-12),2);
  for(const id of extraOrders)await codPost('/api/orders/'+id+'/cancel',{}).expect(204);
  assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:secondVariant.id}})).stock,5);
  for(const kind of ['shipping-label','packing-slip']){const doc=await admin.get('/api/admin/orders/'+delivery.id+'/documents/'+kind).expect(200).expect('Content-Type',/application\/pdf/);assert.equal(doc.body.subarray(0,5).toString(),'%PDF-');}
  await customer.get('/api/admin/orders/'+delivery.id+'/documents/packing-slip').expect(403);
  await customer.get('/api/admin/shipments').expect(403);
  await customer.get('/api/admin/shipments/'+delivery.id+'/history').expect(403);
  await customer.post('/api/admin/shipments/documents').set('Origin',origin).send({ids:[delivery.id],kind:'packing-slip'}).expect(403);
  const shipment=(await admin.get('/api/admin/shipments').query({q:delivery.id,stage:'UNFULFILLED'}).expect(200)).body;
  assert.equal(shipment.items.length,1);assert.equal(shipment.items[0].id,delivery.id);assert.equal(shipment.items[0].units,1);assert.ok(shipment.counts.UNFULFILLED>=1);
  assert.equal((await admin.get('/api/admin/shipments').query({q:co.id}).expect(200)).body.items.length,0);
  await admin.get('/api/admin/shipments').query({from:'2026-11-30',to:'2026-11-01'}).expect(400);
  const bulk=await admin.post('/api/admin/shipments/documents').set('Origin',origin).send({ids:[delivery.id],kind:'packing-slip'}).buffer(true).parse((res,cb)=>{const chunks:Buffer[]=[];res.on('data',c=>chunks.push(Buffer.from(c)));res.on('end',()=>cb(null,Buffer.concat(chunks)));}).expect(200).expect('Content-Type',/application\/zip/);
  assert.equal(bulk.body.readUInt32LE(0),0x04034b50);assert.ok(bulk.body.includes(Buffer.from('%PDF-')));assert.match(bulk.headers['cache-control'],/no-store/);
  await admin.post('/api/admin/shipments/documents').set('Origin',origin).send({ids:[delivery.id,co.id],kind:'shipping-label'}).expect(409);
  await admin.post('/api/admin/shipments/documents').set('Origin',origin).send({ids:[delivery.id,delivery.id],kind:'shipping-label'}).expect(400);
  const advance=(body:unknown)=>admin.patch('/api/admin/orders/'+delivery.id+'/fulfillment').set('Origin',origin).send(body);
  await customer.patch('/api/admin/orders/'+delivery.id+'/fulfillment').set('Origin',origin).send({status:'PACKING'}).expect(403);
  await advance({status:'PACKING'}).expect(200);
  await codPost('/api/orders/'+delivery.id+'/cancel',{}).expect(409);
  await advance({status:'SHIPPED',carrier:'Test carrier',trackingNumber:'TEST123'}).expect(200);
  await advance({status:'DELIVERED'}).expect(409);
  await advance({status:'OUT_FOR_DELIVERY'}).expect(200);
  await advance({status:'DELIVERED'}).expect(400);
  await advance({status:'DELIVERED',cashCollected:true}).expect(200);
  await advance({status:'DELIVERED',cashCollected:true}).expect(409);
  const delivered=(await customer.get('/api/orders/'+delivery.id).expect(200)).body;
  const history=(await admin.get('/api/admin/shipments/'+delivery.id+'/history').expect(200)).body.events;
  assert.ok(history.some((e:{action:string})=>e.action==='FULFILLMENT_DELIVERED'));
  assert.equal((await admin.get('/api/admin/shipments').query({q:delivery.id,carrier:'Test carrier',stage:'DELIVERED'}).expect(200)).body.items.length,1);
  assert.equal(delivered.status,'PAID');assert.equal(delivered.fulfillment,'DELIVERED');assert.ok(delivered.paidAt);
  const notices=await db.orderNotification.findMany({where:{orderId:delivery.id,channel:'EMAIL'},orderBy:{createdAt:'asc'}});assert.deepEqual(notices.map(n=>n.event),['CONFIRMED','PACKING','SHIPPED','OUT_FOR_DELIVERY','DELIVERED']);
  assert.equal(await db.orderNotification.count({where:{orderId:next.id,event:'CONFIRMED'}}),1);
 }finally{
  if(priorFlag===undefined)delete process.env.COD_TEST_ENABLED;else process.env.COD_TEST_ENABLED=priorFlag;
  if(priorShipping===undefined)delete process.env.SHIPPING_TEST_ENABLED;else process.env.SHIPPING_TEST_ENABLED=priorShipping;
  const adminUser=await db.user.findUnique({where:{email:adminEmail}});
  if(adminUser){await db.adminEvent.deleteMany({where:{actorId:adminUser.id}});await db.user.delete({where:{id:adminUser.id}});}
 }
});
