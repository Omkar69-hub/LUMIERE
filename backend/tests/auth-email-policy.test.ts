import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  authEmailDeliveryAllowed,
  configuredMailer
} from '../src/config/mail.js';

const origin='https://shop.example.invalid';

const smtp={
  SMTP_HOST:'127.0.0.1',
  SMTP_PORT:'465',
  SMTP_USER:'sender@example.invalid',
  SMTP_PASS:'synthetic-password',
  SMTP_FROM:'sender@example.invalid'
};

test('production authentication email is disabled by default',()=>{
  for(const flag of [undefined,'false']){
    const env={
      ...smtp,
      NODE_ENV:'production',
      AUTH_EMAIL_PRODUCTION_ENABLED:flag
    };

    assert.equal(authEmailDeliveryAllowed(env),false);
    assert.equal(configuredMailer(origin,env),undefined);
  }
});

test('development and test retain existing SMTP behavior',()=>{
  for(const mode of ['development','test']){
    assert.equal(authEmailDeliveryAllowed({NODE_ENV:mode}),true);
    assert.equal(
      typeof configuredMailer(origin,{...smtp,NODE_ENV:mode}),
      'function'
    );
    assert.equal(configuredMailer(origin,{NODE_ENV:mode}),undefined);
  }
});

test('unknown and missing environments cannot initialize authentication email',()=>{
  for(const mode of [undefined,'staging','prodution','']){
    const env={...smtp,NODE_ENV:mode};

    assert.equal(authEmailDeliveryAllowed(env),false);
    assert.equal(configuredMailer(origin,env),undefined);
  }
});

test('invalid activation settings are rejected',()=>{
  for(const flag of ['TRUE','yes','1','']){
    assert.throws(
      ()=>authEmailDeliveryAllowed({
        NODE_ENV:'production',
        AUTH_EMAIL_PRODUCTION_ENABLED:flag
      }),
      /Invalid authentication email activation setting/
    );
  }
});

test('production activation cannot be enabled outside production',()=>{
  for(const mode of ['development','test','staging',undefined]){
    assert.throws(
      ()=>configuredMailer(origin,{
        ...smtp,
        NODE_ENV:mode,
        AUTH_EMAIL_PRODUCTION_ENABLED:'true'
      }),
      /requires production environment/
    );
  }
});

test('production activation rejects missing or blank SMTP configuration',()=>{
  for(const key of ['SMTP_HOST','SMTP_USER','SMTP_PASS','SMTP_FROM']){
    for(const value of [undefined,'','   ']){
      const env:NodeJS.ProcessEnv={
        ...smtp,
        NODE_ENV:'production',
        AUTH_EMAIL_PRODUCTION_ENABLED:'true',
        [key]:value
      };

      assert.throws(
        ()=>configuredMailer(origin,env),
        /requires complete SMTP configuration/
      );
    }
  }
});

test('explicit production activation rejects invalid SMTP port',()=>{
  assert.throws(
    ()=>configuredMailer(origin,{
      ...smtp,
      SMTP_PORT:'invalid',
      NODE_ENV:'production',
      AUTH_EMAIL_PRODUCTION_ENABLED:'true'
    }),
    /Invalid SMTP port/
  );
});

test('explicit production activation initializes configured sender',()=>{
  assert.equal(
    typeof configuredMailer(origin,{
      ...smtp,
      NODE_ENV:'production',
      AUTH_EMAIL_PRODUCTION_ENABLED:'true'
    }),
    'function'
  );
});
