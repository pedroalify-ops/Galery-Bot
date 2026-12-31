'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const sessions = require('../../sessions');
const ui = require('../../ui');
const settingsService = require('../../settings/service');
const { getCategoryState } = require('../../panel/admin/service');
const { isVoiceChannel } = require('../../integrations/selfbot');
const { paginate, filterByQuery } = require('../../panel/browser');
const { Routes } = require('discord-api-types/v10');


const searchState = new Map(); 






const NAMES_TTL_MS = 0;


const HIDDEN_NAME = '___hidden___';

function isHiddenName(name) {
  return String(name || '').trim().toLowerCase() === HIDDEN_NAME;
}

async function warmGuildNames(session) {
  const client = session?.client;
  if (!client?.rest) return;
  if (session._guildNames && Date.now() - session._guildNamesAt < NAMES_TTL_MS) return;
  try {
    const data = await client.rest.get(Routes.userGuilds());
    const names = new Map();
    for (const g of Array.isArray(data) ? data : []) {
      if (g?.id && g.name) names.set(String(g.id), g.name);
    }
    session._guildNames = names;
    session._guildListFresh = names.size > 0;
    session._guildNamesAt = Date.now();
  } catch (error) {
    session._guildListFresh = false;
    console.error('[FARM] Falha ao buscar nomes dos servidores:', error.message);
  }
}


async function warmGuildName(session, guildId) {
  const client = session?.client;
  if (!client?.rest || !guildId) return;
  if (session._guildNames?.get(String(guildId))) return;
  const known = client.guilds?.cache?.get(guildId);
  const name = known?.name || known?.properties?.name || known?.rawData?.properties?.name;
  if (!session._guildNames) session._guildNames = new Map();
  if (name) {
    session._guildNames.set(String(guildId), name);
    return;
  }
  try {
    const data = await client.rest.get(Routes.guild(guildId));
    if (data?.name) session._guildNames.set(String(guildId), data.name);
  } catch (error) {
    console.error('[FARM] Falha ao buscar o nome do servidor:', error.message);
  }
}

function resolveGuildName(session, g) {
  return g?.name
    || g?.properties?.name
    || g?.rawData?.properties?.name
    || session?._guildNames?.get(String(g?.id))
    || String(g?.id);
}

function listGuilds(session) {
  
  
  const fresh = session?._guildNames;
  if (session?._guildListFresh && fresh && fresh.size) {
    return [...fresh.entries()]
      .map(([id, name]) => ({ id, name }))
      .filter((g) => !isHiddenName(g.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  const guilds = session?.client?.guilds?.cache
    ? [...session.client.guilds.cache.values()]
    : [];
  return guilds
    .map((g) => ({ id: g.id, name: resolveGuildName(session, g) }))
    .filter((g) => !isHiddenName(g.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}



async function warmGuildChannels(session, guildId) {
  const client = session?.client;
  if (!client?.rest || !guildId) return;
  if (!session._guildChannels) session._guildChannels = new Map();
  const cached = session._guildChannels.get(guildId);
  if (cached && Date.now() - cached.at < NAMES_TTL_MS) return;
  try {
    const data = await client.rest.get(Routes.guildChannels(guildId));
    session._guildChannels.set(guildId, {
      at: Date.now(),
      channels: Array.isArray(data) ? data : [],
    });
  } catch (error) {
    session._guildChannels.delete(guildId);
    console.error('[FARM] Falha ao buscar canais do servidor:', error.message);
  }
}

function listVoiceChannels(session, guildId, query = '') {
  const guild = session?.client?.guilds?.cache?.get(guildId) || null;
  const visible = (ch) => isVoiceChannel(ch) && ch.id && !isHiddenName(ch.name);

  const byId = new Map();
  const fresh = session?._guildChannels?.get(guildId)?.channels;

  if (Array.isArray(fresh) && fresh.length) {
    
    
    for (const ch of fresh) {
      if (visible(ch)) byId.set(ch.id, { id: ch.id, name: ch.name || ch.id });
    }
  } else if (guild?.channels?.cache) {
    for (const ch of guild.channels.cache.values()) {
      if (visible(ch)) byId.set(ch.id, { id: ch.id, name: ch.name || ch.id });
    }
  }

  const all = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  const filtered = filterByQuery(all, query, (ch) => [ch.name, ch.id]);
  return { guild: guild || { id: guildId }, channels: filtered };
}

function buildGuildSelectPayload(userId, guildCtxId, page = 0, note = null) {
  const session = sessions.get(userId);
  const gCfg = settingsService.getGuild(guildCtxId);
  const guilds = listGuilds(session);
  const paged = paginate(guilds, page, 25);

  const box = new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0xfdfdfd));
  box.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `**Selecione um servidor (Página ${paged.page + 1}/${paged.totalPages}):**`
      + (note ? `\n-# ${note}` : ''),
    ),
  );

  const select = new StringSelectMenuBuilder()
    .setCustomId('farmv2:guild')
    .setPlaceholder('Selecione um servidor');

  if (!paged.items.length) {
    select.setDisabled(true).addOptions(
      new StringSelectMenuOptionBuilder().setValue('__none__').setLabel('Nenhum servidor disponível'),
    );
  } else {
    select.addOptions(
      paged.items.map((g) =>
        new StringSelectMenuOptionBuilder()
          .setValue(g.id)
          .setLabel(g.name.slice(0, 100))
          .setDescription(`ID: ${g.id}`),
      ),
    );
  }

  box.addActionRowComponents(new ActionRowBuilder().addComponents(select));
  box.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`farmv2:gpage:${paged.page - 1}`)
        .setLabel('Anterior')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!paged.hasPrev),
      new ButtonBuilder()
        .setCustomId(`farmv2:gpage:${paged.page + 1}`)
        .setLabel('Próximo')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!paged.hasNext),
    ),
  );

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

function buildChannelSelectPayload(userId, guildCtxId, targetGuildId, page = 0, { query = '', restricted = false, note = null } = {}) {
  const session = sessions.get(userId);
  const gCfg = settingsService.getGuild(guildCtxId);
  const { guild, channels } = listVoiceChannels(session, targetGuildId, query);
  const paged = paginate(channels, page, 25);

  const title = restricted
    ? 'Selecione a call para se conectar:'
    : `Selecione um canal de voz no servidor **${guild ? resolveGuildName(session, guild) : targetGuildId}** (Página ${paged.page + 1}/${paged.totalPages}):`;

  const box = new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0xfdfdfd));
  const lines = [title];
  if (query) lines.push(`-# Filtro ativo: \`${query}\` (${channels.length} resultado(s))`);
  if (!channels.length) lines.push('-# Nenhum canal de voz encontrado.');
  if (note) lines.push(`-# ${note}`);
  box.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

  const select = new StringSelectMenuBuilder()
    .setCustomId(`farmv2:channel:${targetGuildId}`)
    .setPlaceholder(restricted ? 'Selecione uma call' : 'Selecione um canal de voz');

  if (!paged.items.length) {
    select.setDisabled(true).addOptions(
      new StringSelectMenuOptionBuilder().setValue('__none__').setLabel('Nenhum canal disponível'),
    );
  } else {
    select.addOptions(
      paged.items.map((ch) =>
        new StringSelectMenuOptionBuilder()
          .setValue(ch.id)
          .setLabel(ch.name.slice(0, 100))
          .setDescription(`ID: ${ch.id}`),
      ),
    );
  }

  box.addActionRowComponents(new ActionRowBuilder().addComponents(select));

  if (!restricted) {
    box.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`farmv2:cpage:${targetGuildId}:${paged.page - 1}`)
          .setLabel('Anterior')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!paged.hasPrev),
        new ButtonBuilder()
          .setCustomId(`farmv2:cpage:${targetGuildId}:${paged.page + 1}`)
          .setLabel('Próximo')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!paged.hasNext),
        new ButtonBuilder()
          .setCustomId(`farmv2:search:${targetGuildId}`)
          .setLabel('Buscar')
          .setStyle(ButtonStyle.Primary),
      ),
    );
  }

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

async function showFarmCallPicker(interaction, { update = false } = {}) {
  const userId = interaction.user.id;
  await warmGuildNames(sessions.get(userId));
  if (interaction.guildId && typeof interaction.guildId === 'string') {
    
    await warmGuildChannels(sessions.get(userId), interaction.guildId);
  }
  const guildCtxId = interaction.guildId || 'global';
  const catState = getCategoryState(guildCtxId, 'tools');
  const restricted = Boolean(catState.extra?.farmOnlyThisGuild && interaction.guildId);

  const payload = restricted
    ? buildChannelSelectPayload(userId, guildCtxId, interaction.guildId, 0, { restricted: true })
    : buildGuildSelectPayload(userId, guildCtxId, 0);

  if (update) {
    
    
    return ui.respond(interaction, payload.components, { update: true, ephemeral: true });
  }
  return ui.send(interaction, payload);
}

async function handleFarmCallInteraction(interaction, { ensureAuth, startRun } = {}) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('farmv2:')) return false;

  if (typeof ensureAuth === 'function') {
    const ok = await ensureAuth(interaction, 'farmcall');
    if (!ok) return true;
  }

  const userId = interaction.user.id;
  const guildCtxId = interaction.guildId || 'global';
  const parts = customId.split(':');
  const action = parts[1];

  if (interaction.isStringSelectMenu() && action === 'guild') {
    const targetGuildId = interaction.values[0];
    if (targetGuildId === '__none__') {
      await ui.deferUpdateOrEphemeral(interaction);
      return true;
    }
    searchState.delete(userId);
    const sess = sessions.get(userId);
    await Promise.all([warmGuildNames(sess), warmGuildChannels(sess, targetGuildId)]);
    await warmGuildName(sess, targetGuildId);
    const payload = buildChannelSelectPayload(userId, guildCtxId, targetGuildId, 0);
    await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
    return true;
  }

  if (interaction.isStringSelectMenu() && action === 'channel') {
    const targetGuildId = parts[2];
    const channelId = interaction.values[0];
    if (channelId === '__none__') {
      await ui.deferUpdateOrEphemeral(interaction);
      return true;
    }
    const session = sessions.get(userId);
    if (typeof startRun === 'function') {
      await startRun(interaction, session, 'farmCall', { guildId: targetGuildId, channelId });
    }
    return true;
  }

  if (interaction.isButton()) {
    if (action === 'gpage') {
      const page = Number(parts[2]) || 0;
      await warmGuildNames(sessions.get(userId));
      const payload = buildGuildSelectPayload(userId, guildCtxId, page);
      await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
      return true;
    }
    if (action === 'cpage') {
      const targetGuildId = parts[2];
      const page = Number(parts[3]) || 0;
      const st = searchState.get(userId);
      const query = st && st.guildId === targetGuildId ? st.query : '';
      await warmGuildChannels(sessions.get(userId), targetGuildId);
      await warmGuildName(sessions.get(userId), targetGuildId);
      const payload = buildChannelSelectPayload(userId, guildCtxId, targetGuildId, page, { query });
      await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
      return true;
    }
    if (action === 'search') {
      const targetGuildId = parts[2];
      const modal = new ModalBuilder()
        .setCustomId(`farmv2:search-modal:${targetGuildId}`)
        .setTitle('Buscar Canal de Voz')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('query')
              .setLabel('Nome ou ID do canal (vazio = todos)')
              .setStyle(TextInputStyle.Short)
              .setRequired(false)
              .setMaxLength(80),
          ),
        );
      await interaction.showModal(modal);
      return true;
    }
  }

  if (interaction.isModalSubmit() && action === 'search-modal') {
    const targetGuildId = parts[2];
    const query = interaction.fields.getTextInputValue('query').trim();
    if (query) {
      searchState.set(userId, { guildId: targetGuildId, query });
    } else {
      searchState.delete(userId);
    }
    const payload = buildChannelSelectPayload(userId, guildCtxId, targetGuildId, 0, { query });
    await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
    return true;
  }

  return false;
}

module.exports = {
  buildGuildSelectPayload,
  buildChannelSelectPayload,
  showFarmCallPicker,
  handleFarmCallInteraction,
};
