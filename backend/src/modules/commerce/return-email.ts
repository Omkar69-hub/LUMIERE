const copy={
 RETURN_REQUESTED:['Return requested','Your return request has been received for manual review.'],
 RETURN_APPROVED:['Return approved','Your return has been approved. Collection or receipt will be recorded separately.'],
 RETURN_REJECTED:['Return rejected','Your return request was not approved. View your order for the review decision.'],
 RETURN_PICKUP_SCHEDULED:['Test pickup scheduled','A simulated return pickup has been scheduled. No courier will visit.'],
 RETURN_PICKED_UP:['Test pickup recorded','The simulated collection of your return has been recorded.'],
 RETURN_RECEIVED:['Return received','Receipt has been recorded. Inspection and refund are separate steps.'],
 RETURN_INSPECTED:['Return inspection complete','The returned stock inspection is complete. This does not confirm any refund.']
} as const;
export type ReturnEvent=keyof typeof copy;
export const isReturnEvent=(event:string):event is ReturnEvent=>Object.prototype.hasOwnProperty.call(copy,event);
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function renderReturnEmail(event:ReturnEvent,orderId:string,name:string,origin:string,pickup?:{date:string|null;carrier:string|null;reference:string|null}){
 const [subject,detail]=copy[event],ref=orderId.slice(0,8).toUpperCase(),base=new URL(origin);
 if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('Invalid order link origin');
 const link=base.origin+'/orders/'+encodeURIComponent(orderId);
 const pickupText=(event==='RETURN_PICKUP_SCHEDULED'||event==='RETURN_PICKED_UP')&&pickup?'Test pickup: '+[pickup.date,pickup.carrier,pickup.reference].filter(Boolean).join(' · '):'';
 const text=['LUMIÈRE — '+subject,'Hello '+name+',','Order #'+ref,detail,pickupText,'View return: '+link,'Development test only. No real pickup or refund.'].filter(Boolean).join('\n\n');
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><body style="margin:0;background:#f5f1ea;color:#171717;font:15px Arial,sans-serif"><div style="max-width:600px;margin:24px auto;background:#fff;border:1px solid #ded6c9"><div style="padding:28px;text-align:center;background:#f5f1ea;font:28px Georgia,serif;letter-spacing:5px">LUMIÈRE</div><div style="padding:28px;line-height:1.6"><p style="color:#786247">RETURN · ORDER #'+esc(ref)+' · TEST MODE</p><h1 style="font:30px Georgia,serif">'+esc(subject)+'</h1><p>Hello '+esc(name)+',</p><p>'+esc(detail)+'</p>'+(pickupText?'<p>'+esc(pickupText)+'</p>':'')+'<p><a style="display:inline-block;background:#171717;color:#fff;padding:14px;text-decoration:none" href="'+esc(link)+'">VIEW YOUR RETURN</a></p><p style="font-size:12px;color:#625e58">Sign in on the computer running the local website.</p></div><div style="padding:20px;background:#f5f1ea;text-align:center;color:#625e58">Development test only. No real pickup or refund.</div></div></body></html>';
 return {subject:'[TEST] LUMIÈRE — '+subject+' #'+ref,text,html};
}
