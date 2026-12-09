import 'dotenv/config';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {hashPassword} from '../src/utils/security.js';
import {codeAt,decodeSecret,encryptSecret} from '../src/modules/auth/totp.js';

if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use isolated test database.');
const origin='http://localhost:5173',tag=randomUUID();
const emails=[tag+'-admin@example.invalid',tag+'-customer@example.invalid',tag+'-other@example.invalid'];
const password='COD refund fixture password 169',amountPaise=149800;
const app=createApp(origin),admin=request.agent(app),customer=request.agent(app),other=request.agent(app);
const action=(orderId:string)=>'/api/admin/refunds/cod/'+orderId;
const AUDIT_FAILURE_FUNCTION=`CREATE FUNCTION step170_reject_refund_event() RETURNS trigger AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM "Order" WHERE id=NEW."targetId" AND (
  ("requestKey"='step170-reject-approval' AND NEW.action='REFUND_COD_APPROVED') OR
  ("requestKey"='step170-reject-settlement' AND NEW.action='REFUND_COD_SIMULATED_SETTLED')
 )) THEN RAISE EXCEPTION 'Isolated refund audit write failed'; END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql`;

after(async()=>{
 const users=await db.user.findMany({where:{email:{in:emails}},select:{id:true}});
 const ids=users.map(user=>user.id),orders={userId:{in:ids}};
 await db.adminEvent.deleteMany({where:{actorId:{in:ids}}});
 await db.refund.deleteMany({where:{order:orders}});
 await db.returnRequest.deleteMany({where:{order:orders}});
 await db.orderItem.deleteMany({where:{order:orders}});
 await db.order.deleteMany({where:orders});
 await db.product.deleteMany({where:{slug:tag}});
 await db.category.deleteMany({where:{slug:tag}});
 await db.brand.deleteMany({where:{slug:tag}});
 await db.user.deleteMany({where:{id:{in:ids}}});
 await db.$disconnect();
});

test('manual COD refunds require MFA, a full inspection and defect approval; settlement is simulated and idempotent',async t=>{

 const originalNodeEnvironment=process.env.NODE_ENV;
 const originalCodFlag=process.env.COD_TEST_ENABLED;
 const originalMfaKey=process.env.ADMIN_MFA_ENCRYPTION_KEY;

 t.after(()=>{
  if(originalNodeEnvironment===undefined)
   delete process.env.NODE_ENV;
  else
   process.env.NODE_ENV=originalNodeEnvironment;

  if(originalCodFlag===undefined)
   delete process.env.COD_TEST_ENABLED;
  else
   process.env.COD_TEST_ENABLED=originalCodFlag;

  if(originalMfaKey===undefined)
   delete process.env.ADMIN_MFA_ENCRYPTION_KEY;
  else
   process.env.ADMIN_MFA_ENCRYPTION_KEY=originalMfaKey;
 });

 process.env.NODE_ENV='test';

 process.env.COD_TEST_ENABLED='true';
 process.env.ADMIN_MFA_ENCRYPTION_KEY='cd'.repeat(32);
 const secret=decodeSecret('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'),passwordHash=await hashPassword(password);
 const [approver,buyer]=await Promise.all(emails.map((email,index)=>db.user.create({
  data:{email,name:index?'Fixture buyer':'Fixture approver',mobile:'9999999999',passwordHash,
   role:index?'CUSTOMER':'ADMIN',mfaSecret:index?null:encryptSecret(secret),termsAcceptedAt:new Date(),emailVerifiedAt:new Date()}
 })));
 const logins=await Promise.all([admin,customer,other].map((agent,index)=>agent.post('/api/auth/login').set('Origin',origin).send({email:emails[index],password}).expect(200)));
 const cookies=logins[0].headers['set-cookie'] as unknown as string[];
 const adminToken=cookies.find(cookie=>cookie.startsWith('lumiere_session='))?.match(/^lumiere_session=([A-Za-z0-9_-]{43});/)?.[1];
 assert.ok(adminToken);

 const product=await db.product.create({data:{
  slug:tag,name:'Fixture product',description:'Isolated fixture',pricePaise:50000,
  category:{create:{slug:tag,name:'Fixture category'}},brand:{create:{slug:tag,name:'Fixture brand'}},
  variants:{create:[
   {sku:tag+'-A',size:'M',color:'Sand',stock:8,damagedStock:1},
   {sku:tag+'-B',size:'L',color:'Sand',stock:4}
  ]}
 },include:{variants:true}});

 async function orderFixture(options:{paid?:boolean;cancelled?:boolean;received?:boolean;full?:boolean;online?:boolean;fixtureKey?:string}={}){
  const {paid=true,cancelled=false,received=true,full=true,online=false,fixtureKey=randomUUID()}=options;
  const order=await db.order.create({data:{
   userId:buyer.id,requestKey:fixtureKey,addressSnapshot:{},paymentMethod:online?'ONLINE':'COD',
   status:cancelled?'CANCELLED':paid?'PAID':'PENDING_PAYMENT',paidAt:paid?new Date():null,fulfillment:'DELIVERED',
   subtotalPaise:149900,shippingPaise:4900,discountPaise:5000,totalPaise:amountPaise,
   returnRequest:{create:{reason:'Fixture return',status:received?'RECEIVED':'APPROVED'}},
   items:{create:product.variants.map((variant,index)=>({
    variantId:variant.id,name:product.name,sku:variant.sku,size:variant.size,color:variant.color,
    quantity:index?1:2,unitPricePaise:index?49900:50000
   }))}
  },include:{items:true,returnRequest:true}});
  const first=order.items.find(item=>item.quantity===2)!;
  const second=order.items.find(item=>item.quantity===1)!;
  await db.stockMovement.createMany({data:[
   {orderId:order.id,orderItemId:first.id,variantId:first.variantId,kind:'RETURN_DAMAGED',
    availableDelta:0,damagedDelta:1,availableAfter:8,damagedAfter:1,reason:'Damaged fixture'},
   {orderId:order.id,orderItemId:first.id,variantId:first.variantId,kind:'RETURN_SELLABLE',
    availableDelta:1,damagedDelta:0,availableAfter:8,damagedAfter:1,reason:'Sellable fixture'},
   ...(full?[{orderId:order.id,orderItemId:second.id,variantId:second.variantId,kind:'RETURN_SELLABLE',
    availableDelta:1,damagedDelta:0,availableAfter:4,damagedAfter:0,reason:'Sellable fixture'}]:[])
  ]});
  return order;
 }

 const eligible=await orderFixture(),url=action(eligible.id);
 const stockHistory=()=>db.stockMovement.findMany({where:{orderId:eligible.id},orderBy:{id:'asc'}});
 const originalMovements=await stockHistory();
 const approval={idempotencyKey:randomUUID(),expectedAmountPaise:amountPaise,manufacturingDefectConfirmed:true,
  reason:'Confirmed a factory stitching defect during inspection.'};
 const settlement={refundId:randomUUID(),idempotencyKey:randomUUID(),expectedAmountPaise:amountPaise,confirmSimulation:true,method:'UPI'};
 const approve=(body:object=approval,endpoint=url)=>admin.post(endpoint+'/approve').set('Origin',origin).send(body);
 const settle=(body:object=settlement,endpoint=url)=>admin.post(endpoint+'/settle').set('Origin',origin).send(body);

 await request(app).get(url).expect(401);
 await request(app).post(url+'/approve').set('Origin',origin).send(approval).expect(401);
 await request(app).post(url+'/settle').set('Origin',origin).send(settlement).expect(401);
 await customer.get(url).expect(403);
 await customer.post(url+'/approve').set('Origin',origin).send(approval).expect(403);
 await customer.post(url+'/settle').set('Origin',origin).send(settlement).expect(403);
 await admin.get(url).expect(403);
 await approve().expect(403);
 await settle().expect(403);
 await admin.post('/api/auth/admin-mfa/verify').set('Origin',origin)
  .send({code:codeAt(secret,BigInt(Math.floor(Date.now()/30000)))}).expect(200);
 await admin.post(url+'/approve').set('Origin','http://untrusted.example').send(approval).expect(403);


 const session=await db.session.findFirstOrThrow({where:{userId:approver.id}});
 await db.session.update({where:{id:session.id},data:{mfaVerifiedAt:new Date(Date.now()-13*3600000)}});
 await admin.get(url).expect(403);
 await approve().expect(403);
 await settle().expect(403);
 await db.session.update({where:{id:session.id},data:{mfaVerifiedAt:session.mfaVerifiedAt,expiresAt:new Date(Date.now()-1000)}});
 await admin.get(url).expect(401);
 await approve().expect(401);
 await settle().expect(401);
 await db.session.update({where:{id:session.id},data:{expiresAt:session.expiresAt}});

 const ready=(await admin.get(url).expect(200)).body;
 assert.equal(ready.canApprove,true);
 assert.equal(ready.canSettle,false);
 assert.equal(ready.refund,null);
 assert.deepEqual(ready.breakdown,{
  subtotalPaise:149900,shippingPaise:4900,discountPaise:5000,collectedPaise:amountPaise,refundPaise:amountPaise
 });
 assert.equal(await db.refund.count({where:{orderId:eligible.id}}),0);
 process.env.COD_TEST_ENABLED='false';
 await approve().expect(503);
 await settle().expect(503);
 assert.match((await admin.get(url).expect(200)).body.reasons.join(' '),/simulated COD refunds are disabled/i);
 process.env.COD_TEST_ENABLED='true';

 const unpaid=await orderFixture({paid:false}),partial=await orderFixture({full:false});
 const notReceived=await orderFixture({received:false}),online=await orderFixture({online:true}),cancelled=await orderFixture({cancelled:true});
 const missing=partial.items.find(item=>item.quantity===1)!;
 await db.stockMovement.create({data:{
  orderId:unpaid.id,orderItemId:missing.id,variantId:missing.variantId,kind:'RETURN_SELLABLE',
  availableDelta:1,damagedDelta:0,availableAfter:4,damagedAfter:0,reason:'Unrelated order ledger fixture'
 }});
 for(const [order,reason] of [[unpaid,/payment must be recorded/i],[cancelled,/payment must be recorded/i],[partial,/every unit of every order item/i],[notReceived,/return must be received/i]] as const){
  const blocked=(await admin.get(action(order.id)).expect(200)).body;
  assert.equal(blocked.canApprove,false);
  assert.match(blocked.reasons.join(' '),reason);
  await approve(approval,action(order.id)).expect(409);
 }
 await admin.get(action(online.id)).expect(404);
 await settle().expect(409);
 await approve({...approval,manufacturingDefectConfirmed:false}).expect(400);
 await approve({...approval,manufacturingDefectConfirmed:undefined}).expect(400);
 await approve({...approval,amountPaise:1}).expect(400);
 await approve({...approval,expectedAmountPaise:'149800'}).expect(400);
 await approve({...approval,reason:' '}).expect(400);
 await approve({...approval,expectedAmountPaise:amountPaise-4900}).expect(409);
 await approve({...approval,expectedAmountPaise:amountPaise+1}).expect(409);

 const approved=await Promise.all([approve(),approve()]);
 assert.deepEqual(approved.map(result=>result.status).sort(),[200,201]);
 assert.deepEqual(approved[0].body,approved[1].body);
 const refund=approved[0].body;
 settlement.refundId=refund.id;
 assert.equal(refund.status,'APPROVED');
 assert.equal(refund.amountPaise,amountPaise);
 assert.equal(refund.reason,approval.reason);
 assert.equal(refund.approvedBy.name,approver.name);
 assert.ok(refund.approvedAt);
 assert.equal(refund.settledAt,null);
 assert.equal(refund.simulated,true);
 assert.equal(refund.approvalKey,undefined);
 await approve({...approval,idempotencyKey:randomUUID()}).expect(409);
 await approve({...approval,reason:'Different administrative reason.'}).expect(409);
 await assert.rejects(db.refund.update({where:{orderId:eligible.id},data:{status:'PROCESSED'}}));

 const competing=await orderFixture(),competingUrl=action(competing.id);
 await approve(approval,competingUrl).expect(409);
 const differentApprovals=await Promise.all([
  approve({...approval,idempotencyKey:randomUUID()},competingUrl),
  approve({...approval,idempotencyKey:randomUUID()},competingUrl)
 ]);
 assert.deepEqual(differentApprovals.map(result=>result.status).sort(),[201,409]);
 const competingRefund=differentApprovals.find(result=>result.status===201)!.body;
 const wrongApproval=await settle(settlement,competingUrl).expect(409);
 assert.match(wrongApproval.body.error,/does not match this order/i);
 assert.equal((await admin.get(competingUrl).expect(200)).body.refund.status,'APPROVED');

 // A valid production-format session must hit the simulation restriction, including for an approved refund.
 const previousEnvironment=process.env.NODE_ENV;
 process.env.NODE_ENV='production';
 try{
  const productionCookie='__Host-lumiere_session='+adminToken;
  const productionView=await request(app).get(url).set('Cookie',productionCookie).expect(200);
  assert.equal(productionView.body.canApprove,false);
  assert.equal(productionView.body.canSettle,false);
  assert.match(productionView.body.reasons.join(' '),/simulated COD refunds are disabled/i);
  await request(app).post(competingUrl+'/approve').set('Origin',origin).set('Cookie',productionCookie).send(approval).expect(503);
  await request(app).post(url+'/settle').set('Origin',origin).set('Cookie',productionCookie).send(settlement).expect(503);
  assert.equal((await db.refund.findUniqueOrThrow({where:{orderId:eligible.id}})).status,'APPROVED');
 }finally{
  if(previousEnvironment===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=previousEnvironment;
 }


 const racingOrder=await orderFixture(),racingUrl=action(racingOrder.id);
 const beforeApproval=await Promise.all([
  approve({...approval,idempotencyKey:randomUUID()},racingUrl),
  settle({...settlement,idempotencyKey:randomUUID()},racingUrl)
 ]);
 assert.deepEqual(beforeApproval.map(result=>result.status),[201,409]);
 assert.equal((await db.refund.findUniqueOrThrow({where:{orderId:racingOrder.id}})).status,'APPROVED');
 assert.equal(await db.adminEvent.count({where:{targetId:racingOrder.id,action:'REFUND_COD_SIMULATED_SETTLED'}}),0);

 const pending=(await admin.get(url).expect(200)).body;
 assert.equal(pending.canApprove,false);
 assert.equal(pending.canSettle,true);
 await settle({...settlement,confirmSimulation:false}).expect(400);
 await settle({...settlement,payoutReference:'untrusted'}).expect(400);
 await settle({...settlement,refundId:undefined}).expect(400);
 await settle({...settlement,method:'WIRE'}).expect(400);
 await settle({...settlement,amountPaise:1}).expect(400);
 await settle({...settlement,expectedAmountPaise:amountPaise+1}).expect(409);
 const settled=await Promise.all([settle(),settle()]);
 assert.deepEqual(settled.map(result=>result.status),[200,200]);
 assert.deepEqual(settled[0].body,settled[1].body);
 const recorded=settled[0].body;
 assert.equal(recorded.status,'SIMULATED_SETTLED');
 assert.equal(recorded.method,'UPI');
 assert.equal(recorded.simulated,true);
 assert.equal(recorded.settledBy.name,approver.name);
 assert.match(recorded.payoutReference,/^SIM-[0-9a-f-]{36}$/);
 assert.ok(Date.parse(recorded.settledAt)>=Date.parse(refund.approvedAt));
 assert.equal(recorded.settlementKey,undefined);
 await settle({...settlement,idempotencyKey:randomUUID()}).expect(409);
 await settle({...settlement,method:'CASH'}).expect(409);
 await settle({...settlement,refundId:competingRefund.id},competingUrl).expect(409);
 await db.order.update({where:{id:competing.id},data:{paidAt:null}});
 await settle({...settlement,refundId:competingRefund.id,idempotencyKey:randomUUID()},competingUrl).expect(409);
 await db.order.update({where:{id:competing.id},data:{paidAt:competing.paidAt}});

 const differentSettlements=await Promise.all([
  settle({...settlement,refundId:competingRefund.id,idempotencyKey:randomUUID()},competingUrl),
  settle({...settlement,refundId:competingRefund.id,idempotencyKey:randomUUID()},competingUrl)
 ]);
 assert.deepEqual(differentSettlements.map(result=>result.status).sort(),[200,409]);
 const settledCompeting=differentSettlements.find(result=>result.status===200)!.body;
 assert.notEqual(settledCompeting.payoutReference,recorded.payoutReference);
 await assert.rejects(db.refund.update({where:{orderId:competing.id},data:{payoutReference:recorded.payoutReference}}),{code:'P2002'});
 assert.equal((await admin.get(competingUrl).expect(200)).body.refund.payoutReference,settledCompeting.payoutReference);
 const final=(await admin.get(url).expect(200)).body;
 assert.equal(final.canSettle,false);
 assert.equal(final.refund.payoutReference,recorded.payoutReference);
 const stored=await db.refund.findUniqueOrThrow({where:{orderId:eligible.id}});
 assert.equal(stored.channel,'COD_MANUAL');
 assert.equal(stored.approvedById,approver.id);
 assert.equal(stored.settledById,approver.id);
 assert.equal(stored.providerRefundId,null);
 const details=(await admin.get('/api/admin/orders/'+eligible.id).expect(200)).body;
 assert.deepEqual(details.refund,{status:'SIMULATED_SETTLED',amountPaise});
 const customerDetails=(await customer.get('/api/returns/'+eligible.id).expect(200)).body;
 assert.deepEqual(customerDetails.refund,details.refund);
 await other.get('/api/returns/'+eligible.id).expect(404);
 await other.get('/api/orders/'+eligible.id+'/documents/summary').expect(404);
 const otherReturns=await other.get('/api/users/me/returns').expect(200);
 assert.deepEqual(otherReturns.body.items,[]);
 const ownerReturns=await customer.get('/api/users/me/returns').expect(200);
 assert.deepEqual(ownerReturns.body.items.find((item:{orderId:string})=>item.orderId===eligible.id)?.refund,details.refund);

 const events=(await admin.get('/api/admin/commerce/returns/'+eligible.returnRequest!.id+'/history').expect(200)).body.events;
 assert.deepEqual(events.map((event:{action:string})=>event.action).sort(),['REFUND_COD_APPROVED','REFUND_COD_SIMULATED_SETTLED']);
 const notifications=(await admin.get('/api/admin/orders/'+eligible.id).expect(200)).body.notifications;
 for(const event of ['REFUND_COD_APPROVED','REFUND_COD_SIMULATED_SETTLED']){
  assert.equal(notifications.filter((row:{event:string;channel:string})=>row.event===event&&row.channel==='EMAIL').length,1);
 }
 assert.equal(notifications.length,2);
 assert.deepEqual(customerDetails.history.map((event:{action:string})=>event.action).sort(),['REFUND_COD_APPROVED','REFUND_COD_SIMULATED_SETTLED']);
 for(const event of customerDetails.history)assert.deepEqual(Object.keys(event).sort(),['action','createdAt','id']);
 const updated=await db.order.findUniqueOrThrow({where:{id:eligible.id}});
 assert.equal(updated.status,'PAID');
 const variants=await db.productVariant.findMany({where:{productId:product.id},orderBy:{id:'asc'}});
 assert.deepEqual(variants,product.variants.slice().sort((a,b)=>a.id.localeCompare(b.id)));
 assert.deepEqual(await stockHistory(),originalMovements);

 // Force the audit insert to fail after the refund write, only for the two disposable fixtures.
 const blockedApproval=await orderFixture({fixtureKey:'step170-reject-approval'});
 const blockedSettlement=await orderFixture({fixtureKey:'step170-reject-settlement'});
 const rollbackApproval={...approval,idempotencyKey:randomUUID()};
 const settleFixture=(await approve({...approval,idempotencyKey:randomUUID()},action(blockedSettlement.id)).expect(201)).body;
 const rollbackSettlement={...settlement,refundId:settleFixture.id,idempotencyKey:randomUUID()};
 await db.$transaction([
  db.$executeRawUnsafe(AUDIT_FAILURE_FUNCTION),
  db.$executeRawUnsafe('CREATE TRIGGER step170_refund_audit_failure BEFORE INSERT ON "AdminEvent" FOR EACH ROW EXECUTE FUNCTION step170_reject_refund_event()')
 ]);
 try{
  await approve(rollbackApproval,action(blockedApproval.id)).expect(500);
  assert.equal(await db.refund.findUnique({where:{orderId:blockedApproval.id}}),null);
  assert.equal(await db.adminEvent.count({where:{targetId:blockedApproval.id}}),0);
  assert.equal(await db.orderNotification.count({where:{orderId:blockedApproval.id}}),0);

  const beforeSettlement=await db.refund.findUniqueOrThrow({where:{orderId:blockedSettlement.id}});
  await settle(rollbackSettlement,action(blockedSettlement.id)).expect(500);
  assert.deepEqual(await db.refund.findUnique({where:{orderId:blockedSettlement.id}}),beforeSettlement);
  assert.equal(await db.adminEvent.count({where:{targetId:blockedSettlement.id,action:'REFUND_COD_SIMULATED_SETTLED'}}),0);
  assert.equal(await db.orderNotification.count({where:{orderId:blockedSettlement.id,event:'REFUND_COD_SIMULATED_SETTLED'}}),0);
 }finally{
  await db.$transaction([
   db.$executeRawUnsafe('DROP TRIGGER step170_refund_audit_failure ON "AdminEvent"'),
   db.$executeRawUnsafe('DROP FUNCTION step170_reject_refund_event()')
  ]);
 }
 await approve(rollbackApproval,action(blockedApproval.id)).expect(201);
 await settle(rollbackSettlement,action(blockedSettlement.id)).expect(200);
 assert.equal(await db.adminEvent.count({where:{targetId:blockedApproval.id,action:'REFUND_COD_APPROVED'}}),1);
 assert.equal(await db.adminEvent.count({where:{targetId:blockedSettlement.id,action:'REFUND_COD_SIMULATED_SETTLED'}}),1);
 assert.equal(await db.orderNotification.count({where:{orderId:blockedApproval.id,event:'REFUND_COD_APPROVED'}}),1);
 assert.equal(await db.orderNotification.count({where:{orderId:blockedSettlement.id,event:'REFUND_COD_SIMULATED_SETTLED'}}),1);

});
