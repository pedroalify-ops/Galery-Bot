'use strict';

require('dotenv').config({ quiet: true });

const path = require('path');

function list(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function text(value, fallback) {
  return String(value === undefined || value === null ? '' : value).trim() || fallback;
}

function bool(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  return !['0', 'false', 'off', 'no', 'nao', 'não'].includes(String(value).trim().toLowerCase());
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

const config = {
  idleTimeoutMs: 5 * 60_000,
  runner: {
    
    maxActiveRuns: positiveInteger(process.env.RUN_MAX_ACTIVE, 200),
  },
  token: String(process.env.DISCORD_TOKEN || '').trim(),
  clientId: String(process.env.CLIENT_ID || '').trim(),
  guildId: String(process.env.GUILD_ID || '').trim() || null,
  ownerIds: list(process.env.OWNER_IDS),
  panelColor: String(process.env.PANEL_COLOR || '#fdfdfd').trim().replace(/^["']|["']$/g, '') || '#fdfdfd',
  language: text(process.env.LANGUAGE, 'pt-BR'),
  thumbnailUrl: text(process.env.PANEL_THUMBNAIL, null),
  websiteUrl: text(process.env.WEBSITE_URL, 'https://featx.xyz'),
  supportUrl: text(process.env.SUPPORT_URL, 'https://discord.gg/YD7K9U6pbE'),
  panelBanner: String(process.env.PANEL_BANNER || '').trim() || null,
  
  
  panelFooter: String(process.env.PANEL_FOOTER || '').trim() || null,
  databaseFile: path.resolve(
    String(process.env.DATABASE_FILE || path.join(__dirname, '..', 'data', 'featx.db')).trim(),
  ),
  dbSecret: String(process.env.DB_SECRET || '').trim() || null,
  prefix: String(process.env.PREFIX || 'n!').trim() || 'n!',
  panelChannelId: String(process.env.PANEL_CHANNEL_ID || '').trim() || null,
  orbsChannelId: String(process.env.ORBS_CHANNEL_ID || '').trim() || null,
  panelMessage: String(process.env.PANEL_MESSAGE || '').trim() || null,
  
  
  selfbot: {
    
    profile: text(process.env.SELFBOT_PROFILE, 'chrome-windows').toLowerCase(),
    
    buildNumber: positiveInteger(process.env.SELFBOT_BUILD_NUMBER, 700444),
    versions: {
      chrome: text(process.env.SELFBOT_CHROME_VERSION, '160.0.0.0'),
      brave: text(process.env.SELFBOT_BRAVE_VERSION, '159.0.0.0'),
      edge: text(process.env.SELFBOT_EDGE_VERSION, '159.0.0.0'),
      firefox: text(process.env.SELFBOT_FIREFOX_VERSION, '162.0'),
      discord: text(process.env.SELFBOT_DISCORD_VERSION, '1.0.9275'),
    },
  },
  
  deviceName: text(process.env.DEVICE_NAME, 'Galery Painel'),
  rpc: {
    enabled: bool(process.env.RPC_ENABLED, true),
    applicationId: text(process.env.RPC_APPLICATION_ID, '1535069500712550450'),
    type: text(process.env.RPC_TYPE, 'STREAMING').toUpperCase(),
    url: text(process.env.RPC_URL, 'https://www.twitch.tv/620i'),
    name: text(process.env.RPC_NAME, 'Galery Painel'),
    details: text(process.env.RPC_DETAILS, 'Galery Systems'),
    defaultState: text(process.env.RPC_STATE, 'Gerenciando...'),
    defaultImage: text(process.env.RPC_IMAGE, null),
    largeText: text(process.env.RPC_LARGE_TEXT, 'Galery Painel'),
    status: text(process.env.RPC_STATUS, 'online'),
    buttons: [
      {
        label: text(process.env.RPC_BUTTON1_LABEL, 'Discord Galery'),
        url: text(process.env.RPC_BUTTON1_URL, 'https://discord.gg/YD7K9U6pbE'),
      },
      {
        label: text(process.env.RPC_BUTTON2_LABEL, 'Featx'),
        url: text(process.env.RPC_BUTTON2_URL, 'https://featx.xyz'),
      },
    ],
  },
  
  
  orbs: {
    
    banner: text(process.env.ORBS_BANNER, null),
    
    invite: text(process.env.ORBS_INVITE, 'https://discord.gg/YD7K9U6pbE'),
    
    scanIntervalMs: Math.max(60_000, (Number(process.env.ORBS_SCAN_MINUTES) || 10) * 60_000),
    
    
    videoTickMs: Math.max(2_000, Number(process.env.ORBS_VIDEO_TICK_MS) || 4_500),
    videoSpeed: Math.max(1, Number(process.env.ORBS_VIDEO_SPEED) || 1),
    
    
    heartbeatTickMs: Math.max(5_000, Number(process.env.ORBS_HEARTBEAT_TICK_MS) || 20_000),
    
    maxQuestsPerScan: Math.max(1, Number(process.env.ORBS_MAX_QUESTS) || 10),
    
    
    
    notify: bool(process.env.ORBS_NOTIFY, true),
    
    
    validationDelayMs: (() => {
      const raw = String(process.env.ORBS_VALIDATE_DELAY_MS ?? '').trim();
      if (!raw) return 3000;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? value : 3000;
    })(),
  },
  
  logs: {
    channelId: String(process.env.LOG_CHANNEL_ID || '').trim() || null,
    timezone: text(process.env.LOG_TIMEZONE || process.env.TIMEZONE, 'America/Sao_Paulo'),
  },
  tempDir: path.join(__dirname, '..', 'tmp'),
};

module.exports = config;
