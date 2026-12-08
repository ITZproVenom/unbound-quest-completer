import { metro, patcher, logger, flux, RestAPI, settings } from '@unbound-app/api';

// Quest task types matching Discord's API
export const QuestTaskType = {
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
} as const;

// Plugin settings (stored via Unbound's settings system)
declare const __settings: {
	autoStart: boolean;
	autoComplete: boolean;
	autoClaim: boolean;
	skipVideoQuests: boolean;
	skipActivityQuests: boolean;
	debug: boolean;
};

let isRunning = false;
let questInterval: NodeJS.Timeout | null = null;

export function start() {
	if (isRunning) return;
	isRunning = true;
	logger.log('[QuestCompleter] Starting quest completer');

	// Patch quest-related Discord modules as they load
	metro.onModuleLoaded(
		metro.filters.byProps('quests', 'enrollQuest'),
		(module) => {
			logger.log('[QuestCompleter] Found quest module');
			patchQuestModule(module);
		},
		{ onMissing: () => logger.warn('[QuestCompleter] Quest module not found yet') }
	);

	metro.onModuleLoaded(
		metro.filters.byProps('fetchQuests', 'getQuests'),
		(module) => {
			logger.log('[QuestCompleter] Found quest fetch module');
			patchQuestFetchModule(module);
		},
		{ onMissing: () => logger.warn('[QuestCompleter] Quest fetch module not found yet') }
	);

	metro.onModuleLoaded(
		metro.filters.byProps('reportQuestProgress', 'sendQuestHeartbeat'),
		(module) => {
			logger.log('[QuestCompleter] Found quest progress module');
			patchQuestProgressModule(module);
		},
		{ onMissing: () => logger.warn('[QuestCompleter] Quest progress module not found yet') }
	);

	// Also try common quest module names
	metro.onModuleLoaded(
		metro.filters.byProps('claimQuestReward', 'completeQuest'),
		(module) => {
			logger.log('[QuestCompleter] Found quest claim/complete module');
			patchQuestClaimModule(module);
		},
		{ onMissing: () => logger.warn('[QuestCompleter] Quest claim module not found yet') }
	);

	// Start background quest processing loop
	startQuestLoop();

	// Try immediate quest fetch and complete
	setTimeout(() => {
		processQuests();
	}, 3000);
}

export function stop() {
	isRunning = false;
	if (questInterval) {
		clearInterval(questInterval);
		questInterval = null;
	}
	patcher.unpatchAll();
	logger.log('[QuestCompleter] Stopped quest completer');
}

function startQuestLoop() {
	if (!__settings?.autoStart && !__settings?.autoComplete) return;

	questInterval = setInterval(() => {
		if (!isRunning) return;
		processQuests();
	}, __settings?.debug ? 30000 : 300000); // 30s debug, 5min normal
}

async function processQuests() {
	try {
		logger.log('[QuestCompleter] Processing quests');

		// Try to fetch quests via known module patterns
		const questModule = metro.findByProps('quests', 'fetchQuests', 'getQuests');
		if (questModule) {
			// Trigger a quest fetch
			if (questModule.fetchQuests) {
				await questModule.fetchQuests();
			} else if (questModule.getQuests) {
				await questModule.getQuests();
			}
		}

		// Try to access quest store via flux
		try {
			const questStore = flux.getStore('Quest');
			if (questStore) {
				const quests = questStore.getQuests?.() ?? questStore.quests ?? new Map();
				for (const [questId, quest] of quests) {
					await handleQuest(questId, quest);
				}
			}
		} catch (e) {
			// Quest store not available yet
		}

		// Try direct REST API approach for quests
		try {
			const quests = await RestAPI.get({ url: '/quests' });
			if (quests && Array.isArray(quests)) {
				for (const quest of quests) {
					await handleQuest(quest.id, quest);
				}
			}
		} catch (e) {
			// Direct quests endpoint may not exist
		}

	} catch (err) {
		logger.error('[QuestCompleter] Process quests error:', err);
	}
}

async function handleQuest(questId: string, quest: any) {
	try {
		if (!quest) return;

		// Check if already completed or claimed
		if (quest.completedAt || quest.claimedAt) return;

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
	} catch (err) {
		logger.error(`[QuestCompleter] Handle quest ${questId} error:`, err);
	}
}

async function enrollQuest(questId: string, quest: any) {
	try {
		// Try module-based enrollment
		const enrollModule = metro.findByProps('enrollQuest', 'enrollInQuest');
		if (enrollModule) {
			if (enrollModule.enrollQuest) {
				await enrollModule.enrollQuest(questId);
				logger.log(`[QuestCompleter] Enrolled in quest ${questId}`);
				return;
			}
			if (enrollModule.enrollInQuest) {
				await enrollModule.enrollInQuest(questId);
				logger.log(`[QuestCompleter] Enrolled in quest ${questId}`);
				return;
			}
		}

		// Try REST API enrollment
		await RestAPI.post({ url: `/quests/${questId}/enroll` });
		logger.log(`[QuestCompleter] Enrolled in quest ${questId} via REST`);
	} catch (err) {
		logger.error(`[QuestCompleter] Enroll quest ${questId} error:`, err);
	}
}

async function completeQuestTasks(questId: string, quest: any) {
	try {
		const tasks = quest.config?.taskConfigV2 ?? quest.config?.taskConfig;
		if (!tasks) return;

		const taskTypes = Object.keys(tasks) as Array<keyof typeof QuestTaskType>;

		for (const taskType of taskTypes) {
			if (__settings?.skipVideoQuests && taskType === QuestTaskType.WATCH_VIDEO) continue;
			if (__settings?.skipActivityQuests && taskType === QuestTaskType.PLAY_ACTIVITY) continue;

			const task = tasks[taskType];
			if (!task) continue;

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
	} catch (err) {
		logger.error(`[QuestCompleter] Complete tasks for ${questId} error:`, err);
	}
}

async function completeVideoQuest(questId: string, task: any) {
	try {
		// Try module-based video progress reporting
		const videoModule = metro.findByProps('reportVideoProgress', 'reportQuestVideoProgress');
		if (videoModule) {
			if (videoModule.reportVideoProgress) {
				await videoModule.reportVideoProgress(questId, task.target ?? 1);
				logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
			}
			if (videoModule.reportQuestVideoProgress) {
				await videoModule.reportQuestVideoProgress(questId, task.target ?? 1);
				logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
			}
			return;
		}

		// Try REST API
		await RestAPI.post({
			url: `/quests/${questId}/video-progress`,
			body: { progress: task.target ?? 1, completed: true }
		});
		logger.log(`[QuestCompleter] Reported video progress via REST for ${questId}`);
	} catch (err) {
		logger.error(`[QuestCompleter] Video quest ${questId} error:`, err);
	}
}

async function completeActivityQuest(questId: string, task: any) {
	try {
		// Try module-based heartbeat
		const heartbeatModule = metro.findByProps('sendHeartbeat', 'sendQuestHeartbeat');
		if (heartbeatModule) {
			if (heartbeatModule.sendHeartbeat) {
				await heartbeatModule.sendHeartbeat({ questId, terminal: true });
				logger.log(`[QuestCompleter] Sent heartbeat for ${questId}`);
			}
			if (heartbeatModule.sendQuestHeartbeat) {
				await heartbeatModule.sendQuestHeartbeat(questId);
				logger.log(`[QuestCompleter] Sent quest heartbeat for ${questId}`);
			}
			return;
		}

		// Try REST API
		await RestAPI.post({
			url: `/quests/${questId}/heartbeat`,
			body: { questId, terminal: true }
		});
		logger.log(`[QuestCompleter] Sent heartbeat via REST for ${questId}`);
	} catch (err) {
		logger.error(`[QuestCompleter] Activity quest ${questId} error:`, err);
	}
}

async function completeConsoleQuest(questId: string, task: any) {
	try {
		// Console quests require linked accounts (Xbox/PlayStation)
		// Try module-based approach
		const consoleModule = metro.findByProps('sendConsoleHeartbeat', 'completeConsoleQuest');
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
		await RestAPI.post({
			url: `/quests/${questId}/console-heartbeat`,
			body: { questId, terminal: true }
		});
		logger.log(`[QuestCompleter] Sent console heartbeat for ${questId}`);
	} catch (err) {
		logger.error(`[QuestCompleter] Console quest ${questId} error:`, err);
	}
}

async function completeStreamQuest(questId: string, task: any) {
	try {
		// Stream quests require an active stream
		const streamModule = metro.findByProps('sendStreamHeartbeat', 'completeStreamQuest');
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
		await RestAPI.post({
			url: `/quests/${questId}/stream-heartbeat`,
			body: { questId, terminal: true }
		});
		logger.log(`[QuestCompleter] Sent stream heartbeat for ${questId}`);
	} catch (err) {
		logger.error(`[QuestCompleter] Stream quest ${questId} error:`, err);
	}
}

async function claimQuestReward(questId: string) {
	try {
		// Try module-based reward claiming
		const claimModule = metro.findByProps('claimQuestReward', 'claimReward');
		if (claimModule) {
			if (claimModule.claimQuestReward) {
				await claimModule.claimQuestReward(questId);
				logger.log(`[QuestCompleter] Claimed reward for ${questId}`);
				return;
			}
			if (claimModule.claimReward) {
				await claimModule.claimReward(questId);
				logger.log(`[QuestCompleter] Claimed reward for ${questId}`);
				return;
			}
		}

		// Try REST API
		await RestAPI.post({ url: `/quests/${questId}/claim-reward` });
		logger.log(`[QuestCompleter] Claimed reward via REST for ${questId}`);
	} catch (err) {
		logger.error(`[QuestCompleter] Claim reward for ${questId} error:`, err);
	}
}

function patchQuestModule(module: any) {
	// Patch quest-related exports to auto-complete
	patcher.after(module, 'fetchQuests', async (result: any) => {
		if (!isRunning) return result;
		setTimeout(() => processQuests(), 1000);
		return result;
	});

	patcher.after(module, 'enrollQuest', async (result: any, args: any[]) => {
		if (!isRunning) return result;
		const questId = args?.[0];
		if (questId && __settings?.autoComplete) {
			setTimeout(() => completeQuestTasks(questId, {}), 2000);
		}
		return result;
	});
}

function patchQuestFetchModule(module: any) {
	patcher.after(module, 'fetchQuests', async (result: any) => {
		if (!isRunning) return result;
		setTimeout(() => processQuests(), 1000);
		return result;
	});

	patcher.after(module, 'getQuests', async (result: any) => {
		if (!isRunning) return result;
		setTimeout(() => processQuests(), 1000);
		return result;
	});
}

function patchQuestProgressModule(module: any) {
	// Patch progress reporting to auto-complete
	if (module.reportVideoProgress) {
		patcher.after(module, 'reportVideoProgress', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			const questId = args?.[0];
			if (questId && __settings?.autoComplete) {
				setTimeout(() => processQuests(), 3000);
			}
			return result;
		});
	}

	if (module.sendQuestHeartbeat) {
		patcher.after(module, 'sendQuestHeartbeat', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			const questId = args?.[0];
			if (questId && __settings?.autoComplete) {
				setTimeout(() => processQuests(), 3000);
			}
			return result;
		});
	}
}

function patchQuestClaimModule(module: any) {
	if (module.claimQuestReward) {
		patcher.after(module, 'claimQuestReward', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			logger.log('[QuestCompleter] Reward claimed via module patch');
			return result;
		});
	}
}
