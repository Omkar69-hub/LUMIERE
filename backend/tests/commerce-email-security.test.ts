import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateCommerceEmailOrigin} from '../src/modules/commerce/email-origin.js';
import {renderOrderEmail,type OrderEmailInput} from '../src/modules/orders/email-template.js';
import {renderReturnEmail} from '../src/modules/commerce/return-email.js';
import {renderRefundEmail} from '../src/modules/commerce/refund-email.js';

const orderId = '12345678-1234-1234-1234-123456789abc';

const base: OrderEmailInput = {
  event: 'CONFIRMED',
  orderId,
  customerName: 'Test Customer',
  paymentMethod: 'COD',
  subtotalPaise: 149900,
  shippingPaise: 0,
  discountPaise: 0,
  totalPaise: 149900,
  carrier: null,
  trackingNumber: null,
  origin: 'https://shop.example.invalid',
  items: []
};

test('allow secure configured website origin', () => {
  assert.equal(
    validateCommerceEmailOrigin(base.origin).origin,
    base.origin
  );
});

test('allow loopback development origins', () => {
  for (const origin of [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://[::1]:5173'
  ]) {
    assert.equal(
      validateCommerceEmailOrigin(origin).origin,
      origin
    );
  }
});

const invalidOrigins = [
  'http://shop.example.invalid',
  'https://user:password@shop.example.invalid',
  'https://shop.example.invalid/unexpected',
  'https://shop.example.invalid?redirect=external',
  'https://shop.example.invalid#fragment',
  'javascript:alert(1)',
  'not-a-url',
  'http://localhost.external.invalid:5173'
];

test('order emails reject unsafe origins', () => {
  for (const origin of invalidOrigins) {
    assert.throws(() => renderOrderEmail({...base,origin}));
  }
});

test('return emails reject unsafe origins', () => {
  for (const origin of invalidOrigins) {
    assert.throws(() =>
      renderReturnEmail(
        'RETURN_REQUESTED',orderId,'Test Customer',origin
      )
    );
  }
});

test('refund emails reject unsafe origins', () => {
  for (const origin of invalidOrigins) {
    assert.throws(() =>
      renderRefundEmail(
        'REFUND_COD_APPROVED',
        orderId,'Test Customer',origin,149900
      )
    );
  }
});

test('secure commerce links retain test disclaimers', () => {
  const messages = [
    renderOrderEmail(base),
    renderReturnEmail(
      'RETURN_REQUESTED',orderId,'Test Customer',base.origin
    ),
    renderRefundEmail(
      'REFUND_COD_APPROVED',
      orderId,'Test Customer',base.origin,149900
    )
  ];

  for (const message of messages) {
    assert.ok(message.html.includes(base.origin+'/orders/'+orderId));
    assert.match(message.subject,/^\[TEST\]/);
    assert.match(message.text,/Development test only/);
  }
});
