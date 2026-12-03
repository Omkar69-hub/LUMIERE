import {useRef,type FormEvent} from 'react';
import {useQuery} from '@tanstack/react-query';
import {api} from '../../services/api';
import {formatPrice} from '../catalog/api';
import {refundStatusLabel,type RefundSummary} from '../orders/api';
import {Feedback,QueryState,useAction} from './shared';

const methods={CASH:'Cash',UPI:'UPI',BANK_TRANSFER:'Bank transfer'} as const;
type CodRefund=RefundSummary&{
 id:string;
 reason:string;method:keyof typeof methods|null;payoutReference:string|null;
 approvedAt:string;approvedBy:{name:string};settledAt:string|null;settledBy:{name:string}|null;
};
type CodRefundView={
 canApprove:boolean;canSettle:boolean;reasons:string[];refund:CodRefund|null;
 breakdown:{subtotalPaise:number;shippingPaise:number;discountPaise:number;collectedPaise:number;refundPaise:number|null};
};
const refundTime=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const timestamp=(value:string)=>refundTime.format(new Date(value))+' IST';

export function CodRefundPanel({orderId,uid}:{orderId:string;uid:string}){
 const action=useAction(),path='/refunds/cod/'+orderId;
 const attempt=useRef<{fingerprint:string;key:string}|null>(null);
 const query=useQuery({
  queryKey:['admin',uid,'cod-refund',orderId],
  queryFn:()=>api<CodRefundView>('/admin'+path)
 });

 function submit(operation:'approve'|'settle',body:Record<string,FormDataEntryValue|number|boolean|null>){
  const fingerprint=JSON.stringify([operation,body]);
  if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
  void action.run(path+'/'+operation,'POST',{...body,idempotencyKey:attempt.current.key});
 }

 function approve(e:FormEvent<HTMLFormElement>,expectedAmountPaise:number){
  e.preventDefault();
  const form=new FormData(e.currentTarget);
  submit('approve',{expectedAmountPaise,manufacturingDefectConfirmed:form.has('confirmed'),reason:form.get('reason')});
 }

 function settle(e:FormEvent<HTMLFormElement>,approval:CodRefund){
  e.preventDefault();
  const {id:refundId,amountPaise:expectedAmountPaise}=approval;
  if(!confirm('Record a simulated COD settlement of '+formatPrice(expectedAmountPaise)+'? No money will move.'))return;
  const form=new FormData(e.currentTarget);
  submit('settle',{refundId,expectedAmountPaise,confirmSimulation:form.has('confirmed'),method:form.get('method')});
 }

 const view=query.data,refund=view?.refund,amount=refund?.amountPaise??view?.breakdown.refundPaise;
 return <section className="admin-subcard" aria-label="Simulated COD refund">
  <h3>Simulated COD refund</h3>
  <p className="hint">Development only. Approval and settlement are recorded for testing. No money moves.</p>
  <Feedback action={action}/>
  <QueryState pending={query.isPending} error={query.error}>
   {view&&<>
    <p><strong>{refund?refundStatusLabel(refund.status):view.canApprove?'Ready for defect review':'Refund unavailable'}</strong></p>
    {view.reasons.length>0&&<ul>{view.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>}
    <dl className="admin-stat-list">
     <div><dt>Merchandise subtotal</dt><dd>{formatPrice(view.breakdown.subtotalPaise)}</dd></div>
     <div><dt>Original shipping</dt><dd>{formatPrice(view.breakdown.shippingPaise)}</dd></div>
     <div><dt>Order discount</dt><dd>{formatPrice(view.breakdown.discountPaise)}</dd></div>
     <div><dt>Recorded collection</dt><dd>{formatPrice(view.breakdown.collectedPaise)}</dd></div>
     {(view.canApprove||refund)&&amount!=null&&<div><dt>Full refund amount</dt><dd>{formatPrice(amount)}</dd></div>}
    </dl>
    {view.canApprove&&amount!=null&&<form className="admin-form-grid" onSubmit={e=>approve(e,amount)}>
     <label>Manufacturing defect reason<textarea name="reason" required minLength={10} maxLength={500}/></label>
     <label className="check"><input type="checkbox" name="confirmed" required/> I confirmed a manufacturing defect for this full-order return.</label>
     <button disabled={action.busy}>Approve simulated refund</button>
    </form>}
    {refund&&<>
     <p><strong>Reason</strong> {refund.reason}</p>
     <p><strong>Approved by</strong> {refund.approvedBy.name} &middot; {timestamp(refund.approvedAt)}</p>
     {refund.settledAt&&refund.settledBy&&refund.method&&<>
      <p><strong>Simulated method</strong> {methods[refund.method]}</p>
      <p><strong>Simulation reference</strong> {refund.payoutReference}</p>
      <p><strong>Recorded by</strong> {refund.settledBy.name} &middot; {timestamp(refund.settledAt)}</p>
     </>}
     {view.canSettle&&<form className="admin-form-grid" onSubmit={e=>settle(e,refund)}>
      <label>Simulated refund method<select name="method" defaultValue="" required>
       <option value="" disabled>Select method</option>
       {Object.entries(methods).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="check"><input type="checkbox" name="confirmed" required/> Record a test settlement without transferring money.</label>
      <button disabled={action.busy}>Record simulated settlement</button>
     </form>}
    </>}
   </>}
  </QueryState>
 </section>;
}
