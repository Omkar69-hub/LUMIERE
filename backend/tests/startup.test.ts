import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateStartup} from '../src/config/startup.js';

const local = {
  NODE_ENV: 'development',
  APP_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://fixture@127.0.0.1:1/unused'
};
const staging = {
  ...local, NODE_ENV: 'production', APP_ORIGIN: 'https://localhost:8443',
  ADMIN_MFA_REQUIRED: 'true', ADMIN_MFA_ENCRYPTION_KEY: 'aB'.repeat(32),
  SHIPPING_TEST_ENABLED: 'false', COD_TEST_ENABLED: 'false',
  ORDER_EMAIL_TEST_ENABLED: 'false', ORDER_WHATSAPP_TEST_ENABLED: 'false'
};

test('API requires an explicit, recognized environment even with all test flags off', () => {
  for (const NODE_ENV of [undefined, '', 'prodution', 'staging', 'Production', 'test ']) {
    assert.throws(() => validateStartup({...staging, NODE_ENV}), /NODE_ENV/);
  }
});

test('development, browser tests and HTTPS staging keep working', () => {
  for (const NODE_ENV of ['development', 'test']) {
    assert.equal(validateStartup({...local, NODE_ENV, SHIPPING_TEST_ENABLED:'true'}), local.APP_ORIGIN);
  }
  assert.equal(validateStartup(staging), staging.APP_ORIGIN);
});

test('startup rejects malformed origins, missing database and HTTP in production', () => {
  for (const APP_ORIGIN of [undefined, 'bad', 'ftp://example.invalid', 'https://example.invalid/path',
    'https://user@example.invalid', 'https://example.invalid?extra', 'https://example.invalid#part']) {
    assert.throws(() => validateStartup({...local, APP_ORIGIN}), /APP_ORIGIN/);
  }
  assert.throws(() => validateStartup({...local, DATABASE_URL:' '}), /DATABASE_URL/);
  assert.throws(() => validateStartup({...staging, APP_ORIGIN:local.APP_ORIGIN}), /HTTPS/);
});

test('mandatory MFA rejects absent and malformed keys without exposing values', () => {
  for (const config of [staging, {...staging, ADMIN_MFA_REQUIRED:'false'}, {...local, ADMIN_MFA_REQUIRED:'true'}]) {
    for (const ADMIN_MFA_ENCRYPTION_KEY of [undefined, '', 'f'.repeat(63), 'z'.repeat(64), '0'.repeat(65)]) {
      assert.throws(() => validateStartup({...config, ADMIN_MFA_ENCRYPTION_KEY}),
        {message:'Configure a 32-byte hexadecimal MFA encryption key.'});
    }
  }
});

test('startup blocks simulated commerce in production and rejects ambiguous flags', () => {
  for (const key of ['SHIPPING_TEST_ENABLED','ORDER_EMAIL_TEST_ENABLED','ORDER_WHATSAPP_TEST_ENABLED','COD_TEST_ENABLED']) {
    assert.throws(() => validateStartup({...staging, [key]:'true'}), /development or test/);
    assert.throws(() => validateStartup({...local, [key]:'YES'}), /Invalid/);
  }
  assert.throws(() => validateStartup({...local, ADMIN_MFA_REQUIRED:'1'}), /ADMIN_MFA_REQUIRED/);
});
