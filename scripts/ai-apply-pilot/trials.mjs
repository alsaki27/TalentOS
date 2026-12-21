// Read-only checks for a restricted, independently assembled pilot ledger.
// Evidence provenance is declared by the reviewer. This never confers access.
const exact=(x,keys)=>!!x && typeof x==='object' && !Array.isArray(x) &&
  Object.keys(x).sort().join(' ')===keys.split(' ').sort().join(' ');
const count=x=>Number.isSafeInteger(x)&&x>=0;
const positive=x=>count(x)&&x>0;
const flags=(...values)=>values.every(x=>typeof x==='boolean');
const code=x=>typeof x==='string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(x);
const handlers={greenhouse:'greenhouse_school_v1',workday:'workday_menu_v1'};
const stops=new Set(['captcha_required','missing_required_answers','unsupported_question_control',
  'employer_sign_in_required','resume_not_verified','filled_value_not_verified','step_validation_blocked',
  'step_controls_changed','ats_form_unverified','verification_required','missing_verified_contact']);
const rejected={stage:'invalid',authorization:false,liveEvidence:false};

export function assessTrial(input) {
  if(!exact(input,'scope shadow inspection firstCorrection tickets'))return {...rejected};
  const {scope:s,shadow:h,inspection:i,firstCorrection:a,tickets}=input;
  if(!exact(s,'portal handler tenant playbookVersion version model pc synthetic')||
    !code(s.portal)||!Object.hasOwn(handlers,s.portal)||s.handler!==handlers[s.portal]||
    !code(s.tenant)||!code(s.model)||![s.pc,s.playbookVersion,s.version].every(positive)||!flags(s.synthetic)||
    !exact(h,'opportunities labels negative ambiguous correct falsePositives actionable abstentions timeouts unavailable critical conflicts unresolved')||
    !Object.values(h).every(count)||h.labels>h.opportunities||h.negative+h.ambiguous>h.labels||
    h.correct+h.falsePositives>h.labels||h.correct+h.falsePositives>h.actionable||h.actionable+h.abstentions>h.opportunities||
    !exact(i,'independentlyChecked approved critical verified')||!count(i.critical)||!flags(i.independentlyChecked,i.approved,i.verified)||
    !exact(a,'ticket approved verified reversible actions')||!count(a.actions)||!count(a.ticket)||!flags(a.approved,a.verified,a.reversible)||
    !Array.isArray(tickets))return {...rejected};

  const ids=new Set(), candidates=new Set();
  let consecutive=0,reviews=0,blockers=0,observed=0,recoveries=0,checked=0;
  let halt=!!(h.critical||i.critical||h.conflicts||h.unresolved||a.actions>1);
  for(const t of tickets){
    if(!exact(t,'ticket candidate attempt outcome blocker independentlyChecked observed recovered critical activeSlots pc sequence')||
      ![t.ticket,t.candidate,t.attempt,t.pc,t.activeSlots].every(positive)||ids.has(t.ticket)||
      t.sequence!==ids.size+1||!flags(t.independentlyChecked,t.observed,t.recovered,t.critical)||
      !['review','named_blocker','unresolved'].includes(t.outcome)||
      (t.outcome==='named_blocker' ? !stops.has(t.blocker) : t.blocker!==null))return {...rejected};
    ids.add(t.ticket);candidates.add(t.candidate);
    if(t.activeSlots!==1||t.pc!==s.pc||t.critical)halt=true;
    if(t.independentlyChecked)checked++;
    if(t.recovered&&++recoveries<=10&&t.observed&&t.independentlyChecked)observed++;
    if(!t.independentlyChecked||t.critical||t.outcome==='unresolved'){consecutive=0;continue;}
    consecutive++;
    if(t.outcome==='review')reviews++;else blockers++;
  }
  const precision=h.correct+h.falsePositives ? h.correct/(h.correct+h.falsePositives):null;
  const shadow=h.labels>=100 && h.negative>0 && h.ambiguous>0 && precision!==null && precision>=0.98 &&
    h.actionable===h.correct+h.falsePositives;
  const first=tickets.find(t=>t.recovered);
  const stage=halt?'halt':!shadow?'shadow':!(i.approved&&i.independentlyChecked&&i.verified)?'inspect':
    !a.approved||a.actions!==1||!a.verified||!a.reversible||!first||first.ticket!==a.ticket||observed<10?'supervise':
    consecutive<10||candidates.size<2||candidates.size>3?'sequence':
    checked<50||checked!==tickets.length?'sample':'evidence_review';
  return {portal:s.portal,stage,precision,labels:h.labels,abstentions:h.abstentions,
    timeouts:h.timeouts,unavailable:h.unavailable,coverage:h.opportunities?h.labels/h.opportunities:null,
    tickets:ids.size,recoveries,observed,checked,consecutive,reviews,blockers,
    liveEvidence:stage==='evidence_review'&&!s.synthetic&&!s.model.startsWith('synthetic'),authorization:false};
}
export function combinedTrial(ledgers){
  if(!Array.isArray(ledgers)||ledgers.length!==2)return {comparable:false,authorization:false};
  const reports=ledgers.map(assessTrial);
  return {reports,comparable:reports.every(r=>r.liveEvidence)&&new Set(reports.map(r=>r.portal)).size===2,
    authorization:false};
}
