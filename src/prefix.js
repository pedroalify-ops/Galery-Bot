'use strict';

const { Events } = require('discord.js');
const config = require('./config');
const database = require('./database');
const ui = require('./ui');
const { buildPanel } = require('./panel/panel');
const { getPanelSource, editPanelMessage } = require('./panel/source');
const { buildIntroPanel } = require('./commands/orbs');

const PREFIX = config.prefix;
const SAY_MAX_LENGTH = 2000;

function isOwner(userId) {
  return config.ownerIds.includes(String(userId));
}

 
function resolveChannel(message, raw) {
  if (!raw) return null;
  if (raw.toLowerCase() === 'aqui') return message.channel;

  const id = raw.replace(/[<#>]/g, '');
  if (/^\d{17,20}$/.test(id)) {
    if (message.guild) return message.guild.channels.cache.get(id) || null;
    return message.channel && message.channel.id === id ? message.channel : null;
  }

  if (message.guild) {
    const name = raw.replace(/^#/, '').toLowerCase();
    return message.guild.channels.cache.find(
      (channel) => channel.name && channel.name.toLowerCase() === name,
    ) || null;
  }

  return null;
}

function box(title, description, color = 0xfdfdfd) {
  return ui.container({ color, title, description });
}

function sendBox(message, title, description, color) {
  return message.reply(ui.payload(box(title, description, color), { ephemeral: false }));
}

async function sendPanel(channel) {
  const client = channel.client;
  const source = await getPanelSource({ client, channelId: channel.id });
  const payload = buildPanel({
    session: null,
    prefs: null,
    linkedAccount: null,
    description: source.description,
  });

  
  
  if (source.messageId) {
    const edited = await editPanelMessage(client, {
      messageId: source.messageId,
      payload,
      channelId: channel.id,
    });
    if (edited) return edited;
  }

  return channel.send(payload);
}

async function sendOrbsPanel(channel) {
  const { box: intro, files } = buildIntroPanel();
  const payload = ui.payload(intro, { ephemeral: false });
  if (files.length) payload.files = files;

  const hasStartButton = (components) => components.some((component) =>
    component.customId === 'orbs:start' || hasStartButton(component.components || []),
  );
  const isOrbsPanel = (message) => message.author?.id === channel.client.user.id
    && hasStartButton(message.components);

  let before;
  do {
    const { items, hasMore } = await channel.messages.fetchPins({ before });
    const existing = items.find(({ message }) => isOrbsPanel(message));
    if (existing) {
      return existing.message.edit({ ...payload, attachments: [] });
    }
    before = hasMore ? items.at(-1)?.pinnedAt : undefined;
  } while (before);

  
  const recent = await channel.messages.fetch({ limit: 50 });
  const existing = recent.find(isOrbsPanel);
  const message = existing
    ? await existing.edit({ ...payload, attachments: [] })
    : await channel.send(payload);
  return message.pin();
}

function helpBox() {
  return box(
    'Comandos do painel',
    [
      `**${PREFIX}painel** — envia o painel neste canal.`,
      `**${PREFIX}painel canal #canal** — define o canal do painel e envia lá.`,
      `**${PREFIX}say <mensagem>** — envia a mensagem no canal e apaga o comando.`,
      `**${PREFIX}orbs** — publica e fixa o painel de missões ORBS neste canal.`,
      `**${PREFIX}menuc** — abre a Central de Configurações (administradores).`,
      '',
      'Os comandos de configuração são exclusivos dos owners.',
    ].join('\n'),
  );
}

async function handlePainel(message, args) {
  const [sub, ...rest] = args;

  if (!sub || sub.toLowerCase() === 'aqui') {
    const targetChannel = config.panelChannelId && message.guild
      ? message.guild.channels.cache.get(config.panelChannelId) || message.channel
      : message.channel;
    await sendPanel(targetChannel);
    return;
  }

  if (sub.toLowerCase() !== 'canal') {
    await sendBox(message, 'Uso incorreto', `Use **${PREFIX}painel canal #canal**.`, 0xfaa61a);
    return;
  }

  if (!isOwner(message.author.id)) {
    await sendBox(message, 'Sem permissão', 'Apenas os owners podem definir o canal do painel.', 0xed4245);
    return;
  }

  const channel = resolveChannel(message, rest[0]);
  if (!channel || !channel.isTextBased || !channel.isTextBased()) {
    await sendBox(message, 'Canal inválido', 'Mencione um canal de texto ou use **aqui**.', 0xed4245);
    return;
  }

  database.setSetting('panel_channel_id', channel.id);
  await sendPanel(channel);
}




 
async function handleSay(message, text, activePrefix = PREFIX) {
  const content = String(text || '').trim();
  if (!content) {
    await sendBox(
      message,
      'Uso incorreto',
      `Use **${activePrefix}say <mensagem>**.`,
      0xfaa61a,
    );
    return false;
  }

  if (content.length > SAY_MAX_LENGTH) {
    await sendBox(
      message,
      'Mensagem muito longa',
      `O Discord aceita no máximo ${SAY_MAX_LENGTH} caracteres por mensagem (enviados: ${content.length}).`,
      0xed4245,
    );
    return false;
  }

  await message.channel.send({ content });
  try {
    await message.delete();
  } catch (error) {
    console.warn('[PREFIX] Mensagem enviada, mas não foi possível apagar o comando say:', error.message);
  }
  return true;
}

async function handleMessage(message) {
  if (!message || !message.content || message.author.bot) return;
  
  if (!isOwner(message.author.id)) return;
  const guildCfg = message.guildId ? database.getGuildConfig(message.guildId) : null;
  const activePrefix = (guildCfg && guildCfg.prefix) || PREFIX;
  if (!message.content.toLowerCase().startsWith(activePrefix.toLowerCase())) return;

  const body = message.content.slice(activePrefix.length).trim();
  if (!body) return;

  const firstSpace = body.search(/\s/);
  const name = (firstSpace === -1 ? body : body.slice(0, firstSpace)).toLowerCase();
  
  const remainder = firstSpace === -1 ? '' : body.slice(firstSpace).trim();
  const args = remainder ? remainder.split(/\s+/) : [];

  try {
    if (name === 'say') return await handleSay(message, remainder, activePrefix);
    if (name === 'menuc') {
      const { isAdminForGuild } = require('./panel/permissions');
      const { buildCentralView } = require('./panel/admin/views');
      if (!isAdminForGuild({
        user: message.author,
        guildId: message.guildId,
        member: message.member,
        memberPermissions: message.member?.permissions,
      })) {
        return await sendBox(message, 'Sem permissão', 'Apenas administradores podem abrir a Central de Configurações.', 0xed4245);
      }
      return await message.reply(buildCentralView({
        client: message.client,
        guildId: message.guildId,
        user: message.author,
      }));
    }
    if (name === 'painel' || name === 'panel') return await handlePainel(message, args);
    if (name === 'orbs' || name === 'orb' || name === 'missoes' || name === 'missões') {
      return await sendOrbsPanel(message.channel);
    }
    if (name === 'ajuda' || name === 'help') {
      return await message.reply(ui.payload(helpBox(), { ephemeral: false }));
    }
  } catch (error) {
    console.error('[PREFIX]', error);
    await sendBox(message, 'Erro', 'Não foi possível executar o comando.', 0xed4245);
  }

  return undefined;
}

function registerPrefix(client) {
  client.on(Events.MessageCreate, handleMessage);
}

module.exports = {
  PREFIX,
  registerPrefix,
  handleMessage,
  handleSay,
  helpBox,
  box,
  sendPanel,
  sendOrbsPanel,
};
