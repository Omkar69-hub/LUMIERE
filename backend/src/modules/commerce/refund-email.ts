import {renderReturnUpdateEmail} from './return-email.js';

const copy={
 REFUND_COD_APPROVED:{
  channel:'COD_MANUAL',status:'Simulated COD refund approved',
  detail:'Your refund has been approved in the COD simulation. A simulated settlement is a separate step.',
  next:'No action is needed. Check your order for the latest status.'
 },
 REFUND_COD_SIMULATED_SETTLED:{
  channel:'COD_MANUAL',status:'Simulated COD settlement recorded',
  detail:'A settlement was recorded in the COD simulation. No money was transferred.',
  next:'No action is needed. You can view the milestone in your return journey.'
 },
 REFUND_PENDING:{
  channel:'RAZORPAY',status:'Online test refund pending',
  detail:'The test payment gateway reported that the refund request was pending.',
  next:'No action is needed. Check your order for the latest status.'
 },
 REFUND_PROCESSED:{
  channel:'RAZORPAY',status:'Online test refund processed',
  detail:'The test payment gateway marked the refund as processed. No real money was transferred.',
  next:'No action is needed. You can view the result in your return journey.'
 },
 REFUND_FAILED:{
  channel:'RAZORPAY',status:'Online test refund unsuccessful',
  detail:'The test payment gateway did not complete the refund.',
  next:'Check your order for updates or contact LUMIÈRE Customer Care if you need help.'
 },
 REFUND_REVIEW:{
  channel:'RAZORPAY',status:'Online test refund status being checked',
  detail:'We are checking the outcome of your online test refund.',
  next:'No action is needed. Check your order for updates, or contact LUMIÈRE Customer Care if you have questions.'
 }
} as const;
export type RefundNoticeEvent=keyof typeof copy;
export const refundNoticeEvents=Object.keys(copy) as RefundNoticeEvent[];
export const isRefundNoticeEvent=(event:string):event is RefundNoticeEvent=>Object.prototype.hasOwnProperty.call(copy,event);
export const refundNoticeChannel=(event:RefundNoticeEvent)=>copy[event].channel;

export function renderRefundEmail(event:RefundNoticeEvent,orderId:string,name:string,origin:string,amountPaise:number){
 const {channel,status,detail,next}=copy[event];
 const amount=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amountPaise/100);
 const kind=channel==='COD_MANUAL'?'SIMULATED COD':'TEST PAYMENT GATEWAY';
 return renderReturnUpdateEmail({
  section:'REFUND',subtitle:kind,subject:status,orderId,name,origin,
  paragraphs:['Refund status: '+status,'Refund amount: '+amount,detail,next],
  footer:'Development test only. No real money is transferred.'
 });
}
