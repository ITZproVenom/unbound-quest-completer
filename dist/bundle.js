'use strict';

var api = require('@unbound-app/api');

// Quest task types matching Discord's API
const QuestTaskType = {
    WATCH_VIDEO: "WATCH_VIDEO",
    WATCH_VIDEO_ON_MOBILE: "WATCH_VIDEO_ON_MOBILE",
    PLAY_ACTIVITY: "PLAY_ACTIVITY",
    PLAY_ON_DESKTOP: "PLAY_ON_DESKTOP",
    PLAY_ON_DESKTOP_V2: "PLAY_ON_DESKTOP_V2",
    PLAY_ON_XBOX: "PLAY_ON_XBOX",
    PLAY_ON_PLAYSTATION: "PLAY_ON_PLAYSTATION",
    STREAM_ON_DESKTOP: "STREAM_ON_DESKTOP",
    ACHIEVEMENT_IN_ACTIVITY: "ACHIEVEMENT_IN_ACTIVITY",
    ACHIEVEMENT_IN_GAME: "ACHIEVEMENT_IN_GAME",
};
let isRunning = false;
let questInterval = null;
function start() {
    if (isRunning)
        return;
    isRunning = true;
    api.logger.log('[QuestCompleter] Starting quest completer');
    // Patch quest-related Discord modules as they load
    api.metro.onModuleLoaded(api.metro.filters.byProps('quests', 'enrollQuest'), (module) => {
        api.logger.log('[QuestCompleter] Found quest module');
        patchQuestModule(module);
    }, { onMissing: () => api.logger.warn('[QuestCompleter] Quest module not found yet') });
    api.metro.onModuleLoaded(api.metro.filters.byProps('fetchQuests', 'getQuests'), (module) => {
        api.logger.log('[QuestCompleter] Found quest fetch module');
        patchQuestFetchModule(module);
    }, { onMissing: () => api.logger.warn('[QuestCompleter] Quest fetch module not found yet') });
    api.metro.onModuleLoaded(api.metro.filters.byProps('reportQuestProgress', 'sendQuestHeartbeat'), (module) => {
        api.logger.log('[QuestCompleter] Found quest progress module');
        patchQuestProgressModule(module);
    }, { onMissing: () => api.logger.warn('[QuestCompleter] Quest progress module not found yet') });
    // Also try common quest module names
    api.metro.onModuleLoaded(api.metro.filters.byProps('claimQuestReward', 'completeQuest'), (module) => {
        api.logger.log('[QuestCompleter] Found quest claim/complete module');
        patchQuestClaimModule(module);
    }, { onMissing: () => api.logger.warn('[QuestCompleter] Quest claim module not found yet') });
    // Start background quest processing loop
    startQuestLoop();
    // Try immediate quest fetch and complete
    setTimeout(() => {
        processQuests();
    }, 3000);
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
    if (!__settings?.autoStart && !__settings?.autoComplete)
        return;
    questInterval = setInterval(() => {
        if (!isRunning)
            return;
        processQuests();
    }, __settings?.debug ? 30000 : 300000); // 30s debug, 5min normal
}
async function processQuests() {
    try {
        api.logger.log('[QuestCompleter] Processing quests');
        // Try to fetch quests via known module patterns
        const questModule = api.metro.findByProps('quests', 'fetchQuests', 'getQuests');
        if (questModule) {
            // Trigger a quest fetch
            if (questModule.fetchQuests) {
                await questModule.fetchQuests();
            }
            else if (questModule.getQuests) {
                await questModule.getQuests();
            }
        }
        // Try to access quest store via flux
        try {
            const questStore = api.flux.getStore('Quest');
            if (questStore) {
                const quests = questStore.getQuests?.() ?? questStore.quests ?? new Map();
                for (const [questId, quest] of quests) {
                    await handleQuest(questId, quest);
                }
            }
        }
        catch (e) {
            // Quest store not available yet
        }
        // Try direct REST API approach for quests
        try {
            const quests = await api.RestAPI.get({ url: '/quests' });
            if (quests && Array.isArray(quests)) {
                for (const quest of quests) {
                    await handleQuest(quest.id, quest);
                }
            }
        }
        catch (e) {
            // Direct quests endpoint may not exist
        }
    }
    catch (err) {
        api.logger.error('[QuestCompleter] Process quests error:', err);
    }
}
async function handleQuest(questId, quest) {
    try {
        if (!quest)
            return;
        // Check if already completed or claimed
        if (quest.completedAt || quest.claimedAt)
            return;
        // Check if enrolled
        if (!quest.enrolledAt && !quest.isEnrolling) {
            // Try to enroll
            await enrollQuest(questId, quest);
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
        // Try module-based enrollment
        const enrollModule = api.metro.findByProps('enrollQuest', 'enrollInQuest');
        if (enrollModule) {
            if (enrollModule.enrollQuest) {
                await enrollModule.enrollQuest(questId);
                api.logger.log(`[QuestCompleter] Enrolled in quest ${questId}`);
                return;
            }
            if (enrollModule.enrollInQuest) {
                await enrollModule.enrollInQuest(questId);
                api.logger.log(`[QuestCompleter] Enrolled in quest ${questId}`);
                return;
            }
        }
        // Try REST API enrollment
        await api.RestAPI.post({ url: `/quests/${questId}/enroll` });
        api.logger.log(`[QuestCompleter] Enrolled in quest ${questId} via REST`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Enroll quest ${questId} error:`, err);
    }
}
async function completeQuestTasks(questId, quest) {
    try {
        const tasks = quest.config?.taskConfigV2 ?? quest.config?.taskConfig;
        if (!tasks)
            return;
        const taskTypes = Object.keys(tasks);
        for (const taskType of taskTypes) {
            if (__settings?.skipVideoQuests && taskType === QuestTaskType.WATCH_VIDEO)
                continue;
            if (__settings?.skipActivityQuests && taskType === QuestTaskType.PLAY_ACTIVITY)
                continue;
            const task = tasks[taskType];
            if (!task)
                continue;
            switch (taskType) {
                case QuestTaskType.WATCH_VIDEO:
                case QuestTaskType.WATCH_VIDEO_ON_MOBILE:
                    await completeVideoQuest(questId, task);
                    break;
                case QuestTaskType.PLAY_ACTIVITY:
                case QuestTaskType.PLAY_ON_DESKTOP:
                case QuestTaskType.PLAY_ON_DESKTOP_V2:
                    await completeActivityQuest(questId, task);
                    break;
                case QuestTaskType.PLAY_ON_XBOX:
                case QuestTaskType.PLAY_ON_PLAYSTATION:
                    await completeConsoleQuest(questId, task);
                    break;
                case QuestTaskType.STREAM_ON_DESKTOP:
                    await completeStreamQuest(questId, task);
                    break;
                case QuestTaskType.ACHIEVEMENT_IN_ACTIVITY:
                case QuestTaskType.ACHIEVEMENT_IN_GAME:
                    // Requires server-side triggers, skip
                    break;
            }
        }
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Complete tasks for ${questId} error:`, err);
    }
}
async function completeVideoQuest(questId, task) {
    try {
        // Try module-based video progress reporting
        const videoModule = api.metro.findByProps('reportVideoProgress', 'reportQuestVideoProgress');
        if (videoModule) {
            if (videoModule.reportVideoProgress) {
                await videoModule.reportVideoProgress(questId, task.target ?? 1);
                api.logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
            }
            if (videoModule.reportQuestVideoProgress) {
                await videoModule.reportQuestVideoProgress(questId, task.target ?? 1);
                api.logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
            }
            return;
        }
        // Try REST API
        await api.RestAPI.post({
            url: `/quests/${questId}/video-progress`,
            body: { progress: task.target ?? 1, completed: true }
        });
        api.logger.log(`[QuestCompleter] Reported video progress via REST for ${questId}`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Video quest ${questId} error:`, err);
    }
}
async function completeActivityQuest(questId, task) {
    try {
        // Try module-based heartbeat
        const heartbeatModule = api.metro.findByProps('sendHeartbeat', 'sendQuestHeartbeat');
        if (heartbeatModule) {
            if (heartbeatModule.sendHeartbeat) {
                await heartbeatModule.sendHeartbeat({ questId, terminal: true });
                api.logger.log(`[QuestCompleter] Sent heartbeat for ${questId}`);
            }
            if (heartbeatModule.sendQuestHeartbeat) {
                await heartbeatModule.sendQuestHeartbeat(questId);
                api.logger.log(`[QuestCompleter] Sent quest heartbeat for ${questId}`);
            }
            return;
        }
        // Try REST API
        await api.RestAPI.post({
            url: `/quests/${questId}/heartbeat`,
            body: { questId, terminal: true }
        });
        api.logger.log(`[QuestCompleter] Sent heartbeat via REST for ${questId}`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Activity quest ${questId} error:`, err);
    }
}
async function completeConsoleQuest(questId, task) {
    try {
        // Console quests require linked accounts (Xbox/PlayStation)
        // Try module-based approach
        const consoleModule = api.metro.findByProps('sendConsoleHeartbeat', 'completeConsoleQuest');
        if (consoleModule) {
            if (consoleModule.sendConsoleHeartbeat) {
                await consoleModule.sendConsoleHeartbeat({ questId, terminal: true });
            }
            if (consoleModule.completeConsoleQuest) {
                await consoleModule.completeConsoleQuest(questId);
            }
            return;
        }
        // Try REST API
        await api.RestAPI.post({
            url: `/quests/${questId}/console-heartbeat`,
            body: { questId, terminal: true }
        });
        api.logger.log(`[QuestCompleter] Sent console heartbeat for ${questId}`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Console quest ${questId} error:`, err);
    }
}
async function completeStreamQuest(questId, task) {
    try {
        // Stream quests require an active stream
        const streamModule = api.metro.findByProps('sendStreamHeartbeat', 'completeStreamQuest');
        if (streamModule) {
            if (streamModule.sendStreamHeartbeat) {
                await streamModule.sendStreamHeartbeat({ questId, terminal: true });
            }
            if (streamModule.completeStreamQuest) {
                await streamModule.completeStreamQuest(questId);
            }
            return;
        }
        // Try REST API
        await api.RestAPI.post({
            url: `/quests/${questId}/stream-heartbeat`,
            body: { questId, terminal: true }
        });
        api.logger.log(`[QuestCompleter] Sent stream heartbeat for ${questId}`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Stream quest ${questId} error:`, err);
    }
}
async function claimQuestReward(questId) {
    try {
        // Try module-based reward claiming
        const claimModule = api.metro.findByProps('claimQuestReward', 'claimReward');
        if (claimModule) {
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
        }
        // Try REST API
        await api.RestAPI.post({ url: `/quests/${questId}/claim-reward` });
        api.logger.log(`[QuestCompleter] Claimed reward via REST for ${questId}`);
    }
    catch (err) {
        api.logger.error(`[QuestCompleter] Claim reward for ${questId} error:`, err);
    }
}
function patchQuestModule(module) {
    // Patch quest-related exports to auto-complete
    api.patcher.after(module, 'fetchQuests', async (result) => {
        if (!isRunning)
            return result;
        setTimeout(() => processQuests(), 1000);
        return result;
    });
    api.patcher.after(module, 'enrollQuest', async (result, args) => {
        if (!isRunning)
            return result;
        const questId = args?.[0];
        if (questId && __settings?.autoComplete) {
            setTimeout(() => completeQuestTasks(questId, {}), 2000);
        }
        return result;
    });
}
function patchQuestFetchModule(module) {
    api.patcher.after(module, 'fetchQuests', async (result) => {
        if (!isRunning)
            return result;
        setTimeout(() => processQuests(), 1000);
        return result;
    });
    api.patcher.after(module, 'getQuests', async (result) => {
        if (!isRunning)
            return result;
        setTimeout(() => processQuests(), 1000);
        return result;
    });
}
function patchQuestProgressModule(module) {
    // Patch progress reporting to auto-complete
    if (module.reportVideoProgress) {
        api.patcher.after(module, 'reportVideoProgress', async (result, args) => {
            if (!isRunning)
                return result;
            const questId = args?.[0];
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
            if (questId && __settings?.autoComplete) {
                setTimeout(() => processQuests(), 3000);
            }
            return result;
        });
    }
}
function patchQuestClaimModule(module) {
    if (module.claimQuestReward) {
        api.patcher.after(module, 'claimQuestReward', async (result, args) => {
            if (!isRunning)
                return result;
            api.logger.log('[QuestCompleter] Reward claimed via module patch');
            return result;
        });
    }
}

exports.QuestTaskType = QuestTaskType;
exports.start = start;
exports.stop = stop;
