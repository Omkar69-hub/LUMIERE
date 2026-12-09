import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  codTestEnabled,
  assertPaymentStartupPolicy
} from '../src/config/payment-policy.js';

test('COD requires explicit activation',()=>{
  for(const mode of ['development','test']){
    for(const flag of [undefined,'false','yes','1','TRUE']){
      assert.equal(codTestEnabled({
        NODE_ENV:mode,
        COD_TEST_ENABLED:flag
      }),false);
    }
  }
});

test('COD is allowed in development and test when enabled',()=>{
  for(const mode of ['development','test']){
    assert.equal(codTestEnabled({
      NODE_ENV:mode,
      COD_TEST_ENABLED:'true'
    }),true);
  }
});

test('COD is blocked in unsafe environments',()=>{
  for(const mode of ['production','staging','prodution','',undefined]){
    assert.equal(codTestEnabled({
      NODE_ENV:mode,
      COD_TEST_ENABLED:'true'
    }),false);
  }
});

test('startup rejects unsafe COD activation',()=>{
  for(const mode of ['production','staging','prodution',undefined]){
    assert.throws(
      ()=>assertPaymentStartupPolicy({
        NODE_ENV:mode,
        COD_TEST_ENABLED:'true'
      }),
      /Test COD requires development or test environment/
    );
  }
});

test('startup allows disabled COD and approved test activation',()=>{
  for(const mode of ['production','development','test',undefined]){
    for(const flag of [undefined,'false']){
      assert.doesNotThrow(()=>assertPaymentStartupPolicy({
        NODE_ENV:mode,
        COD_TEST_ENABLED:flag
      }));
    }
  }

  for(const mode of ['development','test']){
    assert.doesNotThrow(()=>assertPaymentStartupPolicy({
      NODE_ENV:mode,
      COD_TEST_ENABLED:'true'
    }));
  }
});

test('startup rejects malformed COD configuration',()=>{
  for(const flag of ['TRUE','yes','1','']){
    assert.throws(
      ()=>assertPaymentStartupPolicy({
        NODE_ENV:'development',
        COD_TEST_ENABLED:flag
      }),
      /Invalid COD test activation setting/
    );
  }
});
