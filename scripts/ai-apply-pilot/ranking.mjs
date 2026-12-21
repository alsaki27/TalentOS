import {compare} from './benefit.mjs';
import {assessTrial} from './trials.mjs';

const week=7*86400000;
function check(value){if(!value)throw Error('Invalid ranking evidence');}
export function rank(scopes,now=Date.now()){
  check(Array.isArray(scopes)&&scopes.length<=100&&Number.isSafeInteger(now)&&now>0);
  const ranked=[],deferred=[],seen=new Set();
  for(const [index,item] of scopes.entries()){
    check(item&&Object.keys(item).sort().join(',')==='drift,lastChecked,ledger,ruleFailures,ruleReplays,study,upkeepSeconds'&&
      typeof item.drift==='boolean'&&[item.lastChecked,item.upkeepSeconds,item.ruleFailures,item.ruleReplays].every(v=>
        Number.isSafeInteger(v)&&v>=0)&&item.lastChecked<=now&&item.ruleFailures<=item.ruleReplays);
    const report=compare(item.study),trial=assessTrial(item.ledger);
    const s=item.study,scope=item.ledger?.scope;
    const key=[s.portal,s.tenant,s.version].join('/');
    check(!seen.has(key));seen.add(key);
    const nextCheck=item.lastChecked+week;
    const defer=reason=>deferred.push({index,reason,nextCheck});
    if(item.drift||nextCheck<=now){defer('recheck');continue;}
    if(s.experiment!=='visual'||s.synthetic||!trial.liveEvidence||
        s.portal!==scope.portal||s.version!==scope.playbookVersion||s.tenant!==scope.tenant){
      defer('unverified');continue;
    }
    if(!report.meetsTargets){defer('insufficient');continue;}
    // Compare the trial's measured volume only, with a conservative lower bound.
    const seconds=report.baseline.meanAeSeconds*report.pilot.eligible;
    const netSeconds=seconds*report.delta.timeSaved-item.upkeepSeconds;
    const lowerSeconds=seconds*report.interval95.timeSaved[0]-item.upkeepSeconds;
    if(lowerSeconds<=0||netSeconds<=0){defer('maintenance');continue;}
    ranked.push({index,netSeconds,lowerSeconds,nextCheck,
      recommendation:item.ruleReplays>=2&&item.ruleFailures===0?'review_rule':'investigate'});
  }
  ranked.sort((a,b)=>b.lowerSeconds-a.lowerSeconds||a.index-b.index);
  return {ranked,deferred,authorization:false};
}
