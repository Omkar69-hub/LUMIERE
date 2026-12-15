import {paymentTestEnvironmentAllowed} from '../../config/payment-policy.js';
import { createHmac,timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../../middleware/http.js';
export type GatewayPayment={id:string;order_id:string;amount:number;currency:string;status:string};
export type GatewayRefund={id:string;payment_id:string;amount:number;currency:string;status:'pending'|'processed'|'failed';receipt:string|null};
export interface Gateway {
 createRefund?(paymentId:string,amount:number,receipt:string):Promise<GatewayRefund>;
 fetchRefund?(paymentId:string,refundId:string):Promise<GatewayRefund>;
 keyId:string;
 createOrder(amount:number,receipt:string):Promise<{id:string;amount:number;currency:string}>;
 fetchPayment(id:string):Promise<GatewayPayment>;
 verifyCheckout(orderId:string,paymentId:string,signature:string):boolean;
 verifyWebhook(raw:Buffer,signature:string):boolean;
}
export function signatureMatches(secret:string,data:string|Buffer,signature:string){
 if(!/^[a-f0-9]{64}$/i.test(signature))return false;
 return timingSafeEqual(createHmac('sha256',secret).update(data).digest(),Buffer.from(signature,'hex'));
}
const amountSchema=z.number().int().min(1).max(2000000000);
const orderAmountSchema=z.number().int().min(100).max(2000000000);
export function isSupportedOrderAmount(amount:number):boolean {return orderAmountSchema.safeParse(amount).success;}
const orderSchema=z.object({id:z.string().regex(/^order_[A-Za-z0-9]+$/),amount:orderAmountSchema,currency:z.literal('INR')});
const refundSchema=z.object({id:z.string().regex(/^rfnd_[A-Za-z0-9]+$/),payment_id:z.string(),amount:amountSchema,currency:z.literal('INR'),status:z.enum(['pending','processed','failed']),receipt:z.string().nullable()});
const paymentSchema=z.object({id:z.string().regex(/^pay_[A-Za-z0-9]+$/),order_id:z.string(),amount:amountSchema,currency:z.literal('INR'),status:z.string()});
function validatedProviderResponse<T>(
 schema:z.ZodType<T>,
 data:unknown
):T {
 const result=schema.safeParse(data);

 if(!result.success){
  throw new HttpError(
   502,
   'Payment provider returned invalid data. Check order status before retrying.'
  );
 }

 return result.data;
}

export function configuredGateway(env:NodeJS.ProcessEnv=process.env):Gateway|undefined{
 const {RAZORPAY_KEY_ID:keyId,RAZORPAY_KEY_SECRET:secret,RAZORPAY_WEBHOOK_SECRET:webhook}=env;
 if(!keyId&&!secret&&!webhook)return;

 if(!paymentTestEnvironmentAllowed(env)){
  throw new Error('Test payment configuration requires development or test environment.');
 }

 if(!keyId||!/^rzp_test_[A-Za-z0-9]+$/.test(keyId)||!secret?.trim()||!webhook?.trim()){
  throw new Error('Only complete Razorpay test-mode configuration is supported.');
 }
 function assertRequestAmount(schema:z.ZodType<number>,amount:number){
  if(!schema.safeParse(amount).success){
   throw new HttpError(409,'Payment amount outside supported range.');
  }
 }

 async function call(path:string,body?:unknown){
  let response:Response;

  try{
   response=await fetch('https://api.razorpay.com/v1'+path,{
    method:body?'POST':'GET',
    headers:{
     Authorization:'Basic '+Buffer.from(keyId+':'+secret).toString('base64'),
     'Content-Type':'application/json'
    },
    body:body?JSON.stringify(body):undefined,
    redirect:'error',
    signal:AbortSignal.timeout(12000)
   });
  }catch{
   throw new HttpError(
    502,
    'Payment provider unavailable. Check order status before retrying.'
   );
  }

  if(!response.ok){
   throw new HttpError(
    502,
    'Payment provider unavailable. Check order status before retrying.'
   );
  }

  try{
   return await response.json();
  }catch{
   throw new HttpError(
    502,
    'Payment provider returned invalid data. Check order status before retrying.'
   );
  }
 }

 return {
  keyId,

  createOrder:async(amount,receipt)=>{
   assertRequestAmount(orderAmountSchema,amount);

   return validatedProviderResponse(
    orderSchema,
    await call('/orders',{
     amount,
     currency:'INR',
     receipt,
     partial_payment:false
    })
   );
  },

  createRefund:async(id,amount,receipt)=>{
   assertRequestAmount(amountSchema,amount);

   return validatedProviderResponse(
    refundSchema,
    await call('/payments/'+encodeURIComponent(id)+'/refund',{
     amount,
     receipt,
     speed:'normal'
    })
   );
  },

  fetchRefund:async(id,refund)=>validatedProviderResponse(
   refundSchema,
   await call('/payments/'+encodeURIComponent(id)+'/refunds/'+encodeURIComponent(refund))
  ),

  fetchPayment:async id=>validatedProviderResponse(
   paymentSchema,
   await call('/payments/'+encodeURIComponent(id))
  ),

  verifyCheckout:(o,p,s)=>signatureMatches(secret,o+'|'+p,s),
  verifyWebhook:(raw,s)=>signatureMatches(webhook,raw,s)
 };
}
