(function createQuestPlugin(api, log, later, cancel, React) {
  "use strict";
  const VERSION = "2.1.0";
  let active = false, timer = null, delay = 1000, lastKey = "", source = "", lastError = "";
  let snapshot = {phase:"Stopped", rows:[], detail:"Enable the plugin to begin."};
  const subscribers = new Set();
  let removeBackground = null, backgroundState = "Not registered", lastBackgroundAt = null, backgroundGeneration = 0;
  const pendingCompletions = new Set();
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
    if (value && typeof value === "object") return Object.values(value);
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
  function timestamp(input) {
    if (typeof input === "number") return input < 1e12 ? input * 1000 : input;
    if (typeof input === "string" && input.trim()) return Date.parse(input);
    return NaN;
  }
  function rowsFor(list, now) {
    const rows = new Map();
    for (const q of list) {
      if (!q || typeof q.id !== "string" || q.preview === true || q.config?.preview === true) continue;
      const config = q.config || {}, status = q.userStatus || q.user_status || {};
      const expires = timestamp(config.expiresAt ?? config.expires_at);
      const starts = timestamp(config.startsAt ?? config.starts_at);
      let stage = "Available";
      if (status.claimedAt || status.claimed_at) stage = "Claimed";
      else if (status.completedAt || status.completed_at) stage = "Completed";
      else if (Number.isFinite(expires) && expires <= now) stage = "Expired";
      else if (Number.isFinite(starts) && starts > now) stage = "Upcoming";
      else if (status.enrolledAt || status.enrolled_at) stage = "In progress";
      const tasks = config.taskConfigV2?.tasks || config.taskConfig?.tasks || config.task_config_v2?.tasks || config.task_config?.tasks || {};
      const progress = status.progress || {};
      const detail = Object.entries(tasks).map(([kind,t]) => {
        const p = progress[kind], raw = typeof p === "number" ? p : p?.value;
        const target = t?.target;
        if (!Number.isFinite(raw) || !Number.isFinite(target) || target <= 0) return kind.replace(/_/g," ");
        return kind.replace(/_/g," ") + ": " + Math.max(0,Math.min(raw,target)) + "/" + target;
      }).join(" · ");
      const name = config.messages?.questName ?? config.messages?.quest_name ?? config.application?.name ?? "Quest";
      rows.set(q.id,{id:q.id,name:typeof name==="string"?name:"Quest",stage,detail,expires});
    }
    const priority = {"In progress":0,"Completed":1,"Available":2,"Upcoming":3,"Claimed":4,"Expired":5};
    return Array.from(rows.values()).sort((a,b)=>priority[a.stage]-priority[b.stage]||(Number.isFinite(a.expires)?a.expires:Infinity)-(Number.isFinite(b.expires)?b.expires:Infinity)||a.name.localeCompare(b.name));
  }
  function scan(force=false, background=false) {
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
      const detail = `${rows.length} quests · ${counts["Available"]||0} available · ${counts["In progress"]||0} in progress · ${counts["Completed"]||0} completed`;
      const key = JSON.stringify([found.name,rows.map(x=>[x.id,x.stage,x.detail,x.name,x.expires])]);
      if (key !== lastKey || force) {
        note("log",found.name+": "+detail);
        if (!background && (source !== found.name || (snapshot.phase !== "Ready" && rows.length))) toast(detail);
        if (source === found.name && snapshot.phase === "Ready") {
          const before = new Map(snapshot.rows.map(q=>[q.id,q.stage]));
          const finished = rows.filter(q=>q.stage==="Completed"&&before.get(q.id)==="In progress");
          if (finished.length) {
            if (background) for (const q of finished) pendingCompletions.add(q.id);
            else toast(finished.length+" quest(s) completed. Claim rewards in Discord.");
          }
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
  function notifyPending() {
    if (!pendingCompletions.size) return;
    toast(pendingCompletions.size+" quest(s) completed. Claim rewards in Discord.");
    pendingCompletions.clear();
  }
  function registerBackground() {
    const generation = ++backgroundGeneration;
    backgroundState = "Unavailable on this loader";
    try {
      if (typeof api.background?.add !== "function") return;
      const remove = api.background.add("Quest status monitor", () => {
        if (!active || generation !== backgroundGeneration) return false;
        const before = lastKey;
        lastBackgroundAt = Date.now();
        scan(false,true);
        set({...snapshot});
        return before !== lastKey && snapshot.phase === "Ready";
      }, {timeoutMs:5000});
      if (typeof remove !== "function") throw new Error("No cleanup callback returned");
      removeBackground = remove;
      backgroundState = "Registered; iOS schedules refreshes";
    } catch (e) {
      backgroundState = "Registration failed";
      note("warn","Background registration: "+String(e?.message||e).slice(0,160));
    }
  }
  function queue(ms) {
    if (!active) return;
    if (timer!==null) cancel(timer);
    timer=later(()=>{timer=null;if(!active)return;scan();notifyPending();queue(delay);},ms);
  }
  function start() {
    if (active) return;
    active=true;delay=1000;lastKey="";source="";lastError="";
    set({phase:"Starting",rows:[],detail:"Waiting for Discord's quest state."});
    note("log","v"+VERSION+" lifecycle start");
    toast("v"+VERSION+" loaded. Open Quests to populate the tracker.");
    lastBackgroundAt=null;pendingCompletions.clear();registerBackground();
    queue(delay);
  }
  function stop() {
    active=false; backgroundGeneration++; pendingCompletions.clear();
    if (removeBackground) { try { removeBackground(); } catch (e) { note("warn","Background cleanup failed"); } removeBackground=null; }
    backgroundState="Stopped";lastBackgroundAt=null;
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
      h(ui.Row,{label:"Background monitoring",subLabel:backgroundState+(lastBackgroundAt?" · Last scan "+new Date(lastBackgroundAt).toLocaleTimeString():"")}),
      h(ui.ButtonRow,{label:"Refresh",onPress:()=>{scan(true);notifyPending();queue(delay);}}));
    const rows=data.rows.map(q=>h(ui.Row,{key:q.id,label:q.name,subLabel:q.stage+(q.detail?" · "+q.detail:"")}));
    return h(React.Fragment,null,summary,h(ui.Section,{title:"Quests"},...rows));
  }
  function selfTest() {
    if (!active) return {ok:false,detail:"Plugin is not running"};
    if(snapshot.phase==="Ready"||snapshot.phase==="Quest store empty")return {ok:true,detail:snapshot.detail};
    return {ok:false,detail:snapshot.phase+": "+snapshot.detail};
  }
  return {start,stop,SettingsPanel,selfTest};
})(unbound, logger, setTimeout, clearTimeout, React)
