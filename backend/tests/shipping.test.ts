import {test} from 'node:test';
import assert from 'node:assert/strict';
import {testShipping,shippingTestEnabled} from '../src/modules/orders/shipping.js';
test('mock shipping uses explicit zones, subtotal threshold and India-local calendar dates',()=>{
 const now=new Date('2026-11-27T20:00:00Z');
 assert.deepEqual(testShipping('411001','IN',149900,now),{shippingPaise:4900,estimate:{zone:'A',earliestDate:'2026-11-30',latestDate:'2026-12-02',testMode:true}});
 assert.deepEqual(testShipping('110001','IN',299899,now),{shippingPaise:7900,estimate:{zone:'B',earliestDate:'2026-12-02',latestDate:'2026-12-05',testMode:true}});
 assert.equal(testShipping('110001','IN',299900,now).shippingPaise,0);
 assert.equal(testShipping('431001','IN',300000,now).shippingPaise,0);
 assert.throws(()=>testShipping('000000','IN',10000,now));
 assert.throws(()=>testShipping('411001','US',10000,now));
});

test('mock shipping requires an explicit test or development environment and opt-in', () => {
  for (const NODE_ENV of ['development', 'test']) {
    assert.equal(shippingTestEnabled({NODE_ENV, SHIPPING_TEST_ENABLED: 'true'}), true);
    for (const SHIPPING_TEST_ENABLED of [undefined, '', 'false', 'TRUE', '1']) {
      assert.equal(shippingTestEnabled({NODE_ENV, SHIPPING_TEST_ENABLED}), false);
    }
  }
  for (const NODE_ENV of [undefined, '', 'production', 'prodution', 'staging', 'Test', 'test ']) {
    assert.equal(shippingTestEnabled({NODE_ENV, SHIPPING_TEST_ENABLED: 'true'}), false);
  }
});
