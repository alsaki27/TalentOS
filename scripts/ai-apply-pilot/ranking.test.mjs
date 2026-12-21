import test from 'node:test';
import assert from 'node:assert/strict';
import {rank} from './ranking.mjs';
import {trial,study} from './synthetic-fixtures.mjs';

const now=Date.UTC(2026,11,21);
function scope(tenant,upkeepSeconds=600){
 const s=study(),ledger=trial();
 Object.assign(s,{tenant,synthetic:false});
 Object.assign(ledger.scope,{tenant,synthetic:false});
 return {study:s,ledger,upkeepSeconds,lastChecked:now-1000,drift:false,ruleReplays:2,ruleFailures:0};
}
test('rank demonstrated net effort for the observed volume after upkeep',()=>{
 const a=scope('first',3000),b=scope('second');
 const report=rank([a,b],now);
 assert.deepEqual(report.ranked.map(x=>x.index),[1,0]);
 assert.equal(report.ranked[0].netSeconds,5400);
 assert.equal(report.ranked[0].recommendation,'review_rule');
 assert.equal(report.authorization,false);
 assert.ok(!JSON.stringify(report).includes('first'));
});
test('defer stale, changed, negative, synthetic, mismatched and inconclusive evidence',()=>{
 const rows=Array.from({length:7},(_,i)=>scope('site'+i));
 rows[0].lastChecked-=7*86400000;rows[1].drift=true;rows[2].upkeepSeconds=9000;
 rows[3].study.synthetic=true;rows[4].ledger.scope.playbookVersion=3;
 rows[5].study.tickets.pop();rows[6].ledger.scope.synthetic=true;
 assert.equal(rank(rows,now).deferred.length,7);
});
test('a failed replay cannot become an automatic rule',()=>{
 const r=scope('one');r.ruleFailures=1;
 assert.equal(rank([r],now).ranked[0].recommendation,'investigate');
 assert.throws(()=>rank([r,r],now),/Invalid/);
 assert.throws(()=>rank([{...r,upkeepSeconds:-1}],now),/Invalid/);
});
