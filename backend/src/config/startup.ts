import {assertMfaKey} from '../modules/auth/totp.js';
import {assertNotificationStartupPolicy} from './notification-policy.js';
import {assertPaymentStartupPolicy} from './payment-policy.js';

// Validate before binding the HTTP listener or starting any background worker.
export function validateStartup(env: NodeJS.ProcessEnv = process.env): string {
  const {NODE_ENV: mode, APP_ORIGIN: origin} = env;
  if (mode !== 'development' && mode !== 'test' && mode !== 'production') {
    throw new Error('Set NODE_ENV explicitly to development, test or production.');
  }

  if (!env.DATABASE_URL?.trim() || !origin || !URL.canParse(origin) ||
      !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin) {
    throw new Error('Configure DATABASE_URL and APP_ORIGIN (HTTP or HTTPS origin only).');
  }

  if (mode === 'production' && !origin.startsWith('https://')) {
    throw new Error('Production requires HTTPS.');
  }

  for (const key of ['ADMIN_MFA_REQUIRED', 'SHIPPING_TEST_ENABLED',
                     'ORDER_EMAIL_TEST_ENABLED', 'ORDER_WHATSAPP_TEST_ENABLED']) {
    const flag = env[key];
    if (flag !== undefined && flag !== 'true' && flag !== 'false') {
      throw new Error('Invalid boolean setting for ' + key + '.');
    }
  }

  assertNotificationStartupPolicy(env);
  assertPaymentStartupPolicy(env);
  if (mode === 'production' && env.SHIPPING_TEST_ENABLED === 'true') {
    throw new Error('Test shipping requires development or test environment.');
  }
  if (mode === 'production' || env.ADMIN_MFA_REQUIRED === 'true') {
    assertMfaKey(env.ADMIN_MFA_ENCRYPTION_KEY);
  }
  return origin;
}
