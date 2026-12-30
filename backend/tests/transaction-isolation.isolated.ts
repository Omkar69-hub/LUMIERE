import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';

import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {hashPassword} from '../src/utils/security.js';
import {
 queueOrderNotice,
 queueRefundNotice,
 processOrderNotificationBatch
} from '../src/modules/orders/notifications.js';

const url=new URL(process.env.DATABASE_URL||'');

if(
 process.env.LUMIERE_ISOLATION_FIXTURES!=='true' ||
 !process.env.TEST_DATABASE_URL ||
 process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL ||
 url.hostname!=='127.0.0.1' ||
 url.pathname!=='/lumiere_test' ||
 url.username!=='lumiere_test' ||
 !url.port ||
 url.port==='5432'
){
 throw new Error('Use a dedicated disposable transaction test database.');
}

const origin='http://localhost:5173';
const tag=randomUUID();
const password='Synthetic transaction fixture password 123';

test('TEST reporting and notifications exclude synthetic LIVE orders',async()=>{
 const identity=await db.$queryRaw<
  {database:string;username:string}[]
 >`SELECT current_database() AS database,current_user AS username`;

 assert.equal(identity[0].database,'lumiere_test');
 assert.equal(identity[0].username,'lumiere_test');
 assert.equal(await db.user.count(),0);
 assert.equal(await db.order.count(),0);
 assert.equal(await db.orderNotification.count(),0);

 process.env.NODE_ENV='test';
 process.env.ADMIN_MFA_REQUIRED='false';

 const emails=[
  tag+'-admin@example.invalid',
  tag+'-customer@example.invalid'
 ];

 let constraintRemoved=false;

 try{
  const passwordHash=await hashPassword(password);

  const [admin,buyer]=await Promise.all(
   emails.map((email,index)=>db.user.create({
    data:{
     email,name:'Transaction isolation fixture',
     mobile:'9999999999',
     passwordHash,
     termsAcceptedAt:new Date(),
     emailVerifiedAt:new Date(),
     role:index===0?'ADMIN':'CUSTOMER'
    }
   }))
  );

  const product=await db.product.create({
   data:{
    slug:tag,
    name:'Isolation product',
    description:'Synthetic fixture',
    pricePaise:1000,
    category:{create:{slug:tag,name:'Fixture category'}},
    brand:{create:{slug:tag,name:'Fixture brand'}},
    variants:{create:[
     {sku:tag+'-SKU',size:'M',color:'Sand',stock:10}
    ]}
   },
   include:{variants:true}
  });

  const agent=request.agent(createApp(origin));

  await agent.post('/api/auth/login')
   .set('Origin',origin)
   .send({email:admin.email,password})
   .expect(200);

  const overview=async()=>
   (await agent.get('/api/admin/overview').expect(200)).body;

  const before=await overview();

  async function fixture(
   label:string,
   mode:'TEST'|'LIVE',
   paid:boolean,
   quantity:number
  ){
   return db.order.create({
    data:{
     userId:buyer.id,
     requestKey:tag+'-'+label,
     transactionMode:mode,
     addressSnapshot:{recipient:'Synthetic fixture'},
     paymentMethod:'COD',
     status:paid?'PAID':'PENDING_PAYMENT',
     paidAt:paid?new Date():null,
     fulfillment:paid?'DELIVERED':'UNFULFILLED',
     subtotalPaise:quantity*1000,
     shippingPaise:0,
     totalPaise:quantity*1000,
     items:{create:{
      variantId:product.variants[0].id,
      name:label,
      sku:product.variants[0].sku,
      size:'M',
      color:'Sand',
      quantity,
      unitPricePaise:1000
     }}
    }
   });
  }

  const testOrder=await fixture('TEST fixture','TEST',true,1);

  await db.$transaction(tx=>
   queueOrderNotice(tx,testOrder.id,'CONFIRMED')
  );

  const testOnly=await overview();
  const shipments=async()=> (await agent.get('/api/admin/shipments').expect(200)).body;
  const original=await shipments();
  assert.equal(original.items.length,1);
  assert.equal(original.items[0].id,testOrder.id);

  assert.equal(testOnly.transactionMode,'TEST');
  assert.equal(testOnly.orders,before.orders+1);
  assert.equal(testOnly.paid,before.paid+1);
  assert.equal(testOnly.revenuePaise,before.revenuePaise+1000);
  assert.ok(testOnly.top.some(
   (row:{name:string;quantity:number})=>
    row.name==='TEST fixture'&&row.quantity===1
  ));

  // Deliberately relax the constraint ONLY in this empty,
  // dedicated disposable database to exercise application guards.
  await db.$executeRaw`
   ALTER TABLE "Order"
   DROP CONSTRAINT "Order_test_transaction_only"
  `;

  constraintRemoved=true;

  const livePaid=await fixture('LIVE paid fixture','LIVE',true,2);
  const livePending=await fixture('LIVE pending fixture','LIVE',false,3);

  const mixed=await overview();

  assert.deepEqual(mixed,testOnly);
  assert.deepEqual(await shipments(),original);
  const customer=request.agent(createApp(origin));
  await customer.post('/api/auth/login').set('Origin',origin).send({email:buyer.email,password}).expect(200);
  const orderId=livePaid.id;
  const returns='/api/admin/commerce/returns';
  const list=async()=> (await agent.get(returns).expect(200)).body;
  const initial=await list();
  await customer.post('/api/returns/'+orderId).set('Origin',origin).send({reason:'Test return'}).expect(409);
  const ret=await db.returnRequest.create({data:{orderId,reason:'Synthetic return'}});
  const path=returns+'/'+ret.id;
  await agent.patch(path).set('Origin',origin).send({status:'APPROVED',reviewNote:'Test'}).expect(404);
  await db.returnRequest.update({where:{id:ret.id},data:{status:'RECEIVED'}});
  const item=await db.orderItem.findFirstOrThrow({where:{orderId}});
  const stock=async()=> (await db.productVariant.findUniqueOrThrow({where:{id:item.variantId}})).stock;
  const units=await stock();
  await agent.post(path+'/inspection').set('Origin',origin)
   .send({orderItemId:item.id,quantity:1,condition:'SELLABLE',reason:'Test inspection'}).expect(409);
  assert.equal(await stock(),units);
  assert.equal(await db.stockMovement.count({where:{orderId}}),0);
  await agent.get(path+'/inspection').expect(409);
  await agent.get(path+'/history').expect(404);
  assert.deepEqual(await list(),initial);
  await customer.get('/api/returns/'+orderId).expect(404);
  assert.equal((await customer.get('/api/users/me/overview').expect(200)).body.returns,0);
  assert.deepEqual((await customer.get('/api/users/me/returns').expect(200)).body.items,[]);

  for(const {id} of [livePaid,livePending]){
   await agent.get('/api/admin/shipments/'+id+'/history').expect(404);
   await customer.get('/api/orders/'+id+'/documents/summary').expect(404);
   for(const kind of ['summary','shipping-label','packing-slip']){
    await agent.get('/api/admin/orders/'+id+'/documents/'+kind).expect(404);
   }
  }
  await agent.post('/api/admin/shipments/documents').set('Origin',origin)
   .send({ids:[testOrder.id,livePending.id],kind:'packing-slip'}).expect(404);

  for(const order of [livePaid,livePending]){
   await assert.rejects(
    db.$transaction(tx=>
     queueOrderNotice(tx,order.id,'CONFIRMED')
    ),
    {code:'P2025'}
   );

   await assert.rejects(
    db.$transaction(tx=>
     queueRefundNotice(tx,order.id,'REFUND_COD_APPROVED')
    ),
    {code:'P2025'}
   );

   assert.equal(await db.orderNotification.count({
    where:{orderId:order.id}
   }),0);
  }

  // Simulate incorrectly queued TEST notifications for LIVE orders.
  await db.orderNotification.createMany({
   data:[livePaid,livePending].map(order=>({
    orderId:order.id,
    channel:'EMAIL' as const,
    event:'CONFIRMED' as const,
    deliveryMode:'TEST' as const
   }))
  });

  let sends=0;

  await processOrderNotificationBatch(origin,{
   email:{
    testRecipient:buyer.email,
    send:async(to)=>{
     sends++;
     assert.equal(to,buyer.email);
     return [to];
    }
   }
  });

  assert.equal(sends,1);

  assert.equal(await db.orderNotification.count({
   where:{orderId:testOrder.id,status:'ACCEPTED'}
  }),1);

  assert.equal(await db.orderNotification.count({
   where:{
    orderId:{in:[livePaid.id,livePending.id]},
    status:'SKIPPED'
   }
  }),2);

  assert.deepEqual(await overview(),testOnly);

  console.log('MIXED TRANSACTION APPLICATION ISOLATION PASSED');

 }finally{
  try{
   await db.returnRequest.deleteMany({where:{order:{user:{email:emails[1]}}}});
   await db.adminEvent.deleteMany({where:{actor:{email:emails[0]}}});
   await db.orderNotification.deleteMany({
    where:{order:{user:{email:emails[1]}}}
   });

   await db.orderItem.deleteMany({
    where:{order:{user:{email:emails[1]}}}
   });

   await db.order.deleteMany({
    where:{user:{email:emails[1]}}
   });

   if(constraintRemoved){
    await db.$executeRaw`
     ALTER TABLE "Order"
     ADD CONSTRAINT "Order_test_transaction_only"
     CHECK ("transactionMode"='TEST')
    `;

    console.log('DISPOSABLE DATABASE CONSTRAINT RESTORED');
   }

   await db.product.deleteMany({where:{slug:tag}});
   await db.category.deleteMany({where:{slug:tag}});
   await db.brand.deleteMany({where:{slug:tag}});
   await db.user.deleteMany({where:{email:{in:emails}}});

  }finally{
   await db.$disconnect();
  }
 }
});
