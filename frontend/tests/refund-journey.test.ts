import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ReturnJourney} from '../src/features/orders/ReturnPanel';
import type {ReturnRequest} from '../src/features/orders/api';

const request:ReturnRequest={
 id:'return-fixture',orderId:'order-fixture',reason:'Fixture return',status:'RECEIVED',
 reviewNote:'Prior approval note',createdAt:'2026-11-22T06:00:00Z',reasonCategory:'QUALITY',
 pickupStatus:'NONE',pickupDate:null,pickupCarrier:null,pickupReference:null
};
const history=[
 {id:'approval',action:'REFUND_COD_APPROVED',createdAt:'2026-11-23T06:00:00Z'},
 {id:'settlement',action:'REFUND_COD_SIMULATED_SETTLED',createdAt:'2026-11-24T06:00:00Z'}
];
const journey=(actions:typeof history)=>renderToStaticMarkup(createElement(ReturnJourney,{
 request,history:actions,inspection:{inspected:1,ordered:1},refund:{status:'SIMULATED_SETTLED',amountPaise:154800}
}));

test('return journey displays distinct COD milestones and separates the saved note from current status',()=>{
 const html=journey(history);
 assert.match(html,/<strong>Current return status<\/strong> Received/);
 assert.match(html,/<strong>Recorded review note<\/strong> Prior approval note/);
 assert.match(html,/<li>Simulated COD refund approved/);
 assert.match(html,/<li>Simulated COD settlement recorded/);
 assert.ok(html.indexOf('Simulated COD refund approved')<html.indexOf('Simulated COD settlement recorded'));
 assert.match(html,/\u20b91,548/);
});

test('customer-facing review copy avoids internal event wording and unknown codes',()=>{
 const html=journey([
  {id:'online-review',action:'REFUND_REVIEW',createdAt:request.createdAt},
  {id:'unexpected',action:'INTERNAL_FIXTURE',createdAt:request.createdAt}
 ]);
 assert.match(html,/<li>Online test refund status being checked/);
 assert.match(html,/<li>Return updated/);
 assert.doesNotMatch(html,/REFUND_REVIEW|INTERNAL_FIXTURE/);
});
