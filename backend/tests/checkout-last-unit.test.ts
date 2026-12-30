import 'dotenv/config';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {db} from '../src/config/database.js';
import {hashPassword} from '../src/utils/security.js';

if (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
  throw new Error('Use an isolated test database.');
}

test('two customers competing for the last unit reserve it once and cancellation releases it once', async t => {
  const tag = randomUUID();
  const emails = ['first', 'second'].map(label => label + '-' + tag + '@example.invalid');
  const testEnv = {NODE_ENV: 'test', COD_TEST_ENABLED: 'true', SHIPPING_TEST_ENABLED: 'false'};
  for (const [key, value] of Object.entries(testEnv)) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    process.env[key] = value;
  }

  const orders = {user: {email: {in: emails}}};
  t.after(async () => {
    try {
      await db.$transaction([
        db.orderItem.deleteMany({where: {order: orders}}),
        db.order.deleteMany({where: orders}),
        db.user.deleteMany({where: {email: {in: emails}}}),
        db.product.deleteMany({where: {slug: tag}}),
        db.category.deleteMany({where: {slug: tag}}),
        db.brand.deleteMany({where: {slug: tag}})
      ]);
    } finally {
      await db.$disconnect();
    }
  });

  const origin = 'http://localhost:5173';
  const app = createApp(origin);
  const price = 150000;
  const product = await db.product.create({
    data: {
      name: 'Stock fixture', slug: tag, description: 'Test only', published: true, pricePaise: price,
      category: {create: {slug: tag, name: 'Test category'}},
      brand: {create: {slug: tag, name: 'Test brand'}},
      variants: {create: {sku: tag, size: 'M', color: 'Ivory', stock: 1}}
    },
    include: {variants: true}
  });
  const variantId = product.variants[0].id;
  const stock = async () => (await db.productVariant.findUniqueOrThrow({where: {id: variantId}})).stock;
  const password = randomUUID();
  const passwordHash = await hashPassword(password);
  async function buyer(email: string) {
    const user = await db.user.create({data: {
      name: 'Checkout fixture', email, mobile: '9999999999', passwordHash,
      termsAcceptedAt: new Date(), emailVerifiedAt: new Date()
    }});
    const client = request.agent(app);
    const post = (url: string, data: object) => client.post(url).set('Origin', origin).send(data);
    await post('/api/auth/login', {email, password}).expect(200);
    const address = await post('/api/addresses', {
      recipient: 'Test buyer', line1: 'Fixture street', city: 'Pune', state: 'Maharashtra', postalCode: '411001'
    }).expect(201);
    await client.put('/api/cart/items').set('Origin', origin).send({variantId, quantity: 1}).expect(200);
    const addressId: string = address.body.id;
    const quote = await post('/api/orders/quote', {addressId}).expect(200);
    assert.equal(quote.body.totalPaise, price);
    const body = {addressId, requestKey: randomUUID(), expectedTotalPaise: price, paymentMethod: 'COD'};
    return {client, post, body, id: user.id, submit: () => post('/api/orders', body)};
  }
  const buyers = [await buyer(emails[0]), await buyer(emails[1])];
  await buyers[0].post('/api/orders/quote', {addressId: buyers[1].body.addressId}).expect(404);
  await buyers[0].post('/api/orders', {...buyers[0].body, addressId: buyers[1].body.addressId}).expect(404);
  assert.equal(await stock(), 1);

  const attempts = await Promise.all(buyers.map(b => b.submit()));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
  const index = attempts.findIndex(r => r.status === 201);
  const winner = buyers[index], other = buyers[1 - index];
  const id: string = attempts[index].body.id;
  const saved = await db.order.findMany({where: orders, select: {id: true, userId: true, transactionMode: true}});
  assert.deepEqual(saved, [{id, userId: winner.id, transactionMode: 'TEST'}]);
  assert.equal(await stock(), 0);
  assert.equal((await winner.client.get('/api/cart').expect(200)).body.items.length, 0);
  const bag = (await other.client.get('/api/cart').expect(200)).body;
  assert.equal(bag.items.length, 1);
  assert.equal(bag.items[0].available, false);
  assert.equal(bag.subtotalPaise, 0);
  await other.post('/api/orders/quote', {addressId: other.body.addressId}).expect(409);
  await other.client.get('/api/orders/' + id).expect(404);
  const cancel = '/api/orders/' + id + '/cancel';
  await other.post(cancel, {}).expect(409);
  assert.equal(await stock(), 0);

  const cancellations = await Promise.all([winner.post(cancel, {}), winner.post(cancel, {})]);
  assert.deepEqual(cancellations.map(r => r.status).sort(), [204, 409]);
  assert.equal(await stock(), 1);
  const moves = await db.stockMovement.findMany({where: {variantId}});
  assert.equal(moves.length, 2);
  assert.ok(moves.some(m => m.orderId === id && m.kind === 'ORDER_RESERVED' && m.availableDelta === -1));
  assert.ok(moves.some(m => m.orderId === id && m.kind === 'ORDER_CANCELLED' && m.availableDelta === 1));
  assert.equal((await winner.submit().expect(201)).body.status, 'CANCELLED');
  assert.equal(await stock(), 1);
  await other.submit().expect(201);
  assert.equal(await stock(), 0);
  assert.equal(await db.order.count({where: {...orders, status: 'PENDING_PAYMENT'}}), 1);
});
