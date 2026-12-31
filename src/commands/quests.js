'use strict';
















const config = require('../config');
const settings = require('../settings');
const { buildDesktopHeartbeatHeaders } = require('../integrations/selfbot/identity');
const transport = require('../integrations/selfbot/transport');

 
function logQuest(e, kind, quest = null, detail = null) {
  try {
    const task = quest && quest.task ? quest.task : null;
    Promise.resolve(require('../logs').questEvent({
      panelUserId: e.id,
      account: e.session,
      kind,
      quest: quest ? {
        id: quest.id, name: quest.name, reward: quest.reward, task,
      } : null,
      detail,
    })).catch((error) => console.error('[LOGS] Falha no log de missão:', error.message));
  } catch (error) {
    console.error('[LOGS] Falha no log de missão:', error.message);
  }
}

const TASK_TYPES = [
  'WATCH_VIDEO',
  'WATCH_VIDEO_ON_MOBILE',
  'PLAY_ON_DESKTOP',
  'PLAY_ON_DESKTOP_V2',
  'PLAY_ON_XBOX',
  'PLAY_ON_PLAYSTATION',
  'STREAM_ON_DESKTOP',
  'PLAY_ACTIVITY',
  'ACHIEVEMENT_IN_GAME',
  'ACHIEVEMENT_IN_ACTIVITY',
];

const VIDEO_TASKS = new Set(['WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE']);

const PLATFORM_TASKS = new Set([
  'PLAY_ON_DESKTOP',
  'PLAY_ON_DESKTOP_V2',
  'PLAY_ON_XBOX',
  'PLAY_ON_PLAYSTATION',
]);
const STREAM_TASKS = new Set(['STREAM_ON_DESKTOP']);
const ACTIVITY_TASKS = new Set(['PLAY_ACTIVITY']);

const GAME_TASKS = new Set([
  'PLAY_ON_DESKTOP',
  'PLAY_ON_DESKTOP_V2',
  'PLAY_ON_XBOX',
  'PLAY_ON_PLAYSTATION',
  'STREAM_ON_DESKTOP',
  'PLAY_ACTIVITY',
  'ACHIEVEMENT_IN_GAME',
  'ACHIEVEMENT_IN_ACTIVITY',
]);

const RELIABLE_TASKS = new Set([
  'WATCH_VIDEO',
  'WATCH_VIDEO_ON_MOBILE',
  ...PLATFORM_TASKS,
  'PLAY_ACTIVITY',
]);


const APP_TASKS = new Set([
  'STREAM_ON_DESKTOP',
  'ACHIEVEMENT_IN_GAME',
  'ACHIEVEMENT_IN_ACTIVITY',
]);

const UNSOLVABLE_TASKS = new Set(['ACHIEVEMENT_IN_GAME']);

const SOLVABLE_TASKS = new Set(TASK_TYPES.filter((type) => !UNSOLVABLE_TASKS.has(type)));



const TASK_ORDER = [
  'WATCH_VIDEO',
  'WATCH_VIDEO_ON_MOBILE',
  'PLAY_ON_DESKTOP',
  'PLAY_ON_DESKTOP_V2',
  'PLAY_ON_XBOX',
  'PLAY_ON_PLAYSTATION',
  'PLAY_ACTIVITY',
  'ACHIEVEMENT_IN_ACTIVITY',
  'STREAM_ON_DESKTOP',
  'ACHIEVEMENT_IN_GAME',
];


const MAX_QUEST_MS = 60 * 60_000;
const MAX_FAILURES = 6;
const MAX_STALLED_BEATS = 6;


const STALL_SKIP_MS = 10 * 60_000;


const RETRY_AFTER_MS = 20 * 60_000;

const VIDEO_CONCURRENCY = 3;

const CONTINUE_DELAY_MS = 20_000;

const runtimes = new Map(); 


const validations = new Map(); 




 
function skip(e, quest, reason, ms = RETRY_AFTER_MS) {
  e.skipped.set(quest.id, { until: Date.now() + ms, reason: reason || null });
}

function isSkipped(e, id) {
  const entry = e.skipped.get(id);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    e.skipped.delete(id);
    return false;
  }
  return true;
}





function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function taskConfigOf(quest) {
  const cfg = (quest && quest.config) || {};
  const v2 = cfg.task_config_v2;
  const legacy = cfg.task_config;
  const hasTasks = (value) => Boolean(
    value && value.tasks && typeof value.tasks === 'object' && Object.keys(value.tasks).length > 0,
  );
  if (hasTasks(v2)) return v2;
  if (hasTasks(legacy)) return legacy;
  return v2 || legacy || {};
}

function taskRank(type) {
  const index = TASK_ORDER.indexOf(type);
  return index === -1 ? TASK_ORDER.length : index;
}

 
function orderedTasks(tasks) {
  return [...(tasks || [])].sort((a, b) => taskRank(a.type) - taskRank(b.type));
}

function tasksOf(quest) {
  const cfg = taskConfigOf(quest);
  return cfg.tasks || {};
}





 
function taskListOf(quest) {
  const tasks = tasksOf(quest);
  const list = [];

  for (const [key, raw] of Object.entries(tasks)) {
    if (!raw || typeof raw !== 'object') continue;

    const keyType = String(key).toUpperCase();
    const declared = String(raw.type || '').toUpperCase();
    const type = TASK_TYPES.includes(keyType)
      ? keyType
      : (TASK_TYPES.includes(declared) ? declared : keyType);

    const target = Number(raw.target) || 0;
    if (target <= 0) continue;

    list.push({ key, type, target });
  }

  return list;
}

function questNameOf(quest) {
  const messages = (quest && quest.config && quest.config.messages) || {};
  return messages.quest_name
    || quest?.config?.application?.name
    || quest.id;
}

function rewardNameOf(quest) {
  const rewards = quest?.config?.rewards_config?.rewards;
  if (!Array.isArray(rewards) || !rewards.length) return null;
  return rewards[0]?.messages?.name || null;
}

function appIdOf(quest, taskKey) {
  const tasks = tasksOf(quest);
  const task = taskKey ? tasks[taskKey] : null;
  const fromTask = Array.isArray(task?.applications) && task.applications[0];
  return String(
    fromTask?.id
    || quest?.config?.application?.id
    || '',
  ) || null;
}

 
function sealedOf(quest) {
  return quest?.raw?.traffic_metadata_sealed
    ?? quest?.raw?.trafficMetadataSealed
    ?? null;
}

function percentOf(value, target) {
  if (!target || target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((value / target) * 100)));
}

 
function short(text, size = 240) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > size ? `${value.slice(0, size - 1)}…` : value;
}

 
function describeError(error) {
  if (!error) return 'erro desconhecido';

  const status = statusOf(error);
  if (error.code === 40333) return 'bloqueado pelo Cloudflare; tente novamente mais tarde';
  if (error.sessionLost) return 'a sessão da conta caiu; reconecte pelo painel';
  if (error.code === 40001) return 'heartbeat recusado pelo Discord (401/40001); a identidade de cliente não foi aceita';
  if (status === 401) return 'o Discord respondeu 401 (não autorizado)';
  if (status === 403) {
    const code = error.code || error.rawError?.code;
    const message = error.rawError?.message || error.message;
    if (code || message) {
      return short(`sem permissão (HTTP 403${code ? `, código ${code}` : ''}${message ? `: ${message}` : ''})`);
    }
    return 'sem permissão (a conta pode não ter acesso às missões)';
  }
  if (status === 404) return 'missão indisponível ou expirada';
  if (status === 429) return 'muitas requisições; aguardando o Discord liberar';
  if (error.captcha || /CAPTCHA_SOLVER_NOT_IMPLEMENTED/i.test(String(error.message || error.code || ''))) return 'Verificação CAPTCHA necessária no Discord';

  const raw = error.rawError || error.data || {};
  if (raw.captcha_key || raw.captcha_sitekey || /captcha/i.test(String(error.message || ''))) {
    return 'Verificação CAPTCHA necessária no Discord';
  }
  const where = [status ? `HTTP ${status}` : null, error.code ? `código ${error.code}` : null]
    .filter(Boolean).join(' ');
  return short(`${where ? `${where}: ` : ''}${error.message || error}`);
}

function statusOf(error) {
  return Number(error?.httpStatus || error?.status || error?.statusCode) || 0;
}

function fatal(error) {
  const status = statusOf(error);
  return status === 401 || status === 403 || status === 404 || status === 410;
}

 
function retryAfterMs(error) {
  if (statusOf(error) !== 429) return 0;
  const raw = Number(error?.retryAfter ?? error?.data?.retry_after ?? error?.rawError?.retry_after);
  if (Number.isFinite(raw) && raw > 0) return Math.min(120_000, Math.ceil(raw * (raw < 1000 ? 1000 : 1)));
  return 5_000;
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}





function setEvent(panelUserId, text) {
  try {
    settings.set(panelUserId, 'orbs_last_event', short(text));
  } catch (error) {
    
  }
}

function setPending(panelUserId, count) {
  try {
    settings.set(panelUserId, 'orbs_pending', String(Math.max(0, count)));
  } catch (error) {
    
  }
}

function markProgress(panelUserId, completed = 1, claimed = 0) {
  try {
    const prefs = settings.resolve(panelUserId);
    if (completed) {
      settings.set(panelUserId, 'orbs_completed', String(prefs.orbsCompleted + completed));
    }
    if (claimed) {
      settings.set(panelUserId, 'orbs_claimed', String(prefs.orbsClaimed + claimed));
    }
    settings.set(panelUserId, 'orbs_last_run_at', String(Date.now()));
  } catch (error) {
    
  }
}





 
function normalize(raw) {
  if (!raw || !raw.id) return null;

  const expiresAt = iso(raw.config && raw.config.expires_at);
  if (expiresAt && Date.parse(expiresAt) <= Date.now()) return null;

  const quest = {
    id: String(raw.id),
    name: questNameOf(raw),
    game: raw?.config?.messages?.game_title || null,
    reward: rewardNameOf(raw),
    expiresAt,
    raw,
    tasks: [],
    task: null,
    value: 0,
    target: 0,
    percent: 0,
    enrolled: false,
    completed: false,
    claimed: false,
    supported: false,
    taskSupported: false,
    attemptOnly: false,
  };

  refresh(quest);
  return quest;
}

 
function refresh(quest) {
  const status = quest.raw?.user_status || {};
  const progress = status.progress || {};
  const previous = new Map(
    (quest.tasks || []).map((task) => [task.key || task.type, task]),
  );

  quest.tasks = taskListOf(quest.raw).map(({ key, type, target }) => {
    const entry = progress[key];
    const value = Number(entry && typeof entry === 'object' ? entry.value : entry) || 0;
    const completed = Boolean(entry && entry.completed_at) || (target > 0 && value >= target);

    
    const task = previous.get(key) || { key, type };
    task.key = key;
    task.type = type;
    task.target = target;
    task.value = value;
    task.completed = completed;
    return task;
  });

  quest.supported = quest.tasks.some((task) => SOLVABLE_TASKS.has(task.type));
  quest.enrolled = Boolean(status.enrolled_at);
  quest.claimed = Boolean(status.claimed_at);
  quest.joinOperator = String(taskConfigOf(quest.raw).join_operator || 'or').toLowerCase();

  const pending = orderedTasks(
    quest.tasks.filter((task) => !task.completed && SOLVABLE_TASKS.has(task.type)),
  )[0]
    || quest.tasks.find((task) => !task.completed)
    || quest.tasks[0]
    || null;

  if (pending) {
    quest.task = pending.type;
    quest.value = pending.value;
    quest.target = pending.target;
    quest.percent = percentOf(pending.value, pending.target);
  }

  quest.taskSupported = Boolean(pending && SOLVABLE_TASKS.has(pending.type));
  quest.attemptOnly = Boolean(pending && !pending.completed && APP_TASKS.has(pending.type));

  quest.completed = Boolean(status.completed_at || status.claimed_at)
    || (quest.tasks.length > 0 && quest.tasks.every((task) => task.completed));

  return quest;
}

 
function sessionLost() {
  const error = new Error('A sessão da conta caiu; reabra o painel para reconectar.');
  error.sessionLost = true;
  return error;
}

 
function isMissingRestToken(error) {
  return /Expected token to be set for this request/i.test(String(error?.message || ''));
}





 
function sessionUsable(session, id = null) {
  if (!session || session.closing) return false;
  const client = session.client;
  if (!client || !client.token || (client.ws && client.ws.destroyed)) return false;
  const panelUserId = id || session.panelUserId;
  if (!panelUserId) return true;
  try {
    const sessions = require('../sessions');
    return sessions.get(panelUserId) === session;
  } catch (error) {
    return false;
  }
}

function stopSessionLost(e) {
  if (!e || e.stopped) return;
  const reason = 'a sessão da conta caiu; reconecte pelo painel (o cadastro foi mantido)';
  try {
    settings.set(e.id, 'orbs_active', '0');
    settings.set(e.id, 'orbs_last_event', 'Sessão da conta caiu; reconecte pelo painel para continuar');
  } catch (error) {
    
  }
  stop(e.id, reason);
}





 
async function runRest(session, request) {
  if (!sessionUsable(session)) throw sessionLost();
  const rest = session.client && session.client.rest;
  if (!rest) throw sessionLost();
  try {
    return await request(rest);
  } catch (error) {
    if (!isMissingRestToken(error)) throw error;
    if (!sessionUsable(session)) throw sessionLost();
    const restored = session.client && session.client.rest;
    if (!restored) throw sessionLost();
    try {
      return await request(restored);
    } catch (retryError) {
      if (isMissingRestToken(retryError)) throw sessionLost();
      throw retryError;
    }
  }
}





 
async function tokenRejected(e) {
  try {
    await Promise.race([
      runRest(e.session, (rest) => rest.get('/users/@me')),
      new Promise((_, reject) => setTimeout(() => reject(new Error('tempo esgotado')), 10_000).unref?.()),
    ]);
    return false;
  } catch (error) {
    return statusOf(error) === 401 || error?.code === 40001;
  }
}

async function fetchQuests(session) {
  const data = await runRest(session, (rest) => rest.get('/quests/@me'));
  const list = Array.isArray(data) ? data : data?.quests;
  if (!Array.isArray(list)) throw new Error('Resposta de missões em formato desconhecido');
  return list.map(normalize).filter(Boolean);
}





 
async function postQuest(e, quest, path, data) {
  if (e.stopped) throw new Error('Motor parado');
  return runRest(e.session, (rest) => rest.post(`/quests/${quest.id}/${path}`, { body: data }));
}

function applyStatus(quest, response) {
  if (!response || typeof response !== 'object') return null;

  const status = response.user_status && typeof response.user_status === 'object'
    ? response.user_status
    : response;

  if (status.progress || status.enrolled_at || status.completed_at || status.claimed_at) {
    quest.raw = quest.raw || {};
    const previous = quest.raw.user_status || {};
    const merged = { ...previous, ...status };
    
    
    if (previous.progress || status.progress) {
      merged.progress = { ...(previous.progress || {}), ...(status.progress || {}) };
    }
    quest.raw.user_status = merged;
    refresh(quest);
  }

  return status;
}

function progressOf(response, task) {
  const status = response?.user_status || response || {};
  const progress = status.progress || {};
  const entry = progress[task.key] ?? progress[task.type];
  const raw = entry && typeof entry === 'object' ? entry.value : entry;
  const value = Number(raw);
  const completed = Boolean(entry && entry.completed_at)
    || Boolean(status.completed_at)
    || (task.target > 0 && Number.isFinite(value) && value >= task.target);

  return {
    value: Number.isFinite(value) ? value : null,
    completed,
  };
}

async function enroll(e, quest) {
  if (quest.enrolled) return;

  try {
    const response = await postQuest(e, quest, 'enroll', {
      location: 11,
      is_targeted: false,
      metadata_sealed: null,
      traffic_metadata_sealed: sealedOf(quest),
    });
    
    applyStatus(quest, response);
  } catch (error) {
    
    if (statusOf(error) !== 409) throw error;
  }

  quest.enrolled = true;
  await abortableSleep(e, randomBetween(800, 1500));
}

function showCurrent(e, quest, task) {
  const value = Number(task?.value) || 0;
  const target = Number(task?.target) || 0;
  e.current = {
    id: quest.id,
    name: quest.name,
    task: task?.type || quest.task,
    value,
    target,
    percent: percentOf(value, target),
  };
}








 
async function solveVideo(e, quest, task) {
  const tick = Math.max(2_000, Number(config.orbs.videoTickMs) || 4_500);
  const speed = Math.max(1, Number(config.orbs.videoSpeed) || 1);
  const deadline = Date.now() + MAX_QUEST_MS;

  let value = Number(task.value) || 0;
  let failures = 0;
  let lastSentAt = Date.now();

  while (!e.stopped && value < task.target && Date.now() < deadline) {
    await abortableSleep(e, tick + randomBetween(-400, 400));
    if (e.stopped) return;

    const elapsed = Math.max(0.1, (Date.now() - lastSentAt) / 1000);
    let next = Math.min(task.target, value + elapsed * speed);

    
    
    const enrolledAt = Date.parse(quest.raw?.user_status?.enrolled_at || '') || 0;
    if (enrolledAt) {
      const ceiling = (Date.now() - enrolledAt) / 1000 + 9;
      if (next > ceiling) next = Math.max(value, ceiling);
    }
    const timestamp = Number(next.toFixed(6));

    try {
      const response = await postQuest(e, quest, 'video-progress', { timestamp });
      lastSentAt = Date.now();
      applyStatus(quest, response);

      const result = progressOf(response, task);
      
      
      value = Math.min(task.target, Math.max(value, result.value ?? 0, next));
      task.value = value;
      task.completed = task.completed || result.completed || task.value >= task.target;
      quest.percent = percentOf(task.value, task.target);
      failures = 0;

      showCurrent(e, quest, task);
      setEvent(e.id, `Concluindo "${quest.name}": ${quest.percent}%`);

      if (result.completed) break;
    } catch (error) {
      if (e.stopped) return;
      if (fatal(error)) throw error;
      failures++;
      if (failures >= MAX_FAILURES) throw error;
      setEvent(e.id, `Falha no vídeo de "${quest.name}" (${failures}/${MAX_FAILURES}): ${describeError(error)}`);
      const wait = retryAfterMs(error);
      if (wait) await abortableSleep(e, wait);
    }
  }

  if (task.value >= task.target) task.completed = true;
}






 
function heartbeatHeadersFor(session) {
  const client = session?.client || {};
  const base = (client.rest && client.rest.options && client.rest.options.headers) || {};
  const desktop = (client.galeryIdentity && client.galeryIdentity.heartbeatHeaders)
    || buildDesktopHeartbeatHeaders();
  const overridden = new Set([
    'user-agent',
    'x-super-properties',
    'sec-ch-ua',
    'sec-ch-ua-mobile',
    'sec-ch-ua-platform',
    'accept-language',
    'priority',
    'authorization',
    'content-type',
  ]);
  const headers = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || value === null) continue;
    if (overridden.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  for (const [key, value] of Object.entries(desktop)) {
    if (value !== undefined && value !== null) headers[key.toLowerCase()] = value;
  }
  headers['content-type'] = 'application/json';
  const token = session?.token || client.token;
  if (token) headers.authorization = String(token);
  return headers;
}








 
function heartbeatBodyFor(quest, task, streamKey = null) {
  const appId = appIdOf(quest.raw, task.key) || appIdOf(quest.raw);
  const body = { terminal: false };

  if (PLATFORM_TASKS.has(task.type)) {
    if (!appId) throw new Error(`Missão "${quest.name}" sem application_id para o heartbeat`);
    body.application_id = String(appId);
    return body;
  }

  if (ACTIVITY_TASKS.has(task.type)) {
    body.stream_key = streamKey || 'call:1:1';
    if (appId) body.application_id = String(appId);
    return body;
  }

  if (STREAM_TASKS.has(task.type)) {
    if (!streamKey) {
      throw new Error('Nenhum canal de voz ou DM disponível para a transmissão (stream_key)');
    }
    body.stream_key = streamKey;
    if (appId) body.application_id = String(appId);
    return body;
  }

  
  if (streamKey) body.stream_key = streamKey;
  if (appId) body.application_id = String(appId);
  if (!body.stream_key && !body.application_id) {
    throw new Error('Missão sem stream_key/application_id para o heartbeat');
  }
  return body;
}





 
async function postHeartbeat(e, quest, body) {
  if (e.stopped) throw new Error('Motor parado');
  if (!sessionUsable(e.session)) throw sessionLost();

  const client = e.session.client || {};
  const rest = client.rest;
  const api = (rest && rest.options && rest.options.api) || 'https://discord.com/api';
  const version = (rest && rest.options && rest.options.version) || 10;
  const url = `${api}/v${version}/quests/${quest.id}/heartbeat`;
  const headers = heartbeatHeadersFor(e.session);

  let response;
  try {
    const init = { method: 'POST', headers, body: JSON.stringify(body) };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      init.signal = AbortSignal.timeout(15_000);
    }
    response = await transport.requestWithDesktopTls(url, init);
  } catch (error) {
    const network = new Error(`Falha de rede no heartbeat: ${error.message}`);
    network.cause = error;
    throw network;
  }

  const text = await response.text().catch(() => '');
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = null;
    }
  }

  if (!response.ok) {
    const error = new Error(data?.message || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = data?.code;
    error.rawError = data || { message: text || `HTTP ${response.status}` };
    error.retryAfter = data?.retry_after;
    throw error;
  }

  return data || {};
}






 
async function solveHeartbeat(e, quest, task) {
  const tick = Math.max(5_000, Number(config.orbs.heartbeatTickMs) || 20_000);
  const deadline = Date.now() + MAX_QUEST_MS;
  const streamKey = (STREAM_TASKS.has(task.type) || task.type === 'ACHIEVEMENT_IN_ACTIVITY')
    ? streamKeyOf(e.session)
    : null;
  const beat = heartbeatBodyFor(
    quest,
    task,
    ACTIVITY_TASKS.has(task.type) ? (streamKeyOf(e.session) || 'call:1:1') : streamKey,
  );

  let value = Number(task.value) || 0;
  let failures = 0;
  let silentBeats = 0;
  let lastProgressAt = Date.now();
  let completed = false;

  while (!e.stopped && value < task.target && Date.now() < deadline) {
    try {
      const response = await postHeartbeat(e, quest, beat);
      applyStatus(quest, response);

      const result = progressOf(response, task);
      if (result.completed) completed = true;

      if (result.value !== null) {
        silentBeats = 0;
        if (result.value > value) {
          value = result.value;
          lastProgressAt = Date.now();
        } else if (!result.completed && Date.now() - lastProgressAt >= STALL_SKIP_MS) {
          skip(e, quest, 'sem progresso');
          setEvent(e.id, `"${quest.name}" não creditou progresso; tentarei de novo mais tarde`);
          logQuest(e, 'skipped', quest, `O Discord não creditou progresso nos heartbeats (${task.type}). Será tentada de novo em 20 min.`);
          return;
        }
      } else if (result.completed) {
        silentBeats = 0;
      } else if (++silentBeats >= MAX_STALLED_BEATS) {
        skip(e, quest, 'sem progresso');
        setEvent(e.id, `"${quest.name}" não creditou progresso; tentarei de novo mais tarde`);
        logQuest(e, 'skipped', quest, `O Discord não devolveu progresso nos heartbeats (${task.type}). Será tentada de novo em 20 min.`);
        return;
      }

      task.value = Math.min(task.target, Math.max(task.value, value));
      task.completed = task.completed || result.completed || task.value >= task.target;
      quest.percent = percentOf(task.value, task.target);
      failures = 0;

      showCurrent(e, quest, task);
      setEvent(e.id, `Concluindo "${quest.name}": ${quest.percent}%`);

      if (result.completed || task.value >= task.target) break;
    } catch (error) {
      if (e.stopped) return;
      if (task.type === 'ACHIEVEMENT_IN_ACTIVITY' && statusOf(error) === 403) {
        skip(e, quest, 'oauth', 6 * 60 * 60_000);
        throw new Error('conquistas na atividade exigem autorização OAuth; tentativa encerrada');
      }
      if (fatal(error)) throw error;
      failures++;
      if (failures >= MAX_FAILURES) throw error;
      setEvent(e.id, `Heartbeat de "${quest.name}" falhou (${failures}/${MAX_FAILURES}): ${describeError(error)}`);
      const wait = retryAfterMs(error);
      if (wait) await abortableSleep(e, wait);
    }

    await abortableSleep(e, tick + randomBetween(1_000, 3_000));
  }

  if (completed || task.value >= task.target || task.completed) {
    task.completed = true;
    try {
      const response = await postHeartbeat(e, quest, { ...beat, terminal: true });
      applyStatus(quest, response);
    } catch (error) {
      
    }
  }
}

 
function streamKeyOf(session) {
  const client = session?.client;
  const owner = client?.user?.id;
  if (!client || !owner) return null;

  try {
    const connection = client.voice?.connection;
    if (connection && typeof connection.streamKey === 'string' && connection.streamKey) {
      return connection.streamKey;
    }
  } catch (error) {
    
  }

  try {
    const channels = client.channels?.cache;
    if (channels) {
      const { isDM, isVoiceChannel } = require('../integrations/selfbot');
      const dm = channels.find((channel) => isDM(channel)
        && channel.recipient
        && channel.recipient.id !== owner);
      if (dm) return `call:${dm.id}:${owner}`;

      const voice = channels.find((channel) => isVoiceChannel(channel)
        && channel.guild
        && channel.id
        && channel.guild.id);
      if (voice) return `guild:${voice.guild.id}:${voice.id}:${owner}`;
    }
  } catch (error) {
    
  }

  return null;
}

 
async function solveQuest(e, quest) {
  if (!quest.supported) return;

  if (!quest.enrolled) {
    setEvent(e.id, `Inscrevendo na missão "${quest.name}"`);
    await enroll(e, quest);
  }

  const joinOperator = String(taskConfigOf(quest.raw).join_operator || 'or').toLowerCase();
  const tasks = orderedTasks(
    quest.tasks.filter((task) => !task.completed && SOLVABLE_TASKS.has(task.type)),
  );

  for (const task of tasks) {
    if (e.stopped) return;
    showCurrent(e, quest, task);

    if (VIDEO_TASKS.has(task.type)) {
      await solveVideo(e, quest, task);
    } else {
      await solveHeartbeat(e, quest, task);
    }

    refresh(quest);
    
    if (joinOperator !== 'and' && (task.completed || quest.completed)) break;
  }

  if (e.stopped) return;

  refresh(quest);

  
  
  try {
    const list = await fetchQuests(e.session);
    e.quests = list;
    const fresh = list.find((item) => item.id === quest.id);
    if (fresh) quest = fresh;
  } catch (error) {
    if (error?.sessionLost) throw error;
    
  }

  e.quests = (e.quests || []).map((item) => (item.id === quest.id ? quest : item));

  if (quest.completed && !e.completedSeen.has(quest.id)) {
    e.completedSeen.add(quest.id);
    markProgress(e.id, 1, 0);
    setEvent(e.id, `Missão concluída: "${quest.name}"` + (quest.reward ? ` • ${quest.reward}` : '') + ' • resgate manual no Discord');
    logQuest(e, 'completed', quest, 'Recompensa disponível para resgate manual no Discord (Configurações › Missões).');
  }
}





function solvablePending(quest) {
  return quest.tasks.some((task) => !task.completed && SOLVABLE_TASKS.has(task.type));
}

function reliablePending(quest) {
  return quest.tasks.some((task) => !task.completed && RELIABLE_TASKS.has(task.type));
}

function totals(list) {
  return {
    available: list.length,
    pending: list.filter((q) => !q.completed).length,
    completed: list.filter((q) => q.completed).length,
    claimed: list.filter((q) => q.claimed).length,
    unknown: list.filter((q) => !q.completed && !reliablePending(q)).length,
  };
}

function isRunning(id) {
  const e = runtimes.get(String(id));
  return Boolean(e && !e.stopped);
}

function isBusy(id) {
  const e = runtimes.get(String(id));
  return Boolean(e && !e.stopped && e.busy);
}

function noteWorkCompleted() {
  return false;
}

 
function invalidate(e) {
  const { session } = e;
  stop(e.id, 'token recusado pelo Discord (HTTP 401); a conta foi desconectada');
  try {
    void require('../sessions').invalidateSession(e.id, session, 'HTTP 401 nas missões');
  } catch (error) {
    console.error('[ORBS] Falha ao deslogar token inválido:', error.message);
  }
}

function stop(id, reason = null) {
  id = String(id);
  const e = runtimes.get(id);
  if (!e) return false;
  e.stopped = true;
  e.controller?.abort();
  clearTimeout(e.timer);
  runtimes.delete(id);
  
  logQuest(e, 'stopped', null, reason ? `Motivo: ${reason}` : null);
  return true;
}

function interval() {
  return Math.max(60_000, Number(config.orbs.scanIntervalMs) || 600_000);
}

function schedule(e, delay = interval()) {
  if (e.stopped) return;
  clearTimeout(e.timer);
  e.timer = setTimeout(() => { void scan(e); }, Math.max(1_000, delay));
  e.timer.unref?.();
}

function abortableSleep(e, ms) {
  return new Promise((resolve) => {
    if (e.stopped) return resolve();
    const signal = e.controller?.signal;
    let timer = null;

    const done = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };

    if (signal?.aborted) return done();
    timer = setTimeout(done, Math.max(0, ms));
    timer.unref?.();
    signal?.addEventListener('abort', done, { once: true });
  });
}

 
function videoOnly(quest) {
  const pending = quest.tasks.filter((task) => !task.completed && SOLVABLE_TASKS.has(task.type));
  return pending.length > 0 && pending.every((task) => VIDEO_TASKS.has(task.type));
}

 
async function attempt(e, quest) {
  try {
    await solveQuest(e, quest);
    return true;
  } catch (error) {
    if (e.stopped) return false;
    if (error?.sessionLost) {
      stopSessionLost(e);
      return false;
    }
    e.lastError = describeError(error);
    setEvent(e.id, `Falha em "${quest.name}": ${e.lastError}`);
    logQuest(e, 'failed', quest, e.lastError);

    const code = statusOf(error);
    if (code === 404 || code === 410) skip(e, quest, 'indisponível', 6 * 60 * 60_000);
    else if ([400, 403, 409].includes(code)) skip(e, quest, e.lastError);
    else skip(e, quest, e.lastError, 5 * 60_000);

    if (code === 401 && await tokenRejected(e)) {
      invalidate(e);
    } else if (code === 401) {
      if (!sessionUsable(e.session)) stopSessionLost(e);
      else setEvent(e.id, 'O Discord respondeu 401 neste recurso, mas o token continua válido; a conta foi mantida.');
    }
    return false;
  }
}

async function runPool(items, limit, worker) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift();
      await worker(item);
    }
  });
  await Promise.all(workers);
}

async function scan(e, options = {}) {
  if (e.stopped || e.busy) return;
  clearTimeout(e.timer);
  e.busy = true;
  e.current = null;
  let nextDelay = interval();

  try {
    const list = await fetchQuests(e.session);
    if (e.stopped) return;

    e.quests = list;
    e.lastScanAt = Date.now();
    e.lastError = null;
    rememberSnapshot(e.id, e.session, list, e.lastScanAt);
    
    
    for (const quest of list) {
      if (quest.completed) e.completedSeen.add(quest.id);
    }

    const counts = totals(list);
    setPending(e.id, counts.pending);

    const types = options.types ? new Set(options.types) : null;
    const plan = list.filter((quest) => {
      if (isSkipped(e, quest.id)) return false;
      if (types && !quest.tasks.some((task) => types.has(task.type))) return false;
      return !quest.completed && solvablePending(quest);
    }).slice(0, Math.max(1, Number(config.orbs.maxQuestsPerScan) || 10));

    if (!plan.length) {
      const blocked = counts.unknown ? ` • ${counts.unknown} só por tentativa (jogo/stream/conquista)` : '';
      setEvent(e.id, counts.pending
        ? `${counts.pending} missão(ões) pendente(s)${blocked}`
        : 'Nenhuma missão pendente na última consulta');
      
      const waits = [...e.skipped.values()].map((entry) => entry.until - Date.now()).filter((ms) => ms > 0);
      if (waits.length) nextDelay = Math.min(nextDelay, Math.max(30_000, Math.min(...waits)));
      return;
    }

    setEvent(e.id, `Motor ativo • ${plan.length} missão(ões) para concluir`);
    if (!e.startLogged) {
      e.startLogged = true;
      logQuest(e, 'started', null, `${plan.length} missão(ões) na fila de ${counts.pending} pendente(s).`);
    }

    
    const videos = plan.filter(videoOnly);
    const others = plan.filter((quest) => !videoOnly(quest));
    let finishedCount = 0;

    if (videos.length) {
      await runPool(videos, VIDEO_CONCURRENCY, async (quest) => {
        if (e.stopped) return;
        if (await attempt(e, quest)) finishedCount++;
      });
    }

    for (const quest of others) {
      if (e.stopped) return;
      if (await attempt(e, quest)) finishedCount++;
    }

    if (e.stopped) return;

    try {
      e.quests = await fetchQuests(e.session);
      e.lastScanAt = Date.now();
      rememberSnapshot(e.id, e.session, e.quests, e.lastScanAt);
      const updated = totals(e.quests);
      setPending(e.id, updated.pending);

      
      
      const remaining = e.quests.filter((quest) => !isSkipped(e, quest.id)
        && !quest.completed
        && solvablePending(quest));
      if (remaining.length && finishedCount > 0) nextDelay = CONTINUE_DELAY_MS;

      if (updated.pending) {
        const extra = updated.unknown ? ` • ${updated.unknown} só por tentativa (jogo/stream/conquista)` : '';
        setEvent(e.id, `${updated.pending} missão(ões) pendente(s)${extra} • próxima consulta em ${Math.round(nextDelay / 60_000) || '<1'} min`);
      } else {
        setEvent(e.id, 'Todas as missões foram concluídas');
        logQuest(e, 'finished', null, 'Todas as missões disponíveis foram concluídas.');
      }
    } catch (error) {
      e.lastError = describeError(error);
      if (error?.sessionLost) {
        stopSessionLost(e);
        return;
      }
    }
  } catch (error) {
    if (e.stopped) return;
    e.lastError = describeError(error);
    setEvent(e.id, `Falha ao consultar missões: ${e.lastError}`);
    logQuest(e, 'failed', null, `Falha ao consultar missões: ${e.lastError}`);
    if (error?.sessionLost) {
      stopSessionLost(e);
      return;
    }
    if (statusOf(error) === 401) {
      if (await tokenRejected(e)) {
        invalidate(e);
        return;
      }
      if (!sessionUsable(e.session)) {
        stopSessionLost(e);
        return;
      }
    }
    
    nextDelay = Math.min(nextDelay, retryAfterMs(error) || 60_000);
  } finally {
    e.busy = false;
    e.current = null;
    if (!e.stopped) schedule(e, nextDelay);
  }
}

function start(id, session, options = {}) {
  id = String(id);
  if (!session?.client) throw new Error('Conecte a conta antes de consultar missões.');

  const current = runtimes.get(id);
  if (current && !current.stopped && current.session === session) return current;
  if (current) stop(id);

  
  
  const pending = validations.get(id);
  if (pending && pending.timer) {
    clearTimeout(pending.timer);
    pending.timer = null;
  }

  const controller = new AbortController();
  const e = {
    id,
    session,
    stopped: false,
    busy: false,
    quests: [],
    current: null,
    completedSeen: new Set(),
    skipped: new Map(),
    startLogged: false,
    lastScanAt: 0,
    lastError: null,
    timer: null,
    controller,
  };

  runtimes.set(id, e);
  setEvent(id, 'Motor iniciado • consultando missões');
  void scan(e, options);
  return e;
}

function syncSession() {
  
  
  return null;
}





 
function cancelValidation(id) {
  id = String(id);
  const entry = validations.get(id);
  if (!entry) return false;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  validations.delete(id);
  return true;
}

function newValidationEntry(session) {
  return { session, timer: null, pending: null, quests: [], lastScanAt: 0, lastError: null };
}

 
function rememberSnapshot(id, session, list, at) {
  const entry = validations.get(String(id));
  if (!entry || entry.session !== session) return;
  entry.quests = list;
  entry.lastScanAt = at;
  entry.lastError = null;
}




 
function scheduleValidation(id, session, delay = config.orbs.validationDelayMs) {
  id = String(id);
  cancelValidation(id);
  if (!session || !session.client) return false;
  const entry = newValidationEntry(session);
  validations.set(id, entry);
  const raw = Number(delay);
  const wait = Number.isFinite(raw) ? Math.max(0, raw) : 3000;
  entry.timer = setTimeout(() => {
    if (validations.get(id) !== entry) return;
    entry.timer = null;
    void runValidation(id, session, entry).catch(() => {});
  }, wait);
  entry.timer.unref?.();
  return true;
}

async function runValidation(id, session, entry) {
  if (validations.get(id) !== entry) return null;
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.pending) return entry.pending;
  
  if (isRunning(id) || !sessionUsable(session, id)) return null;

  entry.pending = (async () => {
    try {
      const list = await fetchQuests(session);
      if (validations.get(id) !== entry || isRunning(id) || !sessionUsable(session, id)) return null;
      entry.quests = list;
      entry.lastScanAt = Date.now();
      entry.lastError = null;
      return list;
    } catch (error) {
      if (validations.get(id) !== entry || isRunning(id) || !sessionUsable(session, id)) return null;
      
      entry.lastError = describeError(error);
      try {
        setEvent(id, `Falha ao consultar missões: ${entry.lastError}`);
      } catch (eventError) {
        
      }
      return null;
    } finally {
      entry.pending = null;
    }
  })();
  return entry.pending;
}

 
async function validateNow(id, session) {
  id = String(id);
  if (!session || !session.client) return null;
  let entry = validations.get(id);
  if (!entry || entry.session !== session) {
    cancelValidation(id);
    entry = newValidationEntry(session);
    validations.set(id, entry);
  } else if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  await runValidation(id, session, entry);
  return entry;
}

async function runNow(id, session, options = {}) {
  id = String(id);
  let e = runtimes.get(id);
  if (!e || e.stopped || e.session !== session) {
    e = start(id, session, options);
  } else if (!e.busy) {
    
    
    void scan(e, options);
  }
  return status(id);
}

async function listForPanel(id, session) {
  const e = runtimes.get(String(id));
  if (e?.lastScanAt && !e.lastError && Date.now() - e.lastScanAt < 60_000) return e.quests;
  return fetchQuests(session);
}

function status(id) {
  id = String(id);
  const e = runtimes.get(id);
  const prefs = settings.resolve(id);
  const snapshot = validations.get(id);
  
  
  const runtimeView = e?.lastScanAt ? e : null;
  const view = runtimeView || (snapshot?.lastScanAt ? snapshot : null);
  const list = view?.quests || [];
  const counts = totals(list);
  const hasCounts = Boolean(view);
  const gameQuests = list.filter((q) => q.tasks.some((t) => GAME_TASKS.has(t.type)));

  return {
    running: isRunning(id),
    busy: isBusy(id),
    current: e?.current || null,
    quests: list,
    gameQuests,
    gamePending: gameQuests.filter((q) => !q.completed).length,
    lastScanAt: view?.lastScanAt || 0,
    lastError: runtimeView ? (e.lastError || null) : (e?.lastError || snapshot?.lastError || null),
    pending: hasCounts ? counts.pending : null,
    available: hasCounts ? counts.available : null,
    unknown: hasCounts ? counts.unknown : null,
    completed: hasCounts ? counts.completed : null,
    claimed: hasCounts ? counts.claimed : null,
    lastEvent: prefs.orbsLastEvent,
    lastRunAt: prefs.orbsLastRunAt,
  };
}


const __test = {
  describeError,
  tokenRejected,
  attempt,
  runtimes,
  taskConfigOf,
  taskListOf,
  orderedTasks,
  appIdOf,
  refresh,
  applyStatus,
  progressOf,
  heartbeatBodyFor,
  heartbeatHeadersFor,
  postHeartbeat,
  streamKeyOf,
  solveQuest,
  rememberSnapshot,
};

module.exports = {
  __test,
  TASK_TYPES,
  GAME_TASKS,
  isRunning,
  start,
  stop,
  syncSession,
  runNow,
  scheduleValidation,
  validateNow,
  cancelValidation,
  listForPanel,
  status,
  isBusy,
  noteWorkCompleted,
  normalize,
  percentOf,
  totals,
};
