import {codTestEnabled as codEnabled} from '../../config/payment-policy.js';
import { Router } from 'express';
import {createHash} from 'node:crypto';
import { z } from 'zod';
import { db } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import { wrap,HttpError } from '../../middleware/http.js';
import {couponCode,calculateDiscount} from '../commerce/coupons.js';
import { requireUser,requireCustomer } from '../auth/session.js';
import {isSupportedOrderAmount,type Gateway,type GatewayPayment} from '../payments/gateway.js';
import {queueOrderNotice,whatsappTestAvailable} from './notifications.js';
import {sendOrderDocument} from './documents.js';
import {recordStock,lockStock,moveStock} from '../inventory/ledger.js';
const uuid=z.string().uuid();
const orderInclude={items:true} as const;
const publicOrder=(o:Prisma.OrderGetPayload<{include:typeof orderInclude}>)=>({id:o.id,transactionMode:o.transactionMode,whatsappOptedIn:!!o.whatsappNumber,paymentMethod:o.paymentMethod,status:o.status,gatewayState:o.gatewayState,fulfillment:o.fulfillment,trackingNumber:o.trackingNumber,carrier:o.carrier,subtotalPaise:o.subtotalPaise,shippingPaise:o.shippingPaise,discountPaise:o.discountPaise,couponCode:o.couponCode,totalPaise:o.totalPaise,address:o.addressSnapshot,items:o.items,createdAt:o.createdAt,paidAt:o.paidAt});
const verified=(res:{locals:Record<string,any>})=>{if(!res.locals.user.emailVerifiedAt)throw new HttpError(403,'Verify your email before checkout.');};

import {shippingTestEnabled,testShipping,TEST_FREE_SHIPPING_PAISE} from './shipping.js';
export async function confirmPayment(payment:GatewayPayment,event?:{id:string;bodySha256:string}){
 if(payment.status!=='captured')return false;
 return db.$transaction(async tx=>{
  const order=await tx.order.findUnique({where:{providerOrderId:payment.order_id}});
  if(!order||order.transactionMode!=='TEST'||order.paymentMethod!=='ONLINE')throw new HttpError(409,'Payment order not linked yet.');
  if(!isSupportedOrderAmount(order.totalPaise)||payment.amount!==order.totalPaise||payment.currency!=='INR')throw new HttpError(409,'Payment amount or currency mismatch.');
  await tx.$queryRaw `SELECT "id" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
  const latest=await tx.order.findUniqueOrThrow({where:{id:order.id}});
  if(latest.transactionMode!=='TEST')throw new HttpError(409,'Only test transactions are supported.');
  if(latest.paymentMethod!=='ONLINE'||latest.providerOrderId!==payment.order_id||!isSupportedOrderAmount(latest.totalPaise)||payment.amount!==latest.totalPaise||payment.currency!=='INR')throw new HttpError(409,'Payment details changed or do not match.');
  if(latest.status==='PAID'&&latest.providerPaymentId!==payment.id)throw new HttpError(409,'Payment conflict requires review.');
  if(latest.status==='CANCELLED')throw new HttpError(409,'Cancelled order requires payment review.');
  if(event){
   const identity={
    orderId:latest.id,
    providerOrderId:payment.order_id,
    providerPaymentId:payment.id,
    amountPaise:payment.amount,
    currency:payment.currency,
    transactionMode:'TEST' as const,
    bodySha256:event.bodySha256
   };

   const added=await tx.paymentEvent.createMany({
    data:[{id:event.id,...identity}],
    skipDuplicates:true
   });

   if(!added.count){
    const matches=await tx.paymentEvent.findMany({
     where:{
      OR:[
       {id:event.id},
       {bodySha256:event.bodySha256}
      ]
     }
    });

    const previous=matches[0];

    if(
     matches.length!==1||
     !previous||
     previous.orderId!==identity.orderId||
     previous.providerOrderId!==identity.providerOrderId||
     previous.providerPaymentId!==identity.providerPaymentId||
     previous.amountPaise!==identity.amountPaise||
     previous.currency!==identity.currency||
     previous.transactionMode!==identity.transactionMode||
     previous.bodySha256!==identity.bodySha256||
     latest.status!=='PAID'||
     latest.providerPaymentId!==payment.id
    ){
     throw new HttpError(409,'Payment event identity conflict requires review.');
    }

    return true;
   }
  }
  if(latest.status!=='PAID'){await tx.order.update({where:{id:order.id},data:{status:'PAID',gatewayState:'READY',providerPaymentId:payment.id,paidAt:new Date()}});await queueOrderNotice(tx,order.id,'CONFIRMED');}
  return true;
 });
}
export function orderRoutes(gateway?:Gateway){
 const router=Router();router.use(requireUser,requireCustomer);
 router.get('/configuration',(_req,res)=>res.json({paymentEnabled:!!gateway,codEnabled:codEnabled(),whatsappEnabled:whatsappTestAvailable(),testMode:true,shippingPaise:0,shippingTestEnabled:shippingTestEnabled(),freeShippingThresholdPaise:TEST_FREE_SHIPPING_PAISE}));
 router.get('/',wrap(async(req,res)=>{const {page}=z.object({page:z.coerce.number().int().min(1).max(1000).default(1)}).strict().parse(req.query);const rows=await db.order.findMany({where:{userId:res.locals.user.id},include:orderInclude,orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*20,take:21});res.json({items:rows.slice(0,20).map(publicOrder),hasMore:rows.length>20});}));
 router.post('/quote',wrap(async(req,res)=>{
  const {coupon,addressId}=z.object({coupon:couponCode.optional(),addressId:uuid.optional()}).strict().parse(req.body);
  const quote=await db.$transaction(async tx=>{
   const rows=await tx.cartItem.findMany({where:{userId:res.locals.user.id},include:{variant:{include:{product:true}}},take:101});
   if(!rows.length||rows.length>100||rows.some(r=>!r.variant.product.published||r.variant.stock<r.quantity))throw new HttpError(409,'Review your bag inventory.');
   const subtotalPaise=rows.reduce((n,r)=>n+r.quantity*r.variant.product.pricePaise,0);
   const address=addressId?await tx.address.findFirst({where:{id:addressId,userId:res.locals.user.id}}):null;
   if(addressId&&!address)throw new HttpError(404,'Address not found.');
   if(shippingTestEnabled()&&!address)throw new HttpError(400,'Select a delivery address.');
   const delivery=shippingTestEnabled()&&address?testShipping(address.postalCode,address.country,subtotalPaise):{shippingPaise:0,estimate:null};
   const discount=await calculateDiscount(tx,subtotalPaise,coupon);return {addressId:addressId??null,subtotalPaise,shippingPaise:delivery.shippingPaise,estimate:delivery.estimate,...discount,totalPaise:subtotalPaise+delivery.shippingPaise-discount.discountPaise};
  });res.json(quote);
 }));
 router.get('/:id/documents/summary',wrap(async(req,res)=>{const o=await db.order.findFirst({where:{transactionMode:'TEST',id:uuid.parse(req.params.id),userId:res.locals.user.id},include:{items:{orderBy:{id:'asc'}},refund:{select:{status:true,amountPaise:true}}}});if(!o)throw new HttpError(404,'Order not found.');await sendOrderDocument(res,o,'summary');}));
 router.get('/:id',wrap(async(req,res)=>{const o=await db.order.findFirst({where:{id:uuid.parse(req.params.id),userId:res.locals.user.id},include:{items:{include:{variant:{select:{product:{select:{images:{orderBy:{position:'asc'},take:1,select:{url:true}}}}}}}}}});if(!o)throw new HttpError(404,'Order not found.');res.json({...publicOrder(o),items:o.items.map(({variant,...item})=>({...item,imageUrl:variant.product.images[0]?.url??null}))});}));
 router.post('/',wrap(async(req,res)=>{
  verified(res);
  const {addressId,requestKey,expectedTotalPaise,coupon,paymentMethod,whatsappNumber}=z.object({addressId:uuid,requestKey:uuid,expectedTotalPaise:z.number().int().min(1).max(2000000000),coupon:couponCode.optional(),paymentMethod:z.enum(['ONLINE','COD']).default('ONLINE'),whatsappNumber:z.string().regex(/^\+[1-9][0-9]{9,14}$/).optional()}).strict().parse(req.body),userId:string=res.locals.user.id;
  // Bind the original checkout intent independently of later order edits.
  const checkoutRequestSha256=createHash('sha256')
   .update(JSON.stringify([
    'lumiere-checkout-v1',
    userId,
    requestKey,
    addressId,
    expectedTotalPaise,
    paymentMethod,
    coupon??null,
    whatsappNumber??null
   ]))
   .digest('hex');
  const o=await db.$transaction(async tx=>{
   const account=await tx.$queryRaw<{suspendedAt:Date|null}[]> `SELECT "suspendedAt" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
   if(!account[0]||account[0].suspendedAt)throw new HttpError(401,'Please sign in.');
   const existing=await tx.order.findUnique({
    where:{userId_requestKey:{userId,requestKey}},
    include:orderInclude
   });

   if(existing){
    if(existing.transactionMode!=='TEST'){
     throw new HttpError(409,'Only test transactions are supported.');
    }

    if(!existing.checkoutRequestSha256){
     throw new HttpError(409,'Historical checkout request cannot be verified. Check your existing order.');
    }

    if(
     existing.checkoutRequestSha256!==checkoutRequestSha256||
     existing.paymentMethod!==paymentMethod||
     existing.totalPaise!==expectedTotalPaise
    ){
     throw new HttpError(409,'Order request already used with different details.');
    }

    return existing;
   }

   if(whatsappNumber&&(!whatsappTestAvailable()||whatsappNumber!==process.env.WHATSAPP_TEST_RECIPIENT)){
    throw new HttpError(400,'WhatsApp is available only for the configured test recipient.');
   }

   if(paymentMethod==='COD'?!codEnabled():!gateway){
    throw new HttpError(503,'Selected test payment method is not configured.');
   }
   // A confirmed COD order awaits cash collection, not online checkout completion.
   // Keep the unresolved online-order guard and bound outstanding test COD reservations.
   const outstandingOnline=await tx.order.count({where:{userId,transactionMode:'TEST',status:'PENDING_PAYMENT',paymentMethod:'ONLINE'}});
   if(outstandingOnline>=1)throw new HttpError(409,'Resolve your existing pending online payment order before creating another.');
   if(paymentMethod==='COD'){
    const outstandingCod=await tx.order.count({where:{userId,transactionMode:'TEST',status:'PENDING_PAYMENT',paymentMethod:'COD'}});
    if(outstandingCod>=5)throw new HttpError(409,'You have five outstanding test COD orders. Complete or cancel an eligible order before placing another.');
   }
   const address=await tx.address.findFirst({where:{id:addressId,userId}});if(!address)throw new HttpError(404,'Address not found.');
   const rows=await tx.cartItem.findMany({where:{userId},include:{variant:{include:{product:true}}},orderBy:{variantId:'asc'},take:101});
   if(!rows.length||rows.length>100)throw new HttpError(400,'Bag must contain 1–100 distinct items.');
   const items=[];const balances:{id:string;stock:number;damagedStock:number;quantity:number}[]=[];let subtotal=0;
   for(const row of rows){
    const v=row.variant,p=v.product;
    if(!p.published||v.stock<row.quantity)throw new HttpError(409,'Bag inventory changed. Review your selection.');
    // Lock current product to prevent a concurrent price/publication edit.
    const current=await tx.$queryRaw<{pricePaise:number;published:boolean}[]> `SELECT "pricePaise","published" FROM "Product" WHERE "id" = ${p.id} FOR SHARE`;
    if(!current[0]?.published||current[0].pricePaise!==p.pricePaise)throw new HttpError(409,'Product changed. Refresh your bag.');
    const reserved=await tx.productVariant.updateMany({where:{id:v.id,stock:{gte:row.quantity}},data:{stock:{decrement:row.quantity}}});if(!reserved.count)throw new HttpError(409,'Stock changed. Refresh your bag.');const after=await tx.productVariant.findUniqueOrThrow({where:{id:v.id}});balances.push({...after,quantity:row.quantity});
    subtotal+=p.pricePaise*row.quantity;items.push({variantId:v.id,name:p.name,sku:v.sku,size:v.size,color:v.color,quantity:row.quantity,unitPricePaise:p.pricePaise});
   }
   const discount=await calculateDiscount(tx,subtotal,coupon,true);
   const delivery=shippingTestEnabled()?testShipping(address.postalCode,address.country,subtotal):{shippingPaise:0,estimate:null};
   const total=subtotal+delivery.shippingPaise-discount.discountPaise;if(total!==expectedTotalPaise||!isSupportedOrderAmount(total))throw new HttpError(409,'Price changed or total outside supported range.');
   const {recipient,line1,city,state,postalCode,country}=address;
   const result=await tx.order.create({data:{userId,requestKey,checkoutRequestSha256,transactionMode:'TEST',paymentMethod,whatsappNumber,addressSnapshot:{recipient,line1,city,state,postalCode,country,...(delivery.estimate?{shippingEstimate:delivery.estimate}:{})},subtotalPaise:subtotal,shippingPaise:delivery.shippingPaise,...discount,totalPaise:total,items:{create:items}},include:orderInclude});
   for(const balance of balances)await recordStock(tx,balance,-balance.quantity,0,{kind:'ORDER_RESERVED',reason:'Order reserved available units',orderId:result.id});
   if(paymentMethod==='COD')await queueOrderNotice(tx,result.id,'CONFIRMED');
   for(const row of rows){const removed=await tx.cartItem.deleteMany({where:{id:row.id,userId,quantity:row.quantity,updatedAt:row.updatedAt}});if(!removed.count)throw new HttpError(409,'Bag changed. Try again.');}
   return result;
  },{timeout:15000});
  res.status(201).json(publicOrder(o));
 }));
 router.post('/:id/whatsapp-opt-out',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);const changed=await db.order.updateMany({where:{id,userId:res.locals.user.id},data:{whatsappNumber:null}});if(!changed.count)throw new HttpError(404,'Order not found.');res.status(204).end();}));
 router.post('/:id/cancel',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id),userId:string=res.locals.user.id;
  await db.$transaction(async tx=>{
   const changed=await tx.order.updateMany({where:{id,userId,transactionMode:'TEST',status:'PENDING_PAYMENT',gatewayState:'NEW',fulfillment:'UNFULFILLED'},data:{status:'CANCELLED'}});if(!changed.count)throw new HttpError(409,'Only unfulfilled orders without started gateway payment can be cancelled.');
   const items=await tx.orderItem.findMany({where:{orderId:id},orderBy:{variantId:'asc'}});for(const i of items){const before=await lockStock(tx,i.variantId);await moveStock(tx,before,i.quantity,0,{kind:'ORDER_CANCELLED',reason:'Customer cancelled unfulfilled order',orderId:id,orderItemId:i.id});}
   await queueOrderNotice(tx,id,'CANCELLED');
  });res.status(204).end();
 }));
 router.post('/:id/payment',wrap(async(req,res)=>{
  verified(res);if(!gateway)throw new HttpError(503,'Test payments are not configured.');
  const id=uuid.parse(req.params.id),userId:string=res.locals.user.id;
  const o=await db.order.findFirst({where:{id,userId,transactionMode:'TEST',status:'PENDING_PAYMENT',paymentMethod:'ONLINE'}});if(!o)throw new HttpError(404,'Pending order not found.');
  if(!isSupportedOrderAmount(o.totalPaise))throw new HttpError(409,'Payment amount outside supported range.');
  if(o.gatewayState==='READY'&&o.providerOrderId){res.json({keyId:gateway.keyId,orderId:o.providerOrderId,amount:o.totalPaise,currency:'INR'});return;}
  const claim=await db.order.updateMany({where:{id,userId,transactionMode:'TEST',status:'PENDING_PAYMENT',paymentMethod:'ONLINE',gatewayState:'NEW',totalPaise:o.totalPaise},data:{gatewayState:'CREATING'}});
  if(!claim.count)throw new HttpError(409,'Payment setup already started. Check order status; support may need to reconcile it.');
  try{
   const provider=await gateway.createOrder(o.totalPaise,o.id);
   if(provider.amount!==o.totalPaise||provider.currency!=='INR')throw new Error('Provider order mismatch');
   await db.order.update({where:{id,transactionMode:'TEST',status:'PENDING_PAYMENT',gatewayState:'CREATING',totalPaise:o.totalPaise},data:{providerOrderId:provider.id,gatewayState:'READY'}});
   res.json({keyId:gateway.keyId,orderId:provider.id,amount:o.totalPaise,currency:'INR'});
  }catch{await db.order.updateMany({where:{id,transactionMode:'TEST',gatewayState:'CREATING'},data:{gatewayState:'REVIEW'}});throw new HttpError(502,'Payment setup requires reconciliation. Do not create a duplicate order.');}
 }));
 router.post('/:id/verify',wrap(async(req,res)=>{
  if(!gateway)throw new HttpError(503,'Payments unavailable.');
  const id=uuid.parse(req.params.id),userId:string=res.locals.user.id;
  const data=z.object({paymentId:z.string().regex(/^pay_[A-Za-z0-9]+$/),signature:z.string().regex(/^[a-f0-9]{64}$/i)}).strict().parse(req.body);
  const o=await db.order.findFirst({where:{id,userId}});if(!o?.providerOrderId||o.transactionMode!=='TEST'||o.paymentMethod!=='ONLINE')throw new HttpError(404,'Payment order not found.');
  if(!gateway.verifyCheckout(o.providerOrderId,data.paymentId,data.signature))throw new HttpError(400,'Invalid payment signature.');
  const p=await gateway.fetchPayment(data.paymentId);
  if(p.id!==data.paymentId||p.order_id!==o.providerOrderId||p.amount!==o.totalPaise||p.currency!=='INR')throw new HttpError(409,'Payment details mismatch.');
  const paid=await confirmPayment(p);res.json({status:paid?'PAID':'PENDING_PAYMENT'});
 }));
 return router;
}
function singleWebhookHeader(
 rawHeaders:string[],
 name:string
):string {
 const values:string[]=[];

 for(let i=0;i<rawHeaders.length;i+=2){
  if(rawHeaders[i].toLowerCase()===name){
   values.push(rawHeaders[i+1]);
  }
 }

 if(values.length!==1){
  throw new HttpError(400,'Missing or duplicate webhook header.');
 }

 return values[0];
}

export function webhookRoute(gateway?:Gateway){
 return wrap(async(req,res)=>{
  if(!gateway){
   throw new HttpError(503,'Payments unavailable.');
  }

  if(!req.is('application/json')){
   throw new HttpError(415,'Unsupported webhook content type.');
  }

  if(!Buffer.isBuffer(req.body)||!req.body.length){
   throw new HttpError(400,'Invalid webhook body.');
  }

  const sig=singleWebhookHeader(
   req.rawHeaders,'x-razorpay-signature'
  );

  const eventId=singleWebhookHeader(
   req.rawHeaders,'x-razorpay-event-id'
  );

  if(!/^[a-f0-9]{64}$/i.test(sig)){
   throw new HttpError(400,'Invalid webhook signature.');
  }

  if(!/^[A-Za-z0-9_-]{1,200}$/.test(eventId)){
   throw new HttpError(400,'Invalid event identifier.');
  }

  if(!gateway.verifyWebhook(req.body,sig)){
   throw new HttpError(400,'Invalid webhook signature.');
  }

  let parsed:unknown;

  try{
   const text=new TextDecoder(
    'utf-8',
    {fatal:true,ignoreBOM:true}
   ).decode(req.body);

   parsed=JSON.parse(text);
  }catch{
   throw new HttpError(400,'Invalid webhook JSON.');
  }

  const event=z.object({
   event:z.string().min(1).max(100),
   payload:z.record(z.string(),z.unknown())
  }).parse(parsed);

  if(event.event!=='payment.captured'){
   res.status(200).json({received:true});
   return;
  }

  const data=z.object({
   payment:z.object({
    entity:z.object({
     id:z.string().regex(/^pay_[A-Za-z0-9]+$/)
    })
   })
  }).parse(event.payload);

  const payment=await gateway.fetchPayment(
   data.payment.entity.id
  );

  if(
   payment.id!==data.payment.entity.id||
   payment.status!=='captured'
  ){
   throw new HttpError(409,'Payment not confirmed.');
  }

  await confirmPayment(payment,{id:eventId,bodySha256:createHash('sha256').update(req.body).digest('hex')});

  res.json({received:true});
 });
}
