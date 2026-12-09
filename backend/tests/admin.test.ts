import 'dotenv/config';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {randomUUID} from 'node:crypto';
import {db} from '../src/config/database.js';
import {createApp} from '../src/app.js';
import {hashPassword} from '../src/utils/security.js';
const origin='http://localhost:5173';
if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Use an isolated test database.');
const tag=randomUUID(),emails=[tag+'-admin@example.invalid',tag+'-customer@example.invalid',tag+'-other@example.invalid'],password='Admin integration password 123';
const app=createApp(origin),admin=request.agent(app),customer=request.agent(app);
const patch=(path:string,body:unknown)=>admin.patch(path).set('Origin',origin).send(body);
after(async()=>{await db.adminEvent.deleteMany({where:{actor:{email:emails[0]}}});await db.order.deleteMany({where:{user:{email:emails[1]}}});await db.user.deleteMany({where:{email:{in:emails}}});await db.$disconnect();});
test('admin authorization, customer suspension and safe fulfillment',async()=>{
 const hash=await hashPassword(password);
 const [a,c,other]=await Promise.all(emails.map((email,i)=>db.user.create({data:{email,name:'Test account',mobile:'9999999999',passwordHash:hash,termsAcceptedAt:new Date(),role:i===0?'ADMIN':'CUSTOMER'}})));
 const login=(agent:typeof admin,email:string)=>agent.post('/api/auth/login').set('Origin',origin).send({email,password});
 await request(app).get('/api/admin/overview').expect(401);
 await login(customer,c.email).expect(200);
 for(const route of ['/overview','/customers','/orders','/events','/catalog/categories'])await customer.get('/api/admin'+route).expect(403);
 await login(admin,a.email).expect(200);
 for(const route of ['/users/me/overview','/users/me/returns','/orders','/addresses','/cart','/wishlist','/support'])await admin.get('/api'+route).expect(403);
 const overview=(await admin.get('/api/admin/overview').expect(200)).body;assert.equal(overview.testMode,true);assert.equal(overview.transactionMode,'TEST');assert.equal(typeof overview.revenuePaise,'number');assert.equal(typeof overview.availableStock,'number');assert.equal(typeof overview.openSupport,'number');assert.ok(Array.isArray(overview.recent));assert.ok(Array.isArray(overview.alerts));
 const list=(await admin.get('/api/admin/customers').query({q:tag}).expect(200)).body;assert.equal(list.items.length,2);assert.equal(list.items[0].passwordHash,undefined);
 await patch('/api/admin/customers/'+a.id+'/status',{suspended:true}).expect(404);
 await admin.patch('/api/admin/customers/'+c.id+'/status').send({suspended:true}).expect(403);
 await patch('/api/admin/customers/'+c.id+'/status',{suspended:true}).expect(200);
 await customer.get('/api/users/me').expect(401);await login(customer,c.email).expect(401);
 await patch('/api/admin/customers/'+c.id+'/status',{suspended:false}).expect(200);await login(customer,c.email).expect(200);
 const o=await db.order.create({data:{userId:c.id,requestKey:tag,addressSnapshot:{recipient:'Test'},subtotalPaise:1000,shippingPaise:0,totalPaise:1000}});
 const own=(await customer.get('/api/users/me/overview').expect(200)).body;assert.equal(own.orders,1);assert.equal(own.recent.id,o.id);
 const unrelated=request.agent(app);await login(unrelated,other.email).expect(200);
 assert.equal((await unrelated.get('/api/users/me/overview').expect(200)).body.orders,0);
 assert.equal((await unrelated.get('/api/orders').expect(200)).body.items.length,0);
 await unrelated.get('/api/orders/'+o.id).expect(404);
 await unrelated.get('/api/returns/'+o.id).expect(404);
 const summary='/api/orders/'+o.id+'/documents/summary',adminDoc='/api/admin/orders/'+o.id+'/documents/';
 await request(app).get(summary).expect(401);
 await unrelated.get(summary).expect(404);
 await customer.get(adminDoc+'summary').expect(403);
 await customer.get(adminDoc+'shipping-label').expect(403);
 await admin.get(summary).expect(403);
 for(const response of [await customer.get(summary).expect(200).expect('Content-Type',/application\/pdf/),await admin.get(adminDoc+'summary').expect(200)]){
  assert.match(response.headers['content-disposition'],/attachment/);assert.match(response.headers['cache-control'],/no-store/);assert.equal(response.body.subarray(0,5).toString(),'%PDF-');
 }
 await admin.get(adminDoc+'shipping-label').expect(409);
 await admin.get(adminDoc+'packing-slip').expect(409);
 const globalOrders=(await admin.get('/api/admin/orders').query({q:o.id}).expect(200)).body.items;assert.equal(globalOrders.length,1);assert.equal(globalOrders[0].id,o.id);
 await login(unrelated,a.email).expect(200);await unrelated.get('/api/users/me/overview').expect(403);await unrelated.get('/api/admin/orders').expect(200);
 await login(unrelated,c.email).expect(200);await unrelated.get('/api/admin/orders').expect(403);assert.equal((await unrelated.get('/api/users/me/overview').expect(200)).body.recent.id,o.id);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'PACKING'}).expect(409);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'PAID'}).expect(400);
 await db.order.update({where:{id:o.id},data:{status:'PAID',paidAt:new Date()}});

 const paidOverview=(await admin.get('/api/admin/overview').expect(200)).body;

 assert.equal(paidOverview.transactionMode,'TEST');
 assert.equal(paidOverview.orders,overview.orders+1);
 assert.equal(paidOverview.paid,overview.paid+1);
 assert.equal(paidOverview.pending,overview.pending);
 assert.equal(paidOverview.revenuePaise,overview.revenuePaise+1000);

 const seriesTotal=(rows:{revenuePaise:number}[])=>
  rows.reduce((total,row)=>total+row.revenuePaise,0);

 assert.equal(
  seriesTotal(paidOverview.series),
  seriesTotal(overview.series)+1000
 );

 assert.ok(paidOverview.recent.some(
  (row:{id:string})=>row.id===o.id
 ));
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'SHIPPED',carrier:'Test',trackingNumber:'123'}).expect(409);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'PACKING'}).expect(200);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'SHIPPED'}).expect(400);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'SHIPPED',carrier:'Test carrier',trackingNumber:'123'}).expect(200);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'OUT_FOR_DELIVERY'}).expect(200);
 await patch('/api/admin/orders/'+o.id+'/fulfillment',{status:'DELIVERED'}).expect(200);
 assert.equal((await customer.get('/api/orders/'+o.id).expect(200)).body.fulfillment,'DELIVERED');
 const events=(await admin.get('/api/admin/events').expect(200)).body.items;assert.ok(events.some((e:{targetId:string;action:string})=>e.targetId===o.id&&e.action==='FULFILLMENT_DELIVERED'));
 await admin.post('/api/admin/orders/'+o.id+'/cancel').set('Origin',origin).send({}).expect(409);
});
