import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import describeQuest from '../src/quest.mjs';
const past='2020-01-01T00:00:00Z', future='2099-01-01T00:00:00Z';
const config={startsAt:past,expiresAt:future,rewardsConfig:{rewardsExpireAt:future},taskConfigV2:{tasks:{PLAY_ON_DESKTOP:{target:60}}}};
import createQuestPlugin from '../src/plugin.mjs';
const bundle=fs.readFileSync('index.js','utf8');
function harness(quests, storeName="Quests", extra={}) {
  let next=0; const jobs=new Map(), logs=[], notices=[]; const store={quests};
  const react={Fragment:'Fragment',useState:initial=>[initial,()=>{}],useEffect:()=>{},createElement:(type,props,...children)=>({type,props,children})};
  const plugin=createQuestPlugin({flux:{getStore:n=>n===storeName?store:undefined},toasts:{show:x=>notices.push(x.content)},ui:{Section:'Section',Row:'Row',ButtonRow:'ButtonRow'},...extra},{log:x=>logs.push(x),warn:x=>logs.push(x),debug:x=>logs.push(x)},fn=>{jobs.set(++next,fn);return next;},id=>jobs.delete(id),react);
  const tick=()=>{const item=jobs.entries().next().value;if(!item)throw Error("no timer");jobs.delete(item[0]);item[1]();};
  return {plugin,jobs,logs,notices,store,tick};
}
test("load, stop, restart", ()=>{const x=harness([]);if(x.jobs.size!==0)throw Error("eager");x.plugin.start();x.plugin.start();if(x.jobs.size!==1)throw Error("duplicate");x.plugin.stop();if(x.jobs.size!==0)throw Error("leak");x.plugin.start();x.tick();if(!x.plugin.selfTest().ok)throw Error("restart");});
test("missing store retries", ()=>{const x=harness([],"Missing");x.plugin.start();x.tick();if(x.plugin.selfTest().ok||x.jobs.size!==1)throw Error("retry");x.plugin.stop();});
test("72 server quests, filtering and status", ()=>{const q=Array.from({length:72},(_,i)=>({id:String(i),config,isEligible:true,userStatus:i===0?{completedAt:past,claimedAt:null}:i===1?{enrolledAt:past}:null}));const x=harness(new Map(q.map(a=>[a.id,a])));x.plugin.start();x.tick();const d=x.plugin.selfTest().detail;if(!d.includes("72 quests")||!d.includes("70 available")||!d.includes("1 enrolled")||!d.includes("1 ready to claim"))throw Error(d);});
test("actual progress transition reminder", ()=>{const q={id:"a",config,userStatus:{enrolledAt:past,claimedAt:null}};const x=harness([q],"QuestStore");x.plugin.start();x.tick();q.userStatus.completedAt=past;x.tick();if(!x.notices.some(n=>n.includes("Claim rewards in Discord")))throw Error("missing reminder");});
test("loader expression and named exports", ()=>{const entry=new Function("unbound","logger","setTimeout","clearTimeout","React","return "+bundle)({}, {},()=>1,()=>{},{});for(const n of ["start","stop","SettingsPanel","selfTest"])if(typeof entry[n]!=="function")throw Error(n);});
test("zero quest store differs from missing", ()=>{const x=harness({});x.plugin.start();x.tick();if(!x.plugin.selfTest().ok||!x.plugin.selfTest().detail.includes("0 quests"))throw Error("empty");});

function panelRows(plugin) {
  return plugin.SettingsPanel().children.flatMap(section => section.children.map(row => row.props));
}

test('an opaque getter cannot shadow a populated store or masquerade as empty', () => {
  const x = harness([{id:'q'}]);
  x.store.getQuests = () => Promise.resolve([]);
  x.plugin.start(); x.tick();
  assert.match(x.plugin.selfTest().detail, /1 quests/);
  delete x.store.quests; x.tick();
  assert.equal(x.plugin.selfTest().ok, false);
  assert.match(x.plugin.selfTest().detail, /Waiting for Quest store/);
});

test('only active desktop tasks get instructions; counters come from the store', () => {
  function quest(id, kind, config={}) {
    return {id, userStatus:{enrolledAt:past,progress:{[kind]:{value:11}}},
      config:{messages:{questName:id},taskConfigV2:{tasks:{[kind]:{target:60}}},...config}};
  }
  const x = harness([quest('play','PLAY_ON_DESKTOP'),quest('stream','STREAM_ON_DESKTOP'),
    quest('expired','PLAY_ON_DESKTOP',{expiresAt:new Date(0)}),quest('other','UNKNOWN_TASK')]);
  x.plugin.start(); x.tick();
  const rows = Object.fromEntries(panelRows(x.plugin).map(r=>[r.label,r.subLabel]));
  assert.match(rows.play, /11\/60.*Discord desktop app/);
  assert.match(rows.stream, /11\/60.*friend in a voice channel/);
  assert.match(rows.expired, /^Expired/); assert.doesNotMatch(rows.expired, /app running/);
  assert.doesNotMatch(rows.other, /desktop/);
  x.tick(); assert.equal(panelRows(x.plugin).find(r=>r.label==='play').subLabel, rows.play);
});

test('Quest Home opens only on tap, including when the private store is missing', async () => {
  const urls = [];
  const x = harness([], 'Missing', {metro:{common:{ReactNative:{Linking:{openURL:async url=>urls.push(url)}}}}});
  x.plugin.start(); x.tick();
  const button = panelRows(x.plugin).find(r=>r.label==='Open Discord Quest Home');
  assert.deepEqual(urls, []);
  await button.onPress(); assert.deepEqual(urls, ['https://discord.com/quests/1']);
  assert.equal(x.plugin.selfTest().ok, false);
  x.plugin.stop(); await button.onPress(); assert.equal(urls.length, 1);
});

test('Quest Home launch failure gives the manual route', async () => {
  const x=harness([], 'Missing', {metro:{common:{ReactNative:{Linking:{async openURL(){throw Error('not available');}}}}}});
  x.plugin.start();
  await panelRows(x.plugin).find(r=>r.label==='Open Discord Quest Home').onPress();
  assert.match(x.notices.at(-1), /Settings > Quest/);
});

test('the URL install entry, generated bundle and running version match the release metadata', () => {
  const json = name => JSON.parse(fs.readFileSync(name,'utf8'));
  const manifest = json('manifest.json');
  assert.equal(new URL(manifest.main, manifest.updates).href, manifest.url);
  assert.equal(fs.readFileSync(manifest.main,'utf8'), fs.readFileSync('dist/bundle.js','utf8'));
  assert.equal(manifest.version, json('package.json').version);
  assert.equal(manifest.version, json('package-lock.json').packages[''].version);
  const notices = [];
  const plugin = new Function('unbound','logger','setTimeout','clearTimeout','React',
    'return '+bundle+'\n//# sourceURL=QuestCompleter.js')({toasts:{show:t=>notices.push(t.content)}}, {log(){}}, ()=>1, ()=>{}, {});
  assert.deepEqual(notices, []);
  plugin.start();
  assert.ok(notices[0].startsWith('v'+manifest.version+' loaded.'));
  plugin.stop();
});

test('missing, malformed or unoffered records are never Available', () => {
  const state=(q,offered=false)=>describeQuest({id:'q',config,...q},Date.now(),offered).stage;
  for (const q of [{},{userStatus:{}},{userStatus:{enrolledAt:'bad'}},{user_status:'new shape'}]) {
    assert.equal(state(q,true),'Unknown');
  }
  assert.equal(state({user_status:null}),'Unknown');
  assert.equal(state({user_status:null},true),'Available');
  assert.equal(state({user_status:null,isEligible:false},true),'Not eligible');
  assert.equal(state({config:{},user_status:null},true),'Unknown');
});

test('claimability requires a real completion timestamp, explicit unclaimed status and a valid claim window', () => {
  const state=(userStatus,rewardsConfig=config.rewardsConfig)=>describeQuest({id:'q',config:{...config,rewardsConfig},userStatus},Date.now()).stage;
  const full={enrolledAt:past,progress:{PLAY_ON_DESKTOP:{value:60}},claimedAt:null};
  assert.equal(state(full),'In progress');
  assert.equal(state({...full,completedAt:'yes'}),'Unknown');
  assert.equal(state({...full,completedAt:future}),'Unknown');
  assert.equal(state({...full,completedAt:past,claimedAt:undefined}),'Requirements met');
  assert.equal(state({...full,completedAt:past},{rewardsExpireAt:past}),'Requirements met');
  assert.equal(state({...full,completedAt:past},{}),'Requirements met');
  assert.equal(state({...full,completedAt:past},{rewardsExpireAt:null}),'Ready to claim');
  assert.equal(state({...full,completedAt:past,claimedAt:past}),'Claimed');
});

function actionHarness(status, options={}) {
  const id='1122334455', user='987654321', requests=[], urls=[];
  const quest={id,config,user_status:status};
  const body={quests:[quest],excluded_quests:[],quest_enrollment_blocked_until:null};
  const rest={get:async r=>{requests.push(['GET',r.url]);return {body};},post:async r=>{requests.push(['POST',r.url,r.body.location]);return {body:{user_id:user,enrolled_at:past}};}};
  const x=harness([], 'Missing', {flux:{getStore:n=>n==='User'?{getCurrentUser:()=>({id:user})}:undefined},metro:{common:{REST:rest,ReactNative:{Linking:{openURL:async url=>urls.push(url)}}}}});
  x.plugin.start(); x.tick();
  const button=name=>panelRows(x.plugin).find(r=>r.label===name);
  return {button,urls,requests,quest,body,id,x};
}

test('one user tap enrolls one verified current offer and waits for the returned status', async () => {
  const h=actionHarness(null);
  await h.button('Load account offers').onPress();
  assert.deepEqual(h.requests,[['GET','/quests/@me']]);
  await h.button('Accept quest').onPress();
  assert.deepEqual(h.requests,[['GET','/quests/@me'],['GET','/quests/@me'],['POST',`/quests/${h.id}/enroll`,14]]);
  assert.match(h.button('Quest '+h.id).subLabel,/^Enrolled/);
  assert.equal(h.button('Accept quest'),undefined);
});

test('excluded or restricted offers cannot be enrolled from a stale button', async () => {
  for (const restriction of ['excluded','blocked']) {
    const h=actionHarness(null);
    await h.button('Load account offers').onPress(); const button=h.button('Accept quest');
    if (restriction==='excluded') h.body.excluded_quests=[{id:h.id}];
    else h.body.quest_enrollment_blocked_until=future;
    await button.onPress(); assert.ok(h.requests.every(([verb])=>verb==='GET'));
  }
});

test('claim assist revalidates on tap; it can only navigate and never submits a claim', async () => {
  for (const stale of [true,false]) {
    const h=actionHarness({completed_at:past,claimed_at:null});
    await h.button('Load account offers').onPress(); const button=h.button('Review claim in Discord');
    if (stale) h.quest.user_status={enrolled_at:past,progress:{PLAY_ON_DESKTOP:{value:60}}};
    await button.onPress();
    assert.deepEqual(h.urls,stale?[]:[`https://discord.com/quests/${h.id}`]);
    assert.ok(h.requests.every(([verb])=>verb==='GET'));
  }
});

test('loaded Metro candidates need quest evidence, not their name or IDs alone', () => {
  const wrong={quests:[{id:'user',config:{}}]}, valid={id:'real',config,userStatus:null};
  const broken={id:'broken',config,userStatus:null,get preview(){throw Error('bad getter');}};
  const actual={getName:()=>'CampaignVault',getQuests:()=>new Map([[1,null],[2,valid],[3,broken],[4,42]])};
  const x=harness([], 'Quests', {metro:{findByProps:(key,opts)=>{
    assert.deepEqual(opts,{lazy:false,initialize:false,all:true});
    return key==='quests'?[wrong]:key==='getQuests'?[actual]:[];
  }}});
  x.plugin.start(); x.tick();
  assert.match(x.plugin.selfTest().detail,/1 quests.*0 available.*1 unknown/);
  const probe=x.logs.find(l=>l.startsWith('[QuestCompleter] probe '));
  assert.match(probe,/Quests\(short=true\)\{quests=array\(0,shaped=0\)/);
  assert.match(probe,/QuestStore\(short=false\)=missing/);
  assert.match(probe,/CampaignVault\{quests=undefined,getQuests=map\(4,shaped=2\)/);
  assert.match(probe,/selected=metro.getQuests\[0\]:CampaignVault/);
  x.tick(); assert.equal(x.logs.filter(l=>l===probe).length,1);
  panelRows(x.plugin).find(r=>r.label==='Refresh').onPress();
  assert.equal(x.logs.filter(l=>l===probe).length,2);
});

test('generic collections and throwing candidate accessors cannot establish a store', () => {
  const x=harness([], 'Missing', {metro:{findByProps:()=>[{get quests(){throw Error('no');},getQuests:()=>[{id:'1'}]}]}});
  x.plugin.start(); x.tick();
  assert.equal(x.plugin.selfTest().ok,false);
  assert.ok(x.logs.some(l=>l.startsWith('[QuestCompleter] probe ') && l.includes('quests=threw') && l.endsWith('selected=none')));
});
