import {useState,type FormEvent} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {formatPrice} from '../catalog/api';
import {api} from '../../services/api';
import {refundEventLabels,refundStatusLabel,type Order,type ReturnRequest,type RefundSummary} from './api';

const reasons:Record<string,string>={FIT:'Fit / size',QUALITY:'Quality / damage',WRONG_ITEM:'Wrong item',CHANGED_MIND:'Changed mind',OTHER:'Other / unspecified'};
const returnStatuses={REQUESTED:'Requested',APPROVED:'Approved',REJECTED:'Rejected',RECEIVED:'Received'};
const milestones:Record<string,string>={
 RETURN_APPROVED:'Return approved',RETURN_REJECTED:'Return rejected',RETURN_PICKUP_SCHEDULED:'Test pickup scheduled',
 RETURN_PICKED_UP:'Test pickup collected',RETURN_RECEIVED:'Return received',RETURN_INSPECTED:'Inspection complete',...refundEventLabels
};
const timestamp=(value:string)=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST';
type ReturnDetails={
 request:ReturnRequest|null;refund:RefundSummary|null;history:{id:string;action:string;createdAt:string}[];
 inspection:{inspected:number;ordered:number};
};

export function ReturnJourney({request,refund,history,inspection}:Omit<ReturnDetails,'request'>&{request:ReturnRequest}){
 return <>
  <p><strong>Current return status</strong> {returnStatuses[request.status]}</p>
  <p>Reason category: {reasons[request.reasonCategory]??'Other'}</p>
  <h3>Your return journey</h3>
  <ol>
   <li>Requested &middot; {timestamp(request.createdAt)}</li>
   {history.map(event=><li key={event.id}>{milestones[event.action]??'Return updated'} &middot; {timestamp(event.createdAt)}</li>)}
  </ol>
  {request.pickupStatus!=='NONE'&&<p>Simulated pickup: {request.pickupDate} &middot; {request.pickupCarrier} &middot; {request.pickupReference}. No actual courier.</p>}
  {request.status==='RECEIVED'&&<p>Inspection: {inspection.inspected} of {inspection.ordered} ordered units recorded.</p>}
  <p>{request.reason}</p>
  {request.reviewNote&&<p><strong>Recorded review note</strong> {request.reviewNote}</p>}
  {refund?<p>{refundStatusLabel(refund.status)} &middot; {formatPrice(refund.amountPaise)}</p>:<p className="hint">No test refund recorded.</p>}
 </>;
}

export function ReturnPanel({order,uid}:{order:Order;uid:string}){
 const q=useQueryClient(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const result=useQuery({queryKey:['return',uid,order.id],queryFn:()=>api<ReturnDetails>('/returns/'+order.id)});
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy)return;
  setBusy(true);setError('');
  const form=new FormData(e.currentTarget);
  try{
   await api('/returns/'+order.id,'POST',{reason:form.get('reason'),reasonCategory:form.get('reasonCategory')});
   await q.invalidateQueries({queryKey:['return',uid,order.id]});
  }catch(e){setError(e instanceof Error?e.message:'Request failed.');}
  finally{setBusy(false);}
 }
 if(order.status!=='PAID'||order.fulfillment!=='DELIVERED')return null;
 const details=result.data;
 return <section className="shopping-summary">
  <h2>Return request</h2>
  <p className="hint">Development workflow: requests are reviewed manually. A return approval does not guarantee refund eligibility.</p>
  {result.isPending?<p role="status">Checking return request&hellip;</p>:result.isError?<p role="alert">Unable to load return details.</p>
   :details?.request?<ReturnJourney {...details} request={details.request}/>:<form onSubmit={submit}>
    <label>Reason category<select name="reasonCategory">
     <option value="FIT">Fit / size</option><option value="QUALITY">Quality / damage</option><option value="WRONG_ITEM">Wrong item</option>
     <option value="CHANGED_MIND">Changed mind</option><option value="OTHER">Other</option>
    </select></label>
    <label>Reason<textarea name="reason" required minLength={5} maxLength={500}/></label>
    <button className="primary" disabled={busy}>Request return</button>
    {error&&<p className="error" role="alert">{error}</p>}
   </form>}
 </section>;
}
