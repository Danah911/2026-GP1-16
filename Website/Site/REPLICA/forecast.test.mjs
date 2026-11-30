import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildForecastInput } from './forecast-client.mjs';
const visits=[{date:'2025-01-01',score:0,mmse:28,adas13:null,faq:null},{date:'2025-07-01',score:1,mmse:null,adas13:13,faq:0}];
test('raw values, real zero and missing masks preserve semantics',()=>{
 const x=buildForecastInput({dob:'1950-01-01',gender:'Male',education_years:16,apoe4_allele_count:0},visits);
 assert.deepEqual(x.payload.values[0],[0,28,0,0]);
 assert.deepEqual(x.payload.masks[0],[1,1,0,0]);
 assert.deepEqual(x.payload.static_mask,[1,1,1,1]);
 assert.equal(x.payload.static[1],0); assert.equal(x.payload.static[3],0);
 assert.equal(x.payload.times[0],0);
 assert.equal(x.payload.future_times[0],x.payload.times[1]+.5);
});
test('NPI-only visits excluded; unknown and out-of-training education masked',()=>{
 const x=buildForecastInput({education_years:24},[...visits,{date:'2025-08-01',npi_total:4}]);
 assert.equal(x.payload.times.length,2);assert.equal(x.lastVisit,'2025-07-01');
 assert.deepEqual(x.payload.static_mask,[0,0,0,0]);assert.equal(x.educationOutOfRange,true);
});
test('ineligible history and invalid scores rejected',()=>{
 assert.throws(()=>buildForecastInput({},[visits[0]]),/two/);
 assert.throws(()=>buildForecastInput({},[visits[0],{...visits[1],date:visits[0].date}]),/unique/);
 assert.throws(()=>buildForecastInput({},[...visits,{date:'2025-08-01',mmse:26}]),/latest/);
 assert.throws(()=>buildForecastInput({apoe4_allele_count:1.5},visits),/APOE4/);
 assert.throws(()=>buildForecastInput({},[visits[0],{...visits[1],score:19}]),/range/);
});

test('forecast responses reject inconsistent intervals and preserve clipped out-of-scale warnings', async () => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { getPatientForecast } = await import('./forecast-client.mjs');
  let mean = 2, lower = 1, upper = 3;
  const api = createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const input = JSON.parse(text);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: 'success', predicted_channel: 'cdrsb', predictions: [6,12,24].map((m,i) => ({ mean, lower_90: lower, upper_90: upper, sigma: .5, delta_years: m/12, future_time: input.future_times[i] })) }));
  });
  api.listen(0, '127.0.0.1'); await once(api, 'listening');
  const previous = process.env.MODEL_API_URL;
  process.env.MODEL_API_URL = 'http://127.0.0.1:' + api.address().port;
  const patient = { dob: '1950-01-01', gender: 'Female', education_years: 12, apoe4_allele_count: 0 };
  try {
    for (const valid of [1,2,3]) { mean = valid; assert.equal((await getPatientForecast(patient, visits)).predictions[0].mean, valid); }
    for (const invalid of [0, .5, 3.5, 18]) { mean = invalid; await assert.rejects(getPatientForecast(patient, visits), /outside its prediction interval/); }
    mean = -.2; lower = 0; upper = .5;
    assert.equal((await getPatientForecast(patient, visits)).predictions[0].mean, -.2, 'clipped low estimate remains available for explicit UI warning');
    mean = 18.2; lower = 17; upper = 18;
    assert.equal((await getPatientForecast(patient, visits)).predictions[0].mean, 18.2, 'clipped high estimate remains available for explicit UI warning');
  } finally {
    if (previous === undefined) delete process.env.MODEL_API_URL; else process.env.MODEL_API_URL = previous;
    await new Promise(resolve => api.close(resolve));
  }
});
