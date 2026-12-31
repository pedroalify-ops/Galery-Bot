'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  panel_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tag TEXT,
  username TEXT,
  global_name TEXT,
  avatar TEXT,
  token TEXT,
  token_hash TEXT,
  first_seen_at INTEGER NOT NULL,
  last_login_at INTEGER,
  last_logout_at INTEGER,
  login_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  UNIQUE (panel_user_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_accounts_panel ON accounts(panel_user_id);
CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);

-- Tabelas do antigo sistema de logs. O codigo atual nao usa mais os logs
-- por usuario, mas as tabelas sao preservadas para nao perder o historico
-- ja gravado em producao. Nenhuma tabela e removida na inicializacao.

-- Registro dos logs do sistema de embedds (src/logs). Nunca guarda token.
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  event TEXT NOT NULL,
  status TEXT,
  panel_user_id TEXT,
  user_id TEXT,
  tag TEXT,
  username TEXT,
  command TEXT,
  label TEXT,
  guild_id TEXT,
  channel_id TEXT,
  target TEXT,
  duration_ms INTEGER,
  previous_user_id TEXT,
  details TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_logs_event ON logs(event);
CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at);

CREATE TABLE IF NOT EXISTS friend_backups (
  id INTEGER PRIMARY KEY,
  panel_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  friend_ids TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_friend_backups_account
  ON friend_backups(panel_user_id, user_id, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL
);

-- A tabela legada workspaces era apagada aqui a cada inicializacao.
-- Ela nao e mais usada pelo codigo, mas seus dados sao preservados.
CREATE TABLE IF NOT EXISTS workspace_settings (
  workspace_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, key)
);
CREATE INDEX IF NOT EXISTS idx_ws_settings ON workspace_settings(workspace_id);

-- Configuracoes globais por servidor (sem campos de licenca/expiracao/assinatura).
CREATE TABLE IF NOT EXISTS guild_config (
  guild_id TEXT PRIMARY KEY,
  prefix TEXT,
  language TEXT DEFAULT 'pt-BR',
  color TEXT DEFAULT '#610D8B',
  thumbnail_url TEXT,
  website_url TEXT,
  support_url TEXT,
  admin_role_ids TEXT DEFAULT '[]',
  admin_user_ids TEXT DEFAULT '[]',
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);

-- Configuracoes de cada categoria administrativa por servidor.
CREATE TABLE IF NOT EXISTS category_config (
  guild_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  panel_channel_id TEXT,
  log_channel_id TEXT,
  allowed_role_ids TEXT DEFAULT '[]',
  extra_json TEXT DEFAULT '{}',
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, category_id)
);

-- Mensagens personalizadas do Editor V2 (por servidor e categoria).
CREATE TABLE IF NOT EXISTS panel_messages (
  guild_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  color TEXT,
  blocks_json TEXT NOT NULL DEFAULT '[]',
  format_version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  published_channel_id TEXT,
  published_message_id TEXT,
  published_at INTEGER,
  PRIMARY KEY (guild_id, category_id)
);

-- Auditoria administrativa padronizada.
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  guild_id TEXT,
  author_id TEXT,
  category_id TEXT,
  action TEXT NOT NULL,
  previous_value TEXT,
  new_value TEXT,
  result TEXT NOT NULL DEFAULT 'ok',
  correlation_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_guild ON audit_logs(guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category_id, created_at);
`;

let db = null;
let keyCache = null;

 
const SCHEMA_VERSION = 2;
const MAX_SCHEMA_BACKUPS = 3;

function getKey() {
  if (keyCache) return keyCache;

  const secret = String(config.dbSecret || '').trim();
  if (secret) {
    keyCache = crypto.scryptSync(secret, 'featx-panel-sqlite-v1', 32);
    return keyCache;
  }

  const file = path.join(path.dirname(config.databaseFile), '.db-key');
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8').trim();
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) {
      throw new Error(`Chave do banco inválida em ${file}.`);
    }
    keyCache = key;
    return keyCache;
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 });
  keyCache = key;
  return keyCache;
}

function encryptToken(token) {
  if (!token) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    'v1',
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

function decryptToken(payload) {
  if (!payload) return null;
  const [version, iv, tag, data] = String(payload).split(':');
  if (version !== 'v1' || !iv || !tag || !data) return null;

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getKey(),
    Buffer.from(iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function schemaVersion(database) {
  try {
    const row = database.prepare('SELECT value FROM settings WHERE key = ?').get('schema_version');
    return Math.max(0, Number(row && row.value) || 0);
  } catch (error) {
    return 0;
  }
}




 
function backupBeforeMigration(database, version) {
  try {
    database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch (error) {
    
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${config.databaseFile}.backup-v${version}-${stamp}`;
  try {
    fs.copyFileSync(config.databaseFile, backup);
  } catch (error) {
    console.error('[DB] Falha ao fazer backup antes da migracao:', error.message);
    return;
  }

  try {
    const dir = path.dirname(config.databaseFile);
    const prefix = `${path.basename(config.databaseFile)}.backup-`;
    const old = fs.readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .map((name) => path.join(dir, name))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const file of old.slice(MAX_SCHEMA_BACKUPS)) {
      fs.rmSync(file, { force: true });
    }
  } catch (error) {
    
  }
}

 
function migrate(database, hadData) {
  const version = schemaVersion(database);
  if (version >= SCHEMA_VERSION) return;

  if (hadData) backupBeforeMigration(database, version);

  
  database.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES ('schema_version', ?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(String(SCHEMA_VERSION), Date.now());
}

function getDb() {
  if (db) return db;

  fs.mkdirSync(path.dirname(config.databaseFile), { recursive: true });

  let hadData = false;
  try {
    hadData = fs.existsSync(config.databaseFile) && fs.statSync(config.databaseFile).size > 0;
  } catch (error) {
    hadData = false;
  }

  const database = new DatabaseSync(config.databaseFile);
  db = database;

  try {
    database.exec('PRAGMA journal_mode = WAL');
    database.exec('PRAGMA foreign_keys = ON');
    database.exec('PRAGMA secure_delete = ON');
    database.exec('PRAGMA busy_timeout = 5000');
    
    
    database.exec(SCHEMA);
    migrate(database, hadData);
  } catch (error) {
    try {
      database.close();
    } catch (closeError) {
      
    }
    db = null;
    throw error;
  }

  return db;
}

function saveAccount({
  panelUserId,
  userId,
  tag,
  username,
  globalName,
  avatar,
  token,
  at = Date.now(),
}) {
  const database = getDb();
  const tokenHash = token ? hashToken(token) : null;
  const encrypted = token ? encryptToken(token) : null;
  let inTransaction = false;

  try {
    database.exec('BEGIN IMMEDIATE');
    inTransaction = true;

    
    database.prepare(`
      DELETE FROM accounts
      WHERE panel_user_id = ? AND user_id <> ?
    `).run(panelUserId, userId);

    database.prepare(`
      INSERT INTO accounts (
        panel_user_id, user_id, tag, username, global_name, avatar,
        token, token_hash, first_seen_at, last_login_at, login_count, active, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
      ON CONFLICT (panel_user_id, user_id) DO UPDATE SET
        tag = excluded.tag,
        username = excluded.username,
        global_name = excluded.global_name,
        avatar = excluded.avatar,
        token = COALESCE(excluded.token, accounts.token),
        token_hash = COALESCE(excluded.token_hash, accounts.token_hash),
        last_login_at = excluded.last_login_at,
        login_count = accounts.login_count + 1,
        active = 1,
        updated_at = excluded.updated_at
    `).run(
      panelUserId,
      userId,
      tag || null,
      username || null,
      globalName || null,
      avatar || null,
      encrypted,
      tokenHash,
      at,
      at,
      at,
    );

    database.exec('COMMIT');
    inTransaction = false;
  } finally {
    if (inTransaction) {
      try {
        database.exec('ROLLBACK');
      } catch (error) {
        
      }
    }
  }

  return getAccount(panelUserId, userId);
}

function getAccount(panelUserId, userId) {
  return getDb().prepare(`
    SELECT * FROM accounts WHERE panel_user_id = ? AND user_id = ?
  `).get(panelUserId, userId) || null;
}

function getActiveAccount(panelUserId) {
  return getDb().prepare(`
    SELECT * FROM accounts
    WHERE panel_user_id = ? AND active = 1
    ORDER BY updated_at DESC
    LIMIT 1
  `).get(panelUserId) || null;
}

function getLastAccount(panelUserId) {
  return getDb().prepare(`
    SELECT * FROM accounts
    WHERE panel_user_id = ?
    ORDER BY updated_at DESC
    LIMIT 1
  `).get(panelUserId) || null;
}

function listAccounts(workspaceId = null) {
  if (workspaceId) {
    return getDb().prepare(`
      SELECT * FROM accounts
      WHERE panel_user_id = ?
      ORDER BY active DESC, updated_at DESC
    `).all(workspaceId);
  }

  return getDb().prepare(`
    SELECT * FROM accounts ORDER BY updated_at DESC
  `).all();
}

function markLogout(panelUserId, userId, at = Date.now()) {
  return getDb().prepare(`
    UPDATE accounts
    SET active = 0, last_logout_at = ?, updated_at = ?
    WHERE panel_user_id = ? AND user_id = ?
  `).run(at, at, panelUserId, userId).changes;
}

function deleteAccounts(panelUserId) {
  return getDb().prepare('DELETE FROM accounts WHERE panel_user_id = ?').run(panelUserId).changes;
}

function getAccountToken(account) {
  if (!account || !account.token) return null;
  try {
    return decryptToken(account.token);
  } catch (error) {
    console.warn('[DB] Falha ao descriptografar token:', error.message);
    return null;
  }
}

function stats(workspaceId = null) {
  const database = getDb();
  const scoped = Boolean(workspaceId);

  const count = (table, extra = '') => {
    const sql = scoped
      ? `SELECT COUNT(*) AS c FROM ${table} WHERE panel_user_id = ?${extra}`
      : `SELECT COUNT(*) AS c FROM ${table} WHERE 1 = 1${extra}`;
    const row = scoped
      ? database.prepare(sql).get(workspaceId)
      : database.prepare(sql).get();
    return Number((row && row.c) || 0);
  };

  const usersSql = scoped
    ? 'SELECT COUNT(DISTINCT panel_user_id) AS c FROM accounts WHERE panel_user_id = ?'
    : 'SELECT COUNT(DISTINCT panel_user_id) AS c FROM accounts';
  const usersRow = scoped
    ? database.prepare(usersSql).get(workspaceId)
    : database.prepare(usersSql).get();

  return {
    file: config.databaseFile,
    workspaceId: workspaceId || null,
    users: Number((usersRow && usersRow.c) || 0),
    accounts: count('accounts'),
  };
}

function setWorkspaceSetting(workspaceId, key, value) {
  getDb().prepare(`
    INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (workspace_id, key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `).run(workspaceId, key, String(value), Date.now());

  return getWorkspaceSettings(workspaceId);
}

function getWorkspaceSettings(workspaceId) {
  const rows = getDb().prepare(`
    SELECT key, value FROM workspace_settings WHERE workspace_id = ?
  `).all(workspaceId);

  const result = {};
  for (const row of rows) result[row.key] = row.value;
  return result;
}

function deleteWorkspaceSetting(workspaceId, key) {
  return getDb().prepare(`
    DELETE FROM workspace_settings WHERE workspace_id = ? AND key = ?
  `).run(workspaceId, key).changes;
}

function clearWorkspaceSettings(workspaceId) {
  return getDb().prepare(`
    DELETE FROM workspace_settings WHERE workspace_id = ?
  `).run(workspaceId).changes;
}




 
function listWorkspaceSettingIds(key, value) {
  return getDb().prepare(`
    SELECT workspace_id FROM workspace_settings
    WHERE key = ? AND value = ?
    ORDER BY updated_at ASC, workspace_id ASC
  `).all(String(key), String(value)).map((row) => row.workspace_id);
}

function setSetting(key, value) {
  getDb().prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `).run(key, String(value), Date.now());
}

function getSetting(key) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}




 
function insertLog({
  event,
  level = 'info',
  status = null,
  panelUserId = null,
  userId = null,
  tag = null,
  username = null,
  command = null,
  label = null,
  guildId = null,
  channelId = null,
  target = null,
  durationMs = null,
  previousUserId = null,
  details = null,
  error = null,
  at = Date.now(),
} = {}) {
  getDb().prepare(`
    INSERT INTO logs (
      created_at, level, event, status, panel_user_id, user_id, tag, username,
      command, label, guild_id, channel_id, target, duration_ms,
      previous_user_id, details, error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    at,
    level,
    String(event || 'log'),
    status,
    panelUserId,
    userId,
    tag,
    username,
    command,
    label,
    guildId,
    channelId,
    target,
    durationMs === null || durationMs === undefined ? null : Number(durationMs),
    previousUserId,
    typeof details === 'string' || details === null || details === undefined
      ? details
      : JSON.stringify(details),
    error,
  );

  return true;
}

function saveFriendBackup({ panelUserId, userId, ids }) {
  return getDb().prepare(
    'INSERT INTO friend_backups (panel_user_id, user_id, friend_ids, created_at) VALUES (?, ?, ?, ?)',
  ).run(panelUserId, userId, JSON.stringify(ids), Date.now()).lastInsertRowid;
}





function getGuildConfig(guildId) {
  return getDb().prepare('SELECT * FROM guild_config WHERE guild_id = ?').get(guildId || 'global') || null;
}

function upsertGuildConfig(guildId, fields = {}) {
  const gId = guildId || 'global';
  const current = getGuildConfig(gId) || {};
  const now = Date.now();
  const next = {
    prefix: fields.prefix !== undefined ? fields.prefix : (current.prefix ?? null),
    language: fields.language !== undefined ? fields.language : (current.language || 'pt-BR'),
    color: fields.color !== undefined ? fields.color : (current.color || config.panelColor || '#610D8B'),
    thumbnail_url: fields.thumbnail_url !== undefined ? fields.thumbnail_url : (current.thumbnail_url ?? null),
    website_url: fields.website_url !== undefined ? fields.website_url : (current.website_url ?? null),
    support_url: fields.support_url !== undefined ? fields.support_url : (current.support_url ?? null),
    admin_role_ids: fields.admin_role_ids !== undefined
      ? (typeof fields.admin_role_ids === 'string' ? fields.admin_role_ids : JSON.stringify(fields.admin_role_ids))
      : (current.admin_role_ids || '[]'),
    admin_user_ids: fields.admin_user_ids !== undefined
      ? (typeof fields.admin_user_ids === 'string' ? fields.admin_user_ids : JSON.stringify(fields.admin_user_ids))
      : (current.admin_user_ids || '[]'),
    updated_by: fields.updated_by !== undefined ? fields.updated_by : (current.updated_by ?? null),
  };

  getDb().prepare(`
    INSERT INTO guild_config (
      guild_id, prefix, language, color, thumbnail_url, website_url, support_url,
      admin_role_ids, admin_user_ids, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET
      prefix = excluded.prefix,
      language = excluded.language,
      color = excluded.color,
      thumbnail_url = excluded.thumbnail_url,
      website_url = excluded.website_url,
      support_url = excluded.support_url,
      admin_role_ids = excluded.admin_role_ids,
      admin_user_ids = excluded.admin_user_ids,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(
    gId,
    next.prefix,
    next.language,
    next.color,
    next.thumbnail_url,
    next.website_url,
    next.support_url,
    next.admin_role_ids,
    next.admin_user_ids,
    next.updated_by,
    now,
  );

  return getGuildConfig(gId);
}





function getCategoryConfig(guildId, categoryId) {
  return getDb().prepare(
    'SELECT * FROM category_config WHERE guild_id = ? AND category_id = ?',
  ).get(guildId || 'global', categoryId) || null;
}

function upsertCategoryConfig(guildId, categoryId, fields = {}) {
  const gId = guildId || 'global';
  const current = getCategoryConfig(gId, categoryId) || {};
  const now = Date.now();
  const next = {
    panel_channel_id: fields.panel_channel_id !== undefined ? fields.panel_channel_id : (current.panel_channel_id ?? null),
    log_channel_id: fields.log_channel_id !== undefined ? fields.log_channel_id : (current.log_channel_id ?? null),
    allowed_role_ids: fields.allowed_role_ids !== undefined
      ? (typeof fields.allowed_role_ids === 'string' ? fields.allowed_role_ids : JSON.stringify(fields.allowed_role_ids))
      : (current.allowed_role_ids || '[]'),
    extra_json: fields.extra_json !== undefined
      ? (typeof fields.extra_json === 'string' ? fields.extra_json : JSON.stringify(fields.extra_json))
      : (current.extra_json || '{}'),
    updated_by: fields.updated_by !== undefined ? fields.updated_by : (current.updated_by ?? null),
  };

  getDb().prepare(`
    INSERT INTO category_config (
      guild_id, category_id, panel_channel_id, log_channel_id, allowed_role_ids,
      extra_json, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, category_id) DO UPDATE SET
      panel_channel_id = excluded.panel_channel_id,
      log_channel_id = excluded.log_channel_id,
      allowed_role_ids = excluded.allowed_role_ids,
      extra_json = excluded.extra_json,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(
    gId,
    categoryId,
    next.panel_channel_id,
    next.log_channel_id,
    next.allowed_role_ids,
    next.extra_json,
    next.updated_by,
    now,
  );

  return getCategoryConfig(gId, categoryId);
}

 
function findCategoryLogChannel(categoryId) {
  const row = getDb().prepare(
    `SELECT log_channel_id FROM category_config
     WHERE category_id = ? AND log_channel_id IS NOT NULL AND log_channel_id != ''
     ORDER BY updated_at DESC LIMIT 1`,
  ).get(categoryId);
  return row ? row.log_channel_id : null;
}

 
function listPanelMessageBlocks() {
  return getDb().prepare('SELECT blocks_json FROM panel_messages').all().map((row) => row.blocks_json);
}

function resetCategoryConfig(guildId, categoryId) {
  return getDb().prepare(
    'DELETE FROM category_config WHERE guild_id = ? AND category_id = ?',
  ).run(guildId || 'global', categoryId).changes;
}





function getPanelMessage(guildId, categoryId) {
  return getDb().prepare(
    'SELECT * FROM panel_messages WHERE guild_id = ? AND category_id = ?',
  ).get(guildId || 'global', categoryId) || null;
}

function savePanelMessage({
  guildId,
  categoryId,
  color = null,
  blocksJson = '[]',
  formatVersion = 1,
  revision = 1,
  updatedBy = null,
  updatedAt = Date.now(),
}) {
  const gId = guildId || 'global';
  getDb().prepare(`
    INSERT INTO panel_messages (
      guild_id, category_id, color, blocks_json, format_version, revision,
      updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, category_id) DO UPDATE SET
      color = excluded.color,
      blocks_json = excluded.blocks_json,
      format_version = excluded.format_version,
      revision = excluded.revision,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(gId, categoryId, color, blocksJson, formatVersion, revision, updatedBy, updatedAt);

  return getPanelMessage(gId, categoryId);
}

function setPanelMessagePublished(guildId, categoryId, channelId, messageId, at = Date.now()) {
  const gId = guildId || 'global';
  const existing = getPanelMessage(gId, categoryId);
  if (!existing) {
    getDb().prepare(`
      INSERT INTO panel_messages (
        guild_id, category_id, color, blocks_json, format_version, revision,
        updated_by, updated_at, published_channel_id, published_message_id, published_at
      ) VALUES (?, ?, NULL, '[]', 1, 0, NULL, ?, ?, ?, ?)
    `).run(gId, categoryId, at, channelId, messageId, at);
  } else {
    getDb().prepare(`
      UPDATE panel_messages
      SET published_channel_id = ?, published_message_id = ?, published_at = ?
      WHERE guild_id = ? AND category_id = ?
    `).run(channelId, messageId, at, gId, categoryId);
  }
  return getPanelMessage(gId, categoryId);
}





function insertAuditLog({
  guildId = null,
  authorId = null,
  categoryId = null,
  action,
  previousValue = null,
  newValue = null,
  result = 'ok',
  correlationId = null,
  at = Date.now(),
}) {
  return getDb().prepare(`
    INSERT INTO audit_logs (
      created_at, guild_id, author_id, category_id, action,
      previous_value, new_value, result, correlation_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    at,
    guildId,
    authorId,
    categoryId,
    String(action || 'unknown'),
    previousValue === null || previousValue === undefined ? null : String(previousValue),
    newValue === null || newValue === undefined ? null : String(newValue),
    String(result || 'ok'),
    correlationId,
  ).lastInsertRowid;
}

function listAuditLogs(guildId = null, limit = 25) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
  if (guildId) {
    return getDb().prepare(
      'SELECT * FROM audit_logs WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?',
    ).all(guildId, safeLimit);
  }
  return getDb().prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?').all(safeLimit);
}

function close() {
  if (!db) return;
  try {
    db.close();
  } finally {
    db = null;
  }
}

module.exports = {
  saveFriendBackup,
  saveAccount,
  getAccount,
  getActiveAccount,
  getLastAccount,
  listAccounts,
  markLogout,
  deleteAccounts,
  getAccountToken,
  hashToken,
  stats,
  setWorkspaceSetting,
  getWorkspaceSettings,
  deleteWorkspaceSetting,
  clearWorkspaceSettings,
  listWorkspaceSettingIds,
  setSetting,
  getSetting,
  insertLog,
  getGuildConfig,
  upsertGuildConfig,
  getCategoryConfig,
  findCategoryLogChannel,
  listPanelMessageBlocks,
  upsertCategoryConfig,
  resetCategoryConfig,
  getPanelMessage,
  savePanelMessage,
  setPanelMessagePublished,
  insertAuditLog,
  listAuditLogs,
  close,
};
