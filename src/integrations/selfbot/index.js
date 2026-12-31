'use strict';




 



const {
  installGatewayWebSocketPatch,
  runWithGatewayIdentity,
} = require('./gateway-ws');
installGatewayWebSocketPatch();

const selfbot = require('@trickstarcandina/discordjs-selfbot');
const pkg = require('@trickstarcandina/discordjs-selfbot/package.json');
const { Routes } = require('discord-api-types/v10');

const { Client, RichPresence, ChannelType } = selfbot;
const { buildIdentityOptions, buildDesktopHeartbeatHeaders, encodeSuperProperties } = require('./identity');
const { createSelfbotStrategy } = require('./gateway-strategy');

const ADAPTER_INFO = Object.freeze({
  packageName: pkg.name,
  version: pkg.version,
  channelTypeStyle: 'discord.js-v14-enum',
  hasVoice: typeof Client.prototype?.voice !== 'undefined' || (() => {
    try {
      const probe = new Client();
      const ok = Boolean(probe.voice && typeof probe.voice.joinChannel === 'function');
      probe.destroy();
      return ok;
    } catch {
      return false;
    }
  })(),
  hasDavey: (() => {
    try {
      require.resolve('@snazzah/davey');
      return true;
    } catch {
      return false;
    }
  })(),
});

function createSelfbotClient(options = {}) {
  const { profile, bootstrap, ...clientOptions } = options;
  const identity = buildIdentityOptions(profile, bootstrap || {});
  const runtime = {
    ...identity.heartbeat,
    qosToken: null,
  };

  const client = new Client({
    checkUpdate: false,
    ...clientOptions,
    ws: {
      ...(clientOptions.ws || {}),
      capabilities: identity.ws.capabilities,
      properties: {
        ...identity.ws.properties,
        ...(clientOptions.ws?.properties || {}),
      },
    },
    http: {
      ...(clientOptions.http || {}),
      headers: {
        ...identity.http.headers,
        ...(clientOptions.http?.headers || {}),
      },
    },
  });

  
  
  client.options.ws.buildStrategy = (manager) => createSelfbotStrategy(
    manager,
    client.options,
    () => client.token,
    runtime,
  );

  
  
  if (client.ws && typeof client.ws.connect === 'function') {
    const baseConnect = client.ws.connect.bind(client.ws);
    client.ws.connect = (...args) => runWithGatewayIdentity(
      identity.gateway.headers,
      () => baseConnect(...args),
    );
  }

  const heartbeatHeadersForRuntime = (sessionId) => buildDesktopHeartbeatHeaders({
    buildNumber: client.options.ws.properties.client_build_number,
    clientLaunchId: client.options.ws.properties.client_launch_id,
    launchSignature: client.options.ws.properties.launch_signature,
    heartbeatSessionId: sessionId || client.options.ws.properties.client_heartbeat_session_id,
  });

  
  
  runtime.onSessionRotate = (sessionId) => {
    const restHeaders = client.rest && client.rest.options && client.rest.options.headers;
    if (restHeaders && client.options.ws && client.options.ws.properties) {
      for (const key of Object.keys(restHeaders)) {
        if (key.toLowerCase() === 'x-super-properties') delete restHeaders[key];
      }
      restHeaders['x-super-properties'] = encodeSuperProperties(client.options.ws.properties);
    }
    if (client.galeryIdentity) {
      client.galeryIdentity.heartbeatHeaders = heartbeatHeadersForRuntime(sessionId);
    }
  };

  client.galeryIdentity = {
    profile: identity.profile,
    label: identity.profileLabel,
    gatewayHeaders: identity.gateway.headers,
    
    
    heartbeatHeaders: heartbeatHeadersForRuntime(identity.heartbeat.sessionId),
  };
  return client;
}

function getChannelType(channel) {
  return channel ? channel.type : null;
}

function isDM(channel) {
  const type = getChannelType(channel);
  return type === ChannelType.DM || type === 1 || type === 'DM';
}

function isGroupDM(channel) {
  const type = getChannelType(channel);
  return type === ChannelType.GroupDM || type === 3 || type === 'GROUP_DM' || type === 'group';
}

function isGuildText(channel) {
  const type = getChannelType(channel);
  return type === ChannelType.GuildText || type === 0 || type === 'GUILD_TEXT' || type === 'text';
}

function isVoiceChannel(channel) {
  const type = getChannelType(channel);
  return (
    type === ChannelType.GuildVoice
    || type === ChannelType.GuildStageVoice
    || type === 2
    || type === 13
    || type === 'GUILD_VOICE'
    || type === 'GUILD_STAGE_VOICE'
    || type === 'voice'
  );
}

function getDisplayChannelName(channel) {
  if (!channel) return 'Desconhecido';
  if (isDM(channel)) {
    const r = channel.recipient;
    return r ? (r.nickname || r.globalName || r.username || 'DM') : 'DM';
  }
  if (isGroupDM(channel)) {
    if (channel.name) return channel.name;
    if (channel.recipients && typeof channel.recipients.map === 'function') {
      const names = channel.recipients.map((u) => u.nickname || u.globalName || u.username).filter(Boolean);
      if (names.length) return names.join(', ');
    }
    return 'Grupo';
  }
  if (isGuildText(channel)) {
    return `Canal: ${channel.name || channel.id}`;
  }
  return channel.name || channel.id || 'Desconhecido';
}

function safeDestroy(client) {
  if (!client) return;
  try {
    client.destroy();
  } catch {
    
  }
}






 
async function fetchAllDMChannels(client) {
  if (!client || !client.rest) return [];
  try {
    const data = await client.rest.get(Routes.userChannels());
    return data || [];
  } catch (error) {
    console.error('[SELFBOT] Falha ao buscar canais DM:', error.message);
    return [];
  }
}






 
async function createOrFetchDMChannel(client, userId) {
  if (!client || !client.users) return null;
  try {
    return await client.users.createDM(userId);
  } catch (error) {
    console.error('[SELFBOT] Falha ao criar/buscar DM:', error.message);
    return null;
  }
}

module.exports = {
  Client,
  RichPresence,
  ChannelType,
  ADAPTER_INFO,
  createSelfbotClient,
  isDM,
  isGroupDM,
  isGuildText,
  isVoiceChannel,
  getDisplayChannelName,
  safeDestroy,
  fetchAllDMChannels,
  createOrFetchDMChannel,
};
