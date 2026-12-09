import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  notificationTestEnvironmentAllowed,
  assertNotificationStartupPolicy
} from '../src/config/notification-policy.js';

test('allow test notifications in development and test', () => {
  for(const NODE_ENV of ['development','test']){
    assert.equal(
      notificationTestEnvironmentAllowed({NODE_ENV}),
      true
    );
  }
});

test('block test notifications in unknown or production environments', () => {
  for(const NODE_ENV of [
    'production','prodution','prod','staging','Production',''
  ]){
    assert.equal(
      notificationTestEnvironmentAllowed({NODE_ENV}),
      false
    );
  }

  assert.equal(notificationTestEnvironmentAllowed({}),false);
});

test('allow startup when test notifications are disabled', () => {
  assert.doesNotThrow(() =>
    assertNotificationStartupPolicy({
      NODE_ENV:'production',
      ORDER_EMAIL_TEST_ENABLED:'false',
      ORDER_WHATSAPP_TEST_ENABLED:'false'
    })
  );

  assert.doesNotThrow(() =>
    assertNotificationStartupPolicy({})
  );
});

test('reject unsafe startup with either test notification channel enabled', () => {
  for(const NODE_ENV of [
    'production','prodution','staging',undefined
  ]){
    for(const key of [
      'ORDER_EMAIL_TEST_ENABLED',
      'ORDER_WHATSAPP_TEST_ENABLED'
    ]){
      assert.throws(
        ()=>assertNotificationStartupPolicy({
          NODE_ENV,
          [key]:'true'
        }),
        /Test notifications require/
      );
    }
  }
});

test('allow explicitly enabled test channels in approved environments', () => {
  for(const NODE_ENV of ['development','test']){
    assert.doesNotThrow(() =>
      assertNotificationStartupPolicy({
        NODE_ENV,
        ORDER_EMAIL_TEST_ENABLED:'true',
        ORDER_WHATSAPP_TEST_ENABLED:'true'
      })
    );
  }
});
