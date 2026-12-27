import {z} from 'zod';
import {db} from '../../config/database.js';
import {paymentTestEnvironmentAllowed} from '../../config/payment-policy.js';
import type {Prisma} from '../../generated/prisma/client.js';
import {HttpError} from '../../middleware/http.js';
import {lockStock,moveStock} from '../inventory/ledger.js';
import {queueOrderNotice} from '../orders/notifications.js';
import {isSupportedOrderAmount,type Gateway} from '../payments/gateway.js';

type Actor={id:string;name:string};
const staleSetupMs=2*60_000;
const recheckDelayMs=2*60_000;
const reviewLifetimeMs=30*60_000;
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('CHECK')}).strict(),
 z.object({
  action:z.literal('CANCEL_IF_ABSENT'),
  checkId:z.string().uuid(),
  confirmedReceipt:z.string().uuid(),
  dashboardChecked:z.literal(true)
 }).strict()
]);

// Called only after the order has been atomically claimed for cancellation.
export async function releaseCancelledOrder(
 tx:Prisma.TransactionClient,id:string,actor:Actor,recovery=false
){
 const items=await tx.orderItem.findMany({where:{orderId:id},orderBy:{variantId:'asc'}});
 if(recovery){
  const movements=await tx.stockMovement.findMany({where:{orderId:id}});
  const reserved=new Map(movements.map(m=>[m.variantId,m]));
  if(!items.length||movements.length!==items.length||reserved.size!==items.length||
    new Set(items.map(item=>item.variantId)).size!==items.length||
    items.some(item=>{
     const m=reserved.get(item.variantId);
     return !m||m.kind!=='ORDER_RESERVED'||item.quantity<=0||
      m.availableDelta!==-item.quantity||m.damagedDelta!==0;
    })){
   throw new HttpError(409,'Stock reservation needs manual review.');
  }
 }
 for(const item of items){
  const before=await lockStock(tx,item.variantId);
  await moveStock(tx,before,item.quantity,0,{
   kind:'ORDER_CANCELLED',actor,orderId:id,orderItemId:item.id,
   reason:recovery?'Administrator verified missing test payment setup':'Administrator cancelled unfulfilled order'
  });
 }
 await tx.adminEvent.create({data:{
  actorId:actor.id,action:recovery?'PAYMENT_SETUP_CANCELLED':'ORDER_CANCEL',targetId:id
 }});
 await queueOrderNotice(tx,id,'CANCELLED');
}

export async function recoverPaymentSetup(id:string,actor:Actor,gateway:Gateway|undefined,input:unknown){
 const request=command.parse(input);
 if(!paymentTestEnvironmentAllowed()||!gateway?.findOrderByReceipt||
    !/^rzp_test_[A-Za-z0-9]+$/.test(gateway.keyId)){
  throw new HttpError(503,'Test payment lookup is unavailable.');
 }
 const eligible={
  id,transactionMode:'TEST',paymentMethod:'ONLINE',status:'PENDING_PAYMENT',
  fulfillment:'UNFULFILLED',providerOrderId:null,providerPaymentId:null,paidAt:null,
  paymentEvents:{none:{}},refund:null,returnRequest:null
 } as const;
 const order=await db.order.findFirst({
  where:eligible,select:{gatewayState:true,totalPaise:true,updatedAt:true}
 });
 if(!order||!isSupportedOrderAmount(order.totalPaise)||
   (order.gatewayState!=='REVIEW'&&order.gatewayState!=='CREATING')){
  throw new HttpError(409,'Only unresolved test payment setups can be checked.');
 }
 if(order.gatewayState==='CREATING'&&Date.now()-order.updatedAt.getTime()<staleSetupMs){
  throw new HttpError(409,'Payment setup is still in progress. Wait two minutes and refresh.');
 }
 const audit={actorId:actor.id,targetId:id};
 const emptyCheck={...audit,action:'PAYMENT_SETUP_NOT_FOUND'};
 if(request.action==='CANCEL_IF_ABSENT'){
  // The audit timestamp is also the exact version of the order checked by this admin.
  const age=Date.now()-order.updatedAt.getTime();
  if(request.confirmedReceipt!==id||order.gatewayState!=='REVIEW'||
     age<recheckDelayMs||age>reviewLifetimeMs||
     !await db.adminEvent.findFirst({where:{
      ...emptyCheck,id:request.checkId,createdAt:order.updatedAt
     }})){
   throw new HttpError(409,'A matching empty lookup from 2 to 30 minutes ago is required.');
  }
 }

 // Never call createOrder here. Do not keep a database lock across a provider request.
 const found=await gateway.findOrderByReceipt(id);
 if(found!==null&&(!found||found.receipt!==id||found.amount!==order.totalPaise||
    found.currency!=='INR'||!/^order_[A-Za-z0-9]+$/.test(found.id))){
  throw new HttpError(409,'Provider details do not match. Stock remains reserved.');
 }

 return db.$transaction(async tx=>{
  const where={...eligible,...order};
  const changed=()=>new HttpError(409,'Order changed during review. Refresh before continuing.');
  if(found){
   // A late match also supersedes any cancellation check. Never infer capture from order status.
   const unused=found.status==='created'&&found.attempts===0&&
    found.amount_paid===0&&found.amount_due===order.totalPaise;
   const linked=await tx.order.updateMany({where,data:{
    providerOrderId:found.id,gatewayState:unused?'READY':'REVIEW'
   }});
   if(!linked.count)throw changed();
   await tx.adminEvent.create({data:{
    ...audit,action:unused?'PAYMENT_SETUP_RECOVERED':'PAYMENT_SETUP_LINKED_FOR_REVIEW'
   }});
   return {outcome:unused?'READY':'VERIFY_PAYMENT'};
  }
  if(request.action==='CHECK'){
   const checkedAt=new Date();
   const held=await tx.order.updateMany({where,data:{gatewayState:'REVIEW',updatedAt:checkedAt}});
   if(!held.count)throw changed();
   const check=await tx.adminEvent.create({data:{...emptyCheck,createdAt:checkedAt}});
   return {outcome:'NOT_FOUND',checkId:check.id,recheckAfterMs:recheckDelayMs};
  }
  if(Date.now()-order.updatedAt.getTime()>reviewLifetimeMs)throw changed();
  const cancelled=await tx.order.updateMany({where,data:{status:'CANCELLED'}});
  if(!cancelled.count)throw changed();
  await releaseCancelledOrder(tx,id,actor,true);
  return {outcome:'CANCELLED'};
 });
}
