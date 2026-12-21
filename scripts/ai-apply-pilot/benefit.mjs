import {combinedTrial} from './trials.mjs';

// One row per Ready ticket across retries, one destination and version per study.
const costs=['preparation','review','support','upkeep','compute','lab','provider'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&
  Object.keys(x).sort().join(' ')===keys.split(' ').sort().join(' ');
const positive=x=>Number.isSafeInteger(x)&&x>0;
const count=x=>Number.isSafeInteger(x)&&x>=0;
const ratio=(a,b)=>b?a/b:null;
function check(ok){if(!ok)throw Error('Invalid pilot evidence');}
const sum=(values,fn)=>values.reduce((total,t)=>total+Number(fn(t)),0);
function quantile(xs,f){
  if(!xs.length)return null;
  xs.sort((a,b)=>a-b);
  return xs[Math.ceil(xs.length*f)-1];
}
function validate(s){
  check(exact(s,'experiment portal tenant version synthetic hours tickets')&&
    ['visual','questions'].includes(s.experiment)&&['workday','greenhouse'].includes(s.portal)&&
    typeof s.tenant==='string'&&/^[a-z0-9_-]{1,64}$/.test(s.tenant)&&positive(s.version)&&
    typeof s.synthetic==='boolean'&&exact(s.hours,'baseline pilot')&&
    [s.hours.baseline,s.hours.pilot].every(h=>Number.isFinite(h)&&h>0)&&
    Array.isArray(s.tickets)&&s.tickets.length<=50000);
  const seen=new Set(),arms=new Map();
  let fixed;
  for(const t of s.tickets){
    check(exact(t,'ticket candidate arm attempts visual grouped eligible disposition review priorTouch aeSeconds addedMs timeouts falsePositives critical audit downstreamFailure late pendingHours contact costMicros')&&
      positive(t.ticket)&&positive(t.candidate)&&!seen.has(t.ticket)&&['baseline','pilot'].includes(t.arm)&&
      (!arms.has(t.candidate)||arms.get(t.candidate)===t.arm)&&
      [t.visual,t.grouped,t.eligible,t.review,t.priorTouch,t.critical,t.downstreamFailure,t.late,t.contact].every(x=>typeof x==='boolean')&&
      ['pass','fail','missing'].includes(t.audit)&&[t.aeSeconds,t.timeouts,t.falsePositives,t.pendingHours,t.addedMs].every(count)&&
      (t.eligible ? positive(t.attempts)&&['assigned','pending','unassigned'].includes(t.disposition) :
        !t.review&&count(t.attempts)&&['manual','excluded','unassigned'].includes(t.disposition))&&
      (t.disposition==='pending'?!t.review:t.pendingHours===0)&&
      exact(t.costMicros,costs.join(' '))&&Object.values(t.costMicros).every(v=>count(v)&&v<=1e10));
    const [treatment,other]=s.experiment==='visual'?[t.visual,t.grouped]:[t.grouped,t.visual];
    fixed??=other;
    check(treatment===(t.arm==='pilot')&&fixed===other);
    seen.add(t.ticket);arms.set(t.candidate,t.arm);
  }
}
function sample(tickets,hours){
  const rows=tickets.filter(t=>t.eligible);
  const clusters=new Map();
  for(const t of rows){
    const c=clusters.get(t.candidate)??{n:0,review:0,unattended:0,time:0,cost:0};
    c.n++;c.review+=Number(t.review);c.unattended+=Number(t.review&&!t.priorTouch);
    c.time+=t.aeSeconds;c.cost+=sum(costs,key=>t.costMicros[key]);
    clusters.set(t.candidate,c);
  }
  const review=sum(rows,t=>t.review),n=rows.length;
  const totals=Object.fromEntries(costs.map(key=>[key,sum(rows,t=>t.costMicros[key])]));
  const pending=rows.filter(t=>t.disposition==='pending');
  return {clusters:[...clusters.values()],report:{
    ready:tickets.length,eligible:n,candidates:clusters.size,manual:sum(tickets,t=>t.disposition==='manual'),
    excluded:sum(tickets,t=>t.disposition==='excluded'),
    accounted:ratio(sum(tickets,t=>t.disposition!=='unassigned'),tickets.length),
    eligibility:ratio(n,tickets.length),attempts:sum(rows,t=>t.attempts),
    pending:{total:pending.length,over48:sum(pending,t=>t.pendingHours>48)},
    review,reviewPerReady:ratio(review,tickets.length),reviewRate:ratio(review,n),
    unattended:ratio(sum(rows,t=>t.review&&!t.priorTouch),n),
    meanAeSeconds:ratio(sum(rows,t=>t.aeSeconds),n),contacts:sum(rows,t=>t.contact),
    timeouts:sum(rows,t=>t.timeouts),falsePositives:sum(rows,t=>t.falsePositives),
    addedP95:quantile(rows.map(t=>t.addedMs),.95),
    critical:sum(tickets,t=>t.critical),quality:ratio(sum(rows,t=>t.audit==='pass'),n),
    unaudited:sum(rows,t=>t.audit==='missing'),late:ratio(sum(rows,t=>t.late),n),
    downstream:ratio(sum(rows,t=>t.downstreamFailure),n),throughput:review/hours,
    costMicros:totals,perReview:ratio(sum(costs,key=>totals[key]),review)
  }};
}
function delta(b,p){
  return {
    timeSaved:b.meanAeSeconds>0&&p.meanAeSeconds!==null?1-p.meanAeSeconds/b.meanAeSeconds:null,
    unattended:b.unattended!==null&&p.unattended!==null?p.unattended-b.unattended:null,
    savings:b.perReview!==null&&p.perReview!==null?b.perReview-p.perReview:null
  };
}

// Resample whole candidates within each arm. The fixed seed makes reruns auditable.
function intervals(b,p){
  if(Math.min(b.length,p.length)<2)return null;
  let state=1453823;
  function draw(groups){
    let n=0,u=0,time=0,cost=0,review=0;
    for(let i=0;i<groups.length;i++){
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      const c=groups[Math.floor(state/4294967296*groups.length)];
      n+=c.n;u+=c.unattended;time+=c.time;cost+=c.cost;review+=c.review;
    }
    return {unattended:u/n,meanAeSeconds:time/n,perReview:ratio(cost,review)};
  }
  const draws={timeSaved:[],unattended:[],savings:[]};
  for(let i=0;i<2000;i++){
    const values=delta(draw(b),draw(p));
    for(const key of Object.keys(draws)){
      if(!Number.isFinite(values[key]))return null;
      draws[key].push(values[key]);
    }
  }
  return Object.fromEntries(Object.entries(draws).map(([key,x])=>[key,[quantile(x,.025),quantile(x,.975)]]));
}
export function compare(study){
  validate(study);
  const arm=k=>sample(study.tickets.filter(t=>t.arm===k),study.hours[k]);
  const b=arm('baseline'),p=arm('pilot');
  const baseline=b.report,pilot=p.report;
  const interval95=intervals(b.clusters,p.clusters);
  const meetsTargets=!!interval95&&[baseline,pilot].every(r=>r.eligible>=200&&!r.critical&&r.accounted===1&&
    r.unaudited===0&&!r.pending.total&&r.perReview!==null)&&
    interval95.timeSaved[0]>=.30&&interval95.unattended[0]>=.10&&interval95.savings[0]>0&&
    pilot.quality>=baseline.quality&&pilot.throughput>=baseline.throughput&&
    pilot.late<=baseline.late&&pilot.downstream<=baseline.downstream;
  return {experiment:study.experiment,portal:study.portal,version:study.version,synthetic:study.synthetic,
    baseline,pilot,delta:delta(baseline,pilot),interval95,meetsTargets,authorization:false};
}
export function pilotReport(studies,ledgers){
  check(Array.isArray(studies));
  const reports=studies.map(compare);
  const trials=combinedTrial(ledgers);
  const arms=new Map(),ids=new Set();
  for(const s of studies)for(const t of s.tickets){
    check(!ids.has(t.ticket)&&(!arms.has(t.candidate)||arms.get(t.candidate)===t.arm));
    ids.add(t.ticket);arms.set(t.candidate,t.arm);
  }
  const readyForReview=trials.comparable&&reports.length===2&&new Set(studies.map(s=>s.portal)).size===2&&
    studies.every((s,n)=>!s.synthetic&&s.experiment==='visual'&&reports[n].meetsTargets&&
      ledgers.some(({scope})=>scope.portal===s.portal&&scope.tenant===s.tenant&&scope.playbookVersion===s.version));
  return {reports,trials,readyForReview,authorization:false};
}
