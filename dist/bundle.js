'use strict';

var api = require('@unbound-app/api');

let isRunning = false;
let questInterval = null;
let lastError = null;
function safeLog(msg) {
    try {
        api.logger.log('[QuestCompleter] ' + msg);
    }
    catch { }
}
function safeWarn(msg) {
    try {
        api.logger.warn('[QuestCompleter] ' + msg);
    }
    catch { }
}
function safeError(msg, err) {
    try {
        api.logger.error('[QuestCompleter] ' + msg, err);
    }
    catch { }
    lastError = msg;
}
function start() {
    try {
        if (isRunning)
            return;
        isRunning = true;
        safeLog('===== STARTING QUEST COMPLETER v1.0.1 =====');
        const s = __settings || {};
        safeLog(`Settings: autoStart=${s.autoStart} autoComplete=${s.autoComplete} autoClaim=${s.autoClaim} debug=${s.debug}`);
        // Register module loaders
        registerModuleLoaders();
        // Start loop
        startQuestLoop();
        // Immediate attempt
        setTimeout(() => {
            try {
                processQuests();
            }
            catch (e) {
                safeError('Initial processQuests failed', e);
            }
        }, 3000);
        safeLog('Startup complete');
    }
    catch (e) {
        isRunning = false;
        safeError('start() threw:', e);
        throw e;
    }
}
function stop() {
    try {
        isRunning = false;
        if (questInterval) {
            clearInterval(questInterval);
            questInterval = null;
        }
        api.patcher.unpatchAll();
        safeLog('Stopped');
    }
    catch (e) {
        safeError('stop() threw:', e);
    }
}
function selfTest() {
    const s = __settings || {};
    return {
        running: isRunning,
        lastError,
        debug: s.debug,
        hasSettings: !!__settings,
    };
}
function registerModuleLoaders() {
    const patterns = [
        { name: 'quests/enrollQuest', props: ['quests', 'enrollQuest'] },
        { name: 'fetchQuests/getQuests', props: ['fetchQuests', 'getQuests'] },
        { name: 'reportQuestProgress/sendQuestHeartbeat', props: ['reportQuestProgress', 'sendQuestHeartbeat'] },
        { name: 'claimQuestReward/completeQuest', props: ['claimQuestReward', 'completeQuest'] },
        { name: 'enrollInQuest', props: ['enrollInQuest'] },
        { name: 'completeQuestTask', props: ['completeQuestTask'] },
        { name: 'reportVideoProgress', props: ['reportVideoProgress'] },
        { name: 'sendQuestHeartbeat', props: ['sendQuestHeartbeat'] },
        { name: 'claimReward', props: ['claimReward'] },
        { name: 'Quests', props: ['Quests'] },
        { name: 'Quest', props: ['Quest'] },
    ];
    for (const p of patterns) {
        try {
            api.metro.onModuleLoaded(api.metro.filters.byProps(...p.props), (module) => {
                try {
                    safeLog(`FOUND module '${p.name}': ${Object.keys(module || {}).slice(0, 20).join(', ')}`);
                    patchQuestModule(module, p.name);
                }
                catch (e) {
                    safeError(`Patch failed for ${p.name}`, e);
                }
            }, { onMissing: () => safeWarn(`Module '${p.name}' not found`) });
        }
        catch (e) {
            safeError(`Register failed for ${p.name}`, e);
        }
    }
    // Try direct findByProps
    const mobileNames = ['Quests', 'QuestManager', 'QuestStore', 'questTrackers', 'QuestTracker', 'DiscordQuests', 'activityQuests'];
    for (const name of mobileNames) {
        try {
            const mod = api.metro.findByProps(name);
            if (mod) {
                safeLog(`findByProps('${name}') FOUND: ${Object.keys(mod).slice(0, 20).join(', ')}`);
                patchQuestModule(mod, name);
            }
        }
        catch { /* not found */ }
    }
}
function startQuestLoop() {
    try {
        const s = __settings || {};
        if (!s.autoStart && !s.autoComplete) {
            safeLog('Loop not started: autoStart and autoComplete both false');
            return;
        }
        questInterval = setInterval(() => {
            if (!isRunning)
                return;
            try {
                processQuests();
            }
            catch (e) {
                safeError('Loop processQuests failed', e);
            }
        }, s.debug ? 30000 : 300000);
        safeLog(`Quest loop started (interval: ${s.debug ? '30s' : '5min'})`);
    }
    catch (e) {
        safeError('startQuestLoop threw:', e);
    }
}
async function processQuests() {
    safeLog('processQuests() called');
    // Method 1: flux store
    try {
        const questStore = api.flux.getStore('Quest') || api.flux.getStore('Quests');
        if (questStore) {
            safeLog(`Found quest store: ${Object.keys(questStore).slice(0, 20).join(', ')}`);
            const quests = questStore.getQuests?.() ?? questStore.quests ?? new Map();
            safeLog(`Quest store has ${quests.size ?? '?'} quests`);
            for (const [questId, quest] of quests) {
                try {
                    await handleQuest(questId, quest);
                }
                catch (e) {
                    safeError(`Handle quest ${questId}`, e);
                }
            }
        }
        else {
            safeLog('No quest store via flux');
        }
    }
    catch (e) {
        safeError('Flux store error', e);
    }
    // Method 2: REST API
    const endpoints = ['/quests', '/quests/active', '/quests/user', '/user/quests', '/quests/available'];
    for (const ep of endpoints) {
        try {
            safeLog(`REST GET ${ep}`);
            const result = await api.RestAPI.get({ url: ep });
            safeLog(`REST ${ep}: ${JSON.stringify(result)?.slice(0, 300) ?? 'empty'}`);
            if (result && Array.isArray(result)) {
                for (const q of result) {
                    try {
                        await handleQuest(q.id, q);
                    }
                    catch (e) {
                        safeError(`Handle quest ${q.id}`, e);
                    }
                }
            }
        }
        catch (e) {
            safeLog(`REST ${ep} failed: ${e}`);
        }
    }
}
async function handleQuest(questId, quest) {
    if (!quest) {
        safeLog(`handleQuest: null quest for ${questId}`);
        return;
    }
    safeLog(`Handling quest ${questId}: ${JSON.stringify(quest)?.slice(0, 400)}`);
    if (quest.completedAt) {
        safeLog(`Quest ${questId} already completed`);
        if ((__settings || {}).autoClaim && !quest.claimedAt) {
            await claimQuestReward(questId);
        }
        return;
    }
    if (quest.claimedAt) {
        safeLog(`Quest ${questId} already claimed`);
        return;
    }
    if (!quest.enrolledAt && !quest.isEnrolling) {
        safeLog(`Quest ${questId} not enrolled, enrolling...`);
        await enrollQuest(questId);
    }
    else {
        safeLog(`Quest ${questId} already enrolled`);
    }
    await completeQuestTasks(questId, quest);
    if ((__settings || {}).autoClaim && quest.completedAt && !quest.claimedAt) {
        await claimQuestReward(questId);
    }
}
async function enrollQuest(questId, quest) {
    try {
        safeLog(`Enrolling in quest ${questId}...`);
        const mod = api.metro.findByProps('enrollQuest', 'enrollInQuest');
        if (mod) {
            safeLog(`Found enroll module: ${Object.keys(mod).join(', ')}`);
            if (mod.enrollQuest) {
                await mod.enrollQuest(questId);
                safeLog(`Enrolled via enrollQuest`);
                return;
            }
            if (mod.enrollInQuest) {
                await mod.enrollInQuest(questId);
                safeLog(`Enrolled via enrollInQuest`);
                return;
            }
        }
        const eps = [`/quests/${questId}/enroll`, `/quests/${questId}/join`, `/quests/enroll/${questId}`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep });
                safeLog(`Enrolled via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
        safeLog(`Could not enroll in quest ${questId}`);
    }
    catch (e) {
        safeError(`Enroll ${questId}`, e);
    }
}
async function completeQuestTasks(questId, quest) {
    try {
        safeLog(`Completing tasks for quest ${questId}`);
        const tasks = quest.config?.taskConfigV2 ?? quest.config?.taskConfig ?? quest.tasks;
        if (!tasks) {
            safeLog(`No task config for quest ${questId}. Keys: ${Object.keys(quest).join(', ')}`);
            return;
        }
        safeLog(`Tasks: ${JSON.stringify(tasks).slice(0, 400)}`);
        for (const taskType of Object.keys(tasks)) {
            const s = __settings || {};
            if (s.skipVideoQuests && (taskType === 'WATCH_VIDEO' || taskType === 'WATCH_VIDEO_ON_MOBILE'))
                continue;
            if (s.skipActivityQuests && taskType === 'PLAY_ACTIVITY')
                continue;
            const task = tasks[taskType];
            safeLog(`Task ${taskType}: ${JSON.stringify(task).slice(0, 200)}`);
            switch (taskType) {
                case 'WATCH_VIDEO':
                case 'WATCH_VIDEO_ON_MOBILE':
                    await completeVideoQuest(questId, task);
                    break;
                case 'PLAY_ACTIVITY':
                case 'PLAY_ON_DESKTOP':
                case 'PLAY_ON_DESKTOP_V2':
                    await completeActivityQuest(questId, task);
                    break;
                case 'PLAY_ON_XBOX':
                case 'PLAY_ON_PLAYSTATION':
                    await completeConsoleQuest(questId, task);
                    break;
                case 'STREAM_ON_DESKTOP':
                    await completeStreamQuest(questId, task);
                    break;
                case 'ACHIEVEMENT_IN_ACTIVITY':
                case 'ACHIEVEMENT_IN_GAME':
                    safeLog(`Skipping achievement ${taskType}`);
                    break;
                default:
                    await completeGenericQuestTask(questId, taskType, task);
                    break;
            }
        }
    }
    catch (e) {
        safeError(`Complete tasks ${questId}`, e);
    }
}
async function completeGenericQuestTask(questId, taskType, task) {
    try {
        const mod = api.metro.findByProps('completeQuestTask', 'completeTask');
        if (mod) {
            if (mod.completeQuestTask) {
                await mod.completeQuestTask(questId, taskType);
                safeLog(`Generic completion ${taskType}`);
                return;
            }
            if (mod.completeTask) {
                await mod.completeTask(questId, taskType);
                safeLog(`Generic completion ${taskType}`);
                return;
            }
        }
    }
    catch (e) {
        safeLog(`Generic completion failed: ${e}`);
    }
}
async function completeVideoQuest(questId, task) {
    try {
        safeLog(`Video quest ${questId}, target: ${task?.target}`);
        const mod = api.metro.findByProps('reportVideoProgress', 'reportQuestVideoProgress', 'watchVideo');
        if (mod) {
            safeLog(`Video module: ${Object.keys(mod).join(', ')}`);
            if (mod.reportVideoProgress) {
                await mod.reportVideoProgress(questId, task?.target ?? 1);
                safeLog(`Reported video progress`);
                return;
            }
            if (mod.reportQuestVideoProgress) {
                await mod.reportQuestVideoProgress(questId, task?.target ?? 1);
                safeLog(`Reported video progress`);
                return;
            }
            if (mod.watchVideo) {
                await mod.watchVideo(questId);
                safeLog(`Watched video`);
                return;
            }
        }
        const eps = [`/quests/${questId}/video-progress`, `/quests/${questId}/watch-video`, `/quests/${questId}/video`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep, body: { progress: task?.target ?? 1, completed: true } });
                safeLog(`Video via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
    }
    catch (e) {
        safeError(`Video quest ${questId}`, e);
    }
}
async function completeActivityQuest(questId, task) {
    try {
        safeLog(`Activity quest ${questId}`);
        const mod = api.metro.findByProps('sendHeartbeat', 'sendQuestHeartbeat', 'reportActivityProgress');
        if (mod) {
            safeLog(`Heartbeat module: ${Object.keys(mod).join(', ')}`);
            if (mod.sendHeartbeat) {
                await mod.sendHeartbeat({ questId, terminal: true });
                safeLog(`Sent heartbeat`);
                return;
            }
            if (mod.sendQuestHeartbeat) {
                await mod.sendQuestHeartbeat(questId);
                safeLog(`Sent quest heartbeat`);
                return;
            }
            if (mod.reportActivityProgress) {
                await mod.reportActivityProgress(questId, task?.target ?? 1);
                safeLog(`Reported activity progress`);
                return;
            }
        }
        const eps = [`/quests/${questId}/heartbeat`, `/quests/${questId}/activity`, `/quests/${questId}/activity-progress`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep, body: { questId, terminal: true } });
                safeLog(`Activity via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
    }
    catch (e) {
        safeError(`Activity quest ${questId}`, e);
    }
}
async function completeConsoleQuest(questId, task) {
    try {
        safeLog(`Console quest ${questId}`);
        const mod = api.metro.findByProps('sendConsoleHeartbeat', 'completeConsoleQuest');
        if (mod) {
            if (mod.sendConsoleHeartbeat) {
                await mod.sendConsoleHeartbeat({ questId, terminal: true });
                safeLog(`Console heartbeat`);
                return;
            }
            if (mod.completeConsoleQuest) {
                await mod.completeConsoleQuest(questId);
                safeLog(`Completed console quest`);
                return;
            }
        }
        const eps = [`/quests/${questId}/console-heartbeat`, `/quests/${questId}/console`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep, body: { questId, terminal: true } });
                safeLog(`Console via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
    }
    catch (e) {
        safeError(`Console quest ${questId}`, e);
    }
}
async function completeStreamQuest(questId, task) {
    try {
        safeLog(`Stream quest ${questId}`);
        const mod = api.metro.findByProps('sendStreamHeartbeat', 'completeStreamQuest');
        if (mod) {
            if (mod.sendStreamHeartbeat) {
                await mod.sendStreamHeartbeat({ questId, terminal: true });
                safeLog(`Stream heartbeat`);
                return;
            }
            if (mod.completeStreamQuest) {
                await mod.completeStreamQuest(questId);
                safeLog(`Completed stream quest`);
                return;
            }
        }
        const eps = [`/quests/${questId}/stream-heartbeat`, `/quests/${questId}/stream`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep, body: { questId, terminal: true } });
                safeLog(`Stream via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
    }
    catch (e) {
        safeError(`Stream quest ${questId}`, e);
    }
}
async function claimQuestReward(questId) {
    try {
        safeLog(`Claiming reward for ${questId}`);
        const mod = api.metro.findByProps('claimQuestReward', 'claimReward', 'claimQuestRewards');
        if (mod) {
            safeLog(`Claim module: ${Object.keys(mod).join(', ')}`);
            if (mod.claimQuestReward) {
                await mod.claimQuestReward(questId);
                safeLog(`Claimed reward`);
                return;
            }
            if (mod.claimReward) {
                await mod.claimReward(questId);
                safeLog(`Claimed reward`);
                return;
            }
            if (mod.claimQuestRewards) {
                await mod.claimQuestRewards([questId]);
                safeLog(`Claimed rewards`);
                return;
            }
        }
        const eps = [`/quests/${questId}/claim-reward`, `/quests/${questId}/claim`, `/quests/${questId}/reward`];
        for (const ep of eps) {
            try {
                await api.RestAPI.post({ url: ep });
                safeLog(`Claimed via REST ${ep}`);
                return;
            }
            catch { /* try next */ }
        }
    }
    catch (e) {
        safeError(`Claim reward ${questId}`, e);
    }
}
function patchQuestModule(module, moduleName) {
    try {
        safeLog(`Patching ${moduleName}`);
        if (module.fetchQuests) {
            api.patcher.after(module, 'fetchQuests', async (result) => {
                if (!isRunning)
                    return result;
                safeLog(`Patched fetchQuests in ${moduleName}`);
                setTimeout(() => { try {
                    processQuests();
                }
                catch { } }, 1000);
                return result;
            });
        }
        if (module.getQuests) {
            api.patcher.after(module, 'getQuests', async (result) => {
                if (!isRunning)
                    return result;
                safeLog(`Patched getQuests in ${moduleName}`);
                setTimeout(() => { try {
                    processQuests();
                }
                catch { } }, 1000);
                return result;
            });
        }
        if (module.enrollQuest) {
            api.patcher.after(module, 'enrollQuest', async (result, args) => {
                if (!isRunning)
                    return result;
                const qid = args?.[0];
                safeLog(`Patched enrollQuest for ${qid} in ${moduleName}`);
                if (qid && (__settings || {}).autoComplete) {
                    setTimeout(() => { try {
                        completeQuestTasks(qid, {});
                    }
                    catch { } }, 2000);
                }
                return result;
            });
        }
        if (module.reportVideoProgress) {
            api.patcher.after(module, 'reportVideoProgress', async (result, args) => {
                if (!isRunning)
                    return result;
                const qid = args?.[0];
                safeLog(`Patched reportVideoProgress for ${qid} in ${moduleName}`);
                if (qid && (__settings || {}).autoComplete) {
                    setTimeout(() => { try {
                        processQuests();
                    }
                    catch { } }, 3000);
                }
                return result;
            });
        }
        if (module.sendQuestHeartbeat) {
            api.patcher.after(module, 'sendQuestHeartbeat', async (result, args) => {
                if (!isRunning)
                    return result;
                const qid = args?.[0];
                safeLog(`Patched sendQuestHeartbeat for ${qid} in ${moduleName}`);
                if (qid && (__settings || {}).autoComplete) {
                    setTimeout(() => { try {
                        processQuests();
                    }
                    catch { } }, 3000);
                }
                return result;
            });
        }
        if (module.claimQuestReward) {
            api.patcher.after(module, 'claimQuestReward', async (result) => {
                if (!isRunning)
                    return result;
                safeLog(`Patched claimQuestReward in ${moduleName}`);
                return result;
            });
        }
    }
    catch (e) {
        safeError(`Patch failed for ${moduleName}`, e);
    }
}

exports.selfTest = selfTest;
exports.start = start;
exports.stop = stop;
