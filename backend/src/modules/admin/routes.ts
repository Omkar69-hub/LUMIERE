import {codTestEnabled} from '../../config/payment-policy.js';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import { wrap,HttpError } from '../../middleware/http.js';
import { requireUser,requireAdmin } from '../auth/session.js';
import {queueOrderNotice} from '../orders/notifications.js';
import {sendOrderDocument,renderOrderDocument} from '../orders/documents.js';
import {storedZip} from './shipment-zip.js';
import {lockStock,moveStock} from '../inventory/ledger.js';
import { confirmPayment } from '../orders/routes.js';
import type { Gateway } from '../payments/gateway.js';
const uuid=z.string().uuid();
const text=z.string().trim().min(1).max(100);
const pageSchema=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),q:z.string().trim().max(100).optional()}).strict();
const customerSelect={id:true,name:true,email:true,mobile:true,emailVerifiedAt:true,suspendedAt:true,createdAt:true,_count:{select:{orders:true}}} as const;
const audit=(tx:Prisma.TransactionClient,actorId:string,action:string,targetId:string)=>tx.adminEvent.create({data:{actorId,action,targetId}});
const orderInclude={user:{select:{id:true,name:true,email:true}},items:true} as const;
export function adminRoutes(gateway?:Gateway){
 const router=Router();router.use(requireUser,requireAdmin);

 router.get('/notifications',wrap(async(req,res)=>{
  const {page,status,channel}=z.object({
   page:z.coerce.number().int().min(1).max(400).default(1),
   status:z.enum([
    'PENDING','SENDING','ACCEPTED','REVIEW','SKIPPED'
   ]).optional(),
   channel:z.enum(['EMAIL','WHATSAPP']).optional()
  }).strict().parse(req.query);

  const scope:Prisma.OrderNotificationWhereInput=
   channel?{channel,deliveryMode:'TEST'}:{deliveryMode:'TEST'};

  const where:Prisma.OrderNotificationWhereInput={
   ...scope,
   ...(status?{status}:{})
  };

  const [rows,pending,sending,accepted,review,skipped]=await db.$transaction([
   db.orderNotification.findMany({
    where,
    select:{
     id:true,
     orderId:true,
     channel:true,
     event:true,
     status:true,
     createdAt:true,
     updatedAt:true
    },
    orderBy:[
     {createdAt:'desc'},
     {id:'asc'}
    ],
    skip:(page-1)*25,
    take:26
   }),
   db.orderNotification.count({
    where:{...scope,status:'PENDING'}
   }),
   db.orderNotification.count({
    where:{...scope,status:'SENDING'}
   }),
   db.orderNotification.count({
    where:{...scope,status:'ACCEPTED'}
   }),
   db.orderNotification.count({
    where:{...scope,status:'REVIEW'}
   }),
   db.orderNotification.count({
    where:{...scope,status:'SKIPPED'}
   })
  ],{
   isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead
  });

  const summary={
   PENDING:pending,
   SENDING:sending,
   ACCEPTED:accepted,
   REVIEW:review,
   SKIPPED:skipped
  };

  res.set('Cache-Control','no-store');

  res.json({
   testMode:true,
   page,
   pageSize:25,
   summary,
   items:rows.slice(0,25),
   hasMore:rows.length>25
  });
 }));
 router.get('/overview',wrap(async(req,res)=>{
  const {days}=z.object({days:z.coerce.number().int().min(1).max(365).default(30)}).strict().parse(req.query),since=new Date(Date.now()-days*86400000);
  const [customers,products,variants,lowStock,orders,pending,paid,revenue,top,series,stock,openSupport,requestedReturns,approvedReturns,receivedReturns,recent,alerts]=await db.$transaction([
   db.user.count({where:{role:'CUSTOMER'}}),db.product.count({where:{published:true}}),db.productVariant.count(),db.productVariant.count({where:{stock:{lte:5},product:{published:true}}}),db.order.count({where:{transactionMode:'TEST',createdAt:{gte:since}}}),db.order.count({where:{transactionMode:'TEST',status:'PENDING_PAYMENT'}}),db.order.count({where:{transactionMode:'TEST',status:'PAID',paidAt:{gte:since}}}),db.order.aggregate({where:{transactionMode:'TEST',status:'PAID',paidAt:{gte:since}},_sum:{totalPaise:true}}),
   db.orderItem.groupBy({by:['name'],where:{order:{transactionMode:'TEST',status:'PAID',paidAt:{gte:since}}},_sum:{quantity:true},orderBy:{_sum:{quantity:'desc'}},take:10}),
   db.$queryRaw<{day:string;revenuePaise:bigint;orders:bigint}[]>`SELECT to_char("paidAt",'YYYY-MM-DD') AS day, SUM("totalPaise")::bigint AS "revenuePaise",COUNT(*) AS orders FROM "Order" WHERE "transactionMode"='TEST' AND status='PAID' AND "paidAt">=${since} GROUP BY 1 ORDER BY 1`,
   db.productVariant.aggregate({where:{product:{published:true}},_sum:{stock:true}}),db.supportTicket.count({where:{status:'OPEN'}}),db.returnRequest.count({where:{order:{transactionMode:'TEST'},status:'REQUESTED'}}),db.returnRequest.count({where:{order:{transactionMode:'TEST'},status:'APPROVED'}}),db.returnRequest.count({where:{order:{transactionMode:'TEST'},status:'RECEIVED'}}),
   db.order.findMany({where:{transactionMode:'TEST'},take:6,orderBy:[{createdAt:'desc'},{id:'asc'}],select:{id:true,status:true,fulfillment:true,paymentMethod:true,totalPaise:true,createdAt:true,user:{select:{name:true}}}}),
   db.productVariant.findMany({where:{stock:{lte:5},product:{published:true}},take:8,orderBy:[{stock:'asc'},{id:'asc'}],select:{id:true,sku:true,size:true,color:true,stock:true,product:{select:{name:true}}}})
  ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  res.json({testMode:true,transactionMode:'TEST',days,customers,products,variants,lowStock,orders,pending,paid,revenuePaise:revenue._sum.totalPaise??0,availableStock:stock._sum.stock??0,openSupport,requestedReturns,approvedReturns,receivedReturns,recent,alerts,top:top.map(x=>({name:x.name,quantity:x._sum?.quantity??0})),series:series.map(x=>({day:x.day,revenuePaise:Number(x.revenuePaise),orders:Number(x.orders)}))});
 }));
 router.get('/customers',wrap(async(req,res)=>{
  const {page,q}=pageSchema.parse(req.query);const where:Prisma.UserWhereInput={role:'CUSTOMER',...(q?{OR:[{email:{contains:q,mode:'insensitive'}},{name:{contains:q,mode:'insensitive'}}]}:{})};
  const rows=await db.user.findMany({where,select:customerSelect,orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*25,take:26});res.json({items:rows.slice(0,25),hasMore:rows.length>25});
 }));
 router.get('/customers/:id',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);const user=await db.user.findFirst({where:{id,role:'CUSTOMER'},select:customerSelect});if(!user)throw new HttpError(404,'Customer not found.');const orders=await db.order.findMany({where:{userId:id},select:{id:true,status:true,fulfillment:true,totalPaise:true,createdAt:true},orderBy:{createdAt:'desc'},take:20});res.json({user,orders});}));
 router.patch('/customers/:id/status',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id),{suspended}=z.object({suspended:z.boolean()}).strict().parse(req.body);
  await db.$transaction(async tx=>{
   const updated=await tx.user.updateMany({where:{id,role:'CUSTOMER'},data:{suspendedAt:suspended?new Date():null}});if(!updated.count)throw new HttpError(404,'Customer not found.');
   if(suspended){await tx.session.deleteMany({where:{userId:id}});await tx.authToken.deleteMany({where:{userId:id}});}
   await audit(tx,res.locals.user.id,suspended?'CUSTOMER_SUSPEND':'CUSTOMER_RESTORE',id);
  });res.json({message:'Customer status updated.'});
 }));

 // A shipment is an eligible existing order, never a second record.
 router.get('/shipments',wrap(async(req,res)=>{
  const stages=['UNFULFILLED','PACKING','SHIPPED','OUT_FOR_DELIVERY','DELIVERED'] as const;
  const {page,q,stage,carrier,from,to}=pageSchema.extend({stage:z.enum(stages).optional(),carrier:z.string().trim().max(100).optional(),from:z.iso.date().optional(),to:z.iso.date().optional()}).parse(req.query);
  if(from&&to&&from>to)throw new HttpError(400,'Start date must be before or equal to end date.');
  const eligible:Prisma.OrderWhereInput={OR:[{status:'PAID'},{status:'PENDING_PAYMENT',paymentMethod:'COD',fulfillment:{not:'DELIVERED'}}]};
  const where:Prisma.OrderWhereInput={AND:[eligible,...(stage?[{fulfillment:stage}]:[]),...(carrier?[{carrier:{contains:carrier,mode:'insensitive' as const}}]:[]),...(q?[{OR:[{id:{contains:q,mode:'insensitive' as const}},{trackingNumber:{contains:q,mode:'insensitive' as const}},{user:{name:{contains:q,mode:'insensitive' as const}}}]}]:[]),...(from||to?[{createdAt:{...(from?{gte:new Date(from+'T00:00:00+05:30')}:{}),...(to?{lt:new Date(new Date(to+'T00:00:00+05:30').getTime()+86400000)}:{})}}]:[])]};
  const [rows,awaiting,packing,shipped,outForDelivery,delivered]=await db.$transaction([
   db.order.findMany({where,orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*25,take:26,select:{id:true,createdAt:true,fulfillment:true,status:true,paymentMethod:true,carrier:true,trackingNumber:true,totalPaise:true,user:{select:{name:true}},items:{select:{quantity:true}}}}),
   db.order.count({where:{AND:[eligible,{fulfillment:'UNFULFILLED'}]}}),
   db.order.count({where:{AND:[eligible,{fulfillment:'PACKING'}]}}),
   db.order.count({where:{AND:[eligible,{fulfillment:'SHIPPED'}]}}),
   db.order.count({where:{AND:[eligible,{fulfillment:'OUT_FOR_DELIVERY'}]}}),
   db.order.count({where:{AND:[eligible,{fulfillment:'DELIVERED'}]}})
  ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  res.json({items:rows.slice(0,25).map(({items,...row})=>({...row,units:items.reduce((sum,item)=>sum+item.quantity,0)})),hasMore:rows.length>25,counts:{UNFULFILLED:awaiting,PACKING:packing,SHIPPED:shipped,OUT_FOR_DELIVERY:outForDelivery,DELIVERED:delivered}});
 }));
 router.get('/shipments/:id/history',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id);
  const order=await db.order.findUnique({where:{id},select:{id:true,status:true,paymentMethod:true,fulfillment:true}});
  if(!order||!(order.status==='PAID'||(order.status==='PENDING_PAYMENT'&&order.paymentMethod==='COD'&&order.fulfillment!=='DELIVERED')))throw new HttpError(404,'Shipment not found.');
  const events=await db.adminEvent.findMany({where:{targetId:id,OR:[{action:{startsWith:'FULFILLMENT_'}},{action:'COD_TEST_CASH_COLLECTED'}]},orderBy:[{createdAt:'asc'},{id:'asc'}],take:50,select:{id:true,action:true,createdAt:true,actor:{select:{name:true}}}});
  res.json({events});
 }));
 router.post('/shipments/documents',wrap(async(req,res)=>{
  if(process.env.NODE_ENV==='production')throw new HttpError(404,'Test documents are unavailable.');
  const {ids,kind}=z.object({ids:z.array(uuid).min(1).max(10).refine(v=>new Set(v).size===v.length,'Duplicate orders are not allowed.'),kind:z.enum(['shipping-label','packing-slip'])}).strict().parse(req.body);
  const orders=await db.order.findMany({where:{id:{in:ids}},include:{items:{orderBy:{id:'asc'}},refund:{select:{status:true,amountPaise:true}}}});
  if(orders.length!==ids.length)throw new HttpError(404,'A selected order no longer exists.');
  const files:{name:string;data:Buffer}[]=[];let total=0;
  for(const id of ids){
   const order=orders.find(o=>o.id===id)!;
   const data=await renderOrderDocument(order,kind);
   total+=data.length;if(total>20*1024*1024)throw new HttpError(422,'Batch is too large. Select fewer orders.');
   files.push({name:'lumiere-'+kind+'-'+id+'.pdf',data});
  }
  const zip=storedZip(files);
  res.set({'Content-Type':'application/zip','Content-Disposition':'attachment; filename="lumiere-test-'+kind+'s.zip"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).send(zip);
 }));
 router.get('/orders',wrap(async(req,res)=>{
  const {page,q,status,fulfillment,method}=pageSchema.extend({status:z.enum(['PENDING_PAYMENT','PAID','CANCELLED']).optional(),fulfillment:z.enum(['UNFULFILLED','PACKING','SHIPPED','OUT_FOR_DELIVERY','DELIVERED']).optional(),method:z.enum(['COD','ONLINE']).optional()}).parse(req.query);
  const where:Prisma.OrderWhereInput={...(status?{status}:{}),...(fulfillment?{fulfillment}:{}),...(method?{paymentMethod:method}:{}),...(q?{OR:[{id:{contains:q,mode:'insensitive'}},{user:{email:{contains:q,mode:'insensitive'}}},{user:{name:{contains:q,mode:'insensitive'}}}]}:{})};
  const rows=await db.order.findMany({where,include:orderInclude,orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*25,take:26});res.json({items:rows.slice(0,25),hasMore:rows.length>25});
 }));
 router.get('/orders/:id/documents/:kind',wrap(async(req,res)=>{const kind=z.enum(['summary','shipping-label','packing-slip']).parse(req.params.kind);const o=await db.order.findUnique({where:{id:uuid.parse(req.params.id)},include:{items:{orderBy:{id:'asc'}},refund:{select:{status:true,amountPaise:true}}}});if(!o)throw new HttpError(404,'Order not found.');await sendOrderDocument(res,o,kind);}));
 router.get('/orders/:id',wrap(async(req,res)=>{const order=await db.order.findUnique({where:{id:uuid.parse(req.params.id)},include:{...orderInclude,refund:{select:{status:true,amountPaise:true}},notifications:{orderBy:{createdAt:'asc'}}}});if(!order)throw new HttpError(404,'Order not found.');res.json(order);}));
 router.patch('/orders/:id/fulfillment',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id),v=z.object({status:z.enum(['PACKING','SHIPPED','OUT_FOR_DELIVERY','DELIVERED']),carrier:text.optional(),trackingNumber:text.optional(),cashCollected:z.literal(true).optional()}).strict().parse(req.body);
  if(v.status==='SHIPPED'&&(!v.carrier||!v.trackingNumber))throw new HttpError(400,'Carrier and tracking number are required.');
  if(v.status!=='SHIPPED'&&(v.carrier||v.trackingNumber))throw new HttpError(400,'Tracking details belong to shipment.');
  const prior={PACKING:'UNFULFILLED',SHIPPED:'PACKING',OUT_FOR_DELIVERY:'SHIPPED',DELIVERED:'OUT_FOR_DELIVERY'} as const;
  await db.$transaction(async tx=>{
   await tx.$queryRaw `SELECT "id" FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
   const order=await tx.order.findUnique({where:{id}});
   const cod=order?.paymentMethod==='COD';
   if(!order||order.fulfillment!==prior[v.status]||!(cod?order.status==='PENDING_PAYMENT':order.status==='PAID'))throw new HttpError(409,'Order cannot advance this fulfillment step.');
   if(order.transactionMode!=='TEST')throw new HttpError(409,'Only test transactions are supported.');
   if(cod&&!codTestEnabled())throw new HttpError(503,'Test COD is disabled.');
   const collect=cod&&v.status==='DELIVERED';
   if(collect!==!!v.cashCollected)throw new HttpError(400,'Confirm test cash collection only when delivering a COD order.');
   await tx.order.update({where:{id},data:{fulfillment:v.status,...(v.status==='SHIPPED'?{carrier:v.carrier,trackingNumber:v.trackingNumber}:{}),...(collect?{status:'PAID',paidAt:new Date()}: {})}});
   await audit(tx,res.locals.user.id,'FULFILLMENT_'+v.status,id);
   await queueOrderNotice(tx,id,v.status);
   if(collect)await audit(tx,res.locals.user.id,'COD_TEST_CASH_COLLECTED',id);
  });
  res.json({message:'Fulfillment updated.'});
 }));
 router.post('/orders/:id/cancel',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id);
  await db.$transaction(async tx=>{const changed=await tx.order.updateMany({where:{id,transactionMode:'TEST',status:'PENDING_PAYMENT',gatewayState:'NEW',fulfillment:'UNFULFILLED'},data:{status:'CANCELLED'}});if(!changed.count)throw new HttpError(409,'Only orders without started gateway payment can be cancelled.');const items=await tx.orderItem.findMany({where:{orderId:id},orderBy:{variantId:'asc'}});for(const item of items){const before=await lockStock(tx,item.variantId);await moveStock(tx,before,item.quantity,0,{kind:'ORDER_CANCELLED',reason:'Administrator cancelled unfulfilled order',actor:res.locals.user,orderId:id,orderItemId:item.id});}await audit(tx,res.locals.user.id,'ORDER_CANCEL',id);await queueOrderNotice(tx,id,'CANCELLED');});res.status(204).end();
 }));
 router.post('/orders/:id/reconcile',wrap(async(req,res)=>{
  if(!gateway)throw new HttpError(503,'Test payment provider is not configured.');
  const id=uuid.parse(req.params.id),{paymentId}=z.object({paymentId:z.string().regex(/^pay_[A-Za-z0-9]+$/)}).strict().parse(req.body);
  const order=await db.order.findUnique({where:{id}});if(!order?.providerOrderId||order.transactionMode!=='TEST')throw new HttpError(409,'No linked provider order. Review in the provider dashboard.');
  const p=await gateway.fetchPayment(paymentId);if(p.id!==paymentId||p.order_id!==order.providerOrderId||p.amount!==order.totalPaise||p.currency!=='INR'||p.status!=='captured')throw new HttpError(409,'Provider has not confirmed matching captured payment.');
  await confirmPayment(p);await db.adminEvent.create({data:{actorId:res.locals.user.id,action:'PAYMENT_RECONCILE',targetId:id}});res.json({message:'Captured test payment confirmed.'});
 }));
 router.get('/events',wrap(async(req,res)=>{const {page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(req.query);const rows=await db.adminEvent.findMany({orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*25,take:26,select:{id:true,action:true,targetId:true,createdAt:true,actor:{select:{id:true,name:true}}}});res.json({items:rows.slice(0,25),hasMore:rows.length>25});}));
 return router;
}
