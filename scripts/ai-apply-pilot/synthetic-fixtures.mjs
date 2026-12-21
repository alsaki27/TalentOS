// Synthetic data for the report tests. No observation or operating permission.
export function trial(portal='workday') {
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

export function study(n=200) {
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
