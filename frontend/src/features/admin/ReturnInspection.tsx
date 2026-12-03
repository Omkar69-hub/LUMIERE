import {useQuery} from '@tanstack/react-query';
import type {FormEvent} from 'react';
import {api} from '../../services/api';
import {Feedback,QueryState,useAction} from './shared';

type InspectionRecord={
 id:string; sellableQuantity:number; damagedQuantity:number;
 reason:string|null; inspector:string|null; createdAt:string|null;
};
type InspectionItem={
 id:string; name:string; sku:string; size:string; color:string; quantity:number;
 inspected:number; sellableQuantity:number; damagedQuantity:number; records:InspectionRecord[];
};
const inspectionTime=new Intl.DateTimeFormat('en-IN',{
 dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Kolkata'
});

export function ReturnInspectionItem({item,onRecord,busy}:{item:InspectionItem;onRecord:(e:FormEvent<HTMLFormElement>)=>void;busy:boolean}){
 const remaining=item.quantity-item.inspected;
 return <div className="admin-line">
  <strong>{item.name} &middot; {item.size} / {item.color}</strong>
  <p>SKU {item.sku} &middot; Inspected {item.inspected} of {item.quantity} ordered units</p>
  {item.records.length>0&&<>
   <p>Sellable {item.sellableQuantity} &middot; Damaged {item.damagedQuantity}</p>
   <h4>Saved inspection records</h4>
   {item.records.map(record=>{
    const date=record.createdAt?new Date(record.createdAt):null;
    return <dl className="admin-subcard admin-stat-list" key={record.id}>
     <div><dt>Inspected quantity</dt><dd>{record.sellableQuantity+record.damagedQuantity}</dd></div>
     <div><dt>Sellable</dt><dd>{record.sellableQuantity}</dd></div>
     <div><dt>Damaged</dt><dd>{record.damagedQuantity}</dd></div>
     <div><dt>Inspection reason</dt><dd>{record.reason?.trim()||'Not recorded'}</dd></div>
     <div><dt>Inspector</dt><dd>{record.inspector?.trim()||'Not recorded'}</dd></div>
     <div><dt>Timestamp</dt><dd>{date&&record.createdAt&&Number.isFinite(date.getTime())?
      <time dateTime={record.createdAt}>{inspectionTime.format(date)} IST</time>:'Not recorded'}</dd></div>
    </dl>;
   })}
  </>}
  {remaining>0&&<form key={item.inspected} className="admin-form-grid" onSubmit={onRecord}>
   <label>Condition<select name="condition">
    <option value="SELLABLE">Sellable after inspection</option>
    <option value="DAMAGED">Damaged / quarantine</option>
   </select></label>
   <label>Received quantity<input name="quantity" type="number" min="1" max={remaining} required/></label>
   <label>Inspection reason<input name="reason" required minLength={3} maxLength={500}/></label>
   <button disabled={busy}>Record inspection</button>
  </form>}
 </div>;
}

export function ReturnInspection({uid,id}:{uid:string;id:string}){
 const action=useAction();
 const q=useQuery({
  queryKey:['admin',uid,'return-inspection',id],
  queryFn:()=>api<{items:InspectionItem[]}>('/admin/commerce/returns/'+id+'/inspection')
 });
 function recordInspection(e:FormEvent<HTMLFormElement>,orderItemId:string){
  e.preventDefault();
  const form=new FormData(e.currentTarget);
  void action.run('/commerce/returns/'+id+'/inspection','POST',{
   orderItemId,condition:form.get('condition'),quantity:Number(form.get('quantity')),reason:form.get('reason')
  });
 }
 return <div className="admin-subcard">
  <h3>Returned stock inspection</h3>
  <p className="hint">Inspect only physically received items. Sellable units return to available stock; damaged units remain unavailable. Inspection does not issue a refund.</p>
  <Feedback action={action}/>
  <QueryState pending={q.isPending} error={q.error}>
   {q.data?.items.map(item=><ReturnInspectionItem key={item.id} item={item} busy={action.busy} onRecord={e=>recordInspection(e,item.id)}/>)}
  </QueryState>
 </div>;
}
