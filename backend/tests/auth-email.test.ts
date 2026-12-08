import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderAuthEmail} from '../src/modules/auth/email-template.js';

const origin = 'https://shop.example.invalid';
const token = 'a'.repeat(43);
const verify = origin + '/verify-email#token=' + token;
const reset = origin + '/reset-password#token=' + token;

test('branded verification email', () => {
  const result = renderAuthEmail('VERIFY_EMAIL', verify, origin);
  assert.match(result.subject, /Verify/);
  assert.match(result.html, /VERIFY MY EMAIL/);
  assert.match(result.text, /24 hours/);
  assert.ok(result.html.includes(verify));
  assert.ok(result.text.includes(verify));
});

test('branded password recovery email', () => {
  const result = renderAuthEmail('RESET_PASSWORD', reset, origin);
  assert.match(result.subject, /Reset/);
  assert.match(result.html, /RESET PASSWORD/);
  assert.match(result.text, /30 minutes/);
  assert.ok(result.html.includes(reset));
});

test('reject external authentication link', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      'https://external.example.invalid/verify-email#token=' + token,
      origin
    )
  );
});

test('reject deceptive hostname', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      origin + '.external.invalid/verify-email#token=' + token,
      origin
    )
  );
});

test('reject javascript link', () => {
  assert.throws(() =>
    renderAuthEmail('VERIFY_EMAIL', 'javascript:alert(1)', origin)
  );
});

test('reject incorrect authentication purpose', () => {
  assert.throws(() =>
    renderAuthEmail('VERIFY_EMAIL', reset, origin)
  );
});

test('reject malformed token', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      origin + '/verify-email#token=invalid',
      origin
    )
  );
});

test('reject injected token content', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      verify + '"><script>alert(1)</script>',
      origin
    )
  );
});

test('reject unexpected query parameters', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      origin + '/verify-email?redirect=external#token=' + token,
      origin
    )
  );
});

test('reject credentials embedded in link', () => {
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      'https://user:password@shop.example.invalid/verify-email#token=' + token,
      origin
    )
  );
});

test('reject insecure public origin', () => {
  const insecure = 'http://shop.example.invalid';
  assert.throws(() =>
    renderAuthEmail(
      'VERIFY_EMAIL',
      insecure + '/verify-email#token=' + token,
      insecure
    )
  );
});

test('allow local development origin', () => {
  const local = 'http://localhost:5173';
  const link = local + '/verify-email#token=' + token;
  assert.ok(renderAuthEmail('VERIFY_EMAIL', link, local).html.includes(link));
});

test('authentication email contains no external tracking assets', () => {
  const result = renderAuthEmail('VERIFY_EMAIL', verify, origin);
  assert.doesNotMatch(result.html, /<img|<script|<iframe/i);
});
