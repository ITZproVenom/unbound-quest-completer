import {test} from 'node:test';
import fs from 'node:fs';
import createQuestPlugin from '../src/plugin.mjs';
const bundle=fs.readFileSync('index.js','utf8');
function harness(quests, storeName="Quests", background) {
  let next=0; const jobs=new Map(), logs=[], notices=[]; const store={quests};
  const plugin=createQuestPlugin({background,flux:{getStore:n=>n===storeName?store:undefined},toasts:{show:x=>notices.push(x.content)}},{log:x=>logs.push(x),warn:x=>logs.push(x),debug:x=>logs.push(x)},fn=>{jobs.set(++next,fn);return next;},id=>jobs.delete(id),{});
  const tick=()=>{const item=jobs.entries().next().value;if(!item)throw Error("no timer");jobs.delete(item[0]);item[1]();};
  return {plugin,jobs,logs,notices,store,tick};
}
test("load, stop, restart", ()=>{const x=harness([]);if(x.jobs.size!==0)throw Error("eager");x.plugin.start();x.plugin.start();if(x.jobs.size!==1)throw Error("duplicate");x.plugin.stop();if(x.jobs.size!==0)throw Error("leak");x.plugin.start();x.tick();if(!x.plugin.selfTest().ok)throw Error("restart");});
test("missing store retries", ()=>{const x=harness([],"Missing");x.plugin.start();x.tick();if(x.plugin.selfTest().ok||x.jobs.size!==1)throw Error("retry");x.plugin.stop();});
test("72 server quests, filtering and status", ()=>{const q=Array.from({length:72},(_,i)=>({id:String(i),config:{expiresAt:"2099-01-01"},userStatus:i===0?{completedAt:"yes"}:i===1?{enrolledAt:"yes"}:{}}));const x=harness(new Map(q.map(a=>[a.id,a])));x.plugin.start();x.tick();const d=x.plugin.selfTest().detail;if(!d.includes("72 quests")||!d.includes("70 available")||!d.includes("1 in progress")||!d.includes("1 completed"))throw Error(d);});
test("actual progress transition reminder", ()=>{const q={id:"a",userStatus:{enrolledAt:"yes"}};const x=harness([q],"QuestStore");x.plugin.start();x.tick();q.userStatus.completedAt="yes";x.tick();if(!x.notices.some(n=>n.includes("Claim rewards in Discord")))throw Error("missing reminder");});
test("loader expression and named exports", ()=>{const entry=new Function("unbound","logger","setTimeout","clearTimeout","React","return "+bundle)({}, {},()=>1,()=>{},{});for(const n of ["start","stop","SettingsPanel","selfTest"])if(typeof entry[n]!=="function")throw Error(n);});
test("zero quest store differs from missing", ()=>{const x=harness({});x.plugin.start();x.tick();if(!x.plugin.selfTest().ok||!x.plugin.selfTest().detail.includes("0 quests"))throw Error("empty");});

test("background registration, real game completion, cleanup and stale callbacks", ()=>{
  const q={id:"game",config:{taskConfig:{tasks:{PLAY_ON_DESKTOP:{target:600}}}},userStatus:{enrolledAt:"yes",progress:{PLAY_ON_DESKTOP:{value:200}}}};
  let callback, adds=0, removes=0;
  const x=harness([q],"Quest",{add:(name,fn,opts)=>{if(opts.timeoutMs!==5000)throw Error("timeout");adds++;callback=fn;return ()=>{removes++;};}});
  x.plugin.start();x.plugin.start();if(adds!==1)throw Error("duplicate background registration");
  x.tick();if(callback()!==false)throw Error("unchanged reported changed");
  q.userStatus.completedAt="yes";if(callback()!==true)throw Error("missing real completion");
  if(x.notices.some(n=>n.includes("Claim rewards")))throw Error("background toast");
  x.tick();if(!x.notices.some(n=>n.includes("Claim rewards")))throw Error("missing foreground reminder");
  const stale=callback;x.plugin.stop();if(removes!==1||stale()!==false)throw Error("cleanup");
  x.plugin.start();if(adds!==2||stale()!==false)throw Error("stale callback after restart");x.plugin.stop();
});
test("background API failure preserves foreground scans", ()=>{
  const x=harness([],"Quest",{add:()=>{throw Error("unsupported");}});
  x.plugin.start();x.tick();if(!x.plugin.selfTest().ok)throw Error("foreground stopped");x.plugin.stop();
});
