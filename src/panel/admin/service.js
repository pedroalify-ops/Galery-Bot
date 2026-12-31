'use strict';

const { randomUUID } = require('node:crypto');
const config = require('../../config');
const database = require('../../database');
const { parseJsonArray } = require('../permissions');
const editorStorage = require('../editor/storage');
const settingsService = require('../../settings/service');

const CATEGORIES = [
  {
    id: 'general',
    label: 'Configurações Gerais',
    description: 'Prefixo, idioma, cor global, thumbnail, site oficial, suporte e administradores.',
    hasEditor: false,
    hasPanelChannel: false,
    hasLogChannel: false,
    hasAllowedRoles: false,
  },
  {
    id: 'tools',
    label: 'Farm, Limpador, Rich',
    description: 'Painel com ferramentas para a conta do membro: limpar DM, farmar horas em call, Rich Presence, amigos e servidores.',
    hasEditor: true,
    hasPanelChannel: true,
    hasLogChannel: true,
    hasAllowedRoles: true,
    hasFarmOptions: true,
    fixedComponents: 2,
    fixedNote: 'Monte a mensagem pública do painel. O menu fixo das ferramentas entra sempre no fim.',
  },
  {
    id: 'orbs',
    label: 'Painel Missões',
    description: 'Painel de missões do Discord (ORBS/Quests) com botão fixo para abrir o painel individual.',
    hasEditor: true,
    hasPanelChannel: true,
    hasLogChannel: true,
    hasAllowedRoles: true,
    fixedComponents: 2,
    fixedNote: 'Monte a mensagem pública do painel. O botão fixo "Iniciar Missões" entra sempre no fim.',
  },
  {
    id: 'accounts',
    label: 'Gerenciamento de Contas',
    description: 'Visualize contas vinculadas, sessões ativas e gerencie desconexões.',
    hasEditor: false,
    hasPanelChannel: false,
    hasLogChannel: false,
    hasAllowedRoles: false,
  },
  {
    id: 'logs',
    label: 'Logs e Auditoria',
    description: 'Visualize o canal central de logs, fuso horário e histórico recente de alterações.',
    hasEditor: false,
    hasPanelChannel: false,
    hasLogChannel: true,
    hasAllowedRoles: false,
  },
];

function getCategoryDef(categoryId) {
  return CATEGORIES.find((cat) => cat.id === categoryId) || null;
}

function getGuildSettings(guildId) {
  return settingsService.getGuild(guildId);
}

function updateGuildSettings(guildId, fields, authorId) {
  const prev = getGuildSettings(guildId);
  const next = settingsService.updateGuild(guildId, fields, authorId || null);
  recordAudit({
    guildId,
    authorId,
    categoryId: 'general',
    action: 'guild_config_updated',
    previousValue: JSON.stringify(Object.keys(fields).reduce((acc, k) => ({ ...acc, [k]: prev[k] }), {})),
    newValue: JSON.stringify(fields),
  });
  return next;
}

function getCategoryState(guildId, categoryId) {
  const gId = guildId || 'global';
  const row = database.getCategoryConfig(gId, categoryId);
  let extra = {};
  try {
    extra = JSON.parse(row?.extra_json || '{}') || {};
  } catch {
    extra = {};
  }

  const savedMsg = editorStorage.getSaved(gId, categoryId);
  const blockCount = Array.isArray(savedMsg?.blocks) ? savedMsg.blocks.length : 0;

  return {
    guildId: gId,
    categoryId,
    panelChannelId: row?.panel_channel_id || (categoryId === 'tools' ? config.panelChannelId : categoryId === 'orbs' ? config.orbsChannelId : null),
    logChannelId: row?.log_channel_id || (categoryId === 'logs' ? config.logs.channelId : null),
    allowedRoleIds: parseJsonArray(row?.allowed_role_ids),
    extra: {
      farmOnlyThisGuild: extra.farmOnlyThisGuild !== false, 
      farmRoleIds: Array.isArray(extra.farmRoleIds) ? extra.farmRoleIds : [],
      ...extra,
    },
    blockCount,
    publishedChannelId: savedMsg?.publishedChannelId || null,
    publishedMessageId: savedMsg?.publishedMessageId || null,
  };
}

function updateCategoryState(guildId, categoryId, fields, authorId) {
  const gId = guildId || 'global';
  const prev = getCategoryState(gId, categoryId);
  database.upsertCategoryConfig(gId, categoryId, {
    panel_channel_id: fields.panelChannelId !== undefined ? fields.panelChannelId : prev.panelChannelId,
    log_channel_id: fields.logChannelId !== undefined ? fields.logChannelId : prev.logChannelId,
    allowed_role_ids: fields.allowedRoleIds !== undefined ? fields.allowedRoleIds : prev.allowedRoleIds,
    extra_json: fields.extra !== undefined ? fields.extra : prev.extra,
    updated_by: authorId || null,
  });
  return getCategoryState(gId, categoryId);
}

function resetCategoryState(guildId, categoryId, authorId) {
  database.resetCategoryConfig(guildId || 'global', categoryId);
  recordAudit({
    guildId,
    authorId,
    categoryId,
    action: 'category_reset',
    previousValue: null,
    newValue: 'defaults',
  });
  return getCategoryState(guildId, categoryId);
}

function toggleIds(currentIds, selectedIds) {
  const next = new Set(Array.isArray(currentIds) ? currentIds : []);
  const added = [];
  const removed = [];
  for (const id of selectedIds) {
    if (next.has(id)) {
      next.delete(id);
      removed.push(id);
    } else {
      next.add(id);
      added.push(id);
    }
  }
  return {
    ids: [...next],
    added,
    removed,
  };
}

function recordAudit({
  guildId = null,
  authorId = null,
  categoryId = null,
  action,
  previousValue = null,
  newValue = null,
  result = 'ok',
}) {
  try {
    database.insertAuditLog({
      guildId: guildId || 'global',
      authorId,
      categoryId,
      action,
      previousValue,
      newValue,
      result,
      correlationId: randomUUID().slice(0, 8),
    });
  } catch (error) {
    console.error('[AUDIT] Falha ao registrar auditoria:', error.message);
  }
}

module.exports = {
  CATEGORIES,
  getCategoryDef,
  getGuildSettings,
  updateGuildSettings,
  getCategoryState,
  updateCategoryState,
  resetCategoryState,
  toggleIds,
  recordAudit,
};