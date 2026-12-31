'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  RoleSelectMenuBuilder,
  SectionBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const ui = require('../../ui');
const database = require('../../database');
const sessions = require('../../sessions');
const { isValidHttpUrl } = require('../editor/validator');
const { CATEGORIES, getCategoryDef, getGuildSettings, getCategoryState } = require('./service');
const config = require('../../config');

function t(content) {
  return new TextDisplayBuilder().setContent(String(content));
}

function formatRoles(roleIds) {
  if (!roleIds || !roleIds.length) return '`Qualquer membro`';
  return roleIds.map((id) => `<@&${id}>`).join(', ');
}

function formatChannel(channelId) {
  return channelId ? `<#${channelId}>` : '`Não definido`';
}

function resolveThumb(gCfg, client) {
  if (gCfg.thumbnailUrl && isValidHttpUrl(gCfg.thumbnailUrl)) return gCfg.thumbnailUrl;
  const avatar = client?.user?.displayAvatarURL?.({ extension: 'png', size: 256 });
  return avatar || null;
}

function statusIndicator(client) {
  if (client && typeof client.isReady === 'function' && client.isReady()) {
    return 'Online 🟢';
  }
  return 'Iniciando 🟡';
}





 

function serverTitle(interaction) {
  const name = String((interaction.guild && interaction.guild.name) || '').trim();
  return name ? name.replace(/([*_~`|\\])/g, '\\$1').slice(0, 80) : 'FEATX';
}

function buildCentralView(interaction) {
  const guildId = interaction.guildId || 'global';
  const gCfg = getGuildSettings(guildId);
  const thumb = resolveThumb(gCfg, interaction.client);
  const ping = Number.isFinite(interaction.client?.ws?.ping) && interaction.client.ws.ping >= 0
    ? `${Math.round(interaction.client.ws.ping)}ms`
    : 'Aferindo...';

  const box = new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0x610d8b));

  const headerLines = [
    `## ${serverTitle(interaction)} | Configurações`,
    'Gerencie todos os sistemas do Featx por aqui.',
    `**Administrador(a):** <@${interaction.user.id}>`,
  ].join('\n');

  if (thumb) {
    box.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t(headerLines))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)),
    );
  } else {
    box.addTextDisplayComponents(t(headerLines));
  }

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  box.addTextDisplayComponents(
    t([
      '### Informações do bot',
      `**Prefixo:** \`${gCfg.prefix}\``,
      `**Idioma:** \`${gCfg.language}\``,
      `**Cor:** \`${gCfg.color}\``,
      `**Latência:** \`${ping}\``,
      `**Status:** ${statusIndicator(interaction.client)}`,
    ].join('\n')),
  );

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  if (isValidHttpUrl(gCfg.websiteUrl)) {
    box.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t('**Website**\nConheça o site oficial com mais informações sobre o Featx.'))
        .setButtonAccessory(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel('Abrir Site')
            .setURL(gCfg.websiteUrl),
        ),
    );
  }

  if (isValidHttpUrl(gCfg.supportUrl)) {
    box.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t('**Servidor Suporte**\nEntre no servidor oficial para avisos, suporte e novidades.'))
        .setButtonAccessory(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel('Abrir Servidor')
            .setURL(gCfg.supportUrl),
        ),
    );
  }

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  const menu = new StringSelectMenuBuilder()
    .setCustomId('cfg:category')
    .setPlaceholder('Selecione um sistema')
    .addOptions(
      CATEGORIES.map((cat) =>
        new StringSelectMenuOptionBuilder()
          .setValue(cat.id)
          .setLabel(cat.label)
          .setDescription(cat.description.slice(0, 100)),
      ),
    );

  box.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
  box.addTextDisplayComponents(t('-# Área atual: Configurações'));

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2,
  };
}



 
function buildCategoryView(interaction, categoryId, { notice = null } = {}) {
  const guildId = interaction.guildId || 'global';
  const gCfg = getGuildSettings(guildId);
  const def = getCategoryDef(categoryId);
  if (!def) return buildCentralView(interaction);

  const thumb = resolveThumb(gCfg, interaction.client);
  const box = new ContainerBuilder().setAccentColor(ui.toColor(gCfg.color, 0x610d8b));

  const header = `## Ferramentas · ${def.label}\n${def.description}`;
  if (thumb) {
    box.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t(header))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)),
    );
  } else {
    box.addTextDisplayComponents(t(header));
  }

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  if (categoryId === 'general') {
    box.addTextDisplayComponents(
      t([
        `> **Prefixo:** \`${gCfg.prefix}\``,
        `> **Idioma:** \`${gCfg.language}\``,
        `> **Cor global:** \`${gCfg.color}\``,
        `> **Thumbnail:** ${gCfg.thumbnailUrl ? '`Definida`' : '`Avatar do bot`'}`,
        `> **Website:** ${gCfg.websiteUrl ? `\`${gCfg.websiteUrl}\`` : '`Não definido`'}`,
        `> **Servidor Suporte:** ${gCfg.supportUrl ? `\`${gCfg.supportUrl}\`` : '`Não definido`'}`,
        `> **Cargos Admin (${gCfg.adminRoleIds.length}):** ${formatRoles(gCfg.adminRoleIds)}`,
      ].join('\n')),
    );

    if (notice) {
      box.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
      box.addTextDisplayComponents(t(notice));
    }

    box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
    box.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cfg:home').setLabel('Voltar').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('cfg:gen:identity').setLabel('Editar Identidade').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cfg:gen:links').setLabel('Site & Suporte').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cfg:gen:admins').setLabel('Cargos Admin').setStyle(ButtonStyle.Secondary),
      ),
    );
    box.addTextDisplayComponents(t('-# Área atual: Configurações · Configurações Gerais'));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  if (categoryId === 'accounts') {
    const accounts = database.listAccounts();
    const activeSessions = sessions.list();
    box.addTextDisplayComponents(
      t([
        `> **Contas salvas:** \`${accounts.length}\``,
        `> **Sessões conectadas agora:** \`${activeSessions.length}\``,
      ].join('\n')),
    );
    const preview = accounts.slice(0, 8).map((acc) => {
      const online = Boolean(sessions.get(acc.panel_user_id));
      const label = acc.tag || acc.username || acc.user_id;
      return `• \`${label}\` (${acc.user_id}) — <@${acc.panel_user_id}> · ${online ? 'Conectada' : 'Offline'}`;
    });
    if (preview.length) {
      box.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
      box.addTextDisplayComponents(t(preview.join('\n')));
    } else {
      box.addTextDisplayComponents(t('Nenhuma conta vinculada no banco ainda.'));
    }

    if (notice) {
      box.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
      box.addTextDisplayComponents(t(notice));
    }

    box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
    box.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cfg:home').setLabel('Voltar').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('cfg:cat:refresh:accounts').setLabel('Atualizar').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cfg:accounts:disconnect-all').setLabel('Desconectar sessões').setStyle(ButtonStyle.Danger).setDisabled(activeSessions.length === 0),
      ),
    );
    box.addTextDisplayComponents(t('-# Área atual: Configurações · Gerenciamento de Contas'));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  const state = getCategoryState(guildId, categoryId);
  const lines = [];
  if (def.hasPanelChannel) lines.push(`> **Canal do painel:** ${formatChannel(state.panelChannelId)}`);
  if (def.hasLogChannel) lines.push(`> **Canal de logs:** ${formatChannel(state.logChannelId)}`);
  if (def.hasAllowedRoles) lines.push(`> **Cargos permitidos (${state.allowedRoleIds.length}):** ${formatRoles(state.allowedRoleIds)}`);
  if (def.hasFarmOptions) {
    lines.push(`> **Farm só neste servidor:** ${state.extra.farmOnlyThisGuild ? 'Ativado 🟢' : 'Desativado 🔴'}`);
    lines.push(`> **Cargos Farm Call (${state.extra.farmRoleIds.length}):** ${formatRoles(state.extra.farmRoleIds)}`);
  }
  if (def.hasEditor) lines.push(`> **Mensagem Painel:** \`${state.blockCount} bloco(s)\``);

  if (categoryId === 'logs') {
    const recent = database.listAuditLogs(guildId, 5);
    lines.push(`> **Fuso horário:** \`${config.logs.timezone}\``);
    lines.push(`> **Registros recentes:** \`${recent.length}\``);
  }

  box.addTextDisplayComponents(t(lines.join('\n') || 'Nenhuma configuração definida.'));

  if (def.hasPanelChannel && !state.panelChannelId) {
    box.addTextDisplayComponents(t('**Defina o canal do painel antes de enviar.**'));
  }

  if (def.hasAllowedRoles) {
    box.addTextDisplayComponents(t('-# Sem cargos permitidos, qualquer membro pode usar o painel.'));
  }

  if (notice) {
    box.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
    box.addTextDisplayComponents(t(notice));
  }

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('cfg:home').setLabel('Voltar').setStyle(ButtonStyle.Primary),
  );
  if (def.hasPanelChannel) {
    row1.addComponents(
      new ButtonBuilder().setCustomId(`cfg:pick-panel:${categoryId}`).setLabel('Canal do Painel').setStyle(ButtonStyle.Secondary),
    );
  }
  if (def.hasLogChannel) {
    row1.addComponents(
      new ButtonBuilder().setCustomId(`cfg:pick-log:${categoryId}`).setLabel('Canal de Logs').setStyle(ButtonStyle.Secondary),
    );
  }
  if (def.hasAllowedRoles) {
    row1.addComponents(
      new ButtonBuilder().setCustomId(`cfg:pick-roles:${categoryId}`).setLabel('Cargos Permitidos').setStyle(ButtonStyle.Secondary),
    );
  }
  box.addActionRowComponents(row1);

  if (def.hasFarmOptions) {
    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`cfg:pick-farmroles:${categoryId}`).setLabel('Cargos Farm Call').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`cfg:toggle-farmonly:${categoryId}`)
        .setLabel('Só neste Servidor')
        .setStyle(state.extra.farmOnlyThisGuild ? ButtonStyle.Success : ButtonStyle.Secondary),
    );
    if (def.hasEditor) {
      row2.addComponents(
        new ButtonBuilder().setCustomId(`cfg:editor:${categoryId}`).setLabel('Mensagem Painel').setStyle(ButtonStyle.Secondary),
      );
    }
    box.addActionRowComponents(row2);
  }

  const row3 = new ActionRowBuilder();
  if (def.hasEditor && !def.hasFarmOptions) {
    row3.addComponents(
      new ButtonBuilder().setCustomId(`cfg:editor:${categoryId}`).setLabel('Mensagem Painel').setStyle(ButtonStyle.Secondary),
    );
  }
  if (def.hasEditor) {
    row3.addComponents(
      new ButtonBuilder()
        .setCustomId(`cfg:send:${categoryId}`)
        .setLabel('Enviar Painel')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!state.panelChannelId),
    );
  }
  row3.addComponents(
    new ButtonBuilder().setCustomId(`cfg:reset-confirm:${categoryId}`).setLabel('Resetar').setStyle(ButtonStyle.Danger),
  );
  box.addActionRowComponents(row3);

  box.addTextDisplayComponents(t(`-# Área atual: Configurações · ${def.label}`));

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2,
  };
}

function buildChannelPrompt(categoryId, kind, label, color) {
  const box = new ContainerBuilder()
    .setAccentColor(ui.toColor(color, 0x610d8b))
    .addTextDisplayComponents(
      t(`Selecione abaixo o canal de texto ou de anúncios para **${label}**.`),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId(`cfg:set-channel:${categoryId}:${kind}`)
          .setPlaceholder('Selecione um canal')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`cfg:clear-channel:${categoryId}:${kind}`).setLabel('Remover').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('cfg:dismiss-prompt').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
      ),
    );

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

function buildRolePrompt(categoryId, kind, label, color) {
  const box = new ContainerBuilder()
    .setAccentColor(ui.toColor(color, 0x610d8b))
    .addTextDisplayComponents(
      t(`Selecione abaixo os itens de **${label}**.\n-# Itens que já estão na lista serão removidos; os outros serão adicionados.`),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(`cfg:set-roles:${categoryId}:${kind}`)
          .setPlaceholder('Selecione os cargos')
          .setMinValues(1)
          .setMaxValues(10),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cfg:dismiss-prompt').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
      ),
    );

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

module.exports = {
  buildCentralView,
  buildCategoryView,
  buildChannelPrompt,
  buildRolePrompt,
};
