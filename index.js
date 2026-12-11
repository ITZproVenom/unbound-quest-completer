((describeQuest) => (function createQuestPlugin(api, log, later, cancel, React) {
  "use strict";
  const VERSION = "2.1.0";
  let active = false, timer = null, delay = 1000, lastKey = "", source = "", lastError = "";
  let snapshot = {phase:"Stopped", rows:[], detail:"Enable the plugin to begin."};
  const subscribers = new Set();
  function note(level, text) {
    try { (log[level] || log.log).call(log, "[QuestCompleter] " + text); }
    catch (_) { try { console.log("[QuestCompleter] " + text); } catch (_) {} }
  }
  function toast(text) {
    try { api.toasts.show({id:"quest-completer-status",title:"Quest Completer",content:text,duration:5000}); }
    catch (e) { note("debug","Toast unavailable: "+String(e?.message || e)); }
  }
  function set(next) {
    snapshot = next;
    for (const listener of subscribers) { try { listener(next); } catch (_) {} }
  }
  function collection(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value.values === "function") return Array.from(value.values());
    // A Promise, Date or other opaque host object is not an empty quest store.
    if (value && typeof value === "object") {
      const proto = Object.getPrototypeOf(value);
      if (proto === null || proto === Object.prototype) return Object.values(value);
    }
    return null;
  }
  function read(store) {
    if (!store) return null;
    for (const key of ["getQuests","getAllQuests","quests"]) {
      try {
        const raw = typeof store[key] === "function" ? store[key]() : store[key];
        const list = collection(raw);
        if (list === null) continue;
        if (list.length && !list.some(q => q && typeof q.id === "string")) continue;
        return list;
      } catch (_) {}
    }
    return null;
  }
  function locate() {
    for (const name of ["Quests","Quest","QuestsStore","QuestStore"]) {
      try {
        const store = api.flux.getStore(name, {lazy:false,short:!name.endsWith("Store")});
        const list = read(store);
        if (list !== null) return {list, name};
      } catch (e) { lastError = String(e?.message || e).slice(0,160); }
    }
    return null;
  }
  async function openQuestHome() {
    if (!active) return;
    try {
      // Use Discord's public Quest Home link; only Discord handles enrollment and claims.
      await api.metro.common.ReactNative.Linking.openURL("https://discord.com/quests/1");
    } catch (_) {
      if (active) {
        note("warn", "Could not open Quest Home");
        toast("Open Discord Settings > Quest or tap the Quest bar.");
      }
    }
  }
  function rowsFor(list, now, offered, blocked) {
    const unique = new Map();
    for (const q of list) {
      const row = describeQuest(q,now,offered?.has(q?.id),blocked);
      if (row) unique.set(row.id,row);
    }
    const order=['Ready to claim','In progress','Enrolled','Available','Requirements met','Unknown','Upcoming','Not eligible','Enrollment paused','Claimed','Expired'];
    return Array.from(unique.values()).sort((a,b)=>order.indexOf(a.stage)-order.indexOf(b.stage)||(a.expires||Infinity)-(b.expires||Infinity)||a.name.localeCompare(b.name));
  }
  function scan(force=false) {
    if (!active) return;
    try {
      const found = locate();
      if (!found) {
        const key = "missing";
        if (force || key !== lastKey) {
          note("warn","Quest store not found; open Discord Quests. "+lastError);
          set({phase:"Waiting for Quest store",rows:[],detail:"Open Discord's Quests page, then tap Refresh."});
          lastKey = key;
        }
        delay = Math.min(delay*2,30000);
        return;
      }
      delay = 15000;
      const rows = rowsFor(found.list,Date.now());
      const counts = Object.create(null);
      for (const row of rows) counts[row.stage]=(counts[row.stage]||0)+1;
      const detail = `${rows.length} quests · ${counts["Available"]||0} available · ${counts["In progress"]||0} in progress · ${counts["Enrolled"]||0} enrolled · ${counts["Ready to claim"]||0} ready to claim · ${counts["Unknown"]||0} unknown`;
      const key = JSON.stringify([found.name,rows.map(x=>[x.id,x.stage,x.detail,x.name,x.expires])]);
      if (key !== lastKey || force) {
        note("log",found.name+": "+detail);
        if (source !== found.name || (snapshot.phase !== "Ready" && rows.length)) toast(detail);
        if (source === found.name && snapshot.phase === "Ready") {
          const before = new Map(snapshot.rows.map(q=>[q.id,q.stage]));
          const finished = rows.filter(q=>q.stage==="Ready to claim" && before.has(q.id) && before.get(q.id)!=="Ready to claim");
          if (finished.length) toast(finished.length+" quest(s) ready to claim. Claim rewards in Discord.");
        }
        source=found.name;
        set({phase:rows.length?"Ready":"Quest store empty",rows,detail:detail+" · "+found.name});
        lastKey=key;
      }
    } catch (e) {
      const message=String(e?.message||e).slice(0,180);
      if (lastKey !== "error:"+message || force) {
        note("warn","Scan failed: "+message);
        set({phase:"Scan failed",rows:[],detail:message});
        lastKey="error:"+message;
      }
      delay=30000;
    }
  }
  function queue(ms) {
    if (!active) return;
    if (timer!==null) cancel(timer);
    timer=later(()=>{timer=null;if(!active)return;scan();queue(delay);},ms);
  }
  function start() {
    if (active) return;
    active=true;delay=1000;lastKey="";source="";lastError="";
    set({phase:"Starting",rows:[],detail:"Waiting for Discord's quest state."});
    note("log","v"+VERSION+" lifecycle start");
    toast("v"+VERSION+" loaded. Open Quests to populate the tracker.");
    queue(delay);
  }
  function stop() {
    active=false;
    if(timer!==null){cancel(timer);timer=null;}
    set({phase:"Stopped",rows:[],detail:"Plugin disabled."});
    note("log","Lifecycle stop");
  }
  function SettingsPanel() {
    const [data,setData]=React.useState(snapshot);
    React.useEffect(()=>{subscribers.add(setData);setData(snapshot);return()=>{subscribers.delete(setData);};},[]);
    const h=React.createElement, ui=api.ui;
    const summary=h(ui.Section,{title:"Diagnostics"},
      h(ui.Row,{label:"Quest Completer v"+VERSION,subLabel:data.phase}),
      h(ui.Row,{label:"Quest state",subLabel:data.detail}),
      h(ui.ButtonRow,{label:"Open Discord Quest Home",subLabel:"Accept quests, review requirements or claim earned rewards in Discord.",onPress:openQuestHome}),
      h(ui.ButtonRow,{label:"Refresh",onPress:()=>{scan(true);queue(delay);}}));
    const rows=data.rows.map(q=>h(ui.Row,{key:q.id,label:q.name,subLabel:q.stage+(q.detail?" · "+q.detail:"")}));
    return h(React.Fragment,null,summary,h(ui.Section,{title:"Quests"},...rows));
  }
  function selfTest() {
    if (!active) return {ok:false,detail:"Plugin is not running"};
    if(snapshot.phase==="Ready"||snapshot.phase==="Quest store empty")return {ok:true,detail:snapshot.detail};
    return {ok:false,detail:snapshot.phase+": "+snapshot.detail};
  }
  return {start,stop,SettingsPanel,selfTest};
})(unbound, logger, setTimeout, clearTimeout, React))(function describeQuest(q, now, offered=false, blocked=false) {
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
})
