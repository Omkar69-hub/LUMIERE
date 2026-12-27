import {test,expect,type Page} from '@playwright/test';

const id='aaaaaaaa-0000-4000-8000-000000000001';
const checkId='bbbbbbbb-0000-4000-8000-000000000002';

async function openOrder(page:Page,isMobile:boolean,outcome:'VERIFY_PAYMENT'|'NOT_FOUND'){
 const order={
  id,transactionMode:'TEST',paymentMethod:'ONLINE',status:'PENDING_PAYMENT',
  gatewayState:'REVIEW',providerOrderId:null as string|null,fulfillment:'UNFULFILLED',
  totalPaise:149900,shippingPaise:0,items:[],notifications:[],addressSnapshot:{},
  createdAt:'2026-12-01T12:00:00Z',user:{name:'Test customer',email:'buyer@example.invalid'}
 };
 const submitted:unknown[]=[];
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/api/users/me')return route.fulfill({json:{user:{id:'admin',role:'ADMIN'}}});
  if(path==='/api/admin/access')return route.fulfill({json:{authorized:true}});
  if(path==='/api/admin/orders')return route.fulfill({json:{items:[order],hasMore:false}});
  if(path==='/api/admin/orders/'+id)return route.fulfill({json:order});
  if(path==='/api/admin/orders/'+id+'/recover-payment'&&req.method()==='POST'){
   const body=req.postDataJSON();
   submitted.push(body);
   if(body.action==='CANCEL_IF_ABSENT'){
    order.status='CANCELLED';
    return route.fulfill({json:{outcome:'CANCELLED'}});
   }
   if(outcome==='VERIFY_PAYMENT'){
    order.providerOrderId='order_fixture';
    return route.fulfill({json:{outcome}});
   }
   return route.fulfill({json:{outcome,checkId,recheckAfterMs:120000}});
  }
  return route.fulfill({status:404,json:{error:'Unavailable in payment fixture.'}});
 });
 await page.goto('/admin');
 if(isMobile)await page.getByRole('button',{name:'Sections',exact:true}).click();
 await page.getByRole('navigation',{name:'Admin sections'}).getByRole('button',{name:'Orders',exact:true}).click();
 await page.getByRole('button',{name:'Manage',exact:true}).click();
 await expect(page.getByRole('button',{name:'Cancel and release stock'})).toHaveCount(0);
 await page.getByRole('button',{name:'Check Razorpay test receipt'}).click();
 return submitted;
}

test('admin links a test receipt for independent capture verification',async({page,isMobile})=>{
 const calls=await openOrder(page,isMobile,'VERIFY_PAYMENT');
 await expect(page.getByLabel('Provider payment ID')).toBeVisible();
 await expect(page.getByText('Provider order: order_fixture')).toBeVisible();
 await expect(page.getByText(/Checkout stays blocked/)).toBeVisible();
 await expect(page.getByRole('region',{name:'Test payment recovery'})).toHaveCount(0);
 expect(calls).toEqual([{action:'CHECK'}]);
});

test('admin recheck requires a delay, dashboard confirmation and the full receipt',async({page,isMobile})=>{
 await page.clock.install();
 const calls=await openOrder(page,isMobile,'NOT_FOUND');
 const panel=page.getByRole('region',{name:'Test payment recovery'});
 const cancel=panel.getByRole('button',{name:'Recheck and cancel if still absent'});
 await expect(cancel).toBeDisabled();
 await panel.getByRole('checkbox').check();
 await panel.getByRole('textbox').fill(id);
 await expect(cancel).toBeDisabled();
 await page.clock.fastForward(121000);
 await expect(cancel).toBeEnabled();
 await panel.getByRole('checkbox').uncheck();
 await expect(cancel).toBeDisabled();
 await panel.getByRole('checkbox').check();
 await panel.getByRole('textbox').fill(id.slice(0,8));
 await expect(cancel).toBeDisabled();
 await panel.getByRole('textbox').fill(id);
 page.once('dialog',dialog=>dialog.dismiss());
 await cancel.click();
 expect(calls).toEqual([{action:'CHECK'}]);
 page.once('dialog',dialog=>dialog.accept());
 await cancel.click();
 await expect(page.locator('.admin-order-detail').getByText('Cancelled',{exact:true})).toBeVisible();
 expect(calls).toEqual([{action:'CHECK'},{action:'CANCEL_IF_ABSENT',checkId,confirmedReceipt:id,dashboardChecked:true}]);
});
