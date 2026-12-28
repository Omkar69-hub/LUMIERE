import 'dotenv/config';
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import {createApp} from '../src/app.js';
import {db} from '../src/config/database.js';
import {digest, hashPassword, randomToken} from '../src/utils/security.js';

if (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
  throw new Error('Use an isolated test database.');
}

const origin = 'https://shop.example.invalid';
const app = createApp(origin);
const post = (name: string) => request(app).post('/api/auth/' + name).set('Origin', origin);
const ids: string[] = [];

async function fixture(role: 'ADMIN' | 'CUSTOMER') {
  const email = randomUUID() + '@example.invalid';
  const password = randomToken();
  const user = await db.user.create({data: {
    email, name: 'Session fixture', mobile: '9999999999', role,
    passwordHash: await hashPassword(password), termsAcceptedAt: new Date()
  }});
  ids.push(user.id);
  return {id: user.id, login: {email, password}};
}

after(async () => {
  try {
    if (ids.length) await db.user.deleteMany({where: {id: {in: ids}}});
  } finally {
    await db.$disconnect();
  }
});

function blocked(response: request.Response) {
  assert.equal(response.status, 429);
  const delay = Number(response.headers['retry-after']);
  assert.ok(Number.isInteger(delay) && delay > 0 && delay <= 900);
  assert.match(response.headers['cache-control'], /no-store/);
  assert.equal(typeof response.body.error, 'string');
}

// Empty payloads exercise middleware before any password check or email delivery.
test('login and registration share ten requests, separate from the five recovery requests', async () => {
  const local = createApp(origin);
  const submit = (route: string) =>
    request(local).post('/api/auth/' + route).set('Origin', origin).send({});
  for (let i = 0; i < 10; i++) await submit(i % 2 ? 'login' : 'register').expect(400);
  blocked(await submit('login'));
  blocked(await submit('register'));
  for (const route of ['forgot-password', 'verify-email', 'reset-password', 'resend-verification', 'forgot-password']) {
    await submit(route).expect(route === 'resend-verification' ? 401 : 400);
  }
  blocked(await submit('forgot-password'));
  blocked(await submit('reset-password'));
});

test('only signed-in administrators reach the five-request MFA limit', async () => {
  const verify = () => post('admin-mfa/verify');
  await verify().send({}).expect(401);
  const customer = await fixture('CUSTOMER');
  const client = request.agent(app);
  await client.post('/api/auth/login').set('Origin', origin).send(customer.login).expect(200);
  await client.post('/api/auth/admin-mfa/verify').set('Origin', origin).send({}).expect(403);
  const admin = await fixture('ADMIN');
  const operator = request.agent(app);
  await operator.post('/api/auth/login').set('Origin', origin).send(admin.login).expect(200);
  const attempt = () => operator.post('/api/auth/admin-mfa/verify').set('Origin', origin).send({});
  for (let i = 0; i < 5; i++) await attempt().expect(400);
  blocked(await attempt());
  assert.equal(await db.session.count({where: {userId: admin.id, mfaVerifiedAt: {not: null}}}), 0);
});

test('production cookies use host-only scope, secure flags and explicit lifetime only for remember me', async t => {
  const user = await fixture('CUSTOMER');
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = 'production';
  for (const remember of [false, true]) {
    const result = await post('login').send({...user.login, remember}).expect(200);
    const [name, ...attributes] = result.headers['set-cookie'][0].split('; ');
    assert.ok(name.startsWith('__Host-lumiere_session='));
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(attributes.includes(flag));
    assert.ok(!attributes.some((v: string) => /^domain=/i.test(v)));
    assert.equal(attributes.some((v: string) => v.startsWith('Max-Age=')), remember);
    assert.equal(attributes.some((v: string) => v.startsWith('Expires=')), remember);
    if (remember) assert.ok(attributes.includes('Max-Age=2592000'));
    const row = await db.session.findUniqueOrThrow({where: {tokenHash: digest(name.split('=')[1])}});
    const lifetime = row.expiresAt.getTime() - Date.now();
    assert.ok(Math.abs(lifetime - (remember ? 30 : 1) * 86400000) < 30000);
  }
});

test('sign-in rotates the current session, logout revokes only that device, reset revokes both', async () => {
  const user = await fixture('CUSTOMER');
  async function signIn(cookie?: string) {
    const login = post('login');
    if (cookie) login.set('Cookie', cookie);
    const result = await login.send(user.login).expect(200);
    return result.headers['set-cookie'][0].split(';')[0] as string;
  }
  const check = (cookie: string, expected: number) =>
    request(app).get('/api/users/me').set('Cookie', cookie).expect(expected);
  const a = await signIn();
  const b = await signIn();
  const rotated = await signIn(a);
  await check(a, 401);
  await check(rotated, 200);
  await post('logout').set('Cookie', rotated).expect(204);
  await check(rotated, 401);
  await check(b, 200);
  const c = await signIn();
  const token = randomToken();
  const password = randomToken();
  const expiresAt = new Date(Date.now() + 60000);
  await db.authToken.createMany({data: [token, randomToken()].map(value => ({
    userId: user.id, tokenHash: digest(value), purpose: 'RESET_PASSWORD' as const, expiresAt
  }))});
  await post('reset-password').send({token, password, confirmPassword: password}).expect(200);
  await check(b, 401);
  await check(c, 401);
  assert.equal(await db.authToken.count({where: {userId: user.id, purpose: 'RESET_PASSWORD'}}), 0);
});
