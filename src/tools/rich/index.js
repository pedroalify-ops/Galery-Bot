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
const settings = require('../../settings');
const sessions = require('../../sessions');
const rpc = require('../../commands/rpc');
const ui = require('../../ui');
const settingsService = require('../../settings/service');
const { isValidHttpUrl } = require('../../panel/editor/validator');

const TYPE_OPTIONS = [
  { value: 'PLAYING', label: 'Jogando', description: 'Exibe "Jogando ..."' },
  { value: 'STREAMING', label: 'Transmitindo', description: 'Exibe "Transmitindo ..."' },
  { value: 'LISTENING', label: 'Ouvindo', description: 'Exibe "Ouvindo ..."' },
  { value: 'WATCHING', label: 'Assistindo', description: 'Exibe "Assistindo ..."' },
  { value: 'COMPETING', label: 'Competindo', description: 'Exibe "Competindo em ..."' },
];

const TYPE_LABELS = Object.fromEntries(TYPE_OPTIONS.map((opt) => [opt.value, opt.label]));

function codeVal(value, fallback = 'não definido') {
  const s = String(value ?? '').trim();
  if (!s) return `\`${fallback}\``;
  return `\`${s.replace(/`/g, "'").slice(0, 120)}\``;
}

function isActuallyActive(session, userId) {
  const prefs = settings.resolve(userId);
  if (!prefs.rpcEnabled) return false;
  if (!session || !session.client || !session.client.user || session.closing) return false;
  const info = rpc.getRPCInfo(session, userId);
  
  
  return Boolean(info.connected && info.enabled && info.lastSentAt && !info.lastError);
}









 
function buildRichPresencePayload(userId, guildId = 'global', { note = null } = {}) {
  const session = sessions.get(userId);
  const prefs = settings.resolve(userId);
  const active = isActuallyActive(session, userId);
  const gCfg = settingsService.getGuild(guildId);
  const accent = ui.toColor(gCfg.color, 0xfdfdfd);

  const typeValue = String(prefs.rpcType || 'LISTENING').toUpperCase();
  const typeLabel = TYPE_LABELS[typeValue] || typeValue;
  const startLabel = prefs.rpcStartTimestamp
    ? String(prefs.rpcStartTimestamp)
    : 'agora';

  const lines = [
    '## Personalizar Rich Presence',
    '',
    `**Status:** ${codeVal(active ? 'Ativado' : 'Desativado')}`,
    `**Tipo:** ${codeVal(typeLabel)}`,
    `**Nome:** ${codeVal(prefs.rpcName)}`,
    `**Detalhes:** ${codeVal(prefs.rpcDetails)}`,
    `**Estado:** ${codeVal(prefs.rpcState)}`,
    `**ID da aplicação:** ${codeVal(prefs.rpcApplicationId)}`,
    `**Imagem grande:** ${codeVal(prefs.rpcImage)}`,
    `**Texto img grande:** ${codeVal(prefs.rpcLargeText)}`,
    `**Imagem pequena:** ${codeVal(prefs.rpcSmallImage)}`,
    `**Texto img pequena:** ${codeVal(prefs.rpcSmallText)}`,
    `**Início (opcional):** ${codeVal(startLabel, 'agora')}`,
    '',
    'Ajuste os campos e clique em **Aplicar** para refletir no Discord.',
  ];

  if (note) {
    lines.push('', `-# ${note}`);
  }

  const container = new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

  const typeSelect = new StringSelectMenuBuilder()
    .setCustomId('rpcv2:type')
    .setPlaceholder('Selecione o tipo de atividade')
    .addOptions(
      TYPE_OPTIONS.map((opt) =>
        new StringSelectMenuOptionBuilder()
          .setValue(opt.value)
          .setLabel(opt.label)
          .setDescription(opt.description)
          .setDefault(opt.value === typeValue),
      ),
    );

  const row1 = new ActionRowBuilder().addComponents(typeSelect);
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('rpcv2:apply').setLabel('Aplicar Configs').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('rpcv2:texts').setLabel('Editar textos').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('rpcv2:advanced').setLabel('Avançado').setStyle(ButtonStyle.Secondary),
  );
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('rpcv2:img-large').setLabel('Upload img grande').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('rpcv2:img-small').setLabel('Upload img pequena').setStyle(ButtonStyle.Secondary),
  );
  const row4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('rpcv2:toggle')
      .setLabel(active ? 'Desativar Rich' : 'Ativar Rich')
      .setStyle(active ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId('rpcv2:reset-confirm').setLabel('Resetar Configs').setStyle(ButtonStyle.Danger),
  );

  return {
    components: [container, row1, row2, row3, row4],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  };
}

function showRichPresence(interaction, { update = false, note = null } = {}) {
  const payload = buildRichPresencePayload(interaction.user.id, interaction.guildId || 'global', { note });
  
  
  if (update) return ui.respond(interaction, payload.components, { update: true, ephemeral: true });
  return ui.send(interaction, payload);
}

function inputRow(id, label, { style = TextInputStyle.Short, required = false, value = '', placeholder = '', maxLength = 128 } = {}) {
  const inp = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label.slice(0, 45))
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(maxLength);
  if (placeholder) inp.setPlaceholder(placeholder.slice(0, 100));
  if (value !== undefined && value !== null && String(value).length > 0) {
    inp.setValue(String(value).slice(0, maxLength));
  }
  return new ActionRowBuilder().addComponents(inp);
}

function buildTextsModal(userId) {
  const prefs = settings.resolve(userId);
  return new ModalBuilder()
    .setCustomId('rpcv2:modal:texts')
    .setTitle('Rich Presence · Editar textos')
    .addComponents(
      inputRow('rpc_name', 'Nome', { value: prefs.rpcName, placeholder: 'Galery Painel' }),
      inputRow('rpc_details', 'Detalhes', { value: prefs.rpcDetails, placeholder: 'Galery' }),
      inputRow('rpc_state', 'Estado', { value: prefs.rpcState, placeholder: 'Gerenciando...' }),
      inputRow('rpc_large_text', 'Texto imagem grande', { value: prefs.rpcLargeText, placeholder: 'Texto ao passar o mouse' }),
      inputRow('rpc_small_text', 'Texto imagem pequena', { value: prefs.rpcSmallText || '', placeholder: 'Opcional' }),
    );
}

function buildAdvancedModal(userId) {
  const prefs = settings.resolve(userId);
  return new ModalBuilder()
    .setCustomId('rpcv2:modal:advanced')
    .setTitle('Rich Presence · Avançado')
    .addComponents(
      inputRow('rpc_application_id', 'ID da aplicação (snowflake)', { value: prefs.rpcApplicationId || '', placeholder: '123456789012345678', maxLength: 25 }),
      inputRow('rpc_url', 'URL (necessário para Transmitindo)', { value: prefs.rpcUrl || '', placeholder: 'https://twitch.tv/...', maxLength: 300 }),
      inputRow('rpc_start_timestamp', 'Início (timestamp ms, vazio = agora)', { value: prefs.rpcStartTimestamp || '', placeholder: '1700000000000', maxLength: 20 }),
      inputRow('rpc_end_timestamp', 'Fim (timestamp ms, opcional)', { value: prefs.rpcEndTimestamp || '', placeholder: '1700003600000', maxLength: 20 }),
      inputRow('rpc_button1_url', 'URL botão 1 (opcional)', { value: prefs.rpcButton1Url || '', placeholder: 'https://featx.xyz', maxLength: 300 }),
    );
}

function buildImageModal(kind, currentValue) {
  const isLarge = kind === 'large';
  return new ModalBuilder()
    .setCustomId(`rpcv2:modal:img-${kind}`)
    .setTitle(isLarge ? 'Upload imagem grande' : 'Upload imagem pequena')
    .addComponents(
      inputRow('url', isLarge ? 'URL da imagem grande (http/https)' : 'URL da imagem pequena (http/https)', {
        value: currentValue || '',
        placeholder: 'https://exemplo.com/imagem.png (vazio para remover)',
        maxLength: 500,
      }),
    );
}

async function handleRichPresenceInteraction(interaction, { ensureAuth } = {}) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('rpcv2:')) return false;

  const userId = interaction.user.id;

  
  if (typeof ensureAuth === 'function') {
    const ok = await ensureAuth(interaction, 'richpresence');
    if (!ok) return true;
  }

  const parts = customId.split(':');
  const action = parts[1];

  if (interaction.isStringSelectMenu() && action === 'type') {
    const selected = interaction.values[0];
    settings.set(userId, 'rpc_type', selected);
    settings.set(userId, 'rpc_mode', 'custom');
    await showRichPresence(interaction, { update: true, note: `Tipo alterado para \`${TYPE_LABELS[selected] || selected}\`. Clique em Aplicar Configs.` });
    return true;
  }

  if (interaction.isModalSubmit() && action === 'modal') {
    const kind = parts[2];
    try {
      if (kind === 'texts') {
        settings.set(userId, 'rpc_mode', 'custom');
        settings.set(userId, 'rpc_name', interaction.fields.getTextInputValue('rpc_name').trim());
        settings.set(userId, 'rpc_details', interaction.fields.getTextInputValue('rpc_details').trim());
        settings.set(userId, 'rpc_state', interaction.fields.getTextInputValue('rpc_state').trim());
        settings.set(userId, 'rpc_large_text', interaction.fields.getTextInputValue('rpc_large_text').trim());
        settings.set(userId, 'rpc_small_text', interaction.fields.getTextInputValue('rpc_small_text').trim());
        await showRichPresence(interaction, { update: true, note: 'Textos salvos. Clique em Aplicar Configs para enviar ao Discord.' });
        return true;
      }

      if (kind === 'advanced') {
        settings.set(userId, 'rpc_mode', 'custom');
        settings.set(userId, 'rpc_application_id', interaction.fields.getTextInputValue('rpc_application_id').trim());
        settings.set(userId, 'rpc_url', interaction.fields.getTextInputValue('rpc_url').trim());
        settings.set(userId, 'rpc_start_timestamp', interaction.fields.getTextInputValue('rpc_start_timestamp').trim());
        settings.set(userId, 'rpc_end_timestamp', interaction.fields.getTextInputValue('rpc_end_timestamp').trim());
        settings.set(userId, 'rpc_button1_url', interaction.fields.getTextInputValue('rpc_button1_url').trim());
        await showRichPresence(interaction, { update: true, note: 'Configurações avançadas salvas. Clique em Aplicar Configs.' });
        return true;
      }

      if (kind === 'img-large' || kind === 'img-small') {
        const rawUrl = interaction.fields.getTextInputValue('url').trim();
        if (rawUrl && !isValidHttpUrl(rawUrl)) {
          await showRichPresence(interaction, { update: true, note: '⚠️ URL inválida. Informe um link http:// ou https://.' });
          return true;
        }
        settings.set(userId, 'rpc_mode', 'custom');
        settings.set(userId, kind === 'img-large' ? 'rpc_image' : 'rpc_small_image', rawUrl);
        await showRichPresence(interaction, {
          update: true,
          note: rawUrl ? 'Imagem atualizada. Clique em Aplicar Configs.' : 'Imagem removida.',
        });
        return true;
      }
    } catch (error) {
      await showRichPresence(interaction, { update: true, note: `⚠️ ${error.message}` });
      return true;
    }
  }

  if (interaction.isButton()) {
    if (action === 'texts') {
      await interaction.showModal(buildTextsModal(userId));
      return true;
    }
    if (action === 'advanced') {
      await interaction.showModal(buildAdvancedModal(userId));
      return true;
    }
    if (action === 'img-large') {
      const prefs = settings.resolve(userId);
      await interaction.showModal(buildImageModal('large', prefs.rpcImage));
      return true;
    }
    if (action === 'img-small') {
      const prefs = settings.resolve(userId);
      await interaction.showModal(buildImageModal('small', prefs.rpcSmallImage));
      return true;
    }
    if (action === 'apply') {
      const session = sessions.get(userId);
      if (!session || !session.client?.user) {
        await showRichPresence(interaction, {
          update: true,
          note: '⚠️ Configurações salvas, mas a conta está desconectada no momento.',
        });
        return true;
      }
      settings.set(userId, 'rpc_enabled', '1');
      settings.set(userId, 'rpc_mode', 'custom');
      const ok = rpc.startRPC(session);
      await showRichPresence(interaction, {
        update: true,
        note: ok ? 'Configurações aplicadas no Discord.' : '⚠️ Não foi possível aplicar a atividade no Discord.',
      });
      return true;
    }
    if (action === 'toggle') {
      const session = sessions.get(userId);
      const currentlyActive = isActuallyActive(session, userId);
      if (currentlyActive) {
        settings.set(userId, 'rpc_enabled', '0');
        if (session) rpc.disableRPC(session);
        await showRichPresence(interaction, {
          update: true,
          note: 'Rich Presence desativado. Nenhuma atividade será exibida no Discord.',
        });
      } else {
        if (!session || !session.client?.user) {
          await showRichPresence(interaction, {
            update: true,
            note: '⚠️ Conta desconectada. Reconecte para ativar o Rich Presence.',
          });
          return true;
        }
        settings.set(userId, 'rpc_enabled', '1');
        const ok = rpc.startRPC(session);
        await showRichPresence(interaction, {
          update: true,
          note: ok ? 'Rich Presence ativado.' : '⚠️ Falha ao ativar Rich Presence.',
        });
      }
      return true;
    }
    if (action === 'reset-confirm') {
      const confirm = new ContainerBuilder()
        .setAccentColor(0xed4245)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('### Resetar Rich Presence\nRestaurar apenas as configurações individuais do Rich Presence para o padrão?'),
        )
        .addActionRowComponents(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('rpcv2:reset-exec').setLabel('Confirmar Reset').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('rpcv2:back').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
          ),
        );
      await ui.respond(interaction, confirm, { update: true, ephemeral: true });
      return true;
    }
    if (action === 'reset-exec') {
      settings.resetRPC(userId);
      const session = sessions.get(userId);
      if (session) rpc.startRPC(session);
      await showRichPresence(interaction, { update: true, note: 'Configurações do Rich Presence restauradas para o padrão.' });
      return true;
    }
    if (action === 'back') {
      await showRichPresence(interaction, { update: true });
      return true;
    }
  }

  return false;
}

module.exports = {
  TYPE_OPTIONS,
  TYPE_LABELS,
  buildRichPresencePayload,
  showRichPresence,
  handleRichPresenceInteraction,
  isActuallyActive,
};
