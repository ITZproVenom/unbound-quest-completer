((describeQuest) => (function createQuestPlugin(api, log, later, cancel, React) {
  "use strict";
  const VERSION = "2.1.0";
  let active = false, timer = null, delay = 1000, lastKey = "", source = "";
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
  const keys = ['quests','getQuests','getAllQuests','questsById'];
  let previousProbe = '';
  function locate(force=false) {
    const trace=[], seen=new Set(), options={lazy:false,initialize:false};
    let chosen=null, fallback=null;
    function inspect(store,name,named) {
      if (!store) { trace.push(name+'=missing'); return; }
      if (seen.has(store)) { trace.push(name+'=already inspected'); return; }
      seen.add(store);
      const attempts=[];
      for (const key of keys) {
        try {
          const member=store[key];
          const raw=typeof member==='function' && key.startsWith('get') ? member.call(store) : member;
          const list=collection(raw);
          if (!list) { attempts.push(key+'='+(raw===null?'null':typeof raw)); continue; }
          const records=[], shaped=[];
          for (const q of list) {
            try {
              if (!q || typeof q!=='object' || typeof q.id!=='string') continue;
              const c=q.config;
              const shape=c && typeof c==='object' && (c.taskConfigV2 || c.task_config_v2 || c.taskConfig || c.task_config || c.messages?.questName || c.messages?.quest_name);
              if (named || shape) records.push(q);
              if (shape) shaped.push(q);
            } catch (_) {}
          }
          const kind=Array.isArray(raw)?'array':raw instanceof Map?'map':'collection';
          attempts.push(key+'='+kind+'('+list.length+',shaped='+shaped.length+')');
          if (shaped.length) { chosen={list:records,name}; break; }
          if (named && (!list.length || records.length) && (!fallback || records.length>fallback.list.length)) fallback={list:records,name};
        } catch (_) { attempts.push(key+'=threw'); }
      }
      trace.push(name+'{'+attempts.join(',')+'}');
    }
    for (const [name,short] of [['Quests',true],['Quest',true],['QuestsStore',false],['QuestStore',false],['Quests',false],['Quest',false]]) {
      const label=name+'(short='+short+')';
      try { inspect(api.flux.getStore(name,{...options,short}),label,true); }
      catch (_) { trace.push(label+'=threw'); }
      if (chosen) break;
    }
    if (!chosen) {
      if (typeof api.metro?.findByProps!=='function') trace.push('metro.findByProps=unavailable');
      else for (const prop of keys) {
        const label='metro.'+prop;
        try {
          const stores=api.metro.findByProps(prop,{...options,all:true});
          const candidates=Array.isArray(stores)?stores:stores?[stores]:[];
          trace.push(label+'='+candidates.length);
          for (const [i,store] of candidates.entries()) {
            let name='';
            try { const n=store?.getName?.(); if (typeof n==='string') name=':'+n.replace(/[^a-zA-Z0-9_$-]/g,'').slice(0,64); } catch (_) {}
            inspect(store,label+'['+i+']'+name,false);
            if (chosen) break;
          }
        } catch (_) { trace.push(label+'=threw'); }
        if (chosen) break;
      }
    }
    const result=chosen || fallback;
    const line='probe '+trace.join('; ')+'; selected='+(result?.name || 'none');
    if (force || previousProbe!==line) note('log',line);
    previousProbe=line;
    return result;
  }
  // Nothing here runs from a timer. The only write is a single user-requested enrollment.
  let account = null, generation = 0, busy = false, cooldown = 0, nextLoad = 0, observedUser;
  function currentUser() {
    try { return api.flux.getStore('User',{lazy:false})?.getCurrentUser()?.id; } catch (_) { return undefined; }
  }
  const validId = id => typeof id==='string' && /^\d{1,20}$/.test(id);
  function matches(q,user) {
    try {
    const s=q?.userStatus ?? q?.user_status, owner=s?.userId ?? s?.user_id;
    const quest=s?.questId ?? s?.quest_id;
    return (!owner || owner===user) && (!quest || quest===q?.id);
    } catch (_) { return false; }
  }
  function rowFor(q,now,offered,blocked) {
    try { return describeQuest(q,now,offered,blocked); } catch (_) { return null; }
  }
  function readAccount(body,user) {
    if (!Array.isArray(body?.quests) || !Array.isArray(body.excluded_quests)) throw Error('Unsupported account response');
    const excluded=new Set(body.excluded_quests.map(q=>q?.id));
    const list=body.quests.filter(q=>validId(q?.id) && matches(q,user));
    const ids=new Set(list.filter(q=>!excluded.has(q.id)).map(q=>q.id));
    for (const id of excluded) if (validId(id) && !list.some(q=>q.id===id)) list.push({id});
    const until=body.quest_enrollment_blocked_until;
    const blocked=until!==null && !(typeof until==='string' && Date.parse(until)<=Date.now());
    const baseline=new Map((locate()?.list || []).map(q=>[q?.id,JSON.stringify(rowFor(q,Date.now()))]));
    return {user,list,ids,excluded,blocked,baseline,at:Date.now()};
  }
  function accountView(store) {
    const list=new Map(account.list.map(q=>[q.id,q]));
    for (const q of store?.list || []) {
      if (!list.has(q?.id) || !matches(q,account.user)) continue;
      // Prefer a fresh account read until the local store actually changes.
      if (account.baseline.get(q.id)!==JSON.stringify(rowFor(q,Date.now())) && (q.userStatus || q.user_status)) list.set(q.id,q);
    }
    for (const id of account.excluded) if (list.has(id)) list.set(id,{...list.get(id),isEligible:false});
    return {list:[...list.values()], name:store?store.name+' + account offers':'Account snapshot (store missing)',ids:account.ids,blocked:account.blocked};
  }
  async function accountAction(mode,id,expectedUser) {
    if (!active || busy) return;
    const user=currentUser();
    if (!validId(user) || user!==expectedUser) { toast('Account not confirmed. Reopen settings or use Quest Home.'); return; }
    if (Date.now()<cooldown || (mode==='load' && Date.now()<nextLoad)) { toast('Please wait before another account request.'); return; }
    if (mode!=='load' && !validId(id)) return;
    const run=generation, valid=()=>active && run===generation && currentUser()===user;
    busy=true;
    try {
      const rest=api.metro.common.REST;
      const res=await rest.get({url:'/quests/@me',retries:0});
      if (!valid()) return;
      observedUser=user;
      account=readAccount(res.body,user);
      scan(true);
      if (mode==='load') { nextLoad=Date.now()+2000; return; }
      const q=account.list.find(item=>item.id===id);
      const row=describeQuest(q,Date.now(),account.ids.has(id),account.blocked);
      if (account.excluded.has(id) || !row || row.stage!==(mode==='enroll'?'Available':'Ready to claim')) {
        toast('This action is not confirmed for this account. Check the current Discord quest card.'); return;
      }
      if (mode==='claim') { await openQuestHome(id); return; }
      if (mode!=='enroll') return;
      const body={location:14}; // THIRD_PARTY_APP, not an impersonated native Quest Home placement.
      for (const k of ['metadata_sealed','traffic_metadata_sealed']) if (typeof q[k]==='string') body[k]=q[k];
      const result=await rest.post({url:'/quests/'+id+'/enroll',body,retries:0});
      if (!valid()) return;
      const confirmed={...q,userStatus:result.body};
      const stage=describeQuest(confirmed,Date.now())?.stage;
      if (matches(confirmed,user) && (stage==='Enrolled' || stage==='In progress')) {
        account.list=account.list.map(item=>item.id===id?confirmed:item);
        scan(true); toast('Discord confirmed enrollment. Follow the quest requirements.');
      } else toast('Enrollment not confirmed. Check Quest Home before trying again.');
    } catch (e) {
      if (!valid()) return;
      const status=e?.status ?? e?.response?.status;
      if (status===429) {
        const retry=Number(e?.body?.retry_after ?? e?.response?.body?.retry_after);
        cooldown=Date.now()+Math.max(60,Number.isFinite(retry)?retry:60)*1000;
      }
      const message=status===429?'Discord rate limited this request. Wait; there is no automatic retry.':'Account action unavailable. Check access, region and eligibility in Discord Quest Home.';
      note('warn',message); toast(message);
    } finally { if (generation===run) { busy=false; if (mode!=='load') cooldown=Math.max(cooldown,Date.now()+2000); } }
  }
  async function openQuestHome(id) {
    if (!active) return;
    try {
      // The native card, never this plugin, performs any reward claim.
      await api.metro.common.ReactNative.Linking.openURL("https://discord.com/quests/"+(validId(id)?id:"1"));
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
      const row = rowFor(q,now,offered?.has(q?.id),blocked);
      if (row) unique.set(row.id,row);
    }
    const order=['Ready to claim','In progress','Enrolled','Available','Requirements met','Unknown','Upcoming','Not eligible','Enrollment paused','Claimed','Expired'];
    return Array.from(unique.values()).sort((a,b)=>order.indexOf(a.stage)-order.indexOf(b.stage)||(a.expires||Infinity)-(b.expires||Infinity)||a.name.localeCompare(b.name));
  }
  function scan(force=false) {
    if (!active) return;
    try {
      const user=currentUser();
      if (user!==observedUser) { account=null; observedUser=user; lastKey=""; source=""; }
      const local=locate(force);
      const found=account && account.user===user ? accountView(local) : local;
      if (!found) {
        const key = "missing";
        if (force || key !== lastKey) {
          note("warn","Quest store not found; open Discord Quests and tap Refresh.");
          set({phase:"Waiting for Quest store",rows:[],detail:"Open Discord's Quests page, then tap Refresh."});
          lastKey = key;
        }
        delay = Math.min(delay*2,30000);
        return;
      }
      delay = 15000;
      const rows = rowsFor(found.list.filter(q=>!user || matches(q,user)),Date.now(),found.ids,found.blocked);
      const counts = Object.create(null);
      for (const row of rows) counts[row.stage]=(counts[row.stage]||0)+1;
      const detail = `${rows.length} quests · ${counts["Available"]||0} available · ${counts["In progress"]||0} in progress · ${counts["Enrolled"]||0} enrolled · ${counts["Ready to claim"]||0} ready to claim · ${counts["Unknown"]||0} unknown`;
      const key = JSON.stringify([found.name,rows.map(x=>[x.id,x.stage,x.detail,x.name,x.expires])]);
      if (key !== lastKey || force) {
        note("log",found.name+": "+detail);
        if (source !== found.name || (snapshot.phase !== "Ready" && rows.length)) toast(detail);
        if (source && snapshot.phase === "Ready") {
          const before = new Map(snapshot.rows.map(q=>[q.id,q.stage]));
          const finished = rows.filter(q=>q.stage==="Ready to claim" && before.has(q.id) && before.get(q.id)!=="Ready to claim");
          if (finished.length) toast(finished.length+" quest(s) ready to claim. Claim rewards in Discord.");
        }
        source=found.name;
        set({phase:rows.length?"Ready":"Quest store empty",rows,detail:detail+" · "+found.name+(account?" · Account read "+new Date(account.at).toLocaleTimeString():"")});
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
    active=true;delay=1000;lastKey="";source="";previousProbe="";
    set({phase:"Starting",rows:[],detail:"Waiting for Discord's quest state."});
    note("log","v"+VERSION+" lifecycle start");
    toast("v"+VERSION+" loaded. Open Quests to populate the tracker.");
    queue(delay);
  }
  function stop() {
    active=false;generation++;account=null;busy=false;observedUser=undefined;
    if(timer!==null){cancel(timer);timer=null;}
    set({phase:"Stopped",rows:[],detail:"Plugin disabled."});
    note("log","Lifecycle stop");
  }
  function SettingsPanel() {
    const [data,setData]=React.useState(snapshot);
    React.useEffect(()=>{subscribers.add(setData);setData(snapshot);return()=>{subscribers.delete(setData);};},[]);
    const h=React.createElement, ui=api.ui, user=currentUser();
    const summary=h(ui.Section,{title:"Diagnostics"},
      h(ui.Row,{label:"Quest Completer v"+VERSION,subLabel:data.phase}),
      h(ui.Row,{label:"Quest state",subLabel:data.detail}),
      h(ui.ButtonRow,{label:"Open Discord Quest Home",subLabel:"Accept quests, review requirements or claim earned rewards in Discord.",onPress:openQuestHome}),
      h(ui.Row,{label:"Tracking limits",subLabel:"Region, age and mobile availability vary. This phone cannot verify a desktop session or a voice partner. The native quest card decides eligibility."}),
      h(ui.ButtonRow,{label:"Load account offers",subLabel:"Read current offers and restrictions from Discord. No enrollment or claim.",onPress:()=>accountAction('load',null,user)}),
      h(ui.ButtonRow,{label:"Refresh",onPress:()=>{scan(true);queue(delay);}}));
    const rows=data.rows.flatMap(q=>{
      const info=h(ui.Row,{key:q.id,label:q.name,subLabel:q.stage+(q.detail?" · "+q.detail:"")});
      if (!validId(q.id)) return [info];
      if (q.stage==='Ready to claim') return [info,h(ui.ButtonRow,{key:q.id+':claim',label:'Review claim in Discord',onPress:()=>accountAction('claim',q.id,user)})];
      if (q.stage==='Available') return [info,h(ui.ButtonRow,{key:q.id+':enroll',label:'Accept quest',subLabel:q.name,onPress:()=>accountAction('enroll',q.id,user)})];
      return [info];
    });
    const Scroll = api.metro?.common?.ReactNative?.ScrollView;
    return h(Scroll || React.Fragment,Scroll?{contentContainerStyle:{paddingBottom:24}}:null,summary,h(ui.Section,{title:"Quests"},...rows));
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
