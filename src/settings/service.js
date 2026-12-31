'use strict';

const fs = require('fs');
const database = require('../database');

const MIGRATION_KEY = 'env_settings_migrated_v1';

const DEFAULTS = Object.freeze({
  prefix: 'n!',
  language: 'pt-BR',
  color: '#fdfdfd',
  thumbnailUrl: null,
  websiteUrl: 'https://featx.xyz',
  supportUrl: 'https://discord.gg/YD7K9U6pbE',
  deviceName: 'Galery Painel',
  logTimezone: 'America/Sao_Paulo',
});

const cache = new Map();

function stripQuotes(value) {
  return String(value ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function isLocalFilePath(value) {
  const s = stripQuotes(value);
  return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/Users/') || s.startsWith('/home/');
}

function isValidUrlOrEmpty(value) {
  const s = stripQuotes(value);
  if (!s) return null;
  if (isLocalFilePath(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return s;
    return null;
  } catch {
    return null;
  }
}

function invalidateCache(guildId = null) {
  if (guildId) {
    cache.delete(String(guildId));
  } else {
    cache.clear();
  }
}

function getAppSetting(key, fallback = null) {
  const row = database.getSetting(key);
  return row === null || row === undefined || row === '' ? fallback : row;
}

function setAppSetting(key, value) {
  database.setSetting(key, value === null || value === undefined ? '' : String(value));
  invalidateCache();
}

function getGuild(guildId = 'global') {
  const gId = String(guildId || 'global');
  if (cache.has(gId)) return cache.get(gId);

  const row = database.getGuildConfig(gId);
  const resolved = {
    guildId: gId,
    prefix: stripQuotes(row?.prefix) || getAppSetting('default_prefix', DEFAULTS.prefix),
    language: stripQuotes(row?.language) || getAppSetting('default_language', DEFAULTS.language),
    color: stripQuotes(row?.color) || getAppSetting('default_color', DEFAULTS.color),
    thumbnailUrl: row?.thumbnail_url || getAppSetting('default_thumbnail_url', DEFAULTS.thumbnailUrl),
    websiteUrl: row?.website_url || getAppSetting('default_website_url', DEFAULTS.websiteUrl),
    supportUrl: row?.support_url || getAppSetting('default_support_url', DEFAULTS.supportUrl),
    adminRoleIds: (() => {
      try {
        const parsed = JSON.parse(row?.admin_role_ids || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })(),
    adminUserIds: (() => {
      try {
        const parsed = JSON.parse(row?.admin_user_ids || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })(),
    updatedAt: row?.updated_at || null,
    updatedBy: row?.updated_by || null,
  };
  cache.set(gId, resolved);
  return resolved;
}

function updateGuild(guildId, fields, authorId = null) {
  const gId = String(guildId || 'global');
  database.upsertGuildConfig(gId, {
    ...fields,
    updated_by: authorId,
  });
  invalidateCache(gId);
  return getGuild(gId);
}





 
function migrateEnvToDb(env = process.env, { force = false } = {}) {
  if (!force && database.getSetting(MIGRATION_KEY) === '1') {
    return { skipped: true, migrated: [] };
  }

  const migrated = [];
  const putIfEmpty = (key, rawValue) => {
    const clean = stripQuotes(rawValue);
    if (!clean) return;
    const existing = database.getSetting(key);
    if (existing !== null && existing !== undefined && existing !== '') return;
    database.setSetting(key, clean);
    migrated.push(key);
  };

  const guildId = stripQuotes(env.GUILD_ID) || 'global';
  const existingGuild = database.getGuildConfig(guildId);

  const prefix = stripQuotes(env.PREFIX) || DEFAULTS.prefix;
  const color = /^#?[0-9a-f]{6}$/i.test(stripQuotes(env.PANEL_COLOR))
    ? `#${stripQuotes(env.PANEL_COLOR).replace(/^#/, '').toLowerCase()}`
    : DEFAULTS.color;
  const supportUrl = isValidUrlOrEmpty(env.ORBS_INVITE) || DEFAULTS.supportUrl;

  if (!existingGuild) {
    database.upsertGuildConfig(guildId, {
      prefix,
      language: stripQuotes(env.LANGUAGE) || DEFAULTS.language,
      color,
      thumbnail_url: isValidUrlOrEmpty(env.PANEL_THUMBNAIL),
      website_url: isValidUrlOrEmpty(env.WEBSITE_URL) || DEFAULTS.websiteUrl,
      support_url: supportUrl,
      updated_by: 'env-migration',
    });
    migrated.push(`guild_config:${guildId}`);
  }

  
  putIfEmpty('default_prefix', prefix);
  putIfEmpty('default_color', color);
  putIfEmpty('default_language', stripQuotes(env.LANGUAGE) || DEFAULTS.language);
  putIfEmpty('default_website_url', isValidUrlOrEmpty(env.WEBSITE_URL) || DEFAULTS.websiteUrl);
  putIfEmpty('default_support_url', supportUrl);
  putIfEmpty('device_name', env.DEVICE_NAME || DEFAULTS.deviceName);
  putIfEmpty('log_timezone', env.LOG_TIMEZONE || DEFAULTS.logTimezone);
  putIfEmpty('panel_guild_id', env.GUILD_ID);
  putIfEmpty('panel_message_ref', env.PANEL_MESSAGE);
  putIfEmpty('panel_banner', isValidUrlOrEmpty(env.PANEL_BANNER));
  putIfEmpty('panel_footer', env.PANEL_FOOTER);
  putIfEmpty('orbs_banner', isValidUrlOrEmpty(env.ORBS_BANNER));
  putIfEmpty('orbs_invite', supportUrl);
  putIfEmpty('orbs_notify', env.ORBS_NOTIFY);

  
  const ensureCat = (categoryId, panelChannelId, logChannelId) => {
    const existing = database.getCategoryConfig(guildId, categoryId);
    if (existing) return;
    const pChan = stripQuotes(panelChannelId) || null;
    const lChan = stripQuotes(logChannelId) || null;
    if (!pChan && !lChan) return;
    database.upsertCategoryConfig(guildId, categoryId, {
      panel_channel_id: pChan,
      log_channel_id: lChan,
      updated_by: 'env-migration',
    });
    migrated.push(`category_config:${categoryId}`);
  };

  ensureCat('tools', env.PANEL_CHANNEL_ID, env.LOG_FARM_CALL_CHANNEL_ID || env.LOG_CHANNEL_ID);
  ensureCat('orbs', env.ORBS_CHANNEL_ID, env.LOG_CHANNEL_ID);
  ensureCat('logs', null, env.LOG_CHANNEL_ID);
  ensureCat('accounts', null, env.LOG_ACCOUNT_CHANNEL_ID || env.LOG_CHANNEL_ID);

  
  database.setSetting(MIGRATION_KEY, '1');
  invalidateCache();

  return { skipped: false, migrated };
}



 
function backupDbFile(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = `${dbPath}.backup-env-${stamp}`;
  fs.copyFileSync(dbPath, dest);
  return dest;
}

module.exports = {
  DEFAULTS,
  MIGRATION_KEY,
  stripQuotes,
  isLocalFilePath,
  isValidUrlOrEmpty,
  invalidateCache,
  getAppSetting,
  setAppSetting,
  getGuild,
  updateGuild,
  migrateEnvToDb,
  backupDbFile,
};
