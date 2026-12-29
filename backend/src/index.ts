import 'dotenv/config';
import {validateStartup} from './config/startup.js';
import { createApp } from './app.js';
import { configuredGateway } from './modules/payments/gateway.js';
import { configuredMailer } from './config/mail.js';
import {startOrderNotificationWorker} from './modules/orders/notifications.js';
const origin=validateStartup();
createApp(origin,configuredMailer(origin),configuredGateway(),process.env.TRUSTED_PROXY_IP).listen(Number(process.env.PORT||3001),process.env.HOST||'127.0.0.1',()=>console.log('LUMIÈRE API started'));

startOrderNotificationWorker(origin);
