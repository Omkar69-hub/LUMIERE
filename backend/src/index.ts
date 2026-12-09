import {assertPaymentStartupPolicy} from './config/payment-policy.js';
import {assertNotificationStartupPolicy} from './config/notification-policy.js';
import 'dotenv/config';
import { createApp } from './app.js';
import { configuredGateway } from './modules/payments/gateway.js';
import { configuredMailer } from './config/mail.js';
import {startOrderNotificationWorker} from './modules/orders/notifications.js';
const origin=process.env.APP_ORIGIN;
if(!origin||!process.env.DATABASE_URL||new URL(origin).origin!==origin)throw new Error('Configure DATABASE_URL and APP_ORIGIN (origin only).');
if(process.env.NODE_ENV==='production'&&!origin.startsWith('https://'))throw new Error('Production requires HTTPS.');
assertNotificationStartupPolicy();
assertPaymentStartupPolicy();
createApp(origin,configuredMailer(origin),configuredGateway(),process.env.TRUSTED_PROXY_IP).listen(Number(process.env.PORT||3001),process.env.HOST||'127.0.0.1',()=>console.log('LUMIÈRE API started'));

startOrderNotificationWorker(origin);
