import {useEffect,useState,type FormEvent} from 'react';
import type {ReturnRequest} from '../orders/api';
import type {Action} from './shared';

const pickupCalendar=new Intl.DateTimeFormat('en-IN',{
 timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'
});
const pastDateError='Pickup date must not be in the past (IST).';

function todayInIst(now=new Date()){
 const parts=pickupCalendar.formatToParts(now);
 return ['year','month','day'].map(type=>parts.find(part=>part.type===type)?.value).join('-');
}

export function usePickupToday(enabled:boolean){
 const [today,setToday]=useState(()=>todayInIst());
 useEffect(()=>{
  if(!enabled)return;
  let timer:number;
  function refresh(){
   const now=new Date(),day=todayInIst(now);
   setToday(day);
   const midnight=Date.parse(day+'T00:00:00+05:30')+86400000;
   timer=window.setTimeout(refresh,midnight-now.getTime());
  }
  refresh();
  return ()=>window.clearTimeout(timer);
 },[enabled]);
 return today;
}

function collectionError(date:string|null,today:string){
 const instant=date&&/^\d{4}-\d{2}-\d{2}$/.test(date)?Date.parse(date+'T00:00:00Z'):NaN;
 if(!Number.isFinite(instant)||new Date(instant).toISOString().slice(0,10)!==date){
  return 'The scheduled pickup date is missing or invalid. Collection cannot be recorded.';
 }
 return date&&date>today?'Pickup can be recorded on or after '+date+' (IST).':'';
}

export function ReturnPickup({request,today,action}:{request:ReturnRequest;today:string;action:Action}){
 const [error,setError]=useState('');
 const {id,status,pickupStatus,pickupDate,pickupCarrier,pickupReference}=request;
 const path='/commerce/returns/'+id+'/pickup';
 const canSchedule=status==='APPROVED'&&pickupStatus==='NONE';
 const scheduled=status==='APPROVED'&&pickupStatus==='SCHEDULED';
 const blocked=scheduled?collectionError(pickupDate,today):'';

 function schedule(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const form=new FormData(e.currentTarget),date=String(form.get('date')??'');
  if(date<todayInIst()){
   setError(pastDateError);
   return;
  }
  setError('');
  void action.run(path,'POST',{action:'SCHEDULE',date,carrier:form.get('carrier'),reference:form.get('reference')});
 }

 function collect(){
  const message=collectionError(pickupDate,todayInIst());
  setError(message);
  if(!message&&confirm('Record simulated pickup collection?')){
   void action.run(path,'POST',{action:'COLLECT',confirm:true});
  }
 }

 return <div className="admin-subcard">
  <h3>Test return pickup</h3>
  <p className="hint">Simulation only. No courier is contacted.</p>
  {pickupStatus!=='NONE'&&<p>{[pickupStatus.replaceAll('_',' '),pickupDate,pickupCarrier,pickupReference].filter(Boolean).join(' \u00b7 ')}</p>}
  {canSchedule&&<form className="admin-form-grid" onSubmit={schedule}>
   <label>Pickup date (IST)<input name="date" type="date" min={today} required
    onChange={()=>setError('')}
    onInvalid={e=>{if(e.currentTarget.validity.rangeUnderflow)setError(pastDateError);}}/></label>
   <label>Test courier<input name="carrier" required maxLength={100}/></label>
   <label>Test pickup reference<input name="reference" required maxLength={100}/></label>
   <button disabled={action.busy}>Schedule test pickup</button>
  </form>}
  {scheduled&&<>
   {blocked&&<p className="hint">{blocked}</p>}
   <button type="button" disabled={action.busy||!!blocked} onClick={collect}>Mark test pickup collected</button>
  </>}
  {error&&<p className="error" role="alert">{error}</p>}
 </div>;
}
