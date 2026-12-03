import {expect,test} from '@playwright/test';

test('admin approves and records a simulated COD refund in separate steps',async({page,isMobile})=>{
 const amount=154800,issued='2026-11-29T04:00:00Z';
 const order={
  id:'aaaaaaaa-0000-4000-8000-000000000000',paymentMethod:'COD',status:'PAID',fulfillment:'DELIVERED',
  gatewayState:'NEW',trackingNumber:null,carrier:null,totalPaise:amount,subtotalPaise:149900,shippingPaise:4900,
  discountPaise:0,createdAt:issued,paidAt:issued,items:[],notifications:[],addressSnapshot:{},
  user:{id:'buyer',name:'Fixture customer',email:'customer@example.invalid'}
 };
 const blocked={...order,id:'bbbbbbbb-0000-4000-8000-000000000000'};
 const items=[order,blocked].map(o=>({
  id:o.id,orderId:o.id,status:'RECEIVED',createdAt:issued,reason:'Fixture return',reasonCategory:'QUALITY',
  pickupStatus:'NONE',order:{...o,refund:null}
 }));
 const breakdown={subtotalPaise:149900,shippingPaise:4900,discountPaise:0,collectedPaise:amount,refundPaise:amount};
 const refundId='cccccccc-0000-4000-8000-000000000000';
 type Draft={id:string;status:string;amountPaise:number;reason:string;approvedAt:string;approvedBy:{name:string};method?:string;
  payoutReference?:string;settledAt?:string;settledBy?:{name:string}};
 let refund:Draft|null=null;
 const submitted:{expectedAmountPaise:number;idempotencyKey:string;reason?:string;method?:string;
  refundId?:string;manufacturingDefectConfirmed?:boolean;confirmSimulation?:boolean}[]=[];
 const refundApi='/api/admin/refunds/cod/';

 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/api/users/me')return route.fulfill({json:{user:{id:'fixture-admin',role:'ADMIN'}}});
  if(path==='/api/admin/access')return route.fulfill({json:{authorized:true}});
  if(path==='/api/admin/commerce/returns'){
   return route.fulfill({json:{items,hasMore:false,pickupEnabled:false,reasonCounts:[],products:[],
    counts:{requested:0,approved:0,scheduled:0,pickedUp:0,received:2,rejected:0}}});
  }
  if(path.endsWith('/inspection'))return route.fulfill({json:{items:[]}});
  if(path===refundApi+blocked.id){
   return route.fulfill({json:{breakdown,refund:null,canApprove:false,canSettle:false,reasons:['Stock inspection must cover every unit of every order item.']}});
  }
  if(path===refundApi+order.id){
   return route.fulfill({json:{breakdown,refund,canApprove:!refund,canSettle:refund?.status==='APPROVED',reasons:[]}});
  }
  if(path===refundApi+order.id+'/approve'&&req.method()==='POST'){
   const body=req.postDataJSON();
   submitted.push(body);
   refund={id:refundId,status:'APPROVED',amountPaise:amount,reason:body.reason,approvedAt:issued,approvedBy:{name:'Fixture admin'}};
   return route.fulfill({status:201,json:refund});
  }
  if(path===refundApi+order.id+'/settle'&&req.method()==='POST'&&refund){
   const body=req.postDataJSON();
   submitted.push(body);
   refund={...refund,status:'SIMULATED_SETTLED',method:body.method,payoutReference:'SIM-fixture',
    settledAt:issued,settledBy:{name:'Fixture admin'}};
   return route.fulfill({json:refund});
  }
  if(path==='/api/admin/orders')return route.fulfill({json:{items:[order],hasMore:false}});
  if(path==='/api/admin/orders/'+order.id)return route.fulfill({json:{...order,refund,notifications:[
   {id:'approval-email',event:'REFUND_COD_APPROVED',channel:'EMAIL',status:'ACCEPTED'},
   {id:'settlement-email',event:'REFUND_COD_SIMULATED_SETTLED',channel:'EMAIL',status:'REVIEW'}
  ]}});
  return route.fulfill({status:404,json:{error:'Unavailable in refund fixture.'}});
 });

 async function openSection(name:string){
  if(isMobile)await page.getByRole('button',{name:'Sections',exact:true}).click();
  await page.getByRole('navigation',{name:'Admin sections'}).getByRole('button',{name,exact:true}).click();
 }
 await page.goto('/admin');
 await openSection('Returns');
 const eligiblePanel=page.locator('article.admin-line').filter({hasText:'#AAAAAAAA'}).getByRole('region',{name:'Simulated COD refund'});
 const blockedPanel=page.locator('article.admin-line').filter({hasText:'#BBBBBBBB'}).getByRole('region',{name:'Simulated COD refund'});
 const approve=eligiblePanel.getByRole('button',{name:'Approve simulated refund'});
 const settle=eligiblePanel.getByRole('button',{name:'Record simulated settlement'});
 await expect(blockedPanel.getByText(/every unit/)).toBeVisible();
 await expect(blockedPanel.getByRole('button',{name:'Approve simulated refund'})).toHaveCount(0);
 await expect(eligiblePanel.getByText('Full refund amount')).toBeVisible();
 await expect(eligiblePanel.getByText('\u20b949',{exact:true})).toBeVisible();
 await expect(settle).toHaveCount(0);
 await eligiblePanel.getByLabel('Manufacturing defect reason').fill('Confirmed stitching defect in factory seam.');
 await approve.click();
 expect(submitted).toHaveLength(0);
 await eligiblePanel.getByRole('checkbox').check();
 await approve.click();
 await expect(eligiblePanel.getByText('Simulated COD refund approved')).toBeVisible();
 expect(submitted[0]).toMatchObject({expectedAmountPaise:amount,manufacturingDefectConfirmed:true,
  reason:'Confirmed stitching defect in factory seam.',idempotencyKey:expect.stringMatching(/^[0-9a-f-]{36}$/)});

 await eligiblePanel.getByLabel('Simulated refund method').selectOption('CASH');
 await eligiblePanel.getByRole('checkbox').check();
 page.once('dialog',dialog=>dialog.dismiss());
 await settle.click();
 expect(submitted).toHaveLength(1);
 page.once('dialog',async dialog=>{
  expect(dialog.message()).toContain('No money will move.');
  await dialog.accept();
 });
 await settle.click();
 await expect(eligiblePanel.getByText('Simulated COD settlement recorded')).toBeVisible();
 await expect(eligiblePanel.getByText('SIM-fixture')).toBeVisible();
 await expect(settle).toHaveCount(0);
 expect(submitted[1]).toMatchObject({refundId,expectedAmountPaise:amount,method:'CASH',
  confirmSimulation:true,idempotencyKey:expect.stringMatching(/^[0-9a-f-]{36}$/)});
 expect(submitted[0].idempotencyKey).not.toBe(submitted[1].idempotencyKey);

 await openSection('Orders');
 await page.getByRole('button',{name:'Manage',exact:true}).click();
 const detail=page.locator('.admin-order-detail');
 await expect(detail.locator('.admin-subcard').filter({has:page.getByRole('heading',{name:'Refund status'})})
  .getByText(/Simulated COD settlement recorded/)).toBeVisible();
 const notes=detail.locator('.admin-subcard').filter({has:page.getByRole('heading',{name:'Notification history'})});
 await expect(notes.getByText(/Inbox delivery is unverified/)).toBeVisible();
 await expect(notes.getByRole('row',{name:/Simulated COD refund approved/})).toContainText('Accepted by provider');
 await expect(notes.getByRole('row',{name:/Simulated COD settlement recorded/})).toContainText('Needs review');

});
