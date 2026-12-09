import {notificationTestEnvironmentAllowed} from '../../config/notification-policy.js';
import {configuredEmailSender,assertAcceptedRecipient} from '../../config/smtp.js';
import {renderOrderEmail} from './email-template.js';
import {isReturnEvent,renderReturnEmail,type ReturnEvent} from '../commerce/return-email.js';
import {isRefundNoticeEvent,refundNoticeChannel,renderRefundEmail,type RefundNoticeEvent} from '../commerce/refund-email.js';
import {email as emailAddress} from '../auth/validation.js';
import {db} from '../../config/database.js';
import type {Prisma,OrderNotification} from '../../generated/prisma/client.js';
type Event='CONFIRMED'|'PACKING'|'SHIPPED'|'OUT_FOR_DELIVERY'|'DELIVERED'|'CANCELLED';
export const whatsappTestAvailable=()=>notificationTestEnvironmentAllowed()&&process.env.ORDER_WHATSAPP_TEST_ENABLED==='true'&&!!process.env.WHATSAPP_TEST_RECIPIENT;
export async function queueOrderNotice(tx:Prisma.TransactionClient,orderId:string,event:Event){
 const o=await tx.order.findUniqueOrThrow({where:{id:orderId,transactionMode:'TEST'},select:{whatsappNumber:true}});
 await tx.orderNotification.createMany({data:[{orderId,event,channel:'EMAIL',deliveryMode:'TEST'},...(o.whatsappNumber?[{orderId,event,channel:'WHATSAPP' as const,deliveryMode:'TEST' as const}]:[])],skipDuplicates:true});
}
async function queueEmailNotice(tx:Prisma.TransactionClient,orderId:string,event:ReturnEvent|RefundNoticeEvent){
 await tx.order.findUniqueOrThrow({where:{id:orderId,transactionMode:'TEST'},select:{id:true}});
 await tx.orderNotification.createMany({data:[{orderId,event,channel:'EMAIL',deliveryMode:'TEST'}],skipDuplicates:true});
}
export const queueReturnNotice=(tx:Prisma.TransactionClient,orderId:string,event:ReturnEvent)=>queueEmailNotice(tx,orderId,event);
export const queueRefundNotice=(tx:Prisma.TransactionClient,orderId:string,event:RefundNoticeEvent)=>queueEmailNotice(tx,orderId,event);
const currency=(n:number)=>'INR '+(n/100).toFixed(2);
type TestEmailDelivery={
 testRecipient:string;
 send:(to:string,email:ReturnType<typeof renderRefundEmail>)=>Promise<readonly string[]>;
};
type QueueItem=Pick<OrderNotification,'orderId'|'event'|'channel'|'deliveryMode'>;
type DeliveryOptions={email?:TestEmailDelivery;whatsapp?:boolean};
const ownerFields={email:true,name:true,emailVerifiedAt:true} as const;

function verifiedTestAddress(owner:{email:string;emailVerifiedAt:Date|null},delivery:TestEmailDelivery){
 const to=emailAddress.safeParse(owner.email);
 const allowed=emailAddress.safeParse(delivery.testRecipient);
 return owner.emailVerifiedAt&&to.success&&allowed.success&&to.data===allowed.data?to.data:null;
}

async function sendTestEmail(delivery:TestEmailDelivery,to:string,email:ReturnType<typeof renderRefundEmail>){
 const accepted=await delivery.send(to,email);
 assertAcceptedRecipient(to,accepted);
 return 'ACCEPTED' as const;
}

async function deliverNotification(origin:string,row:QueueItem,{email}:DeliveryOptions):Promise<'ACCEPTED'|'SKIPPED'>{
 if(row.deliveryMode!=='TEST')return 'SKIPPED';
 if(isRefundNoticeEvent(row.event)){
  if(row.channel!=='EMAIL'||!email)return 'SKIPPED';
  const order=await db.order.findUniqueOrThrow({where:{id:row.orderId},select:{
   id:true,transactionMode:true,user:{select:ownerFields},paymentMethod:true,refund:{select:{channel:true,amountPaise:true}}
  }});
  const to=verifiedTestAddress(order.user,email);
  const channel=refundNoticeChannel(row.event);
  const method=channel==='COD_MANUAL'?'COD':'ONLINE';
  if(order.transactionMode!=='TEST'||!to||!order.refund||order.refund.channel!==channel||order.paymentMethod!==method)return 'SKIPPED';
  return sendTestEmail(email,to,renderRefundEmail(row.event,order.id,order.user.name,origin,order.refund.amountPaise));
 }

 const order=await db.order.findUniqueOrThrow({where:{id:row.orderId},include:{
  user:{select:ownerFields},items:{include:{variant:{include:{product:{include:{images:{orderBy:{position:'asc'},take:1}}}}}}}
 }});
 if(order.transactionMode!=='TEST')return 'SKIPPED';
 if(row.channel==='EMAIL'){
  if(!email)return 'SKIPPED';
  const to=verifiedTestAddress(order.user,email);
  if(!to)return 'SKIPPED';
  if(isReturnEvent(row.event)){
   const ret=await db.returnRequest.findUnique({where:{orderId:order.id}});
   if(!ret)return 'SKIPPED';
   return sendTestEmail(email,to,renderReturnEmail(row.event,order.id,order.user.name,origin,{
    date:ret.pickupDate,carrier:ret.pickupCarrier,reference:ret.pickupReference
   }));
  }
  return sendTestEmail(email,to,renderOrderEmail({
   event:row.event,orderId:order.id,customerName:order.user.name,paymentMethod:order.paymentMethod,
   subtotalPaise:order.subtotalPaise,shippingPaise:order.shippingPaise,discountPaise:order.discountPaise,totalPaise:order.totalPaise,
   carrier:order.carrier,trackingNumber:order.trackingNumber,origin,cloudName:process.env.CLOUDINARY_CLOUD_NAME,
   items:order.items.map(i=>({name:i.name,size:i.size,color:i.color,quantity:i.quantity,unitPricePaise:i.unitPricePaise,imageUrl:i.variant.product.images[0]?.url}))
  }));
 }
 if(isReturnEvent(row.event)||!order.whatsappNumber||order.whatsappNumber!==process.env.WHATSAPP_TEST_RECIPIENT)return 'SKIPPED';
 const ref=order.id.slice(0,8);
 const tracking=order.trackingNumber?'Courier: '+order.carrier+'; tracking number: '+order.trackingNumber:'Tracking details not yet available';
 const detail=row.event==='CONFIRMED'?currency(order.totalPaise)+'; '+(order.paymentMethod==='COD'?'Cash on Delivery':'Online test payment confirmed'):row.event==='SHIPPED'||row.event==='OUT_FOR_DELIVERY'?tracking:row.event==='DELIVERED'?'Thank you for shopping with LUMIÈRE.':row.event==='PACKING'?'Your items are being prepared.':'Your order was cancelled.';
 const template=process.env['WHATSAPP_TEMPLATE_'+row.event];
 if(!template||!/^[a-z0-9_]+$/.test(template))throw Error('Template not configured');
 const result=await fetch('https://graph.facebook.com/'+process.env.WHATSAPP_API_VERSION+'/'+process.env.WHATSAPP_PHONE_NUMBER_ID+'/messages',{
  method:'POST',headers:{Authorization:'Bearer '+process.env.WHATSAPP_TOKEN,'Content-Type':'application/json'},
  body:JSON.stringify({messaging_product:'whatsapp',to:order.whatsappNumber.slice(1),type:'template',template:{
   name:template,language:{code:process.env.WHATSAPP_TEMPLATE_LANGUAGE||'en'},components:[{type:'body',parameters:[
    {type:'text',text:ref},{type:'text',text:detail.replace(/\s+/g,' ').slice(0,500)}
   ]}]
  }}),signal:AbortSignal.timeout(20000)
 });
 if(!result.ok)throw Error('Provider rejected message');
 const response=await result.json() as {messages?:{id?:string}[]};
 if(!response.messages?.[0]?.id)throw Error('Provider acceptance not confirmed');
 return 'ACCEPTED';
}

export async function processOrderNotificationBatch(origin:string,options:DeliveryOptions){
 if(!notificationTestEnvironmentAllowed())return;
 const channels:QueueItem['channel'][]=[];
 if(options.email)channels.push('EMAIL');
 if(options.whatsapp)channels.push('WHATSAPP');
 if(!channels.length)return;

 // An interrupted send may already have been accepted. Route it to review without resending.
 await db.orderNotification.updateMany({
  where:{deliveryMode:'TEST',status:'SENDING',updatedAt:{lt:new Date(Date.now()-300000)},channel:{in:channels}},data:{status:'REVIEW'}
 });
 const rows=await db.orderNotification.findMany({where:{deliveryMode:'TEST',status:'PENDING',channel:{in:channels}},orderBy:[{createdAt:'asc'},{id:'asc'}],take:20});
 for(const row of rows){
  const where={id:row.id,deliveryMode:'TEST' as const,status:'SENDING' as const};
  const claim=await db.orderNotification.updateMany({where:{id:row.id,deliveryMode:'TEST',status:'PENDING'},data:{status:'SENDING'}});
  if(!claim.count)continue;
  let status:'ACCEPTED'|'SKIPPED'|'REVIEW';
  try{status=await deliverNotification(origin,row,options);}
  catch{status='REVIEW';}
  await db.orderNotification.updateMany({where,data:{status}});
 }
}

export function startOrderNotificationWorker(origin:string){
 if(!notificationTestEnvironmentAllowed())return;
 const {ORDER_EMAIL_TEST_RECIPIENT:testRecipient}=process.env;
 const options:DeliveryOptions={whatsapp:whatsappTestAvailable()&&!!process.env.WHATSAPP_TOKEN&&/^\d+$/.test(process.env.WHATSAPP_PHONE_NUMBER_ID||'')&&/^v\d+\.\d+$/.test(process.env.WHATSAPP_API_VERSION||'')};
 if(process.env.ORDER_EMAIL_TEST_ENABLED==='true'&&testRecipient){
  const send=configuredEmailSender();
  if(send)options.email={testRecipient,send};
 }
 if(!options.email&&!options.whatsapp)return;

 let busy=false;
 async function tick(){
  if(busy)return;
  busy=true;
  try{await processOrderNotificationBatch(origin,options);}
  catch{console.error('Order notification queue requires review.');}
  finally{busy=false;}
 }
 const timer=setInterval(()=>void tick(),5000);
 timer.unref();
 void tick();
}
