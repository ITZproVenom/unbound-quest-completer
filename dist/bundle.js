'use strict';

var api = require('@unbound-app/api');

let isRunning = false;
let questInterval = null;
function start() {
    if (isRunning)
        return;
    isRunning = true;
    api.logger.log('[QuestCompleter] ===== STARTING QUEST COMPLETER =====');
    api.logger.log(`[QuestCompleter] Settings: autoStart=${__settings?.autoStart} autoComplete=${__settings?.autoComplete} autoClaim=${__settings?.autoClaim} debug=${__settings?.debug}`);
    // List all loaded modules to find quest-related ones
    api.logger.log('[QuestCompleter] Scanning loaded modules for quest patterns...');
    // Try multiple quest module name patterns
    const questModulePatterns = [
        { name: 'quests/enrollQuest', props: ['quests', 'enrollQuest'] },
        { name: 'fetchQuests/getQuests', props: ['fetchQuests', 'getQuests'] },
        { name: 'reportQuestProgress/sendQuestHeartbeat', props: ['reportQuestProgress', 'sendQuestHeartbeat'] },
        { name: 'claimQuestReward/completeQuest', props: ['claimQuestReward', 'completeQuest'] },
        { name: 'QuestStore/questStore', props: ['QuestStore', 'questStore'] },
        { name: 'enrollInQuest', props: ['enrollInQuest'] },
        { name: 'completeQuestTask', props: ['completeQuestTask'] },
        { name: 'reportVideoProgress', props: ['reportVideoProgress'] },
        { name: 'sendQuestHeartbeat', props: ['sendQuestHeartbeat'] },
        { name: 'claimReward', props: ['claimReward'] },
        { name: 'Quests', props: ['Quests'] },
        { name: 'Quest', props: ['Quest'] },
    ];
    for (const pattern of questModulePatterns) {
        api.metro.onModuleLoaded(api.metro.filters.byProps(...pattern.props), (module) => {
            api.logger.log(`[QuestCompleter] FOUND module '${pattern.name}':`, Object.keys(module || {}).slice(0, 30));
            patchQuestModule(module, pattern.name);
        }, { onMissing: () => api.logger.log(`[QuestCompleter] Module '${pattern.name}' not found yet`) });
    }
    // Also try finding by specific known Discord mobile quest module names
    const mobileQuestNames = [
        'Quests',
        'QuestManager',
        'QuestStore',
        'questTrackers',
        'QuestTracker',
        'DiscordQuests',
        'activityQuests',
    ];
    for (const name of mobileQuestNames) {
        try {
            const mod = api.metro.findByProps(name);
            if (mod) {
                api.logger.log(`[QuestCompleter] findByProps('${name}') FOUND:`, Object.keys(mod).slice(0, 30));
            }
        }
        catch (e) {
            // Not found
        }
    }
    // Log all modules that contain 'quest' in their name
    api.logger.log('[QuestCompleter] Checking all loaded modules for quest-related names...');
    // metro doesn't expose a full module list easily, so we rely on onModuleLoaded callbacks
    // Start background quest processing loop
    startQuestLoop();
    // Try immediate quest fetch and complete after 5 seconds
    setTimeout(() => {
        api.logger.log('[QuestCompleter] Running initial processQuests...');
        processQuests();
    }, 5000);
    api.logger.log('[QuestCompleter] Startup complete');
}
function stop() {
    isRunning = false;
    if (questInterval) {
        clearInterval(questInterval);
        questInterval = null;
    }
    api.patcher.unpatchAll();
    api.logger.log('[QuestCompleter] Stopped quest completer');
}
function startQuestLoop() {
    if (!__settings?.autoStart && !__settings?.autoComplete) {
        api.logger.log('[QuestCompleter] Loop not started: autoStart and autoComplete both false');
        return;
    }
    questInterval = setInterval(() => {
        if (!isRunning)
            return;
        api.logger.log('[QuestCompleter] Loop tick: processQuests');
        processQuests();
    }, __settings?.debug ? 30000 : 300000); // 30s debug, 5min normal
    api.logger.log('[QuestCompleter] Quest loop started (interval: ' + (__settings?.debug ? '30s' : '5min') + ')');
}
async function processQuests() {
    try {
        api.logger.log('[QuestCompleter] processQuests() called');
        // Method 1: Try flux store
        try {
            const questStore = api.flux.getStore('Quest') || api.flux.getStore('Quests');
            if (questStore) {
                api.logger.log('[QuestCompleter] Found quest store:', Object.keys(questStore).slice(0, 30));
                const quests = questStore.getQuests?.() ?? questStore.quests ?? new Map();
                api.logger.log(`[QuestCompleter] Quest store has ${quests.size ?? '?'} quests`);
                for (const [questId, quest] of quests) {
                    api.logger.log(`[QuestCompleter] Found quest: ${questId}`, quest);
                    await handleQuest(questId, quest);
                }
            }
            else {
                api.logger.log('[QuestCompleter] No quest store found via flux');
            }
        }
        catch (e) {
            api.logger.log('[QuestCompleter] Flux store error:', e);
        }
        // Method 2: Try direct REST API
        try {
            api.logger.log('[QuestCompleter] Trying REST API /quests...');
            const quests = await api.RestAPI.get({ url: '/quests' });
            api.logger.log('[QuestCompleter] REST /quests result:', quests);
            if (quests && Array.isArray(quests)) {
                for (const quest of quests) {
                    await handleQuest(quest.id, quest);
                }
            }
        }
        catch (e) {
            api.logger.log('[QuestCompleter] REST /quests failed:', e);
        }
        // Method 3: Try alternative REST endpoints
        const altEndpoints = [
            '/quests/active',
            '/quests/user',
            '/user/quests',
            '/quests/available',
        ];
        for (const endpoint of altEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST API ${endpoint}...`);
                const result = await api.RestAPI.get({ url: endpoint });
                api.logger.log(`[QuestCompleter] REST ${endpoint} result:`, result);
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error('[QuestCompleter] Process quests error:', err);
    }
}
async function handleQuest(questId, quest) {
    try {
        if (!quest) {
            api.logger.log(`[QuestCompleter] handleQuest: quest is null for ${questId}`);
            return;
        }
        api.logger.log(`[QuestCompleter] Handling quest ${questId}:`, JSON.stringify(quest).slice(0, 500));
        // Check if already completed or claimed
        if (quest.completedAt) {
            api.logger.log(`[QuestCompleter] Quest ${questId} already completed at ${quest.completedAt}`);
            if (__settings?.autoClaim && !quest.claimedAt) {
                await claimQuestReward(questId);
            }
            return;
        }
        if (quest.claimedAt) {
            api.logger.log(`[QuestCompleter] Quest ${questId} already claimed`);
            return;
        }
        // Check if enrolled
        if (!quest.enrolledAt && !quest.isEnrolling) {
            api.logger.log(`[QuestCompleter] Quest ${questId} not enrolled, attempting enrollment...`);
            await enrollQuest(questId, quest);
        }
        else {
            api.logger.log(`[QuestCompleter] Quest ${questId} already enrolled`);
        }
        // Try to complete tasks
        await completeQuestTasks(questId, quest);
        // Try to claim rewards
        if (__settings?.autoClaim && quest.completedAt && !quest.claimedAt) {
            await claimQuestReward(questId);
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Handle quest ${questId} error:`, err);
    }
}
async function enrollQuest(questId, quest) {
    try {
        api.logger.log(`[QuestCompleter] Enrolling in quest ${questId}...`);
        // Try module-based enrollment
        const enrollModule = api.metro.findByProps('enrollQuest', 'enrollInQuest');
        if (enrollModule) {
            api.logger.log(`[QuestCompleter] Found enroll module:`, Object.keys(enrollModule));
            if (enrollModule.enrollQuest) {
                await enrollModule.enrollQuest(questId);
                api.logger.log(`[QuestCompleter] Enrolled in quest ${questId} via enrollQuest`);
                return;
            }
            if (enrollModule.enrollInQuest) {
                await enrollModule.enrollInQuest(questId);
                api.logger.log(`[QuestCompleter] Enrolled in quest ${questId} via enrollInQuest`);
                return;
            }
        }
        // Try REST API enrollment
        const enrollEndpoints = [
            `/quests/${questId}/enroll`,
            `/quests/${questId}/join`,
            `/quests/enroll/${questId}`,
        ];
        for (const endpoint of enrollEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint });
                api.logger.log(`[QuestCompleter] Enrolled in quest ${questId} via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
        api.logger.log(`[QuestCompleter] Could not enroll in quest ${questId} - no working method found`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Enroll quest ${questId} error:`, err);
    }
}
async function completeQuestTasks(questId, quest) {
    try {
        api.logger.log(`[QuestCompleter] Completing tasks for quest ${questId}`);
        const tasks = quest.config?.taskConfigV2 ?? quest.config?.taskConfig ?? quest.tasks;
        if (!tasks) {
            api.logger.log(`[QuestCompleter] No task config found for quest ${questId}`);
            api.logger.log(`[QuestCompleter] Quest keys:`, Object.keys(quest));
            return;
        }
        api.logger.log(`[QuestCompleter] Tasks for ${questId}:`, JSON.stringify(tasks).slice(0, 500));
        const taskTypes = Object.keys(tasks);
        for (const taskType of taskTypes) {
            if (__settings?.skipVideoQuests && (taskType === 'WATCH_VIDEO' || taskType === 'WATCH_VIDEO_ON_MOBILE')) {
                api.logger.log(`[QuestCompleter] Skipping video task ${taskType}`);
                continue;
            }
            if (__settings?.skipActivityQuests && taskType === 'PLAY_ACTIVITY') {
                api.logger.log(`[QuestCompleter] Skipping activity task ${taskType}`);
                continue;
            }
            const task = tasks[taskType];
            api.logger.log(`[QuestCompleter] Processing task ${taskType}:`, task);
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
                    api.logger.log(`[QuestCompleter] Skipping achievement task ${taskType} (server-side)`);
                    break;
                default:
                    api.logger.log(`[QuestCompleter] Unknown task type ${taskType}, trying generic completion...`);
                    await completeGenericQuestTask(questId, taskType, task);
                    break;
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Complete tasks for ${questId} error:`, err);
    }
}
async function completeGenericQuestTask(questId, taskType, task) {
    // Try any available completion method
    try {
        const completeModule = api.metro.findByProps('completeQuestTask', 'completeTask');
        if (completeModule) {
            if (completeModule.completeQuestTask) {
                await completeModule.completeQuestTask(questId, taskType);
                api.logger.log(`[QuestCompleter] Generic completion for ${questId} task ${taskType}`);
                return;
            }
            if (completeModule.completeTask) {
                await completeModule.completeTask(questId, taskType);
                api.logger.log(`[QuestCompleter] Generic completion for ${questId} task ${taskType}`);
                return;
            }
        }
    }
    catch (e) {
        api.logger.log(`[QuestCompleter] Generic completion failed for ${questId}:`, e);
    }
}
async function completeVideoQuest(questId, task) {
    try {
        api.logger.log(`[QuestCompleter] Completing video quest ${questId}, target:`, task?.target);
        const videoModule = api.metro.findByProps('reportVideoProgress', 'reportQuestVideoProgress', 'watchVideo');
        if (videoModule) {
            api.logger.log(`[QuestCompleter] Found video module:`, Object.keys(videoModule));
            if (videoModule.reportVideoProgress) {
                await videoModule.reportVideoProgress(questId, task?.target ?? 1);
                api.logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
                return;
            }
            if (videoModule.reportQuestVideoProgress) {
                await videoModule.reportQuestVideoProgress(questId, task?.target ?? 1);
                api.logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
                return;
            }
            if (videoModule.watchVideo) {
                await videoModule.watchVideo(questId);
                api.logger.log(`[QuestCompleter] Watched video for ${questId}`);
                return;
            }
        }
        const videoEndpoints = [
            `/quests/${questId}/video-progress`,
            `/quests/${questId}/watch-video`,
            `/quests/${questId}/video`,
        ];
        for (const endpoint of videoEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint, body: { progress: task?.target ?? 1, completed: true } });
                api.logger.log(`[QuestCompleter] Video progress reported via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Video quest ${questId} error:`, err);
    }
}
async function completeActivityQuest(questId, task) {
    try {
        api.logger.log(`[QuestCompleter] Completing activity quest ${questId}`);
        const heartbeatModule = api.metro.findByProps('sendHeartbeat', 'sendQuestHeartbeat', 'reportActivityProgress');
        if (heartbeatModule) {
            api.logger.log(`[QuestCompleter] Found heartbeat module:`, Object.keys(heartbeatModule));
            if (heartbeatModule.sendHeartbeat) {
                await heartbeatModule.sendHeartbeat({ questId, terminal: true });
                api.logger.log(`[QuestCompleter] Sent heartbeat for ${questId}`);
                return;
            }
            if (heartbeatModule.sendQuestHeartbeat) {
                await heartbeatModule.sendQuestHeartbeat(questId);
                api.logger.log(`[QuestCompleter] Sent quest heartbeat for ${questId}`);
                return;
            }
            if (heartbeatModule.reportActivityProgress) {
                await heartbeatModule.reportActivityProgress(questId, task?.target ?? 1);
                api.logger.log(`[QuestCompleter] Reported activity progress for ${questId}`);
                return;
            }
        }
        const activityEndpoints = [
            `/quests/${questId}/heartbeat`,
            `/quests/${questId}/activity`,
            `/quests/${questId}/activity-progress`,
        ];
        for (const endpoint of activityEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
                api.logger.log(`[QuestCompleter] Activity progress reported via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Activity quest ${questId} error:`, err);
    }
}
async function completeConsoleQuest(questId, task) {
    try {
        api.logger.log(`[QuestCompleter] Console quest ${questId} - may require linked account`);
        const consoleModule = api.metro.findByProps('sendConsoleHeartbeat', 'completeConsoleQuest');
        if (consoleModule) {
            if (consoleModule.sendConsoleHeartbeat) {
                await consoleModule.sendConsoleHeartbeat({ questId, terminal: true });
                api.logger.log(`[QuestCompleter] Sent console heartbeat for ${questId}`);
                return;
            }
            if (consoleModule.completeConsoleQuest) {
                await consoleModule.completeConsoleQuest(questId);
                api.logger.log(`[QuestCompleter] Completed console quest ${questId}`);
                return;
            }
        }
        const consoleEndpoints = [
            `/quests/${questId}/console-heartbeat`,
            `/quests/${questId}/console`,
        ];
        for (const endpoint of consoleEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
                api.logger.log(`[QuestCompleter] Console heartbeat via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Console quest ${questId} error:`, err);
    }
}
async function completeStreamQuest(questId, task) {
    try {
        api.logger.log(`[QuestCompleter] Stream quest ${questId} - requires active stream`);
        const streamModule = api.metro.findByProps('sendStreamHeartbeat', 'completeStreamQuest');
        if (streamModule) {
            if (streamModule.sendStreamHeartbeat) {
                await streamModule.sendStreamHeartbeat({ questId, terminal: true });
                api.logger.log(`[QuestCompleter] Sent stream heartbeat for ${questId}`);
                return;
            }
            if (streamModule.completeStreamQuest) {
                await streamModule.completeStreamQuest(questId);
                api.logger.log(`[QuestCompleter] Completed stream quest ${questId}`);
                return;
            }
        }
        const streamEndpoints = [
            `/quests/${questId}/stream-heartbeat`,
            `/quests/${questId}/stream`,
        ];
        for (const endpoint of streamEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
                api.logger.log(`[QuestCompleter] Stream heartbeat via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Stream quest ${questId} error:`, err);
    }
}
async function claimQuestReward(questId) {
    try {
        api.logger.log(`[QuestCompleter] Claiming reward for ${questId}`);
        const claimModule = api.metro.findByProps('claimQuestReward', 'claimReward', 'claimQuestRewards');
        if (claimModule) {
            api.logger.log(`[QuestCompleter] Found claim module:`, Object.keys(claimModule));
            if (claimModule.claimQuestReward) {
                await claimModule.claimQuestReward(questId);
                api.logger.log(`[QuestCompleter] Claimed reward for ${questId}`);
                return;
            }
            if (claimModule.claimReward) {
                await claimModule.claimReward(questId);
                api.logger.log(`[QuestCompleter] Claimed reward for ${questId}`);
                return;
            }
            if (claimModule.claimQuestRewards) {
                await claimModule.claimQuestRewards([questId]);
                api.logger.log(`[QuestCompleter] Claimed rewards for ${questId}`);
                return;
            }
        }
        const claimEndpoints = [
            `/quests/${questId}/claim-reward`,
            `/quests/${questId}/claim`,
            `/quests/${questId}/reward`,
        ];
        for (const endpoint of claimEndpoints) {
            try {
                api.logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
                await api.RestAPI.post({ url: endpoint });
                api.logger.log(`[QuestCompleter] Reward claimed via REST ${endpoint}`);
                return;
            }
            catch (e) {
                api.logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Claim reward for ${questId} error:`, err);
    }
}
function patchQuestModule(module, moduleName) {
    api.logger.log(`[QuestCompleter] Patching module ${moduleName}`);
    // Patch fetchQuests to trigger processing after quests are loaded
    if (module.fetchQuests) {
        api.patcher.after(module, 'fetchQuests', async (result) => {
            if (!isRunning)
                return result;
            api.logger.log(`[QuestCompleter] Patched fetchQuests called in ${moduleName}`);
            setTimeout(() => processQuests(), 1000);
            return result;
        });
    }
    if (module.getQuests) {
        api.patcher.after(module, 'getQuests', async (result) => {
            if (!isRunning)
                return result;
            api.logger.log(`[QuestCompleter] Patched getQuests called in ${moduleName}`);
            setTimeout(() => processQuests(), 1000);
            return result;
        });
    }
    if (module.enrollQuest) {
        api.patcher.after(module, 'enrollQuest', async (result, args) => {
            if (!isRunning)
                return result;
            const questId = args?.[0];
            api.logger.log(`[QuestCompleter] Patched enrollQuest called for ${questId} in ${moduleName}`);
            if (questId && __settings?.autoComplete) {
                setTimeout(() => completeQuestTasks(questId, {}), 2000);
            }
            return result;
        });
    }
    if (module.reportVideoProgress) {
        api.patcher.after(module, 'reportVideoProgress', async (result, args) => {
            if (!isRunning)
                return result;
            const questId = args?.[0];
            api.logger.log(`[QuestCompleter] Patched reportVideoProgress for ${questId} in ${moduleName}`);
            if (questId && __settings?.autoComplete) {
                setTimeout(() => processQuests(), 3000);
            }
            return result;
        });
    }
    if (module.sendQuestHeartbeat) {
        api.patcher.after(module, 'sendQuestHeartbeat', async (result, args) => {
            if (!isRunning)
                return result;
            const questId = args?.[0];
            api.logger.log(`[QuestCompleter] Patched sendQuestHeartbeat for ${questId} in ${moduleName}`);
            if (questId && __settings?.autoComplete) {
                setTimeout(() => processQuests(), 3000);
            }
            return result;
        });
    }
    if (module.claimQuestReward) {
        api.patcher.after(module, 'claimQuestReward', async (result, args) => {
            if (!isRunning)
                return result;
            api.logger.log(`[QuestCompleter] Patched claimQuestReward called in ${moduleName}`);
            return result;
        });
    }
}

exports.start = start;
exports.stop = stop;
