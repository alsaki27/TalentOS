import test from "node:test";
import assert from "node:assert/strict";
import { compare, pilotReport } from "./benefit.mjs";
function study(n=200) {
 const tickets = Array.from({length:2*n},(_,index)=>{
  const arm=index<n?'baseline':'pilot', pilot=arm==='pilot';
  return {ticket:index+1,candidate:index+1,arm,attempts:1,visual:pilot,grouped:false,
   eligible:true,disposition:'assigned',review:pilot||index%2===0,priorTouch:false,
   aeSeconds:pilot?30:60,addedMs:pilot?100:0,timeouts:0,falsePositives:0,critical:false,
   audit:'pass',downstreamFailure:false,late:false,pendingHours:0,contact:false,
   costMicros:{preparation:100,review:10,support:10,upkeep:10,compute:10,lab:10,provider:pilot?10:0}};
 });
 return {experiment:'visual',portal:'workday',tenant:'tenant',version:1,synthetic:true,
   hours:{baseline:12,pilot:12},tickets};
}
test('report covers costs and uncertainty while separating live qualification',()=>{
 const input=study(),report=compare(input);
 assert.equal(report.baseline.eligible,200);
 assert.equal(report.pilot.perReview,160);
 assert.equal(report.pilot.addedP95,100);
 assert.equal(report.baseline.perReview,300);
 assert.equal(report.delta.timeSaved,0.5);
 assert.equal(report.delta.unattended,0.5);
 assert.ok(report.interval95.unattended[0]>.1);
 assert.equal(report.meetsTargets,true);
 assert.equal(report.authorization,false);
 assert.equal(pilotReport([input],[]).readyForReview,false);
});
test('undersized or clustered data, absent denominators and absent audits keep the pilot limited',()=>{
 for(const mutate of [
  s=>s.tickets.forEach(t=>t.candidate=t.visual?2:1),
  s=>s.tickets.forEach(t=>t.review=false),
  s=>s.tickets[390].audit='missing',
  s=>s.tickets[399].critical=true,
  s=>s.tickets[399].late=true,
  s=>s.hours.pilot=30,
  s=>s.tickets.forEach(t=>t.priorTouch=t.visual),
  s=>s.tickets.forEach(t=>t.costMicros.upkeep=t.visual?10000:0)
 ]){
  const s=study();mutate(s);
  assert.equal(compare(s).meetsTargets,false);
 }
 assert.equal(compare(study(199)).meetsTargets,false);
});
test('rejects duplicate tickets, cross-arm candidates, confounding, invalid amounts and private keys',()=>{
 for(const mutate of [
  s=>s.tickets[4].ticket=1,s=>s.tickets[320].candidate=3,
  s=>s.tickets[210].grouped=true,s=>s.tickets[210].costMicros.lab=-1,
  s=>s.tickets[3].answer='private',s=>delete s.tickets[4].costMicros.support,
  s=>s.tickets[1].attempts=0
 ]){
  const s=study();mutate(s);assert.throws(()=>compare(s),/Invalid/);
 }
});
test('separate question experiment, unresolved cases and excluded intake retain their denominators',()=>{
 const s=study();s.experiment='questions';
 for(const t of s.tickets){t.grouped=t.visual;t.visual=false;}
 Object.assign(s.tickets[1],{eligible:false,disposition:'manual'});
 Object.assign(s.tickets[3],{attempts:3,pendingHours:49,disposition:'pending'});
 const r=compare(s);
 assert.equal(r.baseline.ready,200);assert.equal(r.baseline.eligible,199);
 assert.equal(r.baseline.attempts,201);
 assert.equal(r.baseline.manual,1);assert.equal(r.baseline.pending.over48,1);
 assert.equal(r.baseline.reviewPerReady,.5);
 assert.equal(r.meetsTargets,false);
});

test('command accepts coded input and never echoes a rejected private field',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const cli=fileURLToPath(new URL('./report.mjs',import.meta.url));
 const run=data=>spawnSync(process.execPath,[cli,'compare'],{input:JSON.stringify(data),encoding:'utf8'});
 const result=run(study(5));
 assert.equal(result.status,0);
 assert.equal(JSON.parse(result.stdout).meetsTargets,false);
 const bad=run({answer:'secret-value'});
 assert.equal(bad.status,1);assert.ok(!(bad.stdout+bad.stderr).includes('secret-value'));
});
