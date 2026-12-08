import {test} from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';

import {
  configuredEmailSender,
  readSmtpConfiguration
} from '../src/config/smtp.js';

const fixture = {
  SMTP_HOST: 'smtp.example.invalid',
  SMTP_PORT: '465',
  SMTP_USER: 'sender@example.invalid',
  SMTP_PASS: 'synthetic-test-password',
  SMTP_FROM: 'LUMIERE <sender@example.invalid>'
};

const recipient = 'customer@example.invalid';

const message = {
  subject: 'Synthetic email test',
  text: 'Plain text test',
  html: '<p>HTML test</p>'
};

test('configured sender passes secure options and exact message fields', async t => {
  let calls = 0;

  t.mock.method(
    nodemailer,
    'createTransport',
    (options: unknown) => {
      assert.deepEqual(
        options,
        readSmtpConfiguration(fixture)?.options
      );

      return {
        sendMail: async (payload: unknown) => {
          calls++;

          assert.deepEqual(payload, {
            from: fixture.SMTP_FROM,
            to: {address: recipient, name: ''},
            subject: message.subject,
            text: message.text,
            html: message.html
          });

          return {accepted: [recipient]};
        }
      };
    }
  );

  const send = configuredEmailSender(fixture);

  assert.ok(send);

  const accepted = await send(recipient, {
    ...message,
    ...{bcc: 'unexpected@example.invalid'}
  });

  assert.deepEqual(accepted, [recipient]);
  assert.equal(calls, 1);
});

test('incomplete SMTP configuration never creates a transport', t => {
  let calls = 0;

  t.mock.method(nodemailer, 'createTransport', () => {
    calls++;
    throw new Error('Transport must not be created');
  });

  assert.equal(
    configuredEmailSender({...fixture,SMTP_PASS:''}),
    undefined
  );

  assert.equal(calls, 0);
});

test('transport failure propagates without automatic retries', async t => {
  let calls = 0;

  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async () => {
      calls++;
      throw new Error('Synthetic transport failure');
    }
  }));

  const send = configuredEmailSender(fixture);

  assert.ok(send);

  await assert.rejects(
    () => send(recipient,message),
    /Synthetic transport failure/
  );

  assert.equal(calls, 1);
});
