import { test } from 'node:test';
import assert from 'node:assert/strict';
import {progression} from './progression.mjs';
import {cohortRows} from './viz.mjs';
const history = [{date:'2020-01-01',score:1},{date:'2025-01-01',score:1.5}];
test('new visits and corrections recalculate the latest annual window, not lifetime baseline',()=>{
 assert.equal(progression(history).key,'slow');
 for(const [score,key,rate] of [[4.5,'rapid',3],[3,'gradual',1.5],[2,'slow',.5],[1.5,'stable',0],[.5,'decreased',-1]]){
  const visits=[...history,{date:'2026-01-01',score}];
  const result=progression(visits.reverse());
  assert.equal(result.first,'2025-01-01'); assert.equal(result.key,key); assert.equal(result.rate,rate);
  assert.equal(result.recent.delta,score-1.5);
  assert.equal(cohortRows([{id:1,trend:'Rapid decline'}],visits.map(v=>({...v,patient:1})))[0].change.key,key);
 }
});
test('short follow-up still exposes recent change, but does not invent an annual category',()=>{
 const result=progression([{date:'2026-01-01',score:1},{date:'2026-02-01',score:5}]);
 assert.equal(result.label,null); assert.equal(result.rate,null);assert.equal(result.recent.delta,4);
});
test('dates, missing scores, zero, and non-CDR measures cannot corrupt category',()=>{
 assert.equal(progression([{date:'2025-02-30',score:1},{date:'2026-03-01',score:3}]).label,null);
 const base=[{date:'2025-01-01',score:0},{date:'2026-01-01',score:2}];
 assert.equal(progression([...base,{date:'2026-02-01',score:null,mmse:1,faq:30}]).key,'rapid');
 assert.equal(progression(base).rate,2);
 assert.deepEqual(progression([...base].reverse()),progression(base));
 assert.equal(progression([{date:'2025-01-01',score:1},{date:'2025-12-31',score:3}]).rate,null);
});
