import assert from "node:assert/strict";
import test from "node:test";
import { reviewRelease } from "./release.mjs";

import {study,trial} from './synthetic-fixtures.mjs';
const now=Date.UTC(2026,11,21),week=7*86400000;
const ready=()=>({
  checks:{pairedBuilds:true,restore:true,rollback:true,physicalLab:true,staffed:true,
    registryCompared:true,affectedCasesReviewed:true,operatingApproval:true},
  studies:[],ledgers:[],
  versions:['workday','greenhouse'].map((portal,i)=>({
    portal,tenant:'example',version:3,previous:2,reviewed:3,policy:1,
    model:'example-v1',handler:i?'greenhouse_school_v1':'workday_menu_v1',
    revoked:false,drift:false,expiresAt:now+2*week,lastChecked:now-1000,cohort:[]
  }))
});
test('no release on missing pilot evidence and no authority to execute',()=>{
  const r=reviewRelease(ready(),now);
  assert.deepEqual(r.versions.map(v=>v.state),['hold','hold']);
  assert.equal(r.versions[0].nextCheck,now+week-1000);
  assert.equal(r.authorization,false);
});
test('only the affected capability gets a stop recommendation',()=>{
  for(const patch of [{revoked:true},{drift:true},{reviewed:2},{expiresAt:now},
    {cohort:[{ticket:1,version:2,result:'review'}]},{cohort:[{ticket:1,version:3,result:'uncertain'}]}]){
    const input=ready();Object.assign(input.versions[0],patch);
    const r=reviewRelease(input,now);
    assert.deepEqual(r.versions.map(v=>v.state),['stop','hold']);
    assert.equal(r.versions[0].reconcile,true);
    assert.equal(r.versions[0].authorization,false);
  }
});
test('overdue checks, unknown content and duplicate cohort records stay closed',()=>{
  const s=ready();s.versions[0].lastChecked=now-week;
  assert.equal(reviewRelease(s,now).versions[0].state,'recheck');
  for(const patch of [{previous:4},{note:'personal'},{lastChecked:now+1},
    {cohort:Array(2).fill({ticket:1,version:3,result:'review'})}]){
     const input=ready();Object.assign(input.versions[0],patch);
     assert.throws(()=>reviewRelease(input,now),/Invalid/);
  }
});
test('first cohort separates verified reviews from staff stops',()=>{
  const s=ready();s.versions[0].cohort=[{ticket:1,version:3,result:'review'},{ticket:2,version:3,result:'named_blocker'}];
  assert.deepEqual(reviewRelease(s,now).versions[0].counts,{tickets:2,reviews:1,blockers:1});
});

test('even matching declarations get only advisory review, with separate version and approval checks',()=>{
 const s=ready();
 for(const [index,v] of s.versions.entries()){
   const sample=study(),ledger=trial(v.portal);
   Object.assign(sample,{version:v.version,portal:v.portal,tenant:v.tenant,synthetic:false});
   for(const row of sample.tickets) {row.ticket+=1000*index;row.candidate+=1000*index;}
   Object.assign(ledger.scope,{playbookVersion:v.version,synthetic:false});
   s.studies.push(sample);s.ledgers.push(ledger);
 }
 const matched=reviewRelease(s,now);
 assert.ok(matched.versions.every(r=>r.state==='independent_review'&&!r.authorization));
 s.versions[0].policy++;
 assert.deepEqual(reviewRelease(s,now).versions.map(r=>r.state),['hold','independent_review']);
 s.checks.physicalLab=false;
 assert.ok(reviewRelease(s,now).versions.every(r=>r.state==='hold'));
});
