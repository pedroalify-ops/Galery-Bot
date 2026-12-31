'use strict';














const config = require('../config');
const database = require('../database');
const embeds = require('./embeds');

const EVENTS = {
  account: {
    event: 'account_created',
    setting: 'logChannelAccount',
    env: 'accountChannelId',
  },
  idle: { event: 'session_idle_logout' },
  reconnect: { event: 'account_reconnected' },
  logout: { event: 'session_logout' },
  farmCall: {
    event: 'farm_call',
    setting: 'logChannelFarmCall',
    env: 'farmCallChannelId',
  },
  tool: { event: 'tool_run' },
  quest: { event: 'quest_event' },
};


const CATEGORY_OF = {
  account: 'accounts',
  idle: 'accounts',
  reconnect: 'accounts',
  logout: 'accounts',
  farmCall: 'tools',
  tool: 'tools',
  quest: 'orbs',
};


const DEDUPE = {
  account: 5_000,
  token: 5_000,
  farmCall: 30_000,
  quest: 20_000,
};


const TOKEN_PATTERN = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}/g;
const WEBHOOK_PATTERN = /https:\/\/(?:canary\.|ptb\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]+/gi;
const WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);

let botClient = null;

 
function setClient(client) {
  botClient = client;
}

function getClient() {
  return botClient;
}

 
function redact(value) {
  if (value === undefined || value === null) return value;
  return String(value)
    .replace(TOKEN_PATTERN, '[token removido]')
    .replace(WEBHOOK_PATTERN, '[webhook removido]');
}

 
function isValidWebhookUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch (error) {
    return false;
  }

  if (url.protocol !== 'https:' || url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;
  if (!WEBHOOK_HOSTS.has(url.hostname.toLowerCase())) return false;
  if (url.search || url.hash) return false;
  return /^\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]{20,}\/?$/.test(url.pathname);
}

 
function shouldLog(key, ttl) {
  const now = Date.now();
  const last = recent.get(key);

  if (last !== undefined && now - last < ttl) return false;

  recent.set(key, now);

  if (recent.size > 200) {
    for (const [item, at] of recent) {
      if (now - at > 3_600_000) recent.delete(item);
    }
  }

  return true;
}

const recent = new Map();

 
function botInfo() {
  const user = botClient && botClient.user;

  if (!user) return { name: 'Bot', avatarURL: null };

  return {
    name: user.username || user.tag || 'Bot',
    avatarURL: typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : null,
  };
}

 
async function resolveMember(member, panelUserId) {
  if (member && member.id) {
    return {
      id: member.id,
      tag: member.tag || member.username || member.globalName || 'desconhecido',
      username: member.username || null,
      avatarURL: typeof member.displayAvatarURL === 'function' ? member.displayAvatarURL() : null,
    };
  }

  if (panelUserId && botClient && typeof botClient.users.fetch === 'function') {
    try {
      const user = await botClient.users.fetch(panelUserId).catch(() => null);

      if (user) {
        return {
          id: user.id,
          tag: user.tag || user.username || user.globalName || 'desconhecido',
          username: user.username || null,
          avatarURL: typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : null,
        };
      }
    } catch (error) {
      
    }
  }

  return { id: panelUserId || null, tag: 'desconhecido', username: null, avatarURL: null };
}

 
function accountInfo(account) {
  if (!account) return { id: null, tag: null, username: null, avatarURL: null };

  return {
    id: account.userId || account.id || account.user_id || null,
    tag: account.tag || account.username || null,
    username: account.username || null,
    avatarURL: account.avatarURL || account.avatar || null,
  };
}

 
function destinations(type) {
  return EVENTS[type] ? [{ kind: 'channel', value: config.logs.channelId }] : [];
}



 
async function resolveChannel(client, id) {
  const accessible = (channel) => Boolean(channel
    && typeof channel.isTextBased === 'function'
    && channel.isTextBased()
    && channel.viewable !== false
    && typeof channel.send === 'function');

  const channel = await client.channels.fetch(id).catch(() => null);
  if (accessible(channel)) return channel;

  return null;
}





 
function resolveTargetChannelId(type, guildId = null) {
  let settingsService = null;
  try {
    settingsService = require('../settings/service');
  } catch (error) {
    settingsService = null;
  }

  const guilds = [...new Set([
    guildId,
    settingsService && settingsService.getAppSetting('panel_guild_id', null),
    config.guildId,
    'global',
  ].filter(Boolean))];

  
  
  
  const categories = [...new Set([CATEGORY_OF[type], 'logs', 'tools', 'orbs'].filter(Boolean))];

  for (const categoryId of categories) {
    for (const gId of guilds) {
      try {
        const row = database.getCategoryConfig(gId, categoryId);
        if (row && row.log_channel_id) return row.log_channel_id;
      } catch (error) {
        
      }
    }
    try {
      const any = database.findCategoryLogChannel(categoryId);
      if (any) return any;
    } catch (error) {
      
    }
  }

  return config.logs.channelId
    || (settingsService && settingsService.getAppSetting('log_channel_id', null))
    || null;
}

 
async function deliver(type, embed, options = {}) {
  const client = botClient;
  if (!client || typeof client.isReady !== 'function' || !client.isReady() || !EVENTS[type]) return false;

  const targetChannelId = resolveTargetChannelId(type, options.guildId);
  if (!targetChannelId) {
    if (!warnedNoChannel.has(type)) {
      warnedNoChannel.add(type);
      console.warn(`[LOGS] Nenhum canal de logs configurado para "${type}". Defina o \"Canal de logs\" em Configurações › Farm, Limpador, Rich (ou Logs e Auditoria).`);
    }
    return false;
  }

  try {
    const channel = await resolveChannel(client, targetChannelId);
    if (!channel) {
      console.error(`[LOGS] Canal de logs ${targetChannelId} indisponível para "${type}" (sem acesso ou apagado).`);
      return false;
    }
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (error) {
    console.error(`[LOGS] Falha ao enviar "${type}":`, redact(error.message));
    return false;
  }
}

const warnedNoChannel = new Set();

 
function store(record) {
  try {
    database.insertLog({
      ...record,
      tag: redact(record.tag),
      username: redact(record.username),
      details: record.details ? redact(JSON.stringify(record.details)) : null,
      error: record.error ? redact(record.error) : null,
    });
  } catch (error) {
    console.error('[LOGS] Falha ao registrar no banco:', error.message);
  }
}







 
async function accountConfigured({ panelUserId, member, account, previous = null }) {
  const info = accountInfo(account);
  const type = 'account';
  const isUpdate = Boolean(previous && previous.user_id && previous.user_id === info.id);

  if (!shouldLog(`${type}:${panelUserId}:${info.id}`, DEDUPE[type])) return false;

  const context = {
    bot: botInfo(),
    member: await resolveMember(member, panelUserId),
    account: info,
    date: new Date(),
    timeZone: config.logs.timezone,
  };

  const embed = embeds.accountCreated(context);

  store({
    event: EVENTS[type].event,
    status: isUpdate ? 'updated' : 'created',
    panelUserId,
    userId: info.id,
    tag: info.tag,
    username: info.username,
    previousUserId: previous ? previous.user_id : null,
    details: {
      member: context.member.id,
      account: info.id,
      previousAccount: previous ? previous.user_id : null,
      source: 'auth',
    },
  });

  await deliver(type, embed, { panelUserId });
  return true;
}





 
async function farmCallConnected({ panelUserId, account, guild, channel, muted = true }) {
  const info = accountInfo(account);

  if (!shouldLog(`farmCall:${panelUserId}:${channel && channel.id}`, DEDUPE.farmCall)) {
    return false;
  }

  const context = {
    bot: botInfo(),
    member: await resolveMember(null, panelUserId),
    account: info,
    guild: guild || null,
    channel: channel || null,
    muted,
    date: new Date(),
    timeZone: config.logs.timezone,
  };

  const embed = embeds.farmCall(context);

  store({
    event: EVENTS.farmCall.event,
    status: 'connected',
    panelUserId,
    userId: info.id,
    tag: info.tag,
    username: info.username,
    command: 'farmCall',
    label: 'Farm Call',
    guildId: guild ? guild.id : null,
    channelId: channel ? channel.id : null,
    target: channel ? channel.name : null,
    details: {
      muted: Boolean(muted),
      channel: channel ? channel.name : null,
      guild: guild ? guild.name : null,
      member: context.member.id,
    },
  });

  await deliver('farmCall', embed, { panelUserId, guildId: guild ? guild.id : null });
  return true;
}






 
async function questEvent({ panelUserId, account, kind, quest = null, detail = null }) {
  const info = accountInfo(account);
  const questId = quest && quest.id ? String(quest.id) : 'engine';

  if (!shouldLog(`quest:${panelUserId}:${questId}:${kind}`, DEDUPE.quest)) return false;

  const context = {
    bot: botInfo(),
    member: await resolveMember(null, panelUserId),
    account: info,
    kind,
    quest,
    detail: detail ? redact(detail) : null,
    date: new Date(),
    timeZone: config.logs.timezone,
  };

  store({
    event: EVENTS.quest.event,
    status: kind,
    level: kind === 'failed' ? 'warn' : 'info',
    panelUserId,
    userId: info.id,
    tag: info.tag,
    username: info.username,
    command: 'orbs',
    label: quest ? quest.name : 'Missões',
    target: quest ? quest.id : null,
    details: { kind, quest: quest ? { id: quest.id, name: quest.name, reward: quest.reward || null } : null, detail: context.detail },
  });

  await deliver('quest', embeds.questEvent(context));
  return true;
}





 
async function toolEvent({ panelUserId, account, command, label = null, status, durationMs = null, detail = null }) {
  const info = accountInfo(account);
  const context = {
    bot: botInfo(),
    member: await resolveMember(null, panelUserId),
    account: info,
    command,
    label: label || command,
    status,
    durationMs,
    detail: detail ? redact(detail) : null,
    date: new Date(),
    timeZone: config.logs.timezone,
  };

  store({
    event: EVENTS.tool.event,
    status,
    level: status === 'failed' ? 'warn' : 'info',
    panelUserId,
    userId: info.id,
    tag: info.tag,
    username: info.username,
    command,
    label: context.label,
    durationMs,
    error: status === 'failed' ? context.detail : null,
    details: { detail: context.detail },
  });

  await deliver('tool', embeds.toolEvent(context));
  return true;
}

async function sessionEvent(type, { panelUserId, account, member = null, reason = null }) {
  const info = accountInfo(account);
  const context = {
    bot: botInfo(), member: await resolveMember(member, panelUserId), account: info,
    date: new Date(), timeZone: config.logs.timezone,
    reason: reason ? redact(reason) : null,
  };
  store({ event: EVENTS[type].event, status: type === 'reconnect' ? 'connected' : 'disconnected',
    panelUserId, userId: info.id, tag: info.tag, username: info.username,
    details: type === 'idle' ? { reason: 'panel_idle_timeout', timeoutMs: config.idleTimeoutMs } : (context.reason ? { reason: context.reason } : null),
  });
  return deliver(type, embeds.sessionEvent(context, type));
}

const idleDisconnected = (params) => sessionEvent('idle', params);
const accountReconnected = (params) => sessionEvent('reconnect', params);
const accountDisconnected = (params) => sessionEvent('logout', params);

module.exports = {
  setClient,
  getClient,
  redact,
  isValidWebhookUrl,
  botInfo,
  destinations,
  deliver,
  store,
  accountConfigured,
  farmCallConnected,
  questEvent,
  toolEvent,
  resolveTargetChannelId,
  idleDisconnected,
  accountReconnected,
  accountDisconnected,
  EVENTS,
};
