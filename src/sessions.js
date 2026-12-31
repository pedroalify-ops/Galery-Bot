'use strict';



const { createSelfbotClient } = require('./integrations/selfbot');
const { getDiscordBootstrap } = require('./integrations/selfbot/bootstrap');
const { normalizeProfileName } = require('./integrations/selfbot/identity');
const { detectTokenProfile } = require('./integrations/selfbot/origin');
const config = require('./config');
const database = require('./database');
const settings = require('./settings');
const { startRPC, stopRPC } = require('./commands/rpc');

const sessions = new Map(); 

const pendingLogins = new Map(); 

async function withLock(panelUserId, task) {
  const key = String(panelUserId);
  const previous = pendingLogins.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  pendingLogins.set(key, current);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (pendingLogins.get(key) === current) pendingLogins.delete(key);
  }
}


const TOKEN_PATTERN = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}/g;
function safeErrorText(value) {
  return String(value === undefined || value === null ? '' : value).replace(TOKEN_PATTERN, '[token removido]');
}

function normalizeToken(value) {
  return String(value || '')
    .trim()
    .replace(/^['"`]|['"`]$/g, '')
    .replace(/^(?:Bot|Bearer)\s+/i, '')
    .trim();
}

function isInvalidCredential(error) {
  const code = String(error?.code || '').toUpperCase();
  const message = String(error?.message || '').trim();
  return error?.invalidCredential === true
    || Number(error?.httpStatus || error?.status || error?.statusCode) === 401
    || ['4004', 'TOKEN_INVALID', 'INVALID_TOKEN'].includes(code)
    || /^(?:TOKEN_INVALID|INVALID TOKEN|TOKEN INVALID|AN INVALID TOKEN WAS PROVIDED\.?|INCORRECT LOGIN DETAILS WERE PROVIDED\.?|AUTHENTICATION FAILED\.?|(?:WS|WEBSOCKET)? ?CLOSED WITH 4004.*)$/i.test(message)
    || /authentication failed|\b4004\b/i.test(message);
}

function formatLoginError(error) {
  const code = error && (error.code || error.message);
  const text = String(code || '').toUpperCase();

  if (isInvalidCredential(error)) {
    return 'O Discord recusou o token (4004). Gere um token novo no mesmo navegador/app onde ele foi criado e não saia da conta no aparelho original.';
  }

  if (text.includes('ETIMEDOUT') || text.includes('ECONNRESET') || text.includes('ENOTFOUND')) {
    return 'Não foi possível conectar ao Discord. Verifique a internet do servidor e tente novamente.';
  }

  return error && error.message
    ? `Falha ao conectar ao Discord: ${safeErrorText(error.message)}`
    : 'Falha ao conectar ao Discord.';
}





 
function setOrbsInactive(panelUserId, event = null) {
  if (!panelUserId) return false;
  try {
    const wasActive = settings.resolve(panelUserId).orbsActive;
    settings.set(panelUserId, 'orbs_active', '0');
    if (wasActive && event) settings.set(panelUserId, 'orbs_last_event', event);
    return wasActive;
  } catch (error) {
    console.error('[ORBS] Falha ao desativar estado persistido:', error.message);
    return false;
  }
}

 
function resetStaleOrbs(event = 'Sistema desativado após reinício; ative novamente no painel ORBS') {
  let ids = [];
  try {
    ids = database.listWorkspaceSettingIds('orbs_active', '1');
  } catch (error) {
    console.error('[ORBS] Falha ao ler estados antigos do ORBS:', error.message);
    return 0;
  }
  for (const id of ids) setOrbsInactive(id, event);
  return ids.length;
}






 
function trackRestToken(session, token) {
  const client = session && session.client;
  session.restTracked = false;
  session.restToken = null;
  try {
    const rest = client && client.rest;
    if (!rest || typeof rest.setToken !== 'function') return;
    const baseSetToken = rest.setToken;
    rest.setToken = function setToken(value) {
      session.restToken = value ? String(value) : null;
      return baseSetToken.call(rest, value);
    };
    session.restTracked = true;
    session.restToken = token ? String(token) : null;
  } catch (error) {
    session.restTracked = false;
  }
}




 
function ensureRestToken(session) {
  const client = session && session.client;
  if (!client || session.closing) return false;
  if (!client.token || !session.token) return false;
  if (!session.restTracked) return true;
  if (session.restToken === session.token) return true;
  try {
    if (!client.rest || typeof client.rest.setToken !== 'function') return false;
    client.rest.setToken(session.token);
    return session.restToken === session.token;
  } catch (error) {
    return false;
  }
}





 
async function connectProfile(profileId, token) {
  
  
  let bootstrap = null;
  try {
    bootstrap = await getDiscordBootstrap(profileId);
  } catch (error) {
    bootstrap = null;
  }
  if (!bootstrap) {
    console.warn(`[SELF] Não foi possível ler build/cookies em discord.com/login (${profileId}); usando o build local.`);
  }
  const client = createSelfbotClient({ checkUpdate: false, profile: profileId, bootstrap });

  
  if (config.deviceName && client.options && client.options.ws) {
    client.options.ws.device = config.deviceName;
  }

  const result = await new Promise((resolve) => {
    let settled = false;
    let timer;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };

    timer = setTimeout(() => {
      try {
        client.destroy();
      } catch (error) {
        
      }
      finish({ ok: false, error: 'Tempo limite de conexão excedido (60s).' });
    }, 60000);

    const fail = (error) => {
      if (settled) return;
      try {
        client.destroy();
      } catch (e) {
        
      }
      finish({ ok: false, error: formatLoginError(error), invalidCredential: isInvalidCredential(error) });
    };

    client.once('clientReady', () => finish({ ok: true }));
    client.once('error', fail);
    client.login(token).catch(fail);
  });

  if (!result.ok) {
    const error = new Error(result.error);
    error.invalidCredential = result.invalidCredential === true;
    throw error;
  }
  return client;
}






 
async function performLogin(panelUserId, rawToken, options = {}) {
  const token = normalizeToken(rawToken);
  if (!token) throw new Error('Digite um token do Discord.');

  await performLogout(panelUserId);
  
  
  try {
    require('./commands/quests').cancelValidation(panelUserId);
  } catch (error) {
    
  }
  
  setOrbsInactive(panelUserId, 'Sessão conectada; ative o ORBS no painel para iniciar');

  
  
  
  
  const autoProfile = options.autoProfile === true;
  const savedProfile = settings.resolve(panelUserId).selfbotProfile || config.selfbot.profile;
  let selectedProfile = normalizeProfileName(savedProfile) || savedProfile;
  let detectedProfile = null;
  if (autoProfile) {
    try {
      detectedProfile = await detectTokenProfile(token);
    } catch (error) {
      detectedProfile = null;
    }
    if (detectedProfile) selectedProfile = detectedProfile;
  }

  const client = await connectProfile(selectedProfile, token);
  const connectedProfile = client.galeryIdentity?.profile || selectedProfile;

  
  if (autoProfile) {
    try {
      settings.set(panelUserId, 'selfbot_profile', connectedProfile);
    } catch (error) {
      try {
        await client.destroy();
      } catch (e) {
        
      }
      throw new Error('Não foi possível salvar a origem do token detectada.');
    }
  }

  client.on('error', (error) => {
    console.error(`[SELF] Erro na conta ${client.user ? client.user.tag : panelUserId}:`, safeErrorText(error.message));
  });

  const session = {
    client,
    panelUserId,
    clientProfile: client.galeryIdentity?.profile || connectedProfile,
    token,
    userId: client.user.id,
    tag: client.user.tag,
    username: client.user.username,
    avatar: client.user.displayAvatarURL(),
    connectedAt: Date.now(),
    lastPanelActionAt: Date.now(),
    idleTimer: null,
    closing: null,
  };

  
  
  client.on('shardDisconnect', (event) => {
    if (Number(event && event.code) === 4004) {
      void invalidateSession(panelUserId, session, 'gateway fechou com 4004');
    }
  });

  trackRestToken(session, token);
  sessions.set(panelUserId, session);
  
  
  
  

  try {
    database.saveAccount({
      panelUserId,
      userId: session.userId,
      tag: session.tag,
      username: session.username,
      globalName: client.user.globalName || client.user.username,
      avatar: session.avatar,
      token,
    });
  } catch (error) {
    await performLogout(panelUserId);
    throw new Error('Não foi possível salvar a conta no banco. Verifique a configuração do armazenamento.');
  }

  touch(panelUserId);

  
  
  
  try {
    startRPC(session);
  } catch (error) {
    console.error('[RPC] Falha ao iniciar Rich Presence no login:', safeErrorText(error.message));
  }

  
  
  try {
    require('./commands/quests').scheduleValidation(panelUserId, session);
  } catch (error) {
    console.error('[ORBS] Falha ao agendar validação inicial:', safeErrorText(error.message));
  }
  return session;
}

 
function login(panelUserId, rawToken, options = {}) {
  return withLock(panelUserId, () => performLogin(panelUserId, rawToken, options));
}

function logout(panelUserId) {
  return withLock(panelUserId, () => performLogout(panelUserId));
}

function clearIdleTimer(session) {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = null;
}


function hasActiveWork(session) {
  const id = session.panelUserId;
  return Boolean(require('./runner').listActiveRuns().some(run => run.userId === id)
    || require('./commands/quests').isRunning(id)
    || require('./commands/triggerclear').isTriggerBusy(session.client));
}

function scheduleIdle(session) {
  clearIdleTimer(session);
  const remaining = Math.max(0, config.idleTimeoutMs - (Date.now() - session.lastPanelActionAt));
  
  const delay = Math.max(1, Math.min(1000, remaining || 1));
  session.idleTimer = setTimeout(() => {
    withLock(session.panelUserId, async () => {
      if (sessions.get(session.panelUserId) !== session || session.closing) return;
      const busy = hasActiveWork(session);
      if (busy || session.wasBusy) {
        session.lastPanelActionAt = Date.now();
        session.wasBusy = busy;
        scheduleIdle(session);
        return;
      }
      if (Date.now() - session.lastPanelActionAt < config.idleTimeoutMs) {
        scheduleIdle(session);
        return;
      }
      const disconnected = await performLogout(session.panelUserId);
      if (disconnected) {
        require('./logs').idleDisconnected({ panelUserId: session.panelUserId, account: session })
          .catch(() => console.error('[LOGS] Falha ao registrar inatividade.'));
      }
    }).catch(() => {
      console.error('[SELF] Falha ao verificar inatividade.');
      if (sessions.get(session.panelUserId) === session && !session.closing) scheduleIdle(session);
    });
  }, delay);
  if (session.idleTimer.unref) session.idleTimer.unref();
}

 
function touch(panelUserId) {
  const session = sessions.get(panelUserId);
  if (!session || session.closing) return false;
  session.lastPanelActionAt = Date.now();
  scheduleIdle(session);
  return true;
}





 
function isAlive(session) {
  const client = session && session.client;
  if (!client || session.closing) return false;
  if (!client.token) return false;
  if (client.ws && client.ws.destroyed) return false;
  return true;
}

const warnedDead = new Set();

function get(panelUserId) {
  const session = sessions.get(panelUserId);
  if (!session || session.closing) return null;

  
  
  if (!isAlive(session)) {
    if (!warnedDead.has(panelUserId)) {
      warnedDead.add(panelUserId);
      console.warn(`[SELF] A sessão do ID ${panelUserId} perdeu a conexão (token removido do client). Reconectando na próxima ação.`);
    }
    return null;
  }

  
  ensureRestToken(session);
  warnedDead.delete(panelUserId);
  return session;
}



function forget(panelUserId, expected) {
  return withLock(panelUserId, async () => {
    const current = database.getLastAccount(panelUserId);
    if (!current || !expected || current.id !== expected.id
      || current.user_id !== expected.user_id || current.updated_at !== expected.updated_at) {
      throw new Error('O cadastro mudou. Abra o painel e confirme novamente.');
    }
    if (sessions.has(panelUserId) && !(await performLogout(panelUserId))) {
      throw new Error('Não foi possível encerrar a sessão. Tente novamente.');
    }
    database.deleteAccounts(panelUserId);
    return true;
  });
}

async function performLogout(panelUserId) {
  const session = sessions.get(panelUserId);
  if (!session) return false;

  if (!session.closing) {
    session.closing = disconnect(panelUserId, session)
      .catch((error) => {
        console.error('[SELF] Falha ao encerrar sessão:', error.message);
        return false;
      });
  }
  return session.closing;
}

async function disconnect(panelUserId, session) {
  clearIdleTimer(session);
  const runner = require('./runner');
  for (const run of runner.listActiveRuns()) {
    if (run.userId === panelUserId) runner.stopRun(run.id, panelUserId);
  }
  stopRPC(session);

  
  try {
    const quests = require('./commands/quests');
    quests.stop(panelUserId);
    quests.cancelValidation(panelUserId);
  } catch (error) {
    console.error('[ORBS] Falha ao parar o autocompletar:', safeErrorText(error.message));
  }
  setOrbsInactive(panelUserId, 'Sessão encerrada; ORBS desativado');
  try { await session.client.destroy(); } catch (error) {   }
  session.token = null;
  try {
    database.markLogout(panelUserId, session.userId);
  } catch (error) {
    console.error('[DB] Falha ao registrar logout:', error.message);
  }

  
  
  if (sessions.get(panelUserId) === session) sessions.delete(panelUserId);
  session.token = null;
  return true;
}





 
async function invalidateSession(panelUserId, expected, reason = 'token inválido') {
  const session = sessions.get(panelUserId);
  if (!session || (expected && session !== expected) || session.closing) return false;

  const profile = session.clientProfile || 'desconhecido';
  console.warn(`[SELF] Token do ID ${panelUserId} recusado pelo Discord (${reason}; perfil ${profile}). Deslogando.`);
  return withLock(panelUserId, async () => {
    if (sessions.get(panelUserId) !== session) return false;
    await performLogout(panelUserId);
    try {
      database.deleteAccounts(panelUserId);
    } catch (error) {
      console.error('[DB] Falha ao remover token inválido:', error.message);
    }
    try {
      require("./logs").accountDisconnected({
        panelUserId,
        account: session,
        reason: `Token recusado pelo Discord (${reason}; perfil apresentado: ${profile}). O Discord invalida o token quando a origem (navegador/app) não confere, quando a sessão é encerrada no aparelho original ou quando há bloqueio por automação. Cadastro removido; conecte novamente escolhendo a origem correta do token.`,
      }).catch(() => undefined);
    } catch (error) {
      
    }
    return true;
  });
}

 
function reconnect(panelUserId) {
  return withLock(panelUserId, async () => {
    const current = get(panelUserId);
    if (current) return { session: current, reconnected: false };
    const account = database.getLastAccount(panelUserId);
    if (!account || String(account.panel_user_id) !== String(panelUserId)) {
      throw new Error('Nenhuma conta cadastrada para este ID.');
    }
    const token = database.getAccountToken(account);
    if (!token) throw new Error('Não foi possível ler o cadastro salvo. Verifique a chave do banco ou atualize o token.');
    try {
      const session = await performLogin(panelUserId, token);
      return { session, reconnected: true };
    } catch (error) {
      
      
      if (isInvalidCredential(error)) {
        database.deleteAccounts(panelUserId);
      }
      throw error;
    }
  });
}

function count() {
  return sessions.size;
}

 
function list() {
  return [...sessions.values()];
}

module.exports = {
  login,
  reconnect,
  get,
  isAlive,
  touch,
  logout,
  forget,
  count,
  list,
  normalizeToken,
  formatLoginError,
  isInvalidCredential,
  invalidateSession,
  ensureRestToken,
  setOrbsInactive,
  resetStaleOrbs,
};
