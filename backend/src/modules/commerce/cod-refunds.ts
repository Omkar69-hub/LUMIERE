import {codTestEnabled as simulationEnabled} from '../../config/payment-policy.js';
import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {z} from 'zod';
import {db} from '../../config/database.js';
import {wrap,HttpError} from '../../middleware/http.js';
import {queueRefundNotice} from '../orders/notifications.js';
import type {Prisma} from '../../generated/prisma/client.js';

const uuid=z.string().uuid();
const expectedAmount=z.number().int().positive().max(2000000000);
const approveBody=z.object({
 idempotencyKey:uuid,
 expectedAmountPaise:expectedAmount,
 manufacturingDefectConfirmed:z.literal(true),
 reason:z.string().trim().min(10).max(500)
}).strict();
const settleBody=z.object({
 idempotencyKey:uuid,
 refundId:uuid,
 expectedAmountPaise:expectedAmount,
 confirmSimulation:z.literal(true),
 method:z.enum(['CASH','UPI','BANK_TRANSFER'])
}).strict();

const actors={approvedBy:{select:{name:true}},settledBy:{select:{name:true}}} satisfies Prisma.RefundInclude;


function requireSimulation(){
 if(!simulationEnabled())throw new HttpError(503,'Simulated COD refunds are disabled.');
}

async function loadOrder(tx:Prisma.TransactionClient,orderId:string){
 const order=await tx.order.findUnique({
  where:{id:orderId},
  select:{
   id:true,transactionMode:true,paymentMethod:true,status:true,paidAt:true,subtotalPaise:true,shippingPaise:true,discountPaise:true,totalPaise:true,
   returnRequest:{select:{status:true}},items:{select:{id:true,quantity:true}},
   refund:{include:actors}
  }
 });
 if(!order||order.transactionMode!=='TEST'||order.paymentMethod!=='COD')throw new HttpError(404,'COD order not found.');
 return order;
}

async function lockOrder(tx:Prisma.TransactionClient,orderId:string){
 await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
 return loadOrder(tx,orderId);
}

type CodOrder=Awaited<ReturnType<typeof loadOrder>>;
type RefundRecord=NonNullable<CodOrder['refund']>;
function publicRecord(refund:RefundRecord){
 const {id,status,amountPaise,reason,method,payoutReference,approvedAt,approvedBy,settledAt,settledBy}=refund;
 return {id,status,amountPaise,reason,method,payoutReference,approvedAt,approvedBy,settledAt,settledBy,simulated:true};
}

async function eligibility(tx:Prisma.TransactionClient,order:CodOrder){
 const reasons:string[]=[];
 if(order.status!=='PAID'||!order.paidAt)reasons.push('COD payment must be recorded as collected.');
 if(order.returnRequest?.status!=='RECEIVED'){
  reasons.push('The return must be received.');
 }else{
  const groups=await tx.stockMovement.groupBy({
   by:['orderItemId'],
   where:{orderId:order.id,orderItemId:{in:order.items.map(item=>item.id)},kind:{in:['RETURN_SELLABLE','RETURN_DAMAGED']}},
   _sum:{availableDelta:true,damagedDelta:true}
  });
  const inspected=new Map(groups.map(row=>[row.orderItemId,(row._sum.availableDelta??0)+(row._sum.damagedDelta??0)]));
  if(!order.items.length||order.items.some(item=>inspected.get(item.id)!==item.quantity)){
   reasons.push('Stock inspection must cover every unit of every order item. Partial refunds are unavailable.');
  }
 }
 const {subtotalPaise,shippingPaise,discountPaise,totalPaise}=order;
 const refundPaise=subtotalPaise+shippingPaise-discountPaise;
 const amountValid=refundPaise>0&&refundPaise===totalPaise;
 if(!amountValid)reasons.push('The stored order totals do not support a full refund.');
 return {reasons,breakdown:{subtotalPaise,shippingPaise,discountPaise,collectedPaise:order.status==='PAID'&&order.paidAt?totalPaise:0,refundPaise:amountValid?refundPaise:null}};
}

async function checkAmount(tx:Prisma.TransactionClient,order:CodOrder,expected:number){
 const {reasons,breakdown}=await eligibility(tx,order);
 if(reasons.length)throw new HttpError(409,reasons.join(' '));
 if(breakdown.refundPaise!==expected||expected>breakdown.collectedPaise){
  throw new HttpError(409,'The amount must match the full collected total. Refresh and review the refund.');
 }
 return breakdown.refundPaise;
}

export const codRefundRoutes=Router();

codRefundRoutes.get('/:orderId',wrap(async(req,res)=>{
 const orderId=uuid.parse(req.params.orderId);
 const result=await db.$transaction(async tx=>{
  const order=await loadOrder(tx,orderId);
  const {reasons,breakdown}=await eligibility(tx,order);
  if(!simulationEnabled())reasons.push('Simulated COD refunds are disabled.');
  if(order.refund&&order.refund.channel!=='COD_MANUAL')reasons.push('A refund already exists through another channel.');
  const refund=order.refund?.channel==='COD_MANUAL'?publicRecord(order.refund):null;
  return {reasons,breakdown,refund,canApprove:!reasons.length&&!refund,canSettle:!reasons.length&&refund?.status==='APPROVED',simulated:true};
 },{isolationLevel:'RepeatableRead'});
 res.json(result);
}));

codRefundRoutes.post('/:orderId/approve',wrap(async(req,res)=>{
 requireSimulation();
 const orderId=uuid.parse(req.params.orderId),body=approveBody.parse(req.body),actorId:string=res.locals.user.id;
 const result=await db.$transaction(async tx=>{
  const order=await lockOrder(tx,orderId);
  if(order.refund){
   const existing=order.refund;
   if(existing.channel==='COD_MANUAL'&&existing.approvalKey===body.idempotencyKey&&
     existing.amountPaise===body.expectedAmountPaise&&existing.approvedById===actorId&&existing.reason===body.reason){
    return {refund:existing,created:false};
   }
   throw new HttpError(409,'A refund already exists for this order.');
  }
  const amountPaise=await checkAmount(tx,order,body.expectedAmountPaise);
  const refund=await tx.refund.create({data:{
   orderId,channel:'COD_MANUAL',status:'APPROVED',amountPaise,reason:body.reason,
   approvedById:actorId,approvedAt:new Date(),approvalKey:body.idempotencyKey
  },include:actors});
  await tx.adminEvent.create({data:{actorId,action:'REFUND_COD_APPROVED',targetId:orderId}});
  await queueRefundNotice(tx,orderId,'REFUND_COD_APPROVED');
  return {refund,created:true};
 });
 res.status(result.created?201:200).json(publicRecord(result.refund));
}));

codRefundRoutes.post('/:orderId/settle',wrap(async(req,res)=>{
 requireSimulation();
 const orderId=uuid.parse(req.params.orderId),body=settleBody.parse(req.body),actorId:string=res.locals.user.id;
 const refund=await db.$transaction(async tx=>{
  const order=await lockOrder(tx,orderId);
  const existing=order.refund;
  if(!existing||existing.channel!=='COD_MANUAL')throw new HttpError(409,'Approve the simulated COD refund before recording settlement.');
  if(existing.id!==body.refundId)throw new HttpError(409,'The refund approval does not match this order. Refresh and review the refund.');
  if(existing.status==='SIMULATED_SETTLED'){
   if(existing.settlementKey===body.idempotencyKey&&existing.method===body.method&&
     existing.amountPaise===body.expectedAmountPaise&&existing.settledById===actorId)return existing;
   throw new HttpError(409,'A simulated settlement is already recorded for this order.');
  }
  if(existing.status!=='APPROVED')throw new HttpError(409,'The refund must be approved before recording simulated settlement.');
  if(body.expectedAmountPaise!==existing.amountPaise)throw new HttpError(409,'The settlement amount must match the approved refund.');
  await checkAmount(tx,order,existing.amountPaise);
  const settled=await tx.refund.update({where:{id:existing.id},data:{
   status:'SIMULATED_SETTLED',method:body.method,payoutReference:'SIM-'+randomUUID(),
   settledById:actorId,settledAt:new Date(),settlementKey:body.idempotencyKey
  },include:actors});
  await tx.adminEvent.create({data:{actorId,action:'REFUND_COD_SIMULATED_SETTLED',targetId:orderId}});
  await queueRefundNotice(tx,orderId,'REFUND_COD_SIMULATED_SETTLED');
  return settled;
 });
 res.json(publicRecord(refund));
}));
