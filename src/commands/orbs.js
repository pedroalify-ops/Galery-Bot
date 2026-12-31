'use strict';



const fs = require('fs');
const path = require('path');
const {
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');
const database = require('../database');
const settings = require('../settings');
const sessions = require('../sessions');
const quests = require('./quests');
const ui = require('../ui');

const COLOR = 0xffffff;

function t(content) {
  return new TextDisplayBuilder().setContent(String(content));
}

const BANNER_NAMES = [
  'orbs-banner.png',
  'orbs-banner.jpg',
  'orbs-banner.jpeg',
  'orbs-banner.gif',
  'orbs-banner.webp',
];





function botName(client) {
  return (client && client.user && client.user.username) || 'Featx';
}

function findLocalBanner() {
  const folder = path.join(__dirname, '..', '..', 'assets');
  for (const name of BANNER_NAMES) {
    const file = path.join(folder, name);
    if (fs.existsSync(file)) return { file, name };
  }
  return null;
}

 
function bannerPath(value) {
  const root = path.join(__dirname, '..', '..');
  const candidates = path.isAbsolute(value)
    ? [value]
    : [path.resolve(root, value), path.resolve(process.cwd(), value)];

  for (const file of candidates) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return { file, name: path.basename(file) };
    }
  }

  return null;
}

 
function bannerSource() {
  const configured = config.orbs.banner;

  if (configured) {
    if (/^https?:\/\//i.test(configured)) {
      return { url: configured, files: [] };
    }

    const local = bannerPath(configured);
    if (local) {
      return {
        url: `attachment://${local.name}`,
        files: [new AttachmentBuilder(local.file, { name: local.name })],
      };
    }
  }

  const local = findLocalBanner();
  if (local) {
    return {
      url: `attachment://${local.name}`,
      files: [new AttachmentBuilder(local.file, { name: local.name })],
    };
  }

  return { url: null, files: [] };
}





 
function timeLabel(timestamp = Date.now()) {
  const zone = config.logs.timezone;
  const now = new Date();
  const date = new Date(timestamp);

  const day = new Intl.DateTimeFormat('pt-BR', {
    timeZone: zone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
  });

  const today = day.format(now) === day.format(date);
  return `${today ? 'Hoje' : day.format(date)} às ${time.format(date)}`;
}

 
function accountOf(panelUserId) {
  const session = sessions.get(panelUserId);
  if (session) {
    return {
      id: session.userId,
      name: session.tag || session.username || session.userId,
      avatar: session.avatar || null,
    };
  }

  try {
    const account = database.getActiveAccount(panelUserId)
      || database.getLastAccount(panelUserId);
    if (!account) return null;

    return {
      id: account.user_id,
      name: account.tag || account.global_name || account.username || account.user_id,
      avatar: account.avatar || null,
    };
  } catch (error) {
    return null;
  }
}

function stateOf(panelUserId) {
  const prefs = settings.resolve(panelUserId);
  return {
    active: prefs.orbsActive,
    vip: prefs.orbsVip,
    completed: prefs.orbsCompleted,
    claimed: prefs.orbsClaimed,
    pending: prefs.orbsPending,
    lastEvent: prefs.orbsLastEvent,
    activatedAt: prefs.orbsActivatedAt,
    lastRunAt: prefs.orbsLastRunAt,
  };
}





 
function setActive(panelUserId, active) {
  settings.set(panelUserId, 'orbs_active', active ? '1' : '0');

  if (active) {
    settings.set(panelUserId, 'orbs_activated_at', String(Date.now()));
    settings.set(panelUserId, 'orbs_last_event', 'Sistema ativado • aguardando novas missões');
  } else {
    settings.set(panelUserId, 'orbs_last_event', 'Sistema desativado pelo painel');
    try {
      quests.stop(panelUserId);
    } catch (error) {
      
    }
  }

  return stateOf(panelUserId);
}





function backToOrbsButton(label = 'Voltar ao painel') {
  return new ButtonBuilder()
    .setCustomId('orbs:status')
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary);
}

function authButton() {
  return new ButtonBuilder()
    .setCustomId('orbs:auth')
    .setLabel('Conectar conta')
    .setStyle(ButtonStyle.Primary);
}





 
function buildIntroPanel() {
  const banner = bannerSource();

  const box = ui.container({
    color: COLOR,
    title: 'Painel de Missões (ORBS)',
    description: '<a:f_nerdcdl:1569532148346781786>.',
    banner: banner.url,
    rows: [
      ui.row(
        new ButtonBuilder()
          .setCustomId('orbs:start')
          .setLabel('Iniciar Missões')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  });

  return { box, files: banner.files };
}

 
function buildStatusPanel(panelUserId, { user = null } = {}) {
  const state = stateOf(panelUserId);
  const engine = quests.status(panelUserId);
  const account = accountOf(panelUserId);

  const taskNames = { PLAY_ON_DESKTOP: 'Jogar no computador', PLAY_ON_DESKTOP_V2: 'Jogar no computador', PLAY_ON_XBOX: 'Jogar no Xbox', PLAY_ON_PLAYSTATION: 'Jogar no PlayStation', STREAM_ON_DESKTOP: 'Transmitir no computador', PLAY_ACTIVITY: 'Jogar atividade', WATCH_VIDEO: 'Assistir vídeo', WATCH_VIDEO_ON_MOBILE: 'Assistir vídeo no celular', ACHIEVEMENT_IN_GAME: 'Conquista no jogo', ACHIEVEMENT_IN_ACTIVITY: 'Conquista na atividade' };
  const friendly = value => String(value || '').replace(/CAPTCHA_SOLVER_NOT_IMPLEMENTED/gi, 'Verificação CAPTCHA necessária no Discord').replace(/(PLAY_ON_DESKTOP_V2|PLAY_ON_DESKTOP|PLAY_ON_XBOX|PLAY_ON_PLAYSTATION|STREAM_ON_DESKTOP|PLAY_ACTIVITY|WATCH_VIDEO_ON_MOBILE|WATCH_VIDEO|ACHIEVEMENT_IN_GAME|ACHIEVEMENT_IN_ACTIVITY)/g, type => taskNames[type]);
  const captcha = /captcha/i.test(engine.lastError || '');
  const system = !state.active ? 'Desativado' : !engine.running ? 'Sessão inativa' : engine.current ? 'Em execução' : captcha ? 'Verificação necessária' : engine.busy ? 'Verificando missões' : engine.lastError ? 'Falha na execução' : 'Aguardando novas missões';
  const current = engine.current;
  const rawPercent = Number(current?.percent);
  const percent = Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, Math.round(rawPercent))) : null;
  const filled = percent === null ? 0 : Math.round(percent / 10);
  const mission = current
    ? `**${String(current.name || 'Missão').replace(/[`*_[\]~]/g, '').slice(0, 180)}**${percent === null ? '' : ` · ${percent}%\n${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`}`
    : 'Nenhuma missão em andamento';

  const footer = engine.lastScanAt ? `Última atualização: ${timeLabel(engine.lastScanAt)}`
    : state.lastRunAt ? `Última atividade: ${timeLabel(state.lastRunAt)}` : 'Aguardando primeira consulta';

  const thumbnail = account && account.avatar
    ? account.avatar
    : (user && typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : null);

  const statusColor = COLOR;
  const accountValue = account
    ? `\`${String(account.name).replace(/`/g, "'")} (${account.id})\``
    : 'Nenhuma conta vinculada';

  const box = new ContainerBuilder()
    .setAccentColor(statusColor)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t('### Painel de Missões — ORBS'))
        .setThumbnailAccessory(thumbnail ? new ThumbnailBuilder().setURL(thumbnail) : null),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(
      t(`**Conta vinculada:** ${accountValue}`),
      t(`**Total:** ${String(engine.available ?? 'A consultar')}  •  **Concluídas:** ${String(engine.completed ?? 'A consultar')}  •  **Pendentes:** ${String(engine.pending ?? 'A consultar')}`),
      t(`**Missão em andamento:** ${mission}`),
      t(`**Status do sistema:** ${system}`),
    );

  if (engine.lastError) {
    box.addTextDisplayComponents(t(`**Aviso:** ${friendly(engine.lastError).slice(0, 1024)}`));
  }

  box.addSeparatorComponents(new SeparatorBuilder().setDivider(false))
    .addTextDisplayComponents(t(`-# ${footer}`));

  const activateBtn = new ButtonBuilder()
    .setCustomId('orbs:activate')
    .setLabel(engine.running && state.active ? 'Desativar' : 'Ativar')
    .setStyle(ButtonStyle.Secondary);

  return {
    components: [box, ui.row(
      activateBtn,
      new ButtonBuilder().setCustomId('orbs:account').setLabel('Trocar conta').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('orbs:refresh').setLabel('Atualizar').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('orbs:about').setLabel('Informações').setStyle(ButtonStyle.Secondary),
    )],
    flags: MessageFlags.IsComponentsV2,
  };
}

 
function buildAboutPanel({ client = null, panelUserId = null, user = null } = {}) {
  const account = panelUserId ? accountOf(panelUserId) : null;
  const thumbnail = account?.avatar
    || (user && typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : null);

  const box = new ContainerBuilder()
    .setAccentColor(COLOR)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(t('### Sobre o Sistema de Missões (ORBS)'))
        .setThumbnailAccessory(thumbnail ? new ThumbnailBuilder().setURL(thumbnail) : null),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(
      t('Este sistema consulta as missões pendentes periodicamente e tenta concluir todas automaticamente.'),
      t('Vídeo é concluído pela própria conta conectada. Jogar no computador, Xbox ou PlayStation, atividade e stream usam heartbeat com a identidade do cliente desktop (Electron).'),
      t('Stream exige uma transmissão real (stream_key de voz/DM) e pode ser recusado pelo Discord; conquistas na atividade dependem de autorização OAuth. Quando a missão conclui, resgate a recompensa manualmente no Discord (Configurações › Missões).'),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(false))
    .addTextDisplayComponents(t(`-# powered by ${botName(client)} • ${timeLabel()}`));

  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2,
  };
}

 
function buildVipPanel(panelUserId, { client = null } = {}) {
  const state = stateOf(panelUserId);

  return ui.container({
    color: state.vip ? COLOR : 0xfaa61a,
    title: 'Fila VIP',
    description: state.vip
      ? 'Sua conta está na **Fila VIP**.\n\nAs missões desta conta têm prioridade na fila de execução.'
      : 'Sua conta **não está** na Fila VIP.\n\n'
        + 'A Fila VIP coloca a conta no início da fila e dá prioridade na execução das missões.',
    footer: `powered by ${botName(client)} • ${timeLabel()}`,
    rows: [ui.row(backToOrbsButton())],
  });
}

 
function buildAuthPanel({ client = null } = {}) {
  return ui.container({
    color: 0xfaa61a,
    title: 'Conta não vinculada',
    description:
      'Para ativar o sistema de missões, conecte a conta que será usada.\n\n'
      + 'O token fica salvo **neste ID do Discord**, criptografado no SQLite.',
    footer: `powered by ${botName(client)} • ${timeLabel()}`,
    rows: [
      ui.row(
        authButton(),
        backToOrbsButton('Voltar ao painel'),
      ),
    ],
  });
}

module.exports = {
  COLOR,
  accountOf,
  stateOf,
  setActive,
  timeLabel,
  buildIntroPanel,
  buildStatusPanel,
  buildAboutPanel,
  buildVipPanel,
  buildAuthPanel,
};
