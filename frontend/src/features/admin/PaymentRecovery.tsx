import {useEffect,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {api} from '../../services/api';

type Empty={outcome:'NOT_FOUND';checkId:string;recheckAfterMs:number};
type Result=Empty|{outcome:'READY'|'VERIFY_PAYMENT'|'CANCELLED'};

export function PaymentRecovery({id}:{id:string}){
 const cache=useQueryClient();
 const [empty,setEmpty]=useState<Empty>();
 const [canRecheck,setCanRecheck]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [receipt,setReceipt]=useState('');
 const [checked,setChecked]=useState(false);

 useEffect(()=>{
  if(!empty)return;
  const timer=window.setTimeout(()=>setCanRecheck(true),empty.recheckAfterMs);
  return ()=>window.clearTimeout(timer);
 },[empty]);

 async function check(cancel:boolean){
  if(busy||cancel&&(!empty||!canRecheck||!checked||receipt!==id))return;
  const body=cancel?{
   action:'CANCEL_IF_ABSENT',checkId:empty?.checkId,confirmedReceipt:receipt,dashboardChecked:checked
  }:{action:'CHECK'};
  setBusy(true);
  setError('');
  setEmpty(undefined);
  setCanRecheck(false);
  setChecked(false);
  setReceipt('');
  try{
   const result=await api<Result>('/admin/orders/'+id+'/recover-payment','POST',body);
   if(result.outcome==='NOT_FOUND')setEmpty(result);
  }catch(e){
   setError(e instanceof Error?e.message:'Lookup failed. Refresh before continuing.');
  }finally{
   await cache.invalidateQueries({
    predicate:q=>q.queryKey[0]==='admin'&&q.queryKey[2]!=='access'
   });
   setBusy(false);
  }
 }

 return <section className="admin-subcard" aria-label="Test payment recovery">
  <h3>Check test payment setup</h3>
  <p>Stock remains reserved. Check the original Razorpay test receipt before asking the customer to pay again.</p>
  <p className="hint">Receipt <code style={{overflowWrap:'anywhere'}}>{id}</code></p>
  <button type="button" disabled={busy} onClick={()=>void check(false)}>
   {busy?'Checking receipt…':'Check Razorpay test receipt'}
  </button>
  {error&&<p role="alert" className="error">{error}</p>}
  {empty&&<>
   <p role="status">No matching order found. Check the correct Razorpay test account independently. If unsure, keep stock reserved.</p>
   <p className="hint">Recheck between 2 and 30 minutes after this lookup. Checking the receipt again restarts the wait.</p>
   <form onSubmit={e=>{
    e.preventDefault();
    if(confirm('Cancel and release stock if the receipt is still absent? An exact match will be linked instead and stock will stay reserved.'))void check(true);
   }}>
    <label><input type="checkbox" checked={checked} required onChange={e=>setChecked(e.target.checked)}/>
     I confirmed in the test dashboard that no order or payment exists for this receipt.
    </label>
    <label>Enter the complete receipt to confirm
     <input required autoComplete="off" value={receipt} onChange={e=>setReceipt(e.target.value)}/>
    </label>
    <button type="submit" disabled={busy||!canRecheck||!checked||receipt!==id}>Recheck and cancel if still absent</button>
   </form>
  </>}
 </section>;
}
