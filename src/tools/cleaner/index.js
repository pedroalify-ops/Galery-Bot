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
const { fetchAllDMChannels } = require('../../integrations/selfbot');
const { paginate, filterByQuery } = require('../../panel/browser');

const searchQueries = new Map(); 




 
async function listAvailableDMs(session, query = '') {
  const dms = [];

  
  if (session?.client) {
    const dmChannels = await fetchAllDMChannels(session.client);
    for (const chData of dmChannels) {
      
      if (chData.type === 1 && chData.recipients && chData.recipients.length > 0) {
        const recipient = chData.recipients[0];
        const displayName = recipient.global_name || recipient.username || recipient.id;
        const username = recipient.username || recipient.id;
        const avatar = recipient.avatar
          ? `https://cdn.discordapp.com/avatars/${recipient.id}/${recipient.avatar}.png?size=64`
          : null;
        dms.push({
          id: chData.id,
          label: displayName.slice(0, 100),
          description: `User: ${username}`.slice(0, 100),
          username,
          avatar,
          isFriend: true,
          isOpenDM: true,
        });
      } else if (chData.type === 3) {
        
        const label = chData.name || 'Grupo';
        dms.push({
          id: chData.id,
          label: label.slice(0, 100),
          description: `Grupo • ID: ${chData.id}`.slice(0, 100),
          username: label,
          avatar: null,
          isFriend: false,
          isOpenDM: true,
        });
      }
    }
  }

  
  const all = dms;
  const filtered = filterByQuery(all, query, (d) => [d.label, d.username, d.id]);
  return { all, filtered };
}

async function buildDMListPayload(userId, guildCtxId, page = 0, { query = '', note = null } = {}) {
  const session = sessions.get(userId);
  const gCfg = settingsService.getGuild(guildCtxId);
  const { all, filtered } = await listAvailableDMs(session, query);
  const paged = paginate(filtered, page, 25);

  const box = new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0xfdfdfd));
  const lines = [`Listando **${paged.items.length}** de **${all.length}** DMs abertas...`];
  if (query) lines.push(`-# Pesquisa: \`${query}\` (${filtered.length} encontrada(s))`);
  if (note) lines.push(`-# ${note}`);
  box.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

  const select = new StringSelectMenuBuilder()
    .setCustomId('clv2:select')
    .setPlaceholder('Selecione uma DM para limpar!');

  if (!paged.items.length) {
    select.setDisabled(true).addOptions(
      new StringSelectMenuOptionBuilder().setValue('__none__').setLabel('Nenhuma DM disponível'),
    );
  } else {
    select.addOptions(
      paged.items.map((dm) =>
        new StringSelectMenuOptionBuilder()
          .setValue(dm.id)
          .setLabel(dm.label)
          .setDescription(dm.description),
      ),
    );
  }

  box.addActionRowComponents(new ActionRowBuilder().addComponents(select));

  const buttons = [];
  if (paged.totalPages > 1) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`clv2:page:${paged.page - 1}`)
        .setLabel('Anterior')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!paged.hasPrev),
      new ButtonBuilder()
        .setCustomId(`clv2:page:${paged.page + 1}`)
        .setLabel('Próximo')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!paged.hasNext),
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId('clv2:search')
      .setLabel('Buscar DM')
      .setStyle(ButtonStyle.Primary),
  );
  box.addActionRowComponents(new ActionRowBuilder().addComponents(...buttons));

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

function buildConfirmPayload(guildCtxId, dmInfo) {
  const gCfg = settingsService.getGuild(guildCtxId);
  const box = new ContainerBuilder()
    .setAccentColor(ui.toColor(gCfg.color, 0xfdfdfd))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          '### Confirmar Limpeza de DM',
          `**Conversa:** \`${dmInfo.label}\``,
          `**Identificador:** \`${dmInfo.id}\``,
          '**Escopo:** apenas suas mensagens enviadas nesta conversa.',
        ].join('\n'),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`clv2:confirm:${dmInfo.id}`).setLabel('Confirmar').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('clv2:cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
      ),
    );
  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

async function showCleanerList(interaction, { update = false } = {}) {
  const userId = interaction.user.id;
  const guildCtxId = interaction.guildId || 'global';
  const query = searchQueries.get(userId) || '';
  const payload = await buildDMListPayload(userId, guildCtxId, 0, { query });

  if (update) {
    
    
    return ui.respond(interaction, payload.components, { update: true, ephemeral: true });
  }
  return ui.send(interaction, payload);
}

async function handleCleanerInteraction(interaction, { ensureAuth, startRun } = {}) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('clv2:')) return false;

  if (typeof ensureAuth === 'function') {
    const ok = await ensureAuth(interaction, 'cleardms');
    if (!ok) return true;
  }

  const userId = interaction.user.id;
  const guildCtxId = interaction.guildId || 'global';
  const parts = customId.split(':');
  const action = parts[1];

  if (interaction.isStringSelectMenu() && action === 'select') {
    const channelId = interaction.values[0];
    if (channelId === '__none__') {
      await ui.deferUpdateOrEphemeral(interaction);
      return true;
    }
    const session = sessions.get(userId);
    const { all } = await listAvailableDMs(session);
    const info = all.find((d) => d.id === channelId) || { id: channelId, label: channelId };
    const payload = buildConfirmPayload(guildCtxId, info);
    await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
    return true;
  }

  if (interaction.isButton()) {
    if (action === 'page') {
      const page = Number(parts[2]) || 0;
      const query = searchQueries.get(userId) || '';
      const payload = await buildDMListPayload(userId, guildCtxId, page, { query });
      await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
      return true;
    }
    if (action === 'search') {
      const modal = new ModalBuilder()
        .setCustomId('clv2:search-modal')
        .setTitle('Buscar DM')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('query')
              .setLabel('Nome, username ou ID (vazio = todas)')
              .setStyle(TextInputStyle.Short)
              .setRequired(false)
              .setMaxLength(80),
          ),
        );
      await interaction.showModal(modal);
      return true;
    }
    if (action === 'cancel') {
      await showCleanerList(interaction, { update: true });
      return true;
    }
    if (action === 'confirm') {
      const channelId = parts[2];
      const session = sessions.get(userId);
      if (typeof startRun === 'function') {
        await startRun(interaction, session, 'clearDms', { channelId });
      }
      return true;
    }
  }

  if (interaction.isModalSubmit() && action === 'search-modal') {
    const query = interaction.fields.getTextInputValue('query').trim();
    if (query) {
      searchQueries.set(userId, query);
    } else {
      searchQueries.delete(userId);
    }
    const payload = await buildDMListPayload(userId, guildCtxId, 0, { query });
    await ui.respond(interaction, payload.components, { update: true, ephemeral: true });
    return true;
  }

  return false;
}

module.exports = {
  buildDMListPayload,
  buildConfirmPayload,
  showCleanerList,
  handleCleanerInteraction,
};
