'use strict';

const { PermissionsBitField } = require('discord.js');
const config = require('../config');
const database = require('../database');

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isOwner(userId) {
  return config.ownerIds.includes(String(userId));
}

function isAdminForGuild(interaction) {
  if (!interaction || !interaction.user) return false;
  if (isOwner(interaction.user.id)) return true;

  const guildId = interaction.guildId || 'global';
  const gCfg = database.getGuildConfig(guildId);
  const adminUsers = parseJsonArray(gCfg?.admin_user_ids);
  if (adminUsers.includes(String(interaction.user.id))) return true;

  if (interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)) {
    return true;
  }
  if (interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
    return true;
  }

  const adminRoles = parseJsonArray(gCfg?.admin_role_ids);
  if (adminRoles.length && interaction.member?.roles?.cache) {
    return adminRoles.some((roleId) => interaction.member.roles.cache.has(roleId));
  }

  return false;
}

function canUseCategory(interaction, categoryId, { requireExtraFarmRole = false } = {}) {
  if (!interaction || !interaction.user) return false;
  if (isAdminForGuild(interaction)) return true;

  const guildId = interaction.guildId || 'global';
  const row = database.getCategoryConfig(guildId, categoryId);
  if (!row) return true; 

  const allowed = parseJsonArray(row.allowed_role_ids);
  if (allowed.length > 0) {
    const hasRole = Boolean(
      interaction.member?.roles?.cache
      && allowed.some((roleId) => interaction.member.roles.cache.has(roleId)),
    );
    if (!hasRole) return false;
  }

  if (requireExtraFarmRole) {
    let extra = {};
    try {
      extra = JSON.parse(row.extra_json || '{}') || {};
    } catch {
      extra = {};
    }
    const farmRoles = Array.isArray(extra.farmRoleIds) ? extra.farmRoleIds : [];
    if (farmRoles.length > 0) {
      const hasFarmRole = Boolean(
        interaction.member?.roles?.cache
        && farmRoles.some((roleId) => interaction.member.roles.cache.has(roleId)),
      );
      if (!hasFarmRole) return false;
    }
  }

  return true;
}

module.exports = {
  parseJsonArray,
  isOwner,
  isAdminForGuild,
  canUseCategory,
};
