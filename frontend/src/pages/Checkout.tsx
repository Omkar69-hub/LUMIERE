import {useState,useRef} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Link,useNavigate} from 'react-router-dom';
import {api,ApiError,type User} from '../services/api';
import {getCart} from '../features/shopping/api';
import {getAddresses,getConfig,deliveryRange,type Order,type Quote,type PaymentMethod} from '../features/orders/api';
import {formatPrice} from '../features/catalog/api';
import {StoreHeader} from '../components/StoreHeader';
export function Checkout(){
 const client=useQueryClient(),navigate=useNavigate(),requestKey=useRef(crypto.randomUUID());
 const [addressId,setAddress]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[coupon,setCoupon]=useState(''),[appliedCoupon,setAppliedCoupon]=useState('');
 const session=useQuery({queryKey:['session'],queryFn:()=>api<{user:User}>('/users/me'),retry:false}),id=session.data?.user.id;
 const cart=useQuery({queryKey:['cart',id],queryFn:getCart,enabled:!!id}),addresses=useQuery({queryKey:['addresses',id],queryFn:getAddresses,enabled:!!id}),config=useQuery({queryKey:['orderConfig',id],queryFn:getConfig,enabled:!!id});
 const [selectedMethod,setSelectedMethod]=useState<PaymentMethod|null>(null);
 const paymentMethod=selectedMethod??(config.data?.codEnabled&&!config.data?.paymentEnabled?'COD':'ONLINE');
 const methodEnabled=paymentMethod==='COD'?config.data?.codEnabled:config.data?.paymentEnabled;
 const [waConsent,setWaConsent]=useState(false),[waNumber,setWaNumber]=useState('');
 const currentSubtotal=cart.data?.subtotalPaise??0;
 const cartFingerprint=cart.data?.items.map(i=>[i.variantId,i.quantity,i.pricePaise])??[];
 const pricing=useQuery({queryKey:['checkoutQuote',id,addressId,appliedCoupon,cartFingerprint],queryFn:()=>api<Quote>('/orders/quote','POST',{addressId,...(appliedCoupon?{coupon:appliedCoupon}:{})}),enabled:!!id&&!!addressId&&!!cart.data?.items.length&&cart.data.allAvailable,refetchOnMount:'always'});
 const activeQuote=pricing.data?.subtotalPaise===currentSubtotal&&pricing.data.addressId===addressId?pricing.data:null;
 const total=activeQuote?.totalPaise;
 const allowed=!!session.data?.user.emailVerifiedAt&&!!methodEnabled&&!!cart.data?.items.length&&cart.data.allAvailable&&!!addressId&&(!waConsent||/^\+[1-9][0-9]{9,14}$/.test(waNumber))&&!busy&&!!activeQuote&&!pricing.isFetching&&!pricing.isError&&total!==undefined;
 const checkoutInFlight=useRef(false);
 async function create(){
  if(!allowed||total===undefined||checkoutInFlight.current)return;
  checkoutInFlight.current=true;
  setBusy(true);
  setError('');
  try{
   const order=await api<Order>('/orders','POST',{
    addressId,requestKey:requestKey.current,expectedTotalPaise:total,paymentMethod,
    ...(waConsent?{whatsappNumber:waNumber}:{}),
    ...(activeQuote?.couponCode?{coupon:activeQuote.couponCode}:{})
   });
   await client.invalidateQueries({queryKey:['cart',id]});
   navigate('/orders/'+order.id);
  }catch(e){
   setError(e instanceof Error?e.message:'Checkout failed.');
   await Promise.all([
    client.invalidateQueries({queryKey:['cart',id]}),
    client.invalidateQueries({queryKey:['checkoutQuote',id]})
   ]);
  }finally{
   checkoutInFlight.current=false;
   setBusy(false);
  }
 }
 return <main className="store"><StoreHeader/><div className="collection-intro"><p className="eyebrow">SECURE CHECKOUT · TEST MODE</p><h1>Complete your selection.</h1><ol className="checkout-steps" aria-label="Checkout progress"><li aria-current="step">01 Delivery</li><li>02 Test payment</li><li>03 Confirmation</li></ol></div>{session.isPending?<p role="status">Checking account…</p>:!id?<p>{session.error instanceof ApiError&&session.error.status===401?<Link to="/login">Sign in to continue</Link>:'Unable to verify account.'}</p>:<div className="checkout-layout"><section><h2>Delivery address</h2>{addresses.isPending?<p>Loading addresses…</p>:addresses.isError?<p role="alert">Unable to load addresses.</p>:<fieldset><legend>Select saved address</legend>{addresses.data?.map(a=><label className="address-option" key={a.id}><input type="radio" name="address" checked={addressId===a.id} disabled={busy} onChange={()=>{setAddress(a.id);setError('');}}/><span>{a.recipient}<br/>{a.line1}, {a.city}, {a.state} {a.postalCode}</span></label>)}</fieldset>}<Link to="/account?section=addresses">Manage saved addresses</Link>{!session.data?.user.emailVerifiedAt&&<p role="alert">Verify your email in <Link to="/account">your account</Link> first.</p>}</section><section className="shopping-summary"><h2>Order summary</h2>{cart.isPending||config.isPending?<p role="status">Loading totals…</p>:cart.isError||config.isError?<p role="alert">Unable to load checkout.</p>:<>{cart.data?.items.map(i=><p key={i.id}>{i.name} × {i.quantity} — {formatPrice(i.lineTotalPaise)}</p>)}<p>Subtotal: {formatPrice(cart.data?.subtotalPaise??0)}</p><p>Test shipping: {activeQuote?activeQuote.shippingPaise===0?'Free':formatPrice(activeQuote.shippingPaise):'Select a delivery address'}</p>{config.data?.shippingTestEnabled&&<p className="hint">Simulated free shipping on merchandise subtotal of {formatPrice(config.data.freeShippingThresholdPaise)} or more, before discounts.</p>}{activeQuote?.estimate&&<div className="coupon-box"><strong>Estimated test delivery</strong><p>{deliveryRange(activeQuote.estimate)}</p><p className="hint">Illustrative dates only · no courier serviceability confirmed.</p></div>}{addressId&&pricing.isFetching&&<p aria-live="polite">Updating delivery and totals…</p>}{pricing.isError&&<p role="alert" className="error">{pricing.error.message} <button type="button" className="text-button" disabled={busy} onClick={()=>void pricing.refetch()}>Retry</button></p>}<div className="coupon-box"><label>Coupon code<input value={coupon} disabled={busy} onChange={e=>{setCoupon(e.target.value);setAppliedCoupon('');}} maxLength={32}/></label><button type="button" disabled={!coupon.trim()||!addressId||busy||pricing.isFetching} onClick={()=>{if(appliedCoupon===coupon.trim())void pricing.refetch();else setAppliedCoupon(coupon.trim());}}>Apply coupon</button>{appliedCoupon&&<button type="button" disabled={busy} onClick={()=>{setAppliedCoupon('');setCoupon('');}}>Remove coupon</button>}{activeQuote?.couponCode&&<p role="status">Discount: −{formatPrice(activeQuote.discountPaise)} ({activeQuote.couponCode})</p>}</div><h2>Total: {total===undefined?'—':formatPrice(total)}</h2>{config.data?.whatsappEnabled&&<fieldset><legend>Order notifications</legend><label><input type="checkbox" checked={waConsent} onChange={e=>setWaConsent(e.target.checked)} disabled={busy}/> I agree to receive WhatsApp updates for this test order at my own number.</label>{waConsent&&<label>WhatsApp number (with country code)<input value={waNumber} onChange={e=>setWaNumber(e.target.value)} placeholder="+91…" disabled={busy}/></label>}</fieldset>}<fieldset><legend>Payment method</legend><label className="address-option"><input type="radio" name="paymentMethod" checked={paymentMethod==='COD'} disabled={!config.data?.codEnabled||busy} onChange={()=>setSelectedMethod('COD')}/>Cash on Delivery (test only)</label><label className="address-option"><input type="radio" name="paymentMethod" checked={paymentMethod==='ONLINE'} disabled={!config.data?.paymentEnabled||busy} onChange={()=>setSelectedMethod('ONLINE')}/>Online payment (Razorpay test)</label></fieldset>{!config.data?.paymentEnabled&&<p role="status">Online test payments are not configured. No online charge can be made.</p>}{cart.data&&!cart.data.allAvailable&&<p role="alert">Review unavailable items in your bag.</p>}{error&&<p className="error" role="alert">{error} <Link to="/orders">Check orders</Link></p>}<button className="primary" disabled={!allowed} onClick={()=>void create()}>{busy?'Creating order…':paymentMethod==='COD'?'Place Cash on Delivery test order':'Reserve items and continue to test payment'}</button><p className="hint">No real payments. Shipping charges and dates are simulated; commercial taxes and delivery policies are not configured.</p></>}<Link to="/cart">Return to bag</Link></section></div>}</main>;
}
