import { metro, patcher, logger, flux, RestAPI, settings } from '@unbound-app/api';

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

	logger.log('[QuestCompleter] ===== STARTING QUEST COMPLETER =====');
	logger.log(`[QuestCompleter] Settings: autoStart=${__settings?.autoStart} autoComplete=${__settings?.autoComplete} autoClaim=${__settings?.autoClaim} debug=${__settings?.debug}`);

	// List all loaded modules to find quest-related ones
	logger.log('[QuestCompleter] Scanning loaded modules for quest patterns...');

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
		metro.onModuleLoaded(
			metro.filters.byProps(...pattern.props),
			(module) => {
				logger.log(`[QuestCompleter] FOUND module '${pattern.name}':`, Object.keys(module || {}).slice(0, 30));
				patchQuestModule(module, pattern.name);
			},
			{ onMissing: () => logger.log(`[QuestCompleter] Module '${pattern.name}' not found yet`) }
		);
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
			const mod = metro.findByProps(name);
			if (mod) {
				logger.log(`[QuestCompleter] findByProps('${name}') FOUND:`, Object.keys(mod).slice(0, 30));
			}
		} catch (e) {
			// Not found
		}
	}

	// Log all modules that contain 'quest' in their name
	logger.log('[QuestCompleter] Checking all loaded modules for quest-related names...');
	// metro doesn't expose a full module list easily, so we rely on onModuleLoaded callbacks

	// Start background quest processing loop
	startQuestLoop();

	// Try immediate quest fetch and complete after 5 seconds
	setTimeout(() => {
		logger.log('[QuestCompleter] Running initial processQuests...');
		processQuests();
	}, 5000);

	logger.log('[QuestCompleter] Startup complete');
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
	if (!__settings?.autoStart && !__settings?.autoComplete) {
		logger.log('[QuestCompleter] Loop not started: autoStart and autoComplete both false');
		return;
	}

	questInterval = setInterval(() => {
		if (!isRunning) return;
		logger.log('[QuestCompleter] Loop tick: processQuests');
		processQuests();
	}, __settings?.debug ? 30000 : 300000); // 30s debug, 5min normal

	logger.log('[QuestCompleter] Quest loop started (interval: ' + (__settings?.debug ? '30s' : '5min') + ')');
}

async function processQuests() {
	try {
		logger.log('[QuestCompleter] processQuests() called');

		// Method 1: Try flux store
		try {
			const questStore = flux.getStore('Quest') || flux.getStore('Quests');
			if (questStore) {
				logger.log('[QuestCompleter] Found quest store:', Object.keys(questStore).slice(0, 30));
				const quests = questStore.getQuests?.() ?? questStore.quests ?? new Map();
				logger.log(`[QuestCompleter] Quest store has ${quests.size ?? '?'} quests`);
				for (const [questId, quest] of quests) {
					logger.log(`[QuestCompleter] Found quest: ${questId}`, quest);
					await handleQuest(questId, quest);
				}
			} else {
				logger.log('[QuestCompleter] No quest store found via flux');
			}
		} catch (e) {
			logger.log('[QuestCompleter] Flux store error:', e);
		}

		// Method 2: Try direct REST API
		try {
			logger.log('[QuestCompleter] Trying REST API /quests...');
			const quests = await RestAPI.get({ url: '/quests' });
			logger.log('[QuestCompleter] REST /quests result:', quests);
			if (quests && Array.isArray(quests)) {
				for (const quest of quests) {
					await handleQuest(quest.id, quest);
				}
			}
		} catch (e) {
			logger.log('[QuestCompleter] REST /quests failed:', e);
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
				logger.log(`[QuestCompleter] Trying REST API ${endpoint}...`);
				const result = await RestAPI.get({ url: endpoint });
				logger.log(`[QuestCompleter] REST ${endpoint} result:`, result);
			} catch (e) {
				logger.log(`[QuestCompleter] REST ${endpoint} failed:`, e);
			}
		}

	} catch (err) {
		logger.error('[QuestCompleter] Process quests error:', err);
	}
}

async function handleQuest(questId: string, quest: any) {
	try {
		if (!quest) {
			logger.log(`[QuestCompleter] handleQuest: quest is null for ${questId}`);
			return;
		}

		logger.log(`[QuestCompleter] Handling quest ${questId}:`, JSON.stringify(quest).slice(0, 500));

		// Check if already completed or claimed
		if (quest.completedAt) {
			logger.log(`[QuestCompleter] Quest ${questId} already completed at ${quest.completedAt}`);
			if (__settings?.autoClaim && !quest.claimedAt) {
				await claimQuestReward(questId);
			}
			return;
		}
		if (quest.claimedAt) {
			logger.log(`[QuestCompleter] Quest ${questId} already claimed`);
			return;
		}

		// Check if enrolled
		if (!quest.enrolledAt && !quest.isEnrolling) {
			logger.log(`[QuestCompleter] Quest ${questId} not enrolled, attempting enrollment...`);
			await enrollQuest(questId, quest);
		} else {
			logger.log(`[QuestCompleter] Quest ${questId} already enrolled`);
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
		logger.log(`[QuestCompleter] Enrolling in quest ${questId}...`);

		// Try module-based enrollment
		const enrollModule = metro.findByProps('enrollQuest', 'enrollInQuest');
		if (enrollModule) {
			logger.log(`[QuestCompleter] Found enroll module:`, Object.keys(enrollModule));
			if (enrollModule.enrollQuest) {
				await enrollModule.enrollQuest(questId);
				logger.log(`[QuestCompleter] Enrolled in quest ${questId} via enrollQuest`);
				return;
			}
			if (enrollModule.enrollInQuest) {
				await enrollModule.enrollInQuest(questId);
				logger.log(`[QuestCompleter] Enrolled in quest ${questId} via enrollInQuest`);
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
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint });
				logger.log(`[QuestCompleter] Enrolled in quest ${questId} via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}

		logger.log(`[QuestCompleter] Could not enroll in quest ${questId} - no working method found`);
	} catch (err) {
		logger.error(`[QuestCompleter] Enroll quest ${questId} error:`, err);
	}
}

async function completeQuestTasks(questId: string, quest: any) {
	try {
		logger.log(`[QuestCompleter] Completing tasks for quest ${questId}`);

		const tasks = quest.config?.taskConfigV2 ?? quest.config?.taskConfig ?? quest.tasks;
		if (!tasks) {
			logger.log(`[QuestCompleter] No task config found for quest ${questId}`);
			logger.log(`[QuestCompleter] Quest keys:`, Object.keys(quest));
			return;
		}

		logger.log(`[QuestCompleter] Tasks for ${questId}:`, JSON.stringify(tasks).slice(0, 500));

		const taskTypes = Object.keys(tasks);

		for (const taskType of taskTypes) {
			if (__settings?.skipVideoQuests && (taskType === 'WATCH_VIDEO' || taskType === 'WATCH_VIDEO_ON_MOBILE')) {
				logger.log(`[QuestCompleter] Skipping video task ${taskType}`);
				continue;
			}
			if (__settings?.skipActivityQuests && taskType === 'PLAY_ACTIVITY') {
				logger.log(`[QuestCompleter] Skipping activity task ${taskType}`);
				continue;
			}

			const task = tasks[taskType];
			logger.log(`[QuestCompleter] Processing task ${taskType}:`, task);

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
					logger.log(`[QuestCompleter] Skipping achievement task ${taskType} (server-side)`);
					break;
				default:
					logger.log(`[QuestCompleter] Unknown task type ${taskType}, trying generic completion...`);
					await completeGenericQuestTask(questId, taskType, task);
					break;
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Complete tasks for ${questId} error:`, err);
	}
}

async function completeGenericQuestTask(questId: string, taskType: string, task: any) {
	// Try any available completion method
	try {
		const completeModule = metro.findByProps('completeQuestTask', 'completeTask');
		if (completeModule) {
			if (completeModule.completeQuestTask) {
				await completeModule.completeQuestTask(questId, taskType);
				logger.log(`[QuestCompleter] Generic completion for ${questId} task ${taskType}`);
				return;
			}
			if (completeModule.completeTask) {
				await completeModule.completeTask(questId, taskType);
				logger.log(`[QuestCompleter] Generic completion for ${questId} task ${taskType}`);
				return;
			}
		}
	} catch (e) {
		logger.log(`[QuestCompleter] Generic completion failed for ${questId}:`, e);
	}
}

async function completeVideoQuest(questId: string, task: any) {
	try {
		logger.log(`[QuestCompleter] Completing video quest ${questId}, target:`, task?.target);

		const videoModule = metro.findByProps('reportVideoProgress', 'reportQuestVideoProgress', 'watchVideo');
		if (videoModule) {
			logger.log(`[QuestCompleter] Found video module:`, Object.keys(videoModule));
			if (videoModule.reportVideoProgress) {
				await videoModule.reportVideoProgress(questId, task?.target ?? 1);
				logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
				return;
			}
			if (videoModule.reportQuestVideoProgress) {
				await videoModule.reportQuestVideoProgress(questId, task?.target ?? 1);
				logger.log(`[QuestCompleter] Reported video progress for ${questId}`);
				return;
			}
			if (videoModule.watchVideo) {
				await videoModule.watchVideo(questId);
				logger.log(`[QuestCompleter] Watched video for ${questId}`);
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
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint, body: { progress: task?.target ?? 1, completed: true } });
				logger.log(`[QuestCompleter] Video progress reported via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Video quest ${questId} error:`, err);
	}
}

async function completeActivityQuest(questId: string, task: any) {
	try {
		logger.log(`[QuestCompleter] Completing activity quest ${questId}`);

		const heartbeatModule = metro.findByProps('sendHeartbeat', 'sendQuestHeartbeat', 'reportActivityProgress');
		if (heartbeatModule) {
			logger.log(`[QuestCompleter] Found heartbeat module:`, Object.keys(heartbeatModule));
			if (heartbeatModule.sendHeartbeat) {
				await heartbeatModule.sendHeartbeat({ questId, terminal: true });
				logger.log(`[QuestCompleter] Sent heartbeat for ${questId}`);
				return;
			}
			if (heartbeatModule.sendQuestHeartbeat) {
				await heartbeatModule.sendQuestHeartbeat(questId);
				logger.log(`[QuestCompleter] Sent quest heartbeat for ${questId}`);
				return;
			}
			if (heartbeatModule.reportActivityProgress) {
				await heartbeatModule.reportActivityProgress(questId, task?.target ?? 1);
				logger.log(`[QuestCompleter] Reported activity progress for ${questId}`);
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
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
				logger.log(`[QuestCompleter] Activity progress reported via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Activity quest ${questId} error:`, err);
	}
}

async function completeConsoleQuest(questId: string, task: any) {
	try {
		logger.log(`[QuestCompleter] Console quest ${questId} - may require linked account`);

		const consoleModule = metro.findByProps('sendConsoleHeartbeat', 'completeConsoleQuest');
		if (consoleModule) {
			if (consoleModule.sendConsoleHeartbeat) {
				await consoleModule.sendConsoleHeartbeat({ questId, terminal: true });
				logger.log(`[QuestCompleter] Sent console heartbeat for ${questId}`);
				return;
			}
			if (consoleModule.completeConsoleQuest) {
				await consoleModule.completeConsoleQuest(questId);
				logger.log(`[QuestCompleter] Completed console quest ${questId}`);
				return;
			}
		}

		const consoleEndpoints = [
			`/quests/${questId}/console-heartbeat`,
			`/quests/${questId}/console`,
		];
		for (const endpoint of consoleEndpoints) {
			try {
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
				logger.log(`[QuestCompleter] Console heartbeat via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Console quest ${questId} error:`, err);
	}
}

async function completeStreamQuest(questId: string, task: any) {
	try {
		logger.log(`[QuestCompleter] Stream quest ${questId} - requires active stream`);

		const streamModule = metro.findByProps('sendStreamHeartbeat', 'completeStreamQuest');
		if (streamModule) {
			if (streamModule.sendStreamHeartbeat) {
				await streamModule.sendStreamHeartbeat({ questId, terminal: true });
				logger.log(`[QuestCompleter] Sent stream heartbeat for ${questId}`);
				return;
			}
			if (streamModule.completeStreamQuest) {
				await streamModule.completeStreamQuest(questId);
				logger.log(`[QuestCompleter] Completed stream quest ${questId}`);
				return;
			}
		}

		const streamEndpoints = [
			`/quests/${questId}/stream-heartbeat`,
			`/quests/${questId}/stream`,
		];
		for (const endpoint of streamEndpoints) {
			try {
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint, body: { questId, terminal: true } });
				logger.log(`[QuestCompleter] Stream heartbeat via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Stream quest ${questId} error:`, err);
	}
}

async function claimQuestReward(questId: string) {
	try {
		logger.log(`[QuestCompleter] Claiming reward for ${questId}`);

		const claimModule = metro.findByProps('claimQuestReward', 'claimReward', 'claimQuestRewards');
		if (claimModule) {
			logger.log(`[QuestCompleter] Found claim module:`, Object.keys(claimModule));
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
			if (claimModule.claimQuestRewards) {
				await claimModule.claimQuestRewards([questId]);
				logger.log(`[QuestCompleter] Claimed rewards for ${questId}`);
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
				logger.log(`[QuestCompleter] Trying REST POST ${endpoint}...`);
				await RestAPI.post({ url: endpoint });
				logger.log(`[QuestCompleter] Reward claimed via REST ${endpoint}`);
				return;
			} catch (e) {
				logger.log(`[QuestCompleter] REST POST ${endpoint} failed:`, e);
			}
		}
	} catch (err) {
		logger.error(`[QuestCompleter] Claim reward for ${questId} error:`, err);
	}
}

function patchQuestModule(module: any, moduleName: string) {
	logger.log(`[QuestCompleter] Patching module ${moduleName}`);

	// Patch fetchQuests to trigger processing after quests are loaded
	if (module.fetchQuests) {
		patcher.after(module, 'fetchQuests', async (result: any) => {
			if (!isRunning) return result;
			logger.log(`[QuestCompleter] Patched fetchQuests called in ${moduleName}`);
			setTimeout(() => processQuests(), 1000);
			return result;
		});
	}

	if (module.getQuests) {
		patcher.after(module, 'getQuests', async (result: any) => {
			if (!isRunning) return result;
			logger.log(`[QuestCompleter] Patched getQuests called in ${moduleName}`);
			setTimeout(() => processQuests(), 1000);
			return result;
		});
	}

	if (module.enrollQuest) {
		patcher.after(module, 'enrollQuest', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			const questId = args?.[0];
			logger.log(`[QuestCompleter] Patched enrollQuest called for ${questId} in ${moduleName}`);
			if (questId && __settings?.autoComplete) {
				setTimeout(() => completeQuestTasks(questId, {}), 2000);
			}
			return result;
		});
	}

	if (module.reportVideoProgress) {
		patcher.after(module, 'reportVideoProgress', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			const questId = args?.[0];
			logger.log(`[QuestCompleter] Patched reportVideoProgress for ${questId} in ${moduleName}`);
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
			logger.log(`[QuestCompleter] Patched sendQuestHeartbeat for ${questId} in ${moduleName}`);
			if (questId && __settings?.autoComplete) {
				setTimeout(() => processQuests(), 3000);
			}
			return result;
		});
	}

	if (module.claimQuestReward) {
		patcher.after(module, 'claimQuestReward', async (result: any, args: any[]) => {
			if (!isRunning) return result;
			logger.log(`[QuestCompleter] Patched claimQuestReward called in ${moduleName}`);
			return result;
		});
	}
}
