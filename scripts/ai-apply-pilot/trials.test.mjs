import test from 'node:test';
import assert from 'node:assert/strict';
import { assessTrial, combinedTrial } from './trials.mjs';

function trial(portal='workday') {
  const tickets=Array.from({length:50},(_,i)=>({
    ticket:i+1, candidate:1+i%2, attempt:1,
    outcome:i%2?'named_blocker':'review', blocker:i%2?'captcha_required':null,
    independentlyChecked:true, observed:i<10, recovered:true, critical:false,
    activeSlots:1, pc:1, sequence:i+1
  }));
  return {
    scope:{portal,handler:portal==='workday'?'workday_menu_v1':'greenhouse_school_v1',tenant:'example',
      playbookVersion:1,version:1,model:'example-v1',pc:1,synthetic:true},
    shadow:{opportunities:102,labels:102,negative:1,ambiguous:1,correct:98,falsePositives:2,
      actionable:100,abstentions:2,timeouts:0,unavailable:0,critical:0,conflicts:0,unresolved:0},
    inspection:{independentlyChecked:true,approved:true,critical:0,verified:true},
    firstCorrection:{ticket:1,approved:true,verified:true,reversible:true,actions:1},
    tickets
  };
}
test('synthetic samples can exercise every gate but never count as live',()=>{
  const result=assessTrial(trial());
  assert.equal(result.stage,'evidence_review');
  assert.equal(result.consecutive,50);
  assert.equal(result.reviews,25);
  assert.equal(result.blockers,25);
  assert.equal(result.liveEvidence,false);
  assert.equal(result.authorization,false);
  assert.equal(combinedTrial([trial(),trial('greenhouse')]).comparable,false);
});
test('scorecard precision, labeled negatives, independent inspection and one reversible correction',()=>{
  for(const [section,patch,stage] of [
    ['shadow',{labels:99,correct:97,falsePositives:1,actionable:98},'shadow'],['shadow',{negative:0},'shadow'],
    ['shadow',{ambiguous:0},'shadow'],['shadow',{correct:97,falsePositives:3},'shadow'],
    ['shadow',{labels:1},'invalid'],['shadow',{critical:1},'halt'],['shadow',{unresolved:1},'halt'],
    ['inspection',{approved:false},'inspect'],['firstCorrection',{actions:2},'halt'],
    ['firstCorrection',{ticket:2},'supervise']
  ]){
    const f=trial();Object.assign(f[section],patch);
    assert.equal(assessTrial(f).stage,stage);
  }
});
test('a safety incident stops the trial and a bad outcome resets the streak',()=>{
  const f=trial(); f.tickets[43].outcome='unresolved'; f.tickets[43].blocker=null;
  assert.equal(assessTrial(f).consecutive,6);
  assert.equal(assessTrial(f).stage,'sequence');
  f.tickets[43].critical=true;
  assert.equal(assessTrial(f).stage,'halt');
  f.tickets[43].critical=false; f.tickets[0].observed=false;
  assert.equal(assessTrial(f).stage,'supervise');
});
test('missing codes, mixed PCs, duplicate tickets, unknown fields and single candidate cannot qualify',()=>{
  for(const mutate of [
    f=>f.tickets[3].blocker=null,f=>f.tickets[1].pc=2,f=>f.tickets[2].ticket=1,
    f=>f.tickets[3].sequence=5,f=>f.tickets[3].email='planted',f=>f.tickets[8].activeSlots=2,
    f=>f.tickets.forEach(x=>x.candidate=1),f=>f.scope.handler='other',f=>f.scope.model='synthetic-v1'
  ]){
    const f=trial(); f.scope.synthetic=false;mutate(f);
    const result=assessTrial(f);
    assert.equal(result.liveEvidence,false);
    assert.ok(!JSON.stringify(result).includes('planted'));
  }
});
test('separate live evidence requires both intended handlers, each passing on its own',()=>{
  const a=trial(),b=trial('greenhouse');a.scope.synthetic=b.scope.synthetic=false;
  assert.equal(combinedTrial([a,b]).comparable,true);
  assert.equal(combinedTrial([a,a]).comparable,false);
  b.tickets.pop();
  assert.equal(combinedTrial([a,b]).comparable,false);
  assert.equal(assessTrial(b).stage,'sample');
});
