// Shared by the source factory and the self-contained expression emitted for Unbound.
export default function describeQuest(q, now, offered=false, blocked=false) {
  if (!q || typeof q.id !== 'string' || q.preview === true || q.config?.preview === true) return null;
  const c=q.config || {}, s='userStatus' in q ? q.userStatus : q.user_status;
  const time=v=>v instanceof Date ? v.getTime() : typeof v==='number' && v>0 ? (v<1e12?v*1000:v) : typeof v==='string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : NaN;
  const field=(obj,a,b)=>obj && typeof obj==='object' ? (a in obj ? obj[a] : obj[b]) : undefined;
  const stamp=(a,b)=>field(s && typeof s==='object'?s:null,a,b);
  const past=v=>Number.isFinite(time(v)) && time(v)>0 && time(v)<=now;
  const enrolled=stamp('enrolledAt','enrolled_at'), done=stamp('completedAt','completed_at'), claimed=stamp('claimedAt','claimed_at');
  const starts=c.startsAt ?? c.starts_at, ends=c.expiresAt ?? c.expires_at;
  const rewards=c.rewardsConfig ?? c.rewards_config;
  const deadline=field(rewards,'rewardsExpireAt','rewards_expire_at');
  const expires=time(ends), begins=time(starts);
  const started=Number.isFinite(begins) && begins<=now;
  const windowOpen=started && Number.isFinite(expires) && now<expires;
  const cfg=c.taskConfigV2 ?? c.task_config_v2 ?? c.taskConfig ?? c.task_config;
  const tasks=Object.entries(cfg?.tasks ?? {}), progress=s?.progress || {};
  const hints={
    PLAY_ON_DESKTOP:'Play the game with the Discord desktop app running. Not tracked on iPhone.',
    PLAY_ON_DESKTOP_V2:'Play the game with the Discord desktop app running. Not tracked on iPhone.',
    STREAM_ON_DESKTOP:'Stream the game from desktop to a friend in a voice channel. Not tracked on iPhone.',
    WATCH_VIDEO:'Watch in the designated Discord player; it pauses if you switch windows. Check the card for supported devices.',
    WATCH_VIDEO_ON_MOBILE:'Mobile task: watch in the designated Discord player and keep it open.',
    PLAY_ON_XBOX:'Play the named game on Xbox with the account linked as instructed. Not an iPhone play task.',
    PLAY_ON_PLAYSTATION:'Play the named game on PlayStation with the account linked as instructed. Not an iPhone play task.',
    ACHIEVEMENT_IN_GAME:'Link the game account and perform the stated action. The game reports it; allow up to 36 hours.',
    PLAY_ACTIVITY:'Launch and play the specified activity from the Discord card. Device support varies.',
    ACHIEVEMENT_IN_ACTIVITY:'Complete the stated action in the designated activity. The activity reports completion.'
  };
  const value=kind=>typeof progress[kind]==='number'?progress[kind]:progress[kind]?.value;
  const knownTasks=tasks.length>0 && tasks.every(([kind,t])=>Object.hasOwn(hints,kind) && Number.isFinite(t?.target) && t.target>0);
  const badReceipt=[claimed,done,enrolled].some(v=>v!=null && !past(v));
  const eligible=q.isEligible ?? q.is_eligible;
  let stage='Unknown';
  if (past(claimed)) stage='Claimed';
  else if (badReceipt) stage='Unknown';
  else if (past(done)) {
    // Require explicit unclaimed state. Never infer completion from task counters.
    const claimWindow=deadline===null || (Number.isFinite(time(deadline)) && time(deadline)>now);
    stage=claimed===null && claimWindow ? 'Ready to claim' : 'Requirements met';
  } else if (eligible===false) stage='Not eligible';
  else if (Number.isFinite(expires) && expires<=now) stage='Expired';
  else if (Number.isFinite(begins) && begins>now) stage='Upcoming';
  else if (past(enrolled)) stage=tasks.some(([k])=>Number.isFinite(value(k))&&value(k)>0)?'In progress':'Enrolled';
  else if (s===null && (offered || eligible===true) && windowOpen && knownTasks) stage=blocked?'Enrollment paused':'Available';
  const hintsNeeded=!['Expired','Claimed','Requirements met','Ready to claim'].includes(stage);
  const parts=tasks.map(([k,t])=>{
    const target=t?.target, n=value(k), timed=Object.hasOwn(hints,k) && !k.startsWith('ACHIEVEMENT');
    const unit=timed?' s':'';
    const count=Number.isFinite(target)&&target>0 ? (Number.isFinite(n)?`: ${n}/${target}${unit}`:`: target ${target}${unit}`):'';
    const txt=t?.messages?.taskDescription ?? t?.messages?.task_description;
    return k.replace(/_/g,' ')+count+(hintsNeeded?' · '+(Object.hasOwn(hints,k)?hints[k]:'Check the native card for this task.'):'')+(typeof txt==='string'&&txt?' '+txt:'');
  });
  const join=String(cfg?.joinOperator ?? cfg?.join_operator ?? '').toLowerCase();
  if (tasks.length>1) parts.unshift(join==='or'?'Complete any one:':join==='and'?'Complete all:':'See the card for how these tasks combine.');
  if (stage==='Unknown') parts.push('Availability not confirmed. Load account offers or check Quest Home.');
  if (stage==='Enrollment paused') parts.push('Discord reports an account enrollment restriction.');
  if (stage==='Requirements met') parts.push('Completion reported; claim window or unclaimed status not confirmed. Check Discord.');
  if (Number.isFinite(expires)) parts.push('Quest ends '+new Date(expires).toLocaleDateString());
  if (Number.isFinite(time(deadline))) parts.push('Claim by '+new Date(time(deadline)).toLocaleDateString());
  const name=c.messages?.questName ?? c.messages?.quest_name ?? c.application?.name;
  return {id:q.id,name:typeof name==='string'?name:'Quest '+q.id,stage,detail:parts.join('\n'),expires};
}
