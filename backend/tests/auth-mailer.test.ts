import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAuthMailer} from '../src/config/mail.js';

const origin = 'https://shop.example.invalid';
const recipient = 'customer@example.invalid';
const token = 'a'.repeat(43);

const verify =
  origin + '/verify-email#token=' + token;

const reset =
  origin + '/reset-password#token=' + token;

test('send branded verification email', async () => {
  let calls = 0;

  const mail = createAuthMailer(origin, async (to, message) => {
    calls++;
    assert.equal(to, recipient);
    assert.match(message.subject, /Verify/);
    assert.ok(message.html.includes(verify));
    assert.ok(message.text.includes(verify));
    return [to];
  });

  await mail(recipient, 'VERIFY_EMAIL', verify);
  assert.equal(calls, 1);
});

test('send branded password recovery email', async () => {
  const mail = createAuthMailer(origin, async (to, message) => {
    assert.match(message.subject, /Reset/);
    assert.ok(message.html.includes(reset));
    assert.ok(message.text.includes(reset));
    return [to];
  });

  await mail(recipient, 'RESET_PASSWORD', reset);
});

test('invalid link never reaches SMTP transport', async () => {
  let calls = 0;

  const mail = createAuthMailer(origin, async () => {
    calls++;
    return [recipient];
  });

  await assert.rejects(() =>
    mail(
      recipient,
      'VERIFY_EMAIL',
      'https://external.example.invalid/verify-email#token=' + token
    )
  );

  assert.equal(calls, 0);
});

test('reject unconfirmed provider acceptance', async () => {
  const mail = createAuthMailer(origin, async () => []);

  await assert.rejects(
    () => mail(recipient, 'VERIFY_EMAIL', verify),
    /acceptance not confirmed/
  );
});

test('reject unexpected accepted recipient', async () => {
  const mail = createAuthMailer(origin, async () => [
    'other@example.invalid'
  ]);

  await assert.rejects(
    () => mail(recipient, 'VERIFY_EMAIL', verify),
    /acceptance not confirmed/
  );
});

test('reject multiple accepted recipients', async () => {
  const mail = createAuthMailer(origin, async () => [
    recipient,
    'other@example.invalid'
  ]);

  await assert.rejects(
    () => mail(recipient, 'VERIFY_EMAIL', verify),
    /acceptance not confirmed/
  );
});

test('SMTP failure propagates to authentication service', async () => {
  const mail = createAuthMailer(origin, async () => {
    throw new Error('Simulated SMTP failure');
  });

  await assert.rejects(
    () => mail(recipient, 'RESET_PASSWORD', reset),
    /Simulated SMTP failure/
  );
});
