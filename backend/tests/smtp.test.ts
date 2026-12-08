import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  readSmtpConfiguration,
  assertAcceptedRecipient
} from '../src/config/smtp.js';

const fixture = {
  SMTP_HOST: 'smtp.example.invalid',
  SMTP_USER: 'sender@example.invalid',
  SMTP_PASS: 'synthetic-test-password',
  SMTP_FROM: 'LUMIERE <sender@example.invalid>'
};

test('SMTP port 465 requires implicit TLS', () => {
  const config = readSmtpConfiguration({
    ...fixture,
    SMTP_PORT: '465'
  });

  assert.ok(config);
  assert.equal(config.options.port, 465);
  assert.equal(config.options.secure, true);
  assert.equal(config.options.tls.rejectUnauthorized, true);
});

test('SMTP port 587 requires STARTTLS', () => {
  const config = readSmtpConfiguration({
    ...fixture,
    SMTP_PORT: '587'
  });

  assert.ok(config);
  assert.equal(config.options.secure, false);
  assert.equal(config.options.requireTLS, true);
  assert.equal(config.options.tls.rejectUnauthorized, true);
});

test('SMTP defaults to secure STARTTLS configuration', () => {
  const config = readSmtpConfiguration(fixture);

  assert.ok(config);
  assert.equal(config.options.port, 587);
  assert.equal(config.options.requireTLS, true);
});

test('SMTP rejects invalid ports', () => {
  for (const SMTP_PORT of [
    '0', '-1', '65536', '1.5', 'invalid'
  ]) {
    assert.throws(
      () => readSmtpConfiguration({...fixture,SMTP_PORT}),
      /Invalid SMTP port/
    );
  }
});

test('incomplete SMTP configuration disables sender creation', () => {
  for (const key of Object.keys(fixture)) {
    assert.equal(
      readSmtpConfiguration({...fixture,[key]:''}),
      undefined
    );
  }

  assert.equal(readSmtpConfiguration({}), undefined);
});

test('SMTP disables filesystem and URL access', () => {
  const config = readSmtpConfiguration(fixture);

  assert.ok(config);
  assert.equal(config.options.disableFileAccess,true);
  assert.equal(config.options.disableUrlAccess,true);
});

test('SMTP applies bounded connection and socket timeouts', () => {
  const config = readSmtpConfiguration(fixture);

  assert.ok(config);
  assert.equal(config.options.connectionTimeout,10000);
  assert.equal(config.options.greetingTimeout,10000);
  assert.equal(config.options.socketTimeout,20000);
});

test('accept exactly one matching recipient', () => {
  assert.doesNotThrow(() =>
    assertAcceptedRecipient(
      'customer@example.invalid',
      [' CUSTOMER@example.invalid ']
    )
  );
});

test('reject missing, different or multiple accepted recipients', () => {
  const recipient='customer@example.invalid';

  for(const accepted of [
    [],
    ['other@example.invalid'],
    [recipient,recipient]
  ]){
    assert.throws(
      ()=>assertAcceptedRecipient(recipient,accepted),
      /acceptance not confirmed/
    );
  }
});
