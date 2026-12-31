'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const ui = require('../../ui');
const sessions = require('../../sessions');
const { isAdminForGuild } = require('../permissions');
const {
  getCategoryDef,
  getGuildSettings,
  updateGuildSettings,
  getCategoryState,
  updateCategoryState,
  resetCategoryState,
  toggleIds,
  recordAudit,
} = require('./service');
const {
  buildCentralView,
  buildCategoryView,
  buildChannelPrompt,
  buildRolePrompt,
} = require('./views');
const { isValidHttpUrl, normalizeHexColor } = require('../editor/validator');
const { buildEditorPayload, handleEditorInteraction } = require('../editor/interactions');
const storage = require('../editor/storage');
const { publishCategoryPanel } = require('../editor/publisher');
const { commandMenu } = require('../panel');

function getFixedRowsForCategory(categoryId) {
  if (categoryId === 'tools') {
    return [new ActionRowBuilder().addComponents(commandMenu())];
  }
  if (categoryId === 'orbs') {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('orbs:start')
          .setLabel('Iniciar Missões')
          .setStyle(ButtonStyle.Primary),
      ),
    ];
  }
  return [];
}



const activeConfigMessages = new Map();

function trackConfigMessage(interaction) {
  if (interaction?.message?.id) {
    activeConfigMessages.set(`${interaction.guildId || 'global'}:${interaction.user.id}`, {
      channelId: interaction.channelId,
      messageId: interaction.message.id,
      at: Date.now(),
    });
  }
}

async function refreshTrackedConfigMessage(interaction, categoryId) {
  const key = `${interaction.guildId || 'global'}:${interaction.user.id}`;
  const ref = activeConfigMessages.get(key);
  if (!ref) return;
  try {
    const channel = interaction.client.channels.cache.get(ref.channelId)
      || await interaction.client.channels.fetch(ref.channelId).catch(() => null);
    if (!channel || !channel.messages) return;
    const msg = await channel.messages.fetch(ref.messageId).catch(() => null);
    if (!msg) return;
    await msg.edit(buildCategoryView(interaction, categoryId));
  } catch {
    
  }
}

function editorContext(interaction) {
  return {
    getGlobalColor: (guildId) => getGuildSettings(guildId).color,
    getCategoryMeta: (guildId, categoryId) => {
      const def = getCategoryDef(categoryId);
      const state = getCategoryState(guildId, categoryId);
      if (!def) return null;
      return {
        label: def.label,
        panelChannelId: state.panelChannelId,
        fixedComponents: def.fixedComponents || 2,
        fixedNote: def.fixedNote,
      };
    },
    getFixedRows: (categoryId) => getFixedRowsForCategory(categoryId),
    returnToCategory: async (i, categoryId) => {
      await i.update(buildCategoryView(i, categoryId));
    },
    onSaved: async (guildId, categoryId, adminId) => {
      recordAudit({
        guildId,
        authorId: adminId,
        categoryId,
        action: 'panel_message_saved',
        newValue: 'updated',
      });
    },
    onPublished: async (guildId, categoryId, adminId, result) => {
      recordAudit({
        guildId,
        authorId: adminId,
        categoryId,
        action: result.action === 'updated' ? 'panel_updated' : 'panel_published',
        newValue: `${result.channel.id}:${result.message.id}`,
      });
    },
  };
}

function denyPayload() {
  return ui.payload(
    ui.container({
      color: 0xed4245,
      title: 'Sem permissão',
      description: 'Apenas administradores ou responsáveis configurados podem acessar a Central de Configurações.',
    }),
    { ephemeral: true },
  );
}

function buildIdentityModal(gCfg) {
  return new ModalBuilder()
    .setCustomId('cfg:modal:identity')
    .setTitle('Configurações Gerais · Identidade')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('prefix')
          .setLabel('Prefixo do bot')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(8)
          .setValue(gCfg.prefix || 'n!'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('language')
          .setLabel('Idioma (ex: pt-BR, en-US)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(10)
          .setValue(gCfg.language || 'pt-BR'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('color')
          .setLabel('Cor global HEX (ex: #610D8B)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(7)
          .setValue(gCfg.color || '#610D8B'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('thumbnail')
          .setLabel('URL da thumbnail (opcional)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(gCfg.thumbnailUrl || ''),
      ),
    );
}

function buildLinksModal(gCfg) {
  return new ModalBuilder()
    .setCustomId('cfg:modal:links')
    .setTitle('Configurações Gerais · Site e Suporte')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('websiteUrl')
          .setLabel('URL do Website oficial')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(gCfg.websiteUrl || ''),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('supportUrl')
          .setLabel('URL do Servidor de Suporte')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(gCfg.supportUrl || ''),
      ),
    );
}




 
async function handleAdminInteraction(interaction) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('cfg:') && !customId.startsWith('editor:')) return false;

  if (!isAdminForGuild(interaction)) {
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply(denyPayload());
    }
    return true;
  }

  if (customId.startsWith('editor:')) {
    return handleEditorInteraction(interaction, editorContext(interaction));
  }

  const guildId = interaction.guildId || 'global';
  const gCfg = getGuildSettings(guildId);
  const parts = customId.split(':');
  const action = parts[1];

  
  if (interaction.isStringSelectMenu() && action === 'category') {
    trackConfigMessage(interaction);
    const categoryId = interaction.values[0];
    await interaction.update(buildCategoryView(interaction, categoryId));
    return true;
  }

  
  if (interaction.isChannelSelectMenu() && action === 'set-channel') {
    const categoryId = parts[2];
    const kind = parts[3];
    const channelId = interaction.values[0];
    const prev = getCategoryState(guildId, categoryId);

    if (kind === 'panel') {
      updateCategoryState(guildId, categoryId, { panelChannelId: channelId }, interaction.user.id);
      recordAudit({ guildId, authorId: interaction.user.id, categoryId, action: 'panel_channel_changed', previousValue: prev.panelChannelId, newValue: channelId });
    } else {
      updateCategoryState(guildId, categoryId, { logChannelId: channelId }, interaction.user.id);
      recordAudit({ guildId, authorId: interaction.user.id, categoryId, action: 'log_channel_changed', previousValue: prev.logChannelId, newValue: channelId });
    }

    const label = kind === 'panel' ? 'Canal do painel' : 'Canal de logs';
    const feedback = new ContainerBuilder()
      .setAccentColor(ui.toColor(gCfg.color, 0x610d8b))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`Novo valor de **${label}**: <#${channelId}>`));

    await interaction.update({ components: [feedback], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    await refreshTrackedConfigMessage(interaction, categoryId);
    return true;
  }

  
  if (interaction.isRoleSelectMenu() && action === 'set-roles') {
    const categoryId = parts[2];
    const kind = parts[3]; 
    const selected = interaction.values;

    let label = 'Cargos permitidos no menu';
    let result;
    if (kind === 'admin') {
      label = 'Cargos administradores';
      result = toggleIds(gCfg.adminRoleIds, selected);
      updateGuildSettings(guildId, { admin_role_ids: result.ids }, interaction.user.id);
    } else if (kind === 'farm') {
      label = 'Cargos extras do Farm Call';
      const state = getCategoryState(guildId, categoryId);
      result = toggleIds(state.extra.farmRoleIds, selected);
      updateCategoryState(guildId, categoryId, { extra: { ...state.extra, farmRoleIds: result.ids } }, interaction.user.id);
    } else {
      const state = getCategoryState(guildId, categoryId);
      result = toggleIds(state.allowedRoleIds, selected);
      updateCategoryState(guildId, categoryId, { allowedRoleIds: result.ids }, interaction.user.id);
    }

    recordAudit({
      guildId,
      authorId: interaction.user.id,
      categoryId,
      action: `${kind}_roles_updated`,
      previousValue: result.removed.join(','),
      newValue: result.added.join(','),
    });

    const addedText = result.added.length ? result.added.map((id) => `<@&${id}>`).join(', ') : 'nenhum';
    const removedText = result.removed.length ? result.removed.map((id) => `<@&${id}>`).join(', ') : 'nenhum';

    const feedback = new ContainerBuilder()
      .setAccentColor(ui.toColor(gCfg.color, 0x610d8b))
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `Lista de **${label}** atualizada.\n**Adicionados:** ${addedText}\n**Removidos:** ${removedText}`,
        ),
      );

    await interaction.update({ components: [feedback], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    await refreshTrackedConfigMessage(interaction, categoryId);
    return true;
  }

  
  if (interaction.isModalSubmit() && action === 'modal') {
    const kind = parts[2];
    if (kind === 'identity') {
      const prefix = interaction.fields.getTextInputValue('prefix').trim() || 'n!';
      const language = interaction.fields.getTextInputValue('language').trim() || 'pt-BR';
      const rawColor = interaction.fields.getTextInputValue('color').trim();
      const thumbnail = interaction.fields.getTextInputValue('thumbnail').trim() || null;

      const color = normalizeHexColor(rawColor);
      if (!color) {
        await interaction.reply(ui.payload(ui.container({ color: 0xed4245, title: 'Cor inválida', description: 'Informe uma cor HEX válida como `#610D8B`.' }), { ephemeral: true }));
        return true;
      }
      if (thumbnail && !isValidHttpUrl(thumbnail)) {
        await interaction.reply(ui.payload(ui.container({ color: 0xed4245, title: 'URL inválida', description: 'A URL da thumbnail precisa começar com `http://` ou `https://`.' }), { ephemeral: true }));
        return true;
      }

      updateGuildSettings(guildId, { prefix, language, color, thumbnail_url: thumbnail }, interaction.user.id);
      await interaction.update(buildCategoryView(interaction, 'general', { notice: 'Identidade visual salva com sucesso.' }));
      return true;
    }

    if (kind === 'links') {
      const websiteUrl = interaction.fields.getTextInputValue('websiteUrl').trim() || null;
      const supportUrl = interaction.fields.getTextInputValue('supportUrl').trim() || null;
      if (websiteUrl && !isValidHttpUrl(websiteUrl)) {
        await interaction.reply(ui.payload(ui.container({ color: 0xed4245, title: 'URL inválida', description: 'Website inválido. Use `http://` ou `https://`.' }), { ephemeral: true }));
        return true;
      }
      if (supportUrl && !isValidHttpUrl(supportUrl)) {
        await interaction.reply(ui.payload(ui.container({ color: 0xed4245, title: 'URL inválida', description: 'Servidor de suporte inválido. Use `http://` ou `https://`.' }), { ephemeral: true }));
        return true;
      }

      updateGuildSettings(guildId, { website_url: websiteUrl, support_url: supportUrl }, interaction.user.id);
      await interaction.update(buildCategoryView(interaction, 'general', { notice: 'Links oficiais atualizados.' }));
      return true;
    }
  }

  
  if (interaction.isButton()) {
    if (action === 'home') {
      trackConfigMessage(interaction);
      await interaction.update(buildCentralView(interaction));
      return true;
    }

    if (action === 'dismiss-prompt') {
      await interaction.update({
        components: [new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(new TextDisplayBuilder().setContent('Operação cancelada.'))],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      });
      return true;
    }

    if (action === 'cat' && parts[2] === 'refresh') {
      await interaction.update(buildCategoryView(interaction, parts[3], { notice: 'Dados atualizados.' }));
      return true;
    }

    if (action === 'gen') {
      trackConfigMessage(interaction);
      const sub = parts[2];
      if (sub === 'identity') {
        await interaction.showModal(buildIdentityModal(gCfg));
        return true;
      }
      if (sub === 'links') {
        await interaction.showModal(buildLinksModal(gCfg));
        return true;
      }
      if (sub === 'admins') {
        await interaction.reply(buildRolePrompt('general', 'admin', 'Cargos administradores', gCfg.color));
        return true;
      }
    }

    if (action === 'accounts' && parts[2] === 'disconnect-all') {
      let count = 0;
      for (const s of sessions.list()) {
        await sessions.logout(s.panelUserId).catch(() => {});
        count++;
      }
      recordAudit({ guildId, authorId: interaction.user.id, categoryId: 'accounts', action: 'disconnect_all_sessions', newValue: String(count) });
      await interaction.update(buildCategoryView(interaction, 'accounts', { notice: `${count} sessão(ões) encerrada(s).` }));
      return true;
    }

    const categoryId = parts[2];
    if (action === 'pick-panel') {
      trackConfigMessage(interaction);
      await interaction.reply(buildChannelPrompt(categoryId, 'panel', 'Canal do painel', gCfg.color));
      return true;
    }
    if (action === 'pick-log') {
      trackConfigMessage(interaction);
      await interaction.reply(buildChannelPrompt(categoryId, 'log', 'Canal de logs', gCfg.color));
      return true;
    }
    if (action === 'clear-channel') {
      const kind = parts[3];
      updateCategoryState(guildId, categoryId, kind === 'panel' ? { panelChannelId: null } : { logChannelId: null }, interaction.user.id);
      await interaction.update({
        components: [new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0x610d8b)).addTextDisplayComponents(new TextDisplayBuilder().setContent('Canal removido.'))],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      });
      await refreshTrackedConfigMessage(interaction, categoryId);
      return true;
    }
    if (action === 'pick-roles') {
      trackConfigMessage(interaction);
      await interaction.reply(buildRolePrompt(categoryId, 'allowed', 'Cargos permitidos no menu', gCfg.color));
      return true;
    }
    if (action === 'pick-farmroles') {
      trackConfigMessage(interaction);
      await interaction.reply(buildRolePrompt(categoryId, 'farm', 'Cargos extras do Farm Call', gCfg.color));
      return true;
    }
    if (action === 'toggle-farmonly') {
      const state = getCategoryState(guildId, categoryId);
      const nextValue = !state.extra.farmOnlyThisGuild;
      updateCategoryState(guildId, categoryId, { extra: { ...state.extra, farmOnlyThisGuild: nextValue } }, interaction.user.id);
      recordAudit({ guildId, authorId: interaction.user.id, categoryId, action: 'farm_only_this_guild_toggled', previousValue: String(!nextValue), newValue: String(nextValue) });
      await interaction.update(buildCategoryView(interaction, categoryId, {
        notice: nextValue ? 'Farm restrito ao servidor atual.' : 'Farm liberado para seleção de servidores.',
      }));
      return true;
    }
    if (action === 'editor') {
      const def = getCategoryDef(categoryId);
      const state = getCategoryState(guildId, categoryId);
      
      storage.refreshDraft(guildId, interaction.user.id, categoryId);
      await interaction.update(buildEditorPayload({
        guildId,
        adminId: interaction.user.id,
        categoryId,
        categoryLabel: def ? def.label : categoryId,
        fallbackColor: gCfg.color,
        fixedNote: def?.fixedNote,
        fixedComponents: def?.fixedComponents || 2,
        canSend: Boolean(state.panelChannelId),
      }));
      return true;
    }
    if (action === 'send') {
      const def = getCategoryDef(categoryId);
      const state = getCategoryState(guildId, categoryId);
      try {
        const result = await publishCategoryPanel({
          client: interaction.client,
          guildId,
          categoryId,
          channelId: state.panelChannelId,
          fallbackColor: gCfg.color,
          fixedRows: getFixedRowsForCategory(categoryId),
          fixedComponents: def?.fixedComponents || 2,
        });
        recordAudit({
          guildId,
          authorId: interaction.user.id,
          categoryId,
          action: result.action === 'updated' ? 'panel_updated' : 'panel_published',
          newValue: `${result.channel.id}:${result.message.id}`,
        });
        await interaction.update(buildCategoryView(interaction, categoryId, {
          notice: result.action === 'updated'
            ? `Painel atualizado em <#${result.channel.id}>.`
            : `Painel enviado em <#${result.channel.id}>.`,
        }));
      } catch (error) {
        await interaction.update(buildCategoryView(interaction, categoryId, {
          notice: `⚠️ Falha ao enviar painel: ${error.message}`,
        }));
      }
      return true;
    }
    if (action === 'reset-confirm') {
      const def = getCategoryDef(categoryId);
      const box = new ContainerBuilder()
        .setAccentColor(0xed4245)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`### Resetar · ${def ? def.label : categoryId}\nTem certeza que deseja restaurar apenas as configurações desta categoria para o padrão?`),
        )
        .addActionRowComponents(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`cfg:reset-exec:${categoryId}`).setLabel('Confirmar Reset').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`cfg:cat:refresh:${categoryId}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
          ),
        );
      await interaction.update({ components: [box], flags: MessageFlags.IsComponentsV2 });
      return true;
    }
    if (action === 'reset-exec') {
      resetCategoryState(guildId, categoryId, interaction.user.id);
      await interaction.update(buildCategoryView(interaction, categoryId, { notice: 'Configurações da categoria restauradas para o padrão.' }));
      return true;
    }
  }

  return false;
}

module.exports = {
  handleAdminInteraction,
  buildCentralView,
  buildCategoryView,
  getFixedRowsForCategory,
};
