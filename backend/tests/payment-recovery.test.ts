import 'dotenv/config';
import {test,after,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {db} from '../src/config/database.js';
import {cookieName} from '../src/modules/auth/session.js';
import {digest,randomToken} from '../src/utils/security.js';
import {configuredGateway,type Gateway} from '../src/modules/payments/gateway.js';
import {HttpError} from '../src/middleware/http.js';

if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL){
 throw new Error('Use an isolated test database.');
}
after(async()=>{await db.$disconnect();});

const origin='http://localhost:5173';
const check={action:'CHECK'};
const unused=(receipt:string)=>({
 receipt,id:'order_'+receipt.replaceAll('-',''),entity:'order',currency:'INR',
 amount:149900,amount_due:149900,amount_paid:0,status:'created',attempts:0
} as const);

test('receipt lookup uses one bounded GET and rejects incomplete, ambiguous and partial matches',async t=>{
 const gateway=configuredGateway({
  NODE_ENV:'test',RAZORPAY_KEY_ID:'rzp_test_fixture',
  RAZORPAY_KEY_SECRET:'fixture',RAZORPAY_WEBHOOK_SECRET:'fixture'
 })!;
 const id=randomUUID(),item=unused(id);
 const page={entity:'collection',count:1,items:[item]};
 let response:unknown=page;
 const mock=t.mock.method(globalThis,'fetch',async()=>Response.json(response));
 const lookup=()=>gateway.findOrderByReceipt!(id);
 assert.deepEqual(await lookup(),item);
 const [url,options]=mock.mock.calls[0].arguments;
 assert.equal(String(url),'https://api.razorpay.com/v1/orders?receipt='+id+'&count=2');
 assert.equal(options?.method,'GET');
 assert.equal(options?.redirect,'error');
 assert.equal(options?.body,undefined);
 assert.ok(options?.signal);
 response={entity:'collection',count:0,items:[]};
 assert.equal(await lookup(),null);
 for(const bad of [
  null,{}, {...page,entity:'order'}, {...page,count:0}, {...page,items:[]},
  {...page,count:2,items:[item,item]},
  ...[{receipt:id+'1'},{entity:'payment'},{currency:'USD'},{id:'other'},
      {status:'failed'},{attempts:-1},{amount_paid:100},{amount_due:null}]
    .map(fields=>({...page,items:[{...item,...fields}]}))
 ]){
  response=bad;
  await assert.rejects(lookup,(e:HttpError)=>[409,502].includes(e.status));
 }
 const before=mock.mock.callCount();
 mock.mock.mockImplementation(async()=>{throw new Error('private upstream error');});
 await assert.rejects(lookup,(e:HttpError)=>e.status===502&&!e.message.includes('private'));
 assert.equal(mock.mock.callCount(),before+1);
});

async function fixture(t:TestContext){
 const saved={NODE_ENV:process.env.NODE_ENV,SHIPPING_TEST_ENABLED:process.env.SHIPPING_TEST_ENABLED};
 process.env.NODE_ENV='test';
 process.env.SHIPPING_TEST_ENABLED='false';
 const tag=randomUUID();
 const emails=['buyer','admin','other'].map(name=>tag+name+'@example.invalid');
 t.after(async()=>{
  for(const [name,value] of Object.entries(saved)){
   if(value===undefined)delete process.env[name];
   else process.env[name]=value;
  }
  const where={email:{in:emails}};
  await db.adminEvent.deleteMany({where:{actor:where}});
  await db.orderItem.deleteMany({where:{order:{user:where}}});
  await db.order.deleteMany({where:{user:where}});
  await db.user.deleteMany({where});
  await db.product.deleteMany({where:{slug:tag}});
  await db.category.deleteMany({where:{slug:tag}});
  await db.brand.deleteMany({where:{slug:tag}});
 });
 const [buyer,admin,other]=await Promise.all(emails.map((email,i)=>db.user.create({data:{
  email,role:i?'ADMIN':'CUSTOMER',mfaSecret:i?'fixture':null,
  name:'Fixture',passwordHash:'fixture',termsAcceptedAt:new Date(),emailVerifiedAt:new Date(),mobile:'9999999999'
 }})));
 async function session(userId:string,mfa=true){
  const token=randomToken();
  await db.session.create({data:{userId,tokenHash:digest(token),mfaVerifiedAt:mfa?new Date():null,
   expiresAt:new Date(Date.now()+3600000)}});
  return cookieName()+'='+token;
 }
 const customer=await session(buyer.id),staff=await session(admin.id);
 const address=await db.address.create({data:{userId:buyer.id,recipient:'Test',line1:'Street',
  city:'Pune',state:'Maharashtra',postalCode:'411001'}});
 const product=await db.product.create({data:{
  slug:tag,name:'Shirt',description:'Test',published:true,pricePaise:149900,
  brand:{create:{slug:tag,name:'Test'}},category:{create:{slug:tag,name:'Test'}},
  variants:{create:{sku:tag,size:'M',color:'Sand',stock:3}}
 },include:{variants:true}});
 const variantId=product.variants[0].id;
 let creates=0,lookups=0;
 const gateway:Gateway={
  keyId:'rzp_test_fixture',
  createOrder:async()=>{creates++;throw new Error('Simulated setup timeout');},
  findOrderByReceipt:async id=>{lookups++;return unused(id);},
  fetchPayment:async()=>{throw new Error('Unexpected payment request');},
  verifyCheckout:()=>false,verifyWebhook:()=>false
 };
 const app=createApp(origin,undefined,gateway);
 const post=(path:string,cookie:string,body:object={})=>request(app)
  .post(path).set('Origin',origin).set('Cookie',cookie).send(body);
 async function checkout(){
  await request(app).put('/api/cart/items').set('Cookie',customer).set('Origin',origin)
   .send({variantId,quantity:1}).expect(200);
  return post('/api/orders',customer,{addressId:address.id,requestKey:randomUUID(),expectedTotalPaise:149900});
 }
 const first=await checkout();
 assert.equal(first.status,201);
 const id:string=first.body.id;
 const path='/api/admin/orders/'+id;
 const recover=(body:object=check,cookie=staff)=>post(path+'/recover-payment',cookie,body);
 const setup=()=>post('/api/orders/'+id+'/payment',customer);
 const current=()=>db.order.findUniqueOrThrow({where:{id}});
 const stock=async()=>(await db.productVariant.findUniqueOrThrow({where:{id:variantId}})).stock;
 const audit=(action:string)=>db.adminEvent.count({where:{actorId:admin.id,targetId:id,action}});
 const notices=(event:'CANCELLED'|'CONFIRMED')=>db.orderNotification.count({where:{orderId:id,event}});
 return {id,staff,customer,session,admin,other,post,app,path,gateway,recover,checkout,setup,current,stock,audit,notices,
  creates:()=>creates,lookups:()=>lookups};
}

test('only an authorized admin can look up an unresolved, unlinked online test order',async t=>{
 const f=await fixture(t);
 const endpoint=f.path+'/recover-payment';
 await request(f.app).post(endpoint).set('Origin',origin).send(check).expect(401);
 await request(f.app).post(endpoint).set('Cookie',f.staff).send(check).expect(403);
 await f.recover(check,f.customer).expect(403);
 await f.recover(check,await f.session(f.admin.id,false)).expect(403);
 await f.recover({...check,providerOrderId:'order_injected'}).expect(400);
 await f.recover().expect(409);
 await f.setup().expect(502);
 const where={id:f.id};
 for(const data of [
  {gatewayState:'CREATING'},{paymentMethod:'COD'},{status:'CANCELLED'},
  {providerOrderId:'order_alreadyLinked'},{providerPaymentId:'pay_prior'},{paidAt:new Date()}
 ] as const){
  const previous=await f.current();
  await db.order.update({where,data});
  await f.recover().expect(409);
  await db.order.update({where,data:{gatewayState:previous.gatewayState,paymentMethod:previous.paymentMethod,
   status:previous.status,providerOrderId:null,providerPaymentId:null,paidAt:null}});
 }
 process.env.NODE_ENV='staging';
 await f.recover().expect(503);
 process.env.NODE_ENV='test';
 f.gateway.keyId='unapproved';
 await f.recover().expect(503);
 assert.equal(f.lookups(),0);
 assert.equal(await f.stock(),2);
});

test('a timeout recovers the same unused order once without creating a second payment',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 await f.setup().expect(409);
 await f.post(f.path+'/cancel',f.staff).expect(409);
 assert.equal((await f.checkout()).status,409);
 const results=await Promise.all([f.recover(),f.recover()]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal(results.find(r=>r.status===200)?.body.outcome,'READY');
 const linked=await f.current();
 assert.equal(linked.status,'PENDING_PAYMENT');
 assert.equal(linked.paidAt,null);
 assert.equal(linked.gatewayState,'READY');
 assert.equal(linked.providerOrderId,unused(f.id).id);
 assert.equal((await f.setup().expect(200)).body.orderId,linked.providerOrderId);
 assert.equal(f.creates(),1);
 assert.equal(await f.audit('PAYMENT_SETUP_RECOVERED'),1);
 assert.equal(await f.notices('CONFIRMED'),0);
 assert.equal(await f.stock(),2);
});

test('after a stale setup, even a paid receipt requires independently verified capture',async t=>{
 const f=await fixture(t);
 await db.order.update({where:{id:f.id},data:{gatewayState:'CREATING',updatedAt:new Date(Date.now()-180000)}});
 const order=unused(f.id);
 f.gateway.findOrderByReceipt=async()=>({...order,status:'paid',attempts:1,amount_paid:order.amount,amount_due:0});
 assert.equal((await f.recover().expect(200)).body.outcome,'VERIFY_PAYMENT');
 assert.equal((await f.current()).status,'PENDING_PAYMENT');
 await f.setup().expect(409);
 assert.equal(f.creates(),0);
 assert.equal(await f.notices('CONFIRMED'),0);
 const paymentId='pay_'+f.id.replaceAll('-','');
 const reconcile=()=>f.post(f.path+'/reconcile',f.staff,{paymentId});
 let status='authorized';
 f.gateway.fetchPayment=async()=>({id:paymentId,order_id:order.id,amount:order.amount,currency:'INR',status});
 await reconcile().expect(409);
 status='captured';
 await reconcile().expect(200);
 assert.equal((await f.current()).status,'PAID');
 assert.equal(await f.notices('CONFIRMED'),1);
 assert.equal(await f.audit('PAYMENT_SETUP_LINKED_FOR_REVIEW'),1);
 await f.recover().expect(409);
});

test('lookup errors, mismatches and changes during a provider request preserve the hold',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 const before=await f.current();
 f.gateway.findOrderByReceipt=async()=>{throw new HttpError(502,'Lookup unavailable.');};
 await f.recover().expect(502);
 f.gateway.findOrderByReceipt=async()=>unused(randomUUID());
 await f.recover().expect(409);
 f.gateway.findOrderByReceipt=async id=>({...unused(id),amount:500,amount_due:500});
 await f.recover().expect(409);
 assert.deepEqual(await f.current(),before);
 f.gateway.findOrderByReceipt=async id=>{
  await db.order.update({where:{id},data:{subtotalPaise:159900,totalPaise:159900}});
  return unused(id);
 };
 await f.recover().expect(409);
 assert.equal((await f.current()).providerOrderId,null);
 assert.equal(await f.stock(),2);
 assert.equal(await f.audit('PAYMENT_SETUP_RECOVERED'),0);
});

test('two empty reads, a waiting period and the same admin are required for one stock release',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 f.gateway.findOrderByReceipt=async()=>null;
 const empty=(await f.recover().expect(200)).body;
 assert.equal(empty.outcome,'NOT_FOUND');
 const cancel={action:'CANCEL_IF_ABSENT',checkId:empty.checkId,confirmedReceipt:f.id,dashboardChecked:true};
 await f.recover(cancel).expect(409);
 assert.equal((await f.current()).status,'PENDING_PAYMENT');
 assert.equal(await f.stock(),2);
 const checkedAt=(await f.current()).updatedAt.getTime();
 const clock=t.mock.method(Date,'now',()=>checkedAt+31*60000);
 await f.recover(cancel).expect(409);
 clock.mock.mockImplementation(()=>checkedAt+121000);
 await f.recover({...cancel,confirmedReceipt:randomUUID()}).expect(409);
 await f.recover({...cancel,dashboardChecked:false}).expect(400);
 await f.recover({...cancel,checkId:randomUUID()}).expect(409);
 await f.recover(cancel,await f.session(f.other.id)).expect(409);
 f.gateway.findOrderByReceipt=async()=>{throw new HttpError(502,'Lookup unavailable.');};
 await f.recover(cancel).expect(502);
 assert.equal(await f.stock(),2);
 f.gateway.findOrderByReceipt=async()=>null;
 const results=await Promise.all([f.recover(cancel),f.recover(cancel)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await f.current()).status,'CANCELLED');
 assert.equal(await f.audit('PAYMENT_SETUP_CANCELLED'),1);
 assert.equal(await f.stock(),3);
 assert.equal(await db.stockMovement.count({where:{orderId:f.id,kind:'ORDER_CANCELLED'}}),1);
 assert.equal(await f.notices('CANCELLED'),1);
 await f.recover(cancel).expect(409);
 assert.equal((await f.checkout()).status,201);
 assert.equal(await f.stock(),2);
 assert.equal(f.creates(),1);
});

test('a late provider match invalidates cancellation and stays linked for verification',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 f.gateway.findOrderByReceipt=async()=>null;
 const {checkId}=(await f.recover().expect(200)).body;
 const cancel={action:'CANCEL_IF_ABSENT',checkId,confirmedReceipt:f.id,dashboardChecked:true};
 const checkedAt=(await f.current()).updatedAt.getTime();
 t.mock.method(Date,'now',()=>checkedAt+121000);
 f.gateway.findOrderByReceipt=async id=>({...unused(id),status:'attempted',attempts:1});
 assert.equal((await f.recover(cancel).expect(200)).body.outcome,'VERIFY_PAYMENT');
 f.gateway.findOrderByReceipt=async()=>null;
 await f.recover(cancel).expect(409);
 await f.setup().expect(409);
 const linked=await f.current();
 assert.equal(linked.status,'PENDING_PAYMENT');
 assert.equal(linked.providerOrderId,unused(f.id).id);
 assert.equal(linked.gatewayState,'REVIEW');
 assert.equal(await f.stock(),2);
 assert.equal(await f.notices('CANCELLED'),0);
});

test('inconsistent reservation history rolls back the entire cancellation',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 f.gateway.findOrderByReceipt=async()=>null;
 const {checkId}=(await f.recover().expect(200)).body;
 const cancel={action:'CANCEL_IF_ABSENT',checkId,confirmedReceipt:f.id,dashboardChecked:true};
 const checkedAt=(await f.current()).updatedAt.getTime();
 t.mock.method(Date,'now',()=>checkedAt+121000);
 await db.stockMovement.updateMany({where:{orderId:f.id},data:{availableDelta:-2}});
 await f.recover(cancel).expect(409);
 assert.equal((await f.current()).status,'PENDING_PAYMENT');
 assert.equal(await f.stock(),2);
 assert.equal(await f.notices('CANCELLED'),0);
 assert.equal(await f.audit('PAYMENT_SETUP_CANCELLED'),0);
});

test('a concurrent successful lookup takes precedence over a stale empty reply',async t=>{
 const f=await fixture(t);
 await f.setup().expect(502);
 f.gateway.findOrderByReceipt=async()=>null;
 const {checkId}=(await f.recover().expect(200)).body;
 const checkedAt=(await f.current()).updatedAt.getTime();
 t.mock.method(Date,'now',()=>checkedAt+121000);
 let lookups=0;
 f.gateway.findOrderByReceipt=async id=>{
  if(++lookups===1){
   // Another admin links the provider order before the cancellation recheck returns.
   await f.recover(check,await f.session(f.other.id)).expect(200);
   return null;
  }
  return unused(id);
 };
 const cancel={action:'CANCEL_IF_ABSENT',checkId,confirmedReceipt:f.id,dashboardChecked:true};
 await f.recover(cancel).expect(409);
 assert.equal(lookups,2);
 assert.equal((await f.current()).providerOrderId,unused(f.id).id);
 assert.equal((await f.current()).gatewayState,'READY');
 assert.equal(await f.stock(),2);
 assert.equal(await f.notices('CANCELLED'),0);
 assert.equal(await f.audit('PAYMENT_SETUP_CANCELLED'),0);
});
