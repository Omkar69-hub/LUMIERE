import {expect,test} from '@playwright/test';

const orderId='00000000-0000-4000-8000-000000000001';
type Sample={razorpay_order_id:string;razorpay_payment_id:string;razorpay_signature:string};
type PaymentOptions={handler:(data:Sample)=>void;modal:{ondismiss:()=>void}};
type Fixture={
 requests:string[];
 setups:number;
 windows:PaymentOptions[];
 verifications:number;
 releaseOrder:()=>void;
 releaseVerification:()=>void;
};
declare global{interface Window{paymentFixture:Fixture}}

test.beforeEach(async({page})=>{
 // No real payment script, account, customer data, or server-side changes.
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin==='http://localhost:5173'&&!url.pathname.startsWith('/api/'))return route.continue();
  return route.abort();
 });
 await page.addInitScript(id=>{
  const fixture:Fixture=window.paymentFixture={
   requests:[],setups:0,windows:[],verifications:0,
   releaseOrder:()=>{},releaseVerification:()=>{}
  };
  let paid=false;
  const holdOrder=new Promise<void>(resolve=>{fixture.releaseOrder=resolve;});
  const holdVerification=new Promise<void>(resolve=>{fixture.releaseVerification=resolve;});
  Object.assign(window,{Razorpay:class {
   constructor(private options:PaymentOptions){}
   on(){}
   open(){fixture.windows.push(this.options);}
  }});
  const address={id:'00000000-0000-4000-8000-000000000002',recipient:'Test buyer',
   line1:'Sample street',city:'Pune',state:'Maharashtra',postalCode:'411001',country:'IN'};
  const item={id:'item',variantId:'v',quantity:1,pricePaise:20000,unitPricePaise:20000,
   lineTotalPaise:20000,name:'Test shirt',size:'M',color:'Sand',sku:'TEST'};
  const totals={subtotalPaise:20000,shippingPaise:0,discountPaise:0,totalPaise:20000,couponCode:null};
  const order=()=>({id,address,items:[item],...totals,fulfillment:'UNFULFILLED',
   paymentMethod:'ONLINE',gatewayState:fixture.setups?'READY':'NEW',
   status:paid?'PAID':'PENDING_PAYMENT',createdAt:'2026-01-01T00:00:00Z'});
  const original=window.fetch.bind(window);
  window.fetch=async(input,init)=>{
   if(typeof input!=='string'||!input.startsWith('/api/'))return original(input,init);
   if(input==='/api/users/me')return Response.json({user:{
    id:'buyer',role:'CUSTOMER',emailVerifiedAt:'2026-01-01T00:00:00Z'
   }});
   if(input==='/api/orders/configuration')return Response.json({paymentEnabled:true,codEnabled:false,testMode:true});
   if(input==='/api/cart')return Response.json({items:[item],allAvailable:true,subtotalPaise:20000,currency:'INR'});
   if(input==='/api/addresses')return Response.json([address]);
   if(input==='/api/orders/quote')return Response.json({...totals,addressId:address.id,estimate:null});
   if(input==='/api/orders'&&init?.method==='POST'){
    fixture.requests.push(JSON.parse(String(init.body)).requestKey);
    if(fixture.requests.length===1){
     await holdOrder;
     return Response.json({error:'Simulated interruption'},{status:503});
    }
    return Response.json(order(),{status:201});
   }
   const endpoint='/api/orders/'+id;
   if(input===endpoint)return Response.json(order());
   if(input===endpoint+'/payment'&&init?.method==='POST'){
    fixture.setups++;
    return Response.json({keyId:'rzp_test_fixture',orderId:'order_fixture',amount:20000,currency:'INR'});
   }
   if(input===endpoint+'/verify'&&init?.method==='POST'){
    fixture.verifications++;
    await holdVerification;
    paid=true;
    return Response.json({status:'PAID'});
   }
   throw new Error('Unexpected test request '+input);
  };
 },orderId);
});

test('checkout blocks extra clicks and retries with the original request key',async({page})=>{
 await page.goto('/checkout');
 await page.getByRole('radio',{name:/Test buyer/}).check();
 const button=page.getByRole('button',{name:'Reserve items and continue to test payment'});
 await expect(button).toBeEnabled();
 await button.evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click();});
 await expect(page.getByRole('button',{name:'Creating order…'})).toBeDisabled();
 expect(await page.evaluate(()=>window.paymentFixture.requests.length)).toBe(1);
 await page.evaluate(()=>window.paymentFixture.releaseOrder());
 await expect(page.getByText('Simulated interruption',{exact:false})).toBeVisible();
 await button.click();
 await expect(page).toHaveURL('/orders/'+orderId);
 const keys=await page.evaluate(()=>window.paymentFixture.requests);
 expect(keys).toHaveLength(2);
 expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/i);
 expect(keys[1]).toBe(keys[0]);
});

test('a dismissed payment can reopen; repeated success only verifies once',async({page})=>{
 await page.goto('/orders/'+orderId);
 const pay=page.getByRole('button',{name:'Open Razorpay test checkout'});
 await pay.click();
 await page.waitForFunction(()=>window.paymentFixture.windows.length===1);
 await expect(pay).toBeDisabled();
 await expect(page.getByRole('button',{name:'Cancel unpaid order'})).toBeDisabled();
 await page.evaluate(()=>window.paymentFixture.windows[0].modal.ondismiss());
 await expect(pay).toBeEnabled();
 await pay.click();
 await page.waitForFunction(()=>window.paymentFixture.windows.length===2);
 const counts=await page.evaluate(()=>{
  const f=window.paymentFixture;
  const second=f.windows[1];
  const result={razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',
   razorpay_signature:'0'.repeat(64)};
  second.handler(result);
  second.handler(result);
  second.modal.ondismiss();
  f.windows[0].modal.ondismiss();
  return [f.setups,f.verifications];
 });
 expect(counts).toEqual([2,1]);
 await expect(pay).toBeDisabled();
 await page.evaluate(()=>window.paymentFixture.releaseVerification());
 await expect(page.getByText('Test payment confirmed by server.',{exact:true})).toBeVisible();
 await expect(pay).toHaveCount(0);
 expect(await page.evaluate(()=>window.paymentFixture.verifications)).toBe(1);
});
