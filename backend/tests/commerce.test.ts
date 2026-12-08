import 'dotenv/config';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {randomUUID} from 'node:crypto';
import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {hashPassword} from '../src/utils/security.js';
import type {Gateway} from '../src/modules/payments/gateway.js';
const origin='http://localhost:5173';
if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use isolated test database.');
const tag=randomUUID(),code='T'+tag.replaceAll('-','').slice(0,20).toUpperCase(),emails=[tag+'-admin@example.invalid',tag+'-customer@example.invalid',tag+'-other@example.invalid'],password='Commerce fixture password 123';
const gateway:Gateway={keyId:'rzp_test_fixture',createOrder:async()=>{throw new Error('Not used');},fetchPayment:async()=>{throw new Error('Not used');},verifyCheckout:()=>false,verifyWebhook:()=>false};
const app=createApp(origin,undefined,gateway),admin=request.agent(app),customer=request.agent(app),other=request.agent(app);
after(async()=>{const users=await db.user.findMany({where:{email:{in:emails}},select:{id:true}}),ids=users.map(u=>u.id);await db.adminEvent.deleteMany({where:{actorId:{in:ids}}});await db.returnRequest.deleteMany({where:{order:{userId:{in:ids}}}});await db.orderItem.deleteMany({where:{order:{userId:{in:ids}}}});await db.order.deleteMany({where:{userId:{in:ids}}});await db.user.deleteMany({where:{id:{in:ids}}});await db.coupon.deleteMany({where:{code}});await db.product.deleteMany({where:{slug:tag}});await db.category.deleteMany({where:{slug:tag}});await db.brand.deleteMany({where:{slug:tag}});await db.$disconnect();});
test('coupon recalculation, order discount snapshot, return ownership and transitions',async t=>{

 const originalShippingFlag=process.env.SHIPPING_TEST_ENABLED;
 process.env.SHIPPING_TEST_ENABLED='false';

 t.after(()=>{
  if(originalShippingFlag===undefined)
   delete process.env.SHIPPING_TEST_ENABLED;
  else
   process.env.SHIPPING_TEST_ENABLED=originalShippingFlag;
 });

 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-31T18:29:59.999Z')});
 const hash=await hashPassword(password);
 const users=await Promise.all(emails.map((email,i)=>db.user.create({data:{email,name:'Test account',mobile:'9999999999',role:i===0?'ADMIN':'CUSTOMER',passwordHash:hash,termsAcceptedAt:new Date(),emailVerifiedAt:new Date()}})));
 for(const [i,agent] of [admin,customer,other].entries())await agent.post('/api/auth/login').set('Origin',origin).send({email:emails[i],password}).expect(200);
 const coupon={percent:10,minimumPaise:100000,active:true,expiresAt:null};
 await customer.put('/api/admin/commerce/coupons/'+code).set('Origin',origin).send(coupon).expect(403);
 await admin.put('/api/admin/commerce/coupons/'+code).set('Origin',origin).send(coupon).expect(200);
 const category=await db.category.create({data:{slug:tag,name:'Fixture'}}),brand=await db.brand.create({data:{slug:tag,name:'Fixture'}});
 const p=await db.product.create({data:{slug:tag,name:'Test piece',description:'Test only',pricePaise:100000,published:true,categoryId:category.id,brandId:brand.id,variants:{create:{sku:tag,size:'M',color:'Sand',stock:3}}},include:{variants:true}});
 const variantId=p.variants[0].id,address=(await customer.post('/api/addresses').set('Origin',origin).send({recipient:'Test',line1:'Test street',city:'Pune',state:'Maharashtra',postalCode:'411001'}).expect(201)).body;
 await customer.put('/api/cart/items').set('Origin',origin).send({variantId,quantity:2}).expect(200);
 const quote=(await customer.post('/api/orders/quote').set('Origin',origin).send({coupon:code.toLowerCase()}).expect(200)).body;assert.equal(quote.totalPaise,180000);
 const body={addressId:address.id,requestKey:randomUUID(),expectedTotalPaise:180000,coupon:code};
 await admin.put('/api/admin/commerce/coupons/'+code).set('Origin',origin).send({...coupon,active:false}).expect(200);
 await customer.post('/api/orders').set('Origin',origin).send(body).expect(409);
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:variantId}})).stock,3);
 await admin.put('/api/admin/commerce/coupons/'+code).set('Origin',origin).send(coupon).expect(200);
 const order=(await customer.post('/api/orders').set('Origin',origin).send(body).expect(201)).body;
 assert.equal(order.discountPaise,20000);assert.equal(order.couponCode,code);assert.equal(order.totalPaise,180000);
 await customer.post('/api/returns/'+order.id).set('Origin',origin).send({reason:'Test reason'}).expect(409);
 // Isolated fixture representing a delivered paid order; no external transaction.
 await db.order.update({where:{id:order.id},data:{status:'PAID',fulfillment:'DELIVERED',paidAt:new Date()}});
 await other.get('/api/returns/'+order.id).expect(404);
 await other.post('/api/returns/'+order.id).set('Origin',origin).send({reason:'Test reason'}).expect(409);
 const ret=(await customer.post('/api/returns/'+order.id).set('Origin',origin).send({reason:'Test reason',reasonCategory:'QUALITY'}).expect(201)).body;
 await customer.post('/api/returns/'+order.id).set('Origin',origin).send({reason:'Duplicate request'}).expect(409);
 await customer.patch('/api/admin/commerce/returns/'+ret.id).set('Origin',origin).send({status:'APPROVED',reviewNote:'Test'}).expect(403);
 await admin.patch('/api/admin/commerce/returns/'+ret.id).set('Origin',origin).send({status:'RECEIVED',reviewNote:'Test'}).expect(409);
 await admin.patch('/api/admin/commerce/returns/'+ret.id).set('Origin',origin).send({status:'APPROVED',reviewNote:'Test'}).expect(200);
 const pickup='/api/admin/commerce/returns/'+ret.id+'/pickup';
 const schedule={action:'SCHEDULE',date:'2026-12-31',carrier:'Test courier',reference:'TEST-PICKUP'};
 const collect={action:'COLLECT',confirm:true};
 await customer.post(pickup).set('Origin',origin).send(schedule).expect(403);
 await admin.post(pickup).set('Origin',origin).send(collect).expect(409);
 const past=await admin.post(pickup).set('Origin',origin).send({...schedule,date:'2026-12-30'}).expect(400);
 assert.equal(past.body.error,'Pickup date must not be in the past (IST).');
 await admin.post(pickup).set('Origin',origin).send(schedule).expect(200);
 await admin.post(pickup).set('Origin',origin).send(schedule).expect(409);
 await admin.patch('/api/admin/commerce/returns/'+ret.id).set('Origin',origin).send({status:'RECEIVED',reviewNote:'Test'}).expect(409);
 const list=(await admin.get('/api/admin/commerce/returns').query({q:order.id.slice(0,8),pickup:'SCHEDULED',reasonCategory:'QUALITY'}).expect(200)).body;
 assert.equal(list.items.length,1);assert.equal(list.items[0].id,ret.id);assert.ok(list.counts.scheduled>=1);

 const tomorrowOrder=await db.order.create({data:{
  userId:users[1].id,requestKey:randomUUID(),addressSnapshot:{},subtotalPaise:100000,shippingPaise:0,totalPaise:100000,
  status:'PAID',fulfillment:'DELIVERED',returnRequest:{create:{reason:'Tomorrow pickup fixture',status:'APPROVED'}}
 },include:{returnRequest:true}});
 assert.ok(tomorrowOrder.returnRequest);
 const tomorrowId=tomorrowOrder.returnRequest.id;
 const tomorrowPickup='/api/admin/commerce/returns/'+tomorrowId+'/pickup';
 await admin.post(tomorrowPickup).set('Origin',origin).send({...schedule,date:'2027-01-01'}).expect(200);
 const early=await admin.post(tomorrowPickup).set('Origin',origin).send(collect).expect(409);
 assert.equal(early.body.error,'Pickup can be recorded on or after 2027-01-01 (IST).');
 assert.equal((await db.returnRequest.findUniqueOrThrow({where:{id:tomorrowId}})).pickupStatus,'SCHEDULED');
 assert.equal(await db.adminEvent.count({where:{targetId:tomorrowId,action:'RETURN_PICKED_UP'}}),0);
 assert.equal(await db.orderNotification.count({where:{orderId:tomorrowOrder.id,event:'RETURN_PICKED_UP'}}),0);

 // Jan 1 in Kolkata while the UTC date is still Dec 31.
 t.mock.timers.tick(1);
 await admin.post(tomorrowPickup).set('Origin',origin).send(collect).expect(200);
 assert.equal(await db.adminEvent.count({where:{targetId:tomorrowId,action:'RETURN_PICKED_UP'}}),1);
 assert.equal((await db.returnRequest.findUniqueOrThrow({where:{id:tomorrowId}})).pickupDate,'2027-01-01');
 await admin.post(pickup).set('Origin',origin).send(collect).expect(200);
 await admin.post(pickup).set('Origin',origin).send(collect).expect(409);
 await admin.patch('/api/admin/commerce/returns/'+ret.id).set('Origin',origin).send({status:'RECEIVED',reviewNote:'Test'}).expect(200);
 assert.equal((await customer.get('/api/returns/'+order.id).expect(200)).body.request.status,'RECEIVED');
 assert.equal((await db.productVariant.findUniqueOrThrow({where:{id:variantId}})).stock,1);
 const inspection='/api/admin/commerce/returns/'+ret.id+'/inspection';
 const item=order.items[0];
 await request(app).get(inspection).expect(401);
 await customer.get(inspection).expect(403);
 const empty=(await admin.get(inspection).expect(200)).body.items[0];
 assert.equal(empty.inspected,0);
 assert.deepEqual(empty.records,[]);
 await admin.post(inspection).set('Origin',origin).send({orderItemId:item.id,quantity:1,condition:'DAMAGED',reason:'Torn fabric'}).expect(200);
 await admin.post(inspection).set('Origin',origin).send({orderItemId:item.id,quantity:1,condition:'SELLABLE',reason:'Seals intact'}).expect(200);
 await admin.post(inspection).set('Origin',origin).send({orderItemId:item.id,quantity:1,condition:'SELLABLE',reason:'Duplicate inspection'}).expect(409);
 const saved=await db.stockMovement.findMany({where:{orderItemId:item.id},orderBy:[{createdAt:'asc'},{id:'asc'}]});
 assert.equal(saved.length,2);
 // A historical movement may lack the inspector snapshot.
 await db.stockMovement.update({where:{id:saved[0].id},data:{actorName:null}});
 const report=(await admin.get(inspection).expect(200)).body.items[0];
 assert.deepEqual(report,{
  id:item.id,sku:tag,name:'Test piece',size:'M',color:'Sand',quantity:2,
  inspected:2,sellableQuantity:1,damagedQuantity:1,
  records:saved.map((m,index)=>({id:m.id,sellableQuantity:m.availableDelta,damagedQuantity:m.damagedDelta,
   reason:m.reason,inspector:index===0?null:'Test account',createdAt:m.createdAt.toISOString()}))
 });
 const balance=await db.productVariant.findUniqueOrThrow({where:{id:variantId}});
 assert.equal(balance.stock,2);assert.equal(balance.damagedStock,1);
 assert.equal(await db.stockMovement.count({where:{orderItemId:item.id}}),2);
 const journey=(await customer.get('/api/returns/'+order.id).expect(200)).body;
 assert.equal(journey.request.pickupStatus,'PICKED_UP');assert.equal(journey.inspection.inspected,2);
 assert.ok(journey.history.some((x:{action:string})=>x.action==='RETURN_INSPECTED'));assert.ok(journey.history.every((x:{actor?:unknown})=>x.actor===undefined));
 const history=(await admin.get('/api/admin/commerce/returns/'+ret.id+'/history').expect(200)).body;assert.ok(history.events.some((x:{action:string})=>x.action==='RETURN_PICKUP_SCHEDULED'));
 const notices=await db.orderNotification.findMany({where:{orderId:order.id,event:{in:['RETURN_REQUESTED','RETURN_APPROVED','RETURN_PICKUP_SCHEDULED','RETURN_PICKED_UP','RETURN_RECEIVED','RETURN_INSPECTED']}}});assert.equal(notices.length,6);assert.ok(notices.every(n=>n.channel==='EMAIL'));
 assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'PAID');
});
