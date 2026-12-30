import {Router} from 'express';
import {z} from 'zod';
import {db} from '../../config/database.js';
import {wrap,HttpError} from '../../middleware/http.js';
import {requireUser,requireAdmin,requireCustomer} from '../auth/session.js';
import {couponCode} from './coupons.js';
import {lockStock,moveStock} from '../inventory/ledger.js';
import {queueReturnNotice} from '../orders/notifications.js';
import {refundNoticeEvents} from './refund-email.js';
import {Prisma} from '../../generated/prisma/client.js';
const uuid=z.string().uuid();
const coupon=z.object({percent:z.number().int().min(1).max(90),minimumPaise:z.number().int().min(0).max(2000000000),active:z.boolean(),expiresAt:z.iso.datetime().nullable()}).strict();
export const adminCommerce=Router();adminCommerce.use(requireUser,requireAdmin);
adminCommerce.get('/coupons',wrap(async(req,res)=>{const {page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(req.query);const items=await db.coupon.findMany({orderBy:{code:'asc'},skip:(page-1)*25,take:26});res.json({items:items.slice(0,25),hasMore:items.length>25});}));
adminCommerce.put('/coupons/:code',wrap(async(req,res)=>{
 const code=couponCode.parse(req.params.code),v=coupon.parse(req.body),data={...v,expiresAt:v.expiresAt?new Date(v.expiresAt):null};
 if(data.active&&data.expiresAt&&data.expiresAt<=new Date())throw new HttpError(400,'Active coupon must not be expired.');
 const result=await db.$transaction(async tx=>{const c=await tx.coupon.upsert({where:{code},create:{code,...data},update:data});await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'COUPON_UPDATE',targetId:code}});return c;});res.json(result);
}));
const categories=['FIT','QUALITY','WRONG_ITEM','CHANGED_MIND','OTHER'] as const;
const publicActions=['RETURN_APPROVED','RETURN_REJECTED','RETURN_PICKUP_SCHEDULED','RETURN_PICKED_UP','RETURN_RECEIVED','RETURN_INSPECTED'];
const pickupEnabled=()=>process.env.NODE_ENV!=='production';
const pickupDate=z.iso.date();
const pickupCalendar=new Intl.DateTimeFormat('en-IN',{
 timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'
});
function pickupToday(){
 const parts=pickupCalendar.formatToParts(new Date());
 return ['year','month','day'].map(type=>parts.find(part=>part.type===type)?.value).join('-');
}
const testReturn={order:{transactionMode:'TEST'}} as const;
async function lockReturn(tx:Prisma.TransactionClient,id:string){
 await tx.$queryRaw`SELECT "id" FROM "ReturnRequest" WHERE "id" = ${id} FOR UPDATE`;
 const r=await tx.returnRequest.findUnique({where:{id,...testReturn}});if(!r)throw new HttpError(404,'Return not found.');return r;
}
adminCommerce.get('/returns',wrap(async(req,res)=>{
 const v=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),status:z.enum(['REQUESTED','APPROVED','REJECTED','RECEIVED']).optional(),pickup:z.enum(['NONE','SCHEDULED','PICKED_UP']).optional(),reasonCategory:z.enum(categories).optional(),q:z.string().trim().max(100).optional()}).strict().parse(req.query);
 const q=v.q?.replace(/^#/,'');
 const where:Prisma.ReturnRequestWhereInput={...testReturn,status:v.status,pickupStatus:v.pickup,reasonCategory:v.reasonCategory,...(q?{OR:[{orderId:{startsWith:q,mode:'insensitive'}},{order:{user:{name:{contains:q,mode:'insensitive'}}}},{order:{user:{email:{contains:q,mode:'insensitive'}}}},{order:{items:{some:{OR:[{sku:{contains:q,mode:'insensitive'}},{name:{contains:q,mode:'insensitive'}}]}}}}]}:{})};
 const [rows,requested,approved,scheduled,pickedUp,received,rejected,reasonCounts,products]=await db.$transaction([
  db.returnRequest.findMany({where,include:{order:{select:{id:true,totalPaise:true,paymentMethod:true,user:{select:{name:true,email:true}},refund:{select:{status:true,amountPaise:true}}}}},orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(v.page-1)*25,take:26}),
  db.returnRequest.count({where:{...testReturn,status:'REQUESTED'}}),db.returnRequest.count({where:{...testReturn,status:'APPROVED',pickupStatus:'NONE'}}),db.returnRequest.count({where:{...testReturn,status:'APPROVED',pickupStatus:'SCHEDULED'}}),db.returnRequest.count({where:{...testReturn,status:'APPROVED',pickupStatus:'PICKED_UP'}}),db.returnRequest.count({where:{...testReturn,status:'RECEIVED'}}),db.returnRequest.count({where:{...testReturn,status:'REJECTED'}}),
  db.$queryRaw<{category:string;count:number}[]>`SELECT "reasonCategory" AS category,COUNT(*)::int AS count FROM "ReturnRequest" r JOIN "Order" o ON o."id"=r."orderId" AND o."transactionMode"='TEST' GROUP BY "reasonCategory" ORDER BY count DESC,category`,
  db.$queryRaw<{name:string;requests:number;orderedUnits:number}[]>`SELECT i."name",COUNT(DISTINCT r."id")::int AS requests,SUM(i."quantity")::int AS "orderedUnits" FROM "ReturnRequest" r JOIN "Order" o ON o."id"=r."orderId" AND o."transactionMode"='TEST' JOIN "OrderItem" i ON i."orderId"=r."orderId" GROUP BY i."name" ORDER BY requests DESC,i."name" LIMIT 10`
 ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
 res.json({items:rows.slice(0,25),hasMore:rows.length>25,counts:{requested,approved,scheduled,pickedUp,received,rejected},reasonCounts,products,pickupEnabled:pickupEnabled()});
}));
adminCommerce.get('/returns/:id/history',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),r=await db.returnRequest.findUnique({where:{id,...testReturn}});if(!r)throw new HttpError(404,'Return not found.');
 const rows=await db.adminEvent.findMany({where:{OR:[{targetId:id,action:{startsWith:'RETURN_'}},{targetId:r.orderId,action:{startsWith:'REFUND_'}}]},include:{actor:{select:{name:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:100});
 res.json({requestedAt:r.createdAt,events:rows.map(x=>({id:x.id,action:x.action,createdAt:x.createdAt,actor:x.actor.name}))});
}));
adminCommerce.patch('/returns/:id',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),v=z.object({status:z.enum(['APPROVED','REJECTED','RECEIVED']),reviewNote:z.string().trim().min(1).max(500)}).strict().parse(req.body);
 await db.$transaction(async tx=>{
  const r=await lockReturn(tx,id),prior=v.status==='RECEIVED'?'APPROVED':'REQUESTED';
  if(r.status!==prior||(v.status==='RECEIVED'&&r.pickupStatus==='SCHEDULED'))throw new HttpError(409,'Return status cannot make that transition.');
  await tx.returnRequest.update({where:{id},data:v});await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'RETURN_'+v.status,targetId:id}});
  await queueReturnNotice(tx,r.orderId,v.status==='APPROVED'?'RETURN_APPROVED':v.status==='REJECTED'?'RETURN_REJECTED':'RETURN_RECEIVED');
 });res.json({message:'Return status updated. No refund or stock adjustment was made.'});
}));
adminCommerce.post('/returns/:id/pickup',wrap(async(req,res)=>{
 if(!pickupEnabled())throw new HttpError(503,'Simulated pickup is disabled in production.');
 const id=uuid.parse(req.params.id),v=z.discriminatedUnion('action',[
  z.object({action:z.literal('SCHEDULE'),date:pickupDate,carrier:z.string().trim().min(1).max(100),reference:z.string().trim().min(1).max(100)}).strict(),
  z.object({action:z.literal('COLLECT'),confirm:z.literal(true)}).strict()
 ]).parse(req.body);
 await db.$transaction(async tx=>{
  const r=await lockReturn(tx,id);if(r.status!=='APPROVED')throw new HttpError(409,'Only approved returns can use test pickup.');
  const today=pickupToday();
  if(v.action==='SCHEDULE'){
   if(v.date<today)throw new HttpError(400,'Pickup date must not be in the past (IST).');
   if(r.pickupStatus!=='NONE')throw new HttpError(409,'Pickup already scheduled.');
   await tx.returnRequest.update({where:{id},data:{pickupStatus:'SCHEDULED',pickupDate:v.date,pickupCarrier:v.carrier,pickupReference:v.reference}});
   await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'RETURN_PICKUP_SCHEDULED',targetId:id}});
   await queueReturnNotice(tx,r.orderId,'RETURN_PICKUP_SCHEDULED');
  }else{
   if(r.pickupStatus!=='SCHEDULED')throw new HttpError(409,'Schedule pickup before recording collection.');
   const scheduledDate=pickupDate.safeParse(r.pickupDate);
   if(!scheduledDate.success)throw new HttpError(409,'The scheduled pickup date is missing or invalid. Collection cannot be recorded.');
   if(scheduledDate.data>today)throw new HttpError(409,'Pickup can be recorded on or after '+scheduledDate.data+' (IST).');
   await tx.returnRequest.update({where:{id},data:{pickupStatus:'PICKED_UP'}});
   await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'RETURN_PICKED_UP',targetId:id}});
   await queueReturnNotice(tx,r.orderId,'RETURN_PICKED_UP');
  }
 });res.json({message:'Simulated pickup updated. No courier contacted.'});
}));
adminCommerce.get('/returns/:id/inspection',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),r=await db.returnRequest.findUnique({where:{id,...testReturn},include:{order:{include:{items:true}}}});
 if(!r||r.status!=='RECEIVED')throw new HttpError(409,'Return must be received before inspection.');
 const moves=await db.stockMovement.findMany({
  where:{orderItemId:{in:r.order.items.map(i=>i.id)},kind:{in:['RETURN_SELLABLE','RETURN_DAMAGED']}},
  orderBy:[{createdAt:'asc'},{id:'asc'}],
  select:{id:true,orderItemId:true,availableDelta:true,damagedDelta:true,reason:true,actorName:true,createdAt:true}
 });
 const recordsByItem=new Map<string,Omit<(typeof moves)[number],'orderItemId'>[]>();
 for(const {orderItemId,...record} of moves){
  if(!orderItemId)continue;
  const records=recordsByItem.get(orderItemId)??[];
  records.push(record);
  recordsByItem.set(orderItemId,records);
 }
 res.json({items:r.order.items.map(({id,sku,name,size,color,quantity})=>{
  const records=(recordsByItem.get(id)??[]).map(({availableDelta,damagedDelta,actorName,...record})=>({
   ...record,sellableQuantity:availableDelta,damagedQuantity:damagedDelta,inspector:actorName
  }));
  const sellableQuantity=records.reduce((total,record)=>total+record.sellableQuantity,0);
  const damagedQuantity=records.reduce((total,record)=>total+record.damagedQuantity,0);
  return {id,sku,name,size,color,quantity,inspected:sellableQuantity+damagedQuantity,sellableQuantity,damagedQuantity,records};
 })});
}));
adminCommerce.post('/returns/:id/inspection',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),v=z.object({orderItemId:uuid,quantity:z.number().int().min(1).max(1000000),condition:z.enum(['SELLABLE','DAMAGED']),reason:z.string().trim().min(3).max(500)}).strict().parse(req.body);
 await db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT "id" FROM "ReturnRequest" WHERE "id" = ${id} FOR UPDATE`;
  const r=await tx.returnRequest.findUnique({where:{id,...testReturn},include:{order:{include:{items:true}}}});
  if(!r||r.status!=='RECEIVED')throw new HttpError(409,'Return must be received before inspection.');
  const item=r.order.items.find(i=>i.id===v.orderItemId);if(!item)throw new HttpError(404,'Order item not found.');
  const previous=await tx.stockMovement.aggregate({where:{orderItemId:item.id,kind:{in:['RETURN_SELLABLE','RETURN_DAMAGED']}},_sum:{availableDelta:true,damagedDelta:true}});
  if((previous._sum.availableDelta??0)+(previous._sum.damagedDelta??0)+v.quantity>item.quantity)throw new HttpError(409,'Quantity exceeds remaining uninspected returned units.');
  const before=await lockStock(tx,item.variantId);
  await moveStock(tx,before,v.condition==='SELLABLE'?v.quantity:0,v.condition==='DAMAGED'?v.quantity:0,{kind:'RETURN_'+v.condition,reason:v.reason,actor:res.locals.user,orderId:r.orderId,orderItemId:item.id});
  await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'RETURN_INSPECTION_'+v.condition,targetId:id}});
  const total=r.order.items.reduce((n,i)=>n+i.quantity,0);
  const inspected=await tx.stockMovement.aggregate({where:{orderItemId:{in:r.order.items.map(i=>i.id)},kind:{in:['RETURN_SELLABLE','RETURN_DAMAGED']}},_sum:{availableDelta:true,damagedDelta:true}});
  if((inspected._sum.availableDelta??0)+(inspected._sum.damagedDelta??0)===total){
   await tx.adminEvent.create({data:{actorId:res.locals.user.id,action:'RETURN_INSPECTED',targetId:id}});
   await queueReturnNotice(tx,r.orderId,'RETURN_INSPECTED');
  }
 });res.json({message:'Return inspection recorded. No refund issued.'});
}));
export const customerReturns=Router();customerReturns.use(requireUser,requireCustomer);
customerReturns.get('/:orderId',wrap(async(req,res)=>{
 const orderId=uuid.parse(req.params.orderId);
 const order=await db.order.findFirst({where:{transactionMode:'TEST',id:orderId,userId:res.locals.user.id},select:{id:true,returnRequest:true,refund:{select:{status:true,amountPaise:true}}}});if(!order)throw new HttpError(404,'Order not found.');
 const ret=order.returnRequest;
 const history=ret?await db.adminEvent.findMany({
  where:{OR:[{targetId:ret.id,action:{in:publicActions}},{targetId:orderId,action:{in:refundNoticeEvents}}]},
  select:{id:true,action:true,createdAt:true},orderBy:[{createdAt:'asc'},{id:'asc'}],take:100
 }):[];
 const inspected=ret?.status==='RECEIVED'?await db.stockMovement.aggregate({where:{orderId,kind:{in:['RETURN_SELLABLE','RETURN_DAMAGED']}},_sum:{availableDelta:true,damagedDelta:true}}):null;
 const itemTotals=ret?await db.orderItem.aggregate({where:{orderId},_sum:{quantity:true}}):null;
 res.json({request:ret,refund:order.refund,history,inspection:{inspected:(inspected?._sum.availableDelta??0)+(inspected?._sum.damagedDelta??0),ordered:itemTotals?._sum.quantity??0}});
}));
customerReturns.post('/:orderId',wrap(async(req,res)=>{
 const orderId=uuid.parse(req.params.orderId),{reason,reasonCategory}=z.object({reason:z.string().trim().min(5).max(500),reasonCategory:z.enum(categories).default('OTHER')}).strict().parse(req.body);
 const result=await db.$transaction(async tx=>{
  const order=await tx.order.findFirst({where:{transactionMode:'TEST',id:orderId,userId:res.locals.user.id,status:'PAID',fulfillment:'DELIVERED'},select:{id:true}});if(!order)throw new HttpError(409,'Only delivered, paid orders can request a return.');
  const ret=await tx.returnRequest.create({data:{orderId,reason,reasonCategory}});await queueReturnNotice(tx,orderId,'RETURN_REQUESTED');return ret;
 });res.status(201).json(result);
}));
