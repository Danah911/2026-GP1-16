import {test} from 'node:test';
import assert from 'node:assert/strict';
import {progression} from './progression.mjs';
import {packNotes,unpackNotes,interviewText,interviewFields} from './cdr-interview.mjs';
import {cohortRows} from './viz.mjs';
test('recorded progression thresholds, missing history, ordering and stored-label independence',()=>{
 const history=n=>[{date:'2024-01-01',score:2},{date:'2028-01-01',score:2+n*4}];
 for(const [n,key] of [[0,'stable'],[-.5,'decreased'],[.5,'slow'],[1,'gradual'],[1.99,'gradual'],[2,'rapid']]) assert.equal(progression(history(n).reverse()).key,key);
 assert.equal(progression([{date:'2025-01-01',score:1},{date:'2025-02-01',score:6}]).label,null);
 assert.equal(progression([{date:'2024-01-01',score:null},{date:'2028-01-01',score:6}]).label,null);
 assert.equal(progression([{date:'2024-01-01',score:0},{date:'2028-01-01',score:8}]).key,'rapid');
 const rows=cohortRows([{id:1,trend:'Stable'}],history(2).map(v=>({...v,patient:1})));
 assert.equal(rows[0].trend,'Rapid decline');
});
test('interview round trip, correction, zero, validation and report readability',()=>{
 const form=new URLSearchParams({notes:'Clinical note',interview_im1:'Yes',interview_ih4:'0 — No loss',interview_sm3a:'John'});
 form.append('interview_sm3a','Brown');
 const packed=packNotes(form), parsed=unpackNotes(packed);
 assert.deepEqual(parsed.answers.sm3a,['John','Brown']);
 assert.equal(parsed.answers.ih4,'0 — No loss');
 const edited=packNotes(new URLSearchParams({notes:'Corrected',interview_json:JSON.stringify(parsed.answers)}));
 assert.deepEqual(unpackNotes(edited).answers,parsed.answers);
 assert.match(interviewText(edited),/Does he\/she have a problem/);
 assert.doesNotMatch(interviewText(edited),/REPLICA-CDR-INTERVIEW-v1/);
 assert.throws(()=>packNotes(new URLSearchParams({interview_im1:'invented'})),/Check the response/);
 assert.throws(()=>packNotes(new URLSearchParams({notes:'x'.repeat(8001)})),/record limit/);
 assert.equal(new Set(interviewFields.map(f=>f.id)).size,interviewFields.length);
 assert.equal(unpackNotes('Legacy notes').notes,'Legacy notes');
});
