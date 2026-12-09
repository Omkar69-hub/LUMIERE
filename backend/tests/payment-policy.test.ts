import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  paymentTestEnvironmentAllowed
} from '../src/config/payment-policy.js';

import {
  configuredGateway
} from '../src/modules/payments/gateway.js';

const credentials={
  RAZORPAY_KEY_ID:'rzp_test_fixture',
  RAZORPAY_KEY_SECRET:'synthetic-key-secret',
  RAZORPAY_WEBHOOK_SECRET:'synthetic-webhook-secret'
};

test('missing payment credentials leave gateway disabled',()=>{
  for(const mode of ['production','development','test',undefined]){
    assert.equal(configuredGateway({NODE_ENV:mode}),undefined);
  }

  assert.equal(configuredGateway({
    NODE_ENV:'production',
    RAZORPAY_KEY_ID:'',
    RAZORPAY_KEY_SECRET:'',
    RAZORPAY_WEBHOOK_SECRET:''
  }),undefined);
});

test('complete test credentials are allowed in approved environments',()=>{
  for(const mode of ['development','test']){
    const env={...credentials,NODE_ENV:mode};

    assert.equal(paymentTestEnvironmentAllowed(env),true);
    assert.equal(configuredGateway(env)?.keyId,credentials.RAZORPAY_KEY_ID);
  }
});

test('test payment configuration is rejected in unsafe environments',()=>{
  for(const mode of ['production','staging','prodution','',undefined]){
    const env={...credentials,NODE_ENV:mode};

    assert.equal(paymentTestEnvironmentAllowed(env),false);

    assert.throws(
      ()=>configuredGateway(env),
      /requires development or test environment/
    );
  }
});

test('live payment credentials are rejected in every environment',()=>{
  for(const mode of ['development','test','production',undefined]){
    assert.throws(()=>configuredGateway({
      ...credentials,
      NODE_ENV:mode,
      RAZORPAY_KEY_ID:'rzp_live_fixture'
    }));
  }
});

test('partial payment credentials are rejected',()=>{
  for(const key of Object.keys(credentials)){
    const env:NodeJS.ProcessEnv={
      ...credentials,
      NODE_ENV:'test'
    };

    delete env[key];

    assert.throws(
      ()=>configuredGateway(env),
      /Only complete Razorpay test-mode configuration/
    );
  }
});

test('malformed keys and blank secrets are rejected',()=>{
  for(const key of ['rzp_test_','rzp_test_ ','invalid','rzp_test_a b']){
    assert.throws(()=>configuredGateway({
      ...credentials,
      NODE_ENV:'test',
      RAZORPAY_KEY_ID:key
    }));
  }

  for(const key of ['RAZORPAY_KEY_SECRET','RAZORPAY_WEBHOOK_SECRET']){
    assert.throws(()=>configuredGateway({
      ...credentials,
      NODE_ENV:'test',
      [key]:'   '
    }));
  }
});
