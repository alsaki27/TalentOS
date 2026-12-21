import {pilotReport} from './benefit.mjs';

const week=7*86400000;
const valid=x=>Number.isSafeInteger(x)&&x>0;
const code=x=>typeof x==='string'&&/^[a-z0-9_-]{1,64}$/.test(x);
function requireFields(row,keys) {
  const fields=keys.split(' ');
  if(!row||typeof row!=='object'||Array.isArray(row)||
    Object.keys(row).length!==fields.length||!fields.every(k=>Object.hasOwn(row,k)))
    throw Error('Invalid release fields');
}
function check(value){if(!value)throw Error('Invalid release evidence');}

// Review only. No release endpoint, credentials, background task or worker client.
export function reviewRelease(input,now=Date.now()){
  requireFields(input,'checks studies ledgers versions');
  const {checks,studies,ledgers,versions}=input;
  requireFields(checks,'pairedBuilds restore rollback physicalLab staffed registryCompared affectedCasesReviewed operatingApproval');
  check(valid(now)&&Object.values(checks).every(v=>typeof v==='boolean')&&
    Array.isArray(versions)&&versions.length>0&&versions.length<=1000&&Array.isArray(ledgers));
  const report=pilotReport(studies,ledgers);
  const complete=Object.values(checks).every(Boolean)&&report.readyForReview;
  const handled=new Set(),seen=new Set();
  const results=versions.map((v,index)=>{
    requireFields(v,'portal tenant version previous reviewed policy model handler revoked drift expiresAt lastChecked cohort');
    check([v.portal,v.tenant,v.model,v.handler].every(code)&&Array.isArray(v.cohort)&&
      [v.revoked,v.drift].every(x=>typeof x==='boolean')&&
      [v.version,v.previous,v.reviewed,v.policy,v.expiresAt,v.lastChecked].every(valid)&&
      v.previous<v.version&&v.lastChecked<=now);
    const key=[v.portal,v.tenant,v.handler].join('/');
    check(!handled.has(key));handled.add(key);
    const counts={tickets:0,reviews:0,blockers:0};
    let stop=v.revoked||v.drift||v.version!==v.reviewed||v.expiresAt<=now;
    for(const row of v.cohort){
      requireFields(row,'ticket version result');
      check(valid(row.ticket)&&!seen.has(row.ticket)&&valid(row.version)&&
        ['review','named_blocker','uncertain','critical','drift'].includes(row.result));
      seen.add(row.ticket);
      counts.tickets++;
      if(row.version!==v.version)stop=true;
      if(row.result==='review')counts.reviews++;
      else if(row.result==='named_blocker')counts.blockers++;
      else stop=true;
    }
    const exact=complete&&ledgers.some(({scope:s})=>s.portal===v.portal&&s.tenant===v.tenant&&
      s.handler===v.handler&&s.version===v.policy&&s.playbookVersion===v.version&&s.model===v.model);
    const nextCheck=Math.min(v.expiresAt,v.lastChecked+week);
    return {index,version:v.version,counts,nextCheck,reconcile:stop,authorization:false,
      state:stop?'stop':nextCheck<=now?'recheck':!exact?'hold':'independent_review'};
  });
  return {versions:results,authorization:false};
}
