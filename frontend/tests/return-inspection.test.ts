import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ReturnInspectionItem} from '../src/features/admin/ReturnInspection';

const complete={
 id:'item',name:'Linen shirt',sku:'LINEN-01',size:'M',color:'Sand',
 quantity:3,inspected:3,sellableQuantity:2,damagedQuantity:1,
 records:[
  {id:'first',sellableQuantity:2,damagedQuantity:0,reason:'Seals intact',inspector:'Fixture inspector',createdAt:'2026-01-01T12:00:00.000Z'},
  {id:'second',sellableQuantity:0,damagedQuantity:1,reason:'Torn seam',inspector:null,createdAt:'2026-01-01T13:00:00.000Z'}
 ]
};
const render=(item:typeof complete)=>renderToStaticMarkup(createElement(ReturnInspectionItem,{item,busy:false,onRecord:()=>{}}));

test('completed inspection shows both saved records and has no form controls',()=>{
 const html=render(complete);
 for(const value of ['Linen shirt \u00b7 M / Sand','SKU LINEN-01 \u00b7 Inspected 3 of 3','Sellable 2 \u00b7 Damaged 1','Seals intact','Torn seam','Fixture inspector','Not recorded','IST'])
  assert.ok(html.includes(value),value);
 assert.equal((html.match(/<time /g)??[]).length,2);
 assert.doesNotMatch(html,/<(?:form|input|select|button)\b/);
});

test('a partial inspection preserves the saved entry and remaining quantity limit',()=>{
 const html=render({...complete,inspected:2,damagedQuantity:0,records:complete.records.slice(0,1)});
 assert.match(html,/Seals intact/);
 assert.match(html,/max="1"/);
 assert.match(html,/Record inspection/);
});

test('an item without ledger entries does not display a fabricated inspection',()=>{
 const html=render({...complete,inspected:0,sellableQuantity:0,damagedQuantity:0,records:[]});
 assert.match(html,/Inspected 0 of 3/);
 assert.doesNotMatch(html,/Saved inspection records|<time /);
});
