import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderReturnEmail,isReturnEvent} from '../src/modules/commerce/return-email.js';
test('return messages are test-only, escaped and distinguish inspection from refund',()=>{
 for(const event of ["RETURN_REQUESTED","RETURN_APPROVED","RETURN_REJECTED","RETURN_PICKUP_SCHEDULED","RETURN_PICKED_UP","RETURN_RECEIVED","RETURN_INSPECTED"]){
  if(!isReturnEvent(event))throw Error('Missing event');
  const e=renderReturnEmail(event,'12345678-abcd','<script>','http://localhost:5173',{date:'2099-01-01',carrier:'<Courier>',reference:'TEST'});
  assert.match(e.subject,/^\[TEST\]/);assert.match(e.html,/&lt;script&gt;/);assert.doesNotMatch(e.html,/<script>/);assert.match(e.text,/No real pickup or refund/);assert.match(e.html,/\/orders\/12345678-abcd/);
  if(event==='RETURN_INSPECTED')assert.match(e.text,/does not confirm any refund/);
 }
 assert.equal(isReturnEvent('DELIVERED'),false);
});
