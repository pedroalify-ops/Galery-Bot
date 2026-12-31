'use strict';

const { isVoiceChannel } = require('../integrations/selfbot');

const JOIN_CONFIG = {
  selfMute: true,
  selfDeaf: true,
  selfVideo: false,
};

const JOIN_TIMEOUT_MS = 12000;
const JOIN_ATTEMPTS = 2;






 
const voiceFlags = new WeakMap();

function getFlags(client) {
  let flags = voiceFlags.get(client);
  if (!flags) {
    flags = { selfMute: JOIN_CONFIG.selfMute, selfDeaf: JOIN_CONFIG.selfDeaf };
    voiceFlags.set(client, flags);
  }
  return flags;
}

function syncFlagsFromState(client, state) {
  if (!state) return;
  const flags = getFlags(client);
  if (typeof state.selfMute === 'boolean') flags.selfMute = state.selfMute;
  if (typeof state.selfDeaf === 'boolean') flags.selfDeaf = state.selfDeaf;
}

function leaveVoice(client) {
  try {
    const connection = client.voice && client.voice.connection;
    if (connection) connection.disconnect();
  } catch (error) {
    
  }
}


const guildNames = new Map();

async function resolveGuildName(client, guild) {
  const known = guildLabel(guild);
  if (known !== guild.id) {
    guildNames.set(guild.id, known);
    return known;
  }
  try {
    const data = await client.rest.get(`/guilds/${guild.id}`);
    if (data && data.name) guildNames.set(guild.id, data.name);
  } catch (error) {
    
  }
  return guildNames.get(guild.id) || guild.id;
}


function guildLabel(guild) {
  return guildNames.get(guild.id)
    || guild.name
    || (guild.properties && guild.properties.name)
    || (guild.rawData && guild.rawData.properties && guild.rawData.properties.name)
    || guild.id;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}







 
async function prepareChannel(client, channel) {
  const guild = channel.guild;
  if (!guild) return;
  try {
    if (!guild.members.me) await guild.members.fetch(client.user.id);
  } catch (error) {
    
  }
  try {
    if (!guild.roles.cache.size) await guild.roles.fetch();
  } catch (error) {
    
  }
  let joinable = false;
  try {
    joinable = Boolean(channel.joinable);
  } catch (error) {
    joinable = false;
  }
  if (!joinable) {
    Object.defineProperty(channel, 'joinable', { value: true, configurable: true });
  }
}





 
async function joinWithRetry(client, channel) {
  let lastError = null;

  await prepareChannel(client, channel);

  for (let attempt = 1; attempt <= JOIN_ATTEMPTS; attempt++) {
    try {
      await withTimeout(
        client.voice.joinChannel(channel, JOIN_CONFIG),
        JOIN_TIMEOUT_MS,
        'Tempo esgotado ao entrar no canal de voz.',
      );
      return;
    } catch (error) {
      lastError = error;
      if (attempt < JOIN_ATTEMPTS) {
        leaveVoice(client);
        await delay(2000);
      }
    }
  }

  throw lastError;
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function describeVoiceError(error) {
  const message = String((error && error.message) || error || 'erro desconhecido');

  if (/Connection not established|VOICE_CONNECTION_TIMEOUT/i.test(message)) {
    return '**Tempo esgotado ao conectar no canal de voz.** '
      + 'A conexão de voz não se estabeleceu no tempo do Discord. '
      + 'Causas comuns: a conta não tem permissão de conectar nesse canal, '
      + 'canal cheio ou indisponível, UDP do Discord Voice bloqueado no servidor '
      + 'ou a biblioteca selfbot sem suporte a DAVE.';
  }

  if (/closed before the connection was established|1006/i.test(message)) {
    return '**O servidor de voz recusou a conexão.** '
      + 'O WebSocket de voz não abriu (código 1006). Verifique se a correção '
      + 'de endpoint de voz está ativa (`npm run doctor`).';
  }

  if (/VOICE_JOIN_CHANNEL/i.test(message)) {
    return '**Não foi possível entrar no canal.** '
      + 'O canal pode estar cheio, indisponível ou a conta sem permissão de conectar.';
  }

  return message;
}











 
async function FarmCall(client, guildId, channelId, onProgress, control, context = {}) {
  try {
    if (!client.token) {
      return {
        success: false,
        error: 'A conexão da conta caiu (o Discord removeu a sessão). Abra o painel e tente de novo: o bot reconecta com o token salvo; se continuar, autentique a conta novamente.',
      };
    }

    let guild = null;
    let fetchError = null;
    try {
      guild = await client.guilds.fetch(guildId);
    } catch (error) {
      fetchError = error;
    }
    if (!guild) {
      const detail = fetchError && fetchError.message ? ` (${fetchError.message})` : '';
      return { success: false, error: `Servidor não encontrado.${detail}` };
    }

    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !isVoiceChannel(channel)) {
      return { success: false, error: 'Canal de voz inválido ou não encontrado.' };
    }

    await resolveGuildName(client, guild);
    leaveVoice(client);
    voiceFlags.set(client, { selfMute: JOIN_CONFIG.selfMute, selfDeaf: JOIN_CONFIG.selfDeaf });

    try {
      await joinWithRetry(client, channel);
    } catch (error) {
      leaveVoice(client);
      return { success: false, error: describeVoiceError(error) };
    }

    if (onProgress) onProgress(1, 1, `${guildLabel(guild)} / ${channel.name}`);

    
    try {
      const { farmCallConnected } = require('../logs');
      await farmCallConnected({
        panelUserId: context.panelUserId,
        account: {
          id: client.user ? client.user.id : null,
          tag: context.tag || (client.user ? client.user.tag : null),
          username: client.user ? client.user.username : null,
          avatarURL: client.user ? client.user.displayAvatarURL() : null,
        },
        guild: { id: guild.id, name: guildLabel(guild) },
        channel: { id: channel.id, name: channel.name },
        muted: JOIN_CONFIG.selfMute,
      });
    } catch (error) {
      console.error('[LOGS] Falha ao registrar log do Farm Call:', error.message);
    }

    return await new Promise((resolve) => {
      let finished = false;

      const finish = (value) => {
        if (finished) return;
        finished = true;
        clearInterval(checkInterval);
        client.off('voiceStateUpdate', voiceHandler);
        resolve(value);
      };

      const checkInterval = setInterval(() => {
        if (control && control.aborted) {
          leaveVoice(client);
          finish({ success: true, message: 'Farm Call parado.' });
        }
      }, 1000);

      const voiceHandler = (oldState, newState) => {
        if (!newState.member || newState.member.id !== client.user.id) return;
        if (newState.channelId) syncFlagsFromState(client, newState);
        if (!newState.channelId && !(control && control.aborted)) {
          
          joinWithRetry(client, channel).catch((error) => {
            console.error('[VOZ] Falha ao reconectar na call:', error.message);
          });
        } else if (newState.channelId) {
          if (onProgress) onProgress(1, 1, `${guildLabel(guild)} / ${channel.name}`);
        }
      };

      client.on('voiceStateUpdate', voiceHandler);
    });
  } catch (error) {
    leaveVoice(client);
    return { success: false, error: error.message };
  }
}



 
function getVoiceState(client) {
  const connection = client && client.voice && client.voice.connection;
  const flags = client ? getFlags(client) : { selfMute: false, selfDeaf: false };

  return {
    connected: Boolean(connection),
    status: connection ? connection.status : null,
    selfMute: Boolean(flags.selfMute),
    selfDeaf: Boolean(flags.selfDeaf),
    channelName: connection && connection.channel ? connection.channel.name : null,
    guildName: connection && connection.channel && connection.channel.guild
      ? guildLabel(connection.channel.guild)
      : null,
  };
}

function applyFlags(connection, flags) {
  
  connection.sendVoiceStateUpdate({
    self_mute: flags.selfMute,
    self_deaf: flags.selfDeaf,
    self_video: false,
  });
}




 
function toggleMute(client) {
  const connection = client && client.voice && client.voice.connection;
  if (!connection) return { ok: false, error: 'A conta não está conectada em um canal de voz.' };

  const flags = getFlags(client);
  if (flags.selfMute) {
    flags.selfMute = false;
    flags.selfDeaf = false;
  } else {
    flags.selfMute = true;
  }
  applyFlags(connection, flags);
  return { ok: true, selfMute: flags.selfMute, selfDeaf: flags.selfDeaf };
}




 
function toggleDeaf(client) {
  const connection = client && client.voice && client.voice.connection;
  if (!connection) return { ok: false, error: 'A conta não está conectada em um canal de voz.' };

  const flags = getFlags(client);
  if (flags.selfDeaf) {
    flags.selfDeaf = false;
    flags.selfMute = false;
  } else {
    flags.selfDeaf = true;
    flags.selfMute = true;
  }
  applyFlags(connection, flags);
  return { ok: true, selfMute: flags.selfMute, selfDeaf: flags.selfDeaf };
}

module.exports = { FarmCall, getVoiceState, toggleMute, toggleDeaf };