'use strict';

const config = require('./config');
const database = require('./database');



const KEYS = [
  
  'farm_guild_id',
  'farm_channel_id',
  
  'rpc_enabled',
  'rpc_mode',
  'rpc_application_id',
  'rpc_type',
  'rpc_url',
  'rpc_name',
  'rpc_details',
  'rpc_state',
  'rpc_image',
  'rpc_large_text',
  'rpc_small_image',
  'rpc_small_text',
  'rpc_start_timestamp',
  'rpc_end_timestamp',
  'rpc_status',
  'rpc_button1_label',
  'rpc_button1_url',
  'rpc_button2_label',
  'rpc_button2_url',
  
  'panel_color',
  'panel_banner',
  'panel_footer',
  
  'selfbot_profile',
  
  'orbs_active',
  'orbs_vip',
  'orbs_completed',
  'orbs_claimed',
  'orbs_pending',
  'orbs_last_event',
  'orbs_activated_at',
  'orbs_last_run_at',
  
  'log_channel_id',
  'log_channel_account',
  'log_channel_token',
  'log_channel_farmcall',
  'log_webhook',
];

const LABELS = {
  farm_guild_id: 'Servidor padrão do Farm Call',
  farm_channel_id: 'Canal padrão do Farm Call',
  rpc_enabled: 'Rich Presence',
  rpc_mode: 'Modo da Rich Presence',
  rpc_application_id: 'ID da aplicação do Rich Presence',
  rpc_type: 'Tipo do Rich Presence',
  rpc_url: 'URL do Rich Presence',
  rpc_name: 'Nome do Rich Presence',
  rpc_details: 'Detalhes do Rich Presence',
  rpc_state: 'Estado do Rich Presence',
  rpc_image: 'Imagem do Rich Presence',
  rpc_large_text: 'Texto da imagem do Rich Presence',
  rpc_small_image: 'Imagem pequena do Rich Presence',
  rpc_small_text: 'Texto da imagem pequena',
  rpc_start_timestamp: 'Início (timestamp)',
  rpc_end_timestamp: 'Fim (timestamp)',
  rpc_status: 'Status da conta',
  rpc_button1_label: 'Nome do botão 1',
  rpc_button1_url: 'URL do botão 1',
  rpc_button2_label: 'Nome do botão 2',
  rpc_button2_url: 'URL do botão 2',
  panel_color: 'Cor do painel',
  panel_banner: 'Banner do painel',
  panel_footer: 'Rodapé do painel',
  selfbot_profile: 'Origem do token (navegador/app)',
  orbs_active: 'Sistema de missões ORBS',
  orbs_vip: 'Fila VIP das missões ORBS',
  orbs_completed: 'Missões ORBS concluídas',
  orbs_claimed: 'Recompensas ORBS resgatadas',
  orbs_pending: 'Missões ORBS pendentes',
  orbs_last_event: 'Último evento do ORBS',
  orbs_activated_at: 'Ativação do ORBS',
  orbs_last_run_at: 'Última missão do ORBS',
  log_channel_id: 'Canal de log (geral)',
  log_channel_account: 'Canal de log: Nova Conta Configurada',
  log_channel_token: 'Canal de log: Token Atualizada',
  log_channel_farmcall: 'Canal de log: Farm Call',
  log_webhook: 'Webhook de log',
};

function pick(stored, key, fallback) {
  const value = stored[key];
  if (value === undefined || value === null || value === '') return fallback;
  return value;
}



const SNOWFLAKE_RE = /^\d{15,25}$/;
const WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);

function isSnowflake(value) {
  return SNOWFLAKE_RE.test(String(value));
}

function isSafeWebhook(value) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch (error) {
    return false;
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  if (!WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  if (parsed.search || parsed.hash) return false;
  return /^\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]{20,}\/?$/.test(parsed.pathname);
}

function validateValue(key, value) {
  if (!value) return;

  if (key === 'log_webhook') {
    if (!isSafeWebhook(value)) throw new Error('Informe uma URL de webhook válida (Discord, https).');
    return;
  }

  if (key === 'farm_guild_id' || key === 'farm_channel_id'
    || key === 'log_channel_id' || key === 'log_channel_account'
    || key === 'log_channel_token' || key === 'log_channel_farmcall') {
    if (!isSnowflake(value)) throw new Error('ID inválido. Informe apenas os números do ID.');
    return;
  }

  if (['rpc_name', 'rpc_details', 'rpc_state', 'rpc_large_text', 'rpc_small_text'].includes(key) && Array.from(value).length > 128) throw new Error('Limite de 128 caracteres.');
  if (['rpc_start_timestamp', 'rpc_end_timestamp'].includes(key)) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error('Timestamp inválido. Use um número em milissegundos ou segundos.');
    return;
  }
  if (/^rpc_button[12]_label$/.test(key) && Array.from(value).length > 32) throw new Error('Limite de 32 caracteres para o botão.');

  if (key === 'rpc_application_id' && !isSnowflake(value)) {
    throw new Error('O Application ID deve conter apenas números (15 a 25 dígitos).');
  }

  if (key === 'rpc_mode' && !['automatic', 'custom'].includes(value)) throw new Error('Modo inválido.');
  if (key === 'rpc_enabled' && !['0', '1'].includes(value)) throw new Error('Estado inválido.');

  if (key === 'rpc_type') {
    const types = ['PLAYING', 'STREAMING', 'LISTENING', 'WATCHING', 'COMPETING'];
    if (!types.includes(String(value).toUpperCase())) {
      throw new Error('Tipo inválido. Use PLAYING, STREAMING, LISTENING, WATCHING ou COMPETING.');
    }
  }

  if (key === 'rpc_status') {
    const statuses = ['online', 'idle', 'dnd', 'invisible'];
    if (!statuses.includes(String(value).toLowerCase())) {
      throw new Error('Status inválido. Use online, idle, dnd ou invisible.');
    }
  }

  if (key === 'selfbot_profile') {
    const { normalizeProfileName } = require('./integrations/selfbot/identity');
    if (!normalizeProfileName(value)) {
      throw new Error('Origem do token inválida. Use chrome, brave, edge, firefox ou discord-desktop.');
    }
    return;
  }

  if (key === 'panel_color' && !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error('Use uma cor no formato #RRGGBB.');
  }

  if (['rpc_image', 'rpc_small_image', 'panel_banner', 'rpc_url', 'rpc_button1_url', 'rpc_button2_url'].includes(key)) {
    let parsed;
    try {
      parsed = new URL(String(value));
    } catch (error) {
      throw new Error('Informe uma URL http/https válida.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Informe uma URL http/https válida.');
    }
  }
}




 
function resolve(workspaceId) {
  const stored = workspaceId ? database.getWorkspaceSettings(workspaceId) : {};

  return {
    workspaceId: workspaceId || null,
    
    farmGuildId: pick(stored, 'farm_guild_id', null),
    farmChannelId: pick(stored, 'farm_channel_id', null),
    selfbotProfile: pick(stored, 'selfbot_profile', config.selfbot.profile),
    
    rpcEnabled: pick(stored, 'rpc_enabled', config.rpc.enabled ? '1' : '0') === '1',
    
    rpcMode: pick(stored, 'rpc_mode', 'automatic'),
    rpcApplicationId: pick(stored, 'rpc_application_id', config.rpc.applicationId),
    rpcType: pick(stored, 'rpc_type', config.rpc.type),
    rpcUrl: pick(stored, 'rpc_url', config.rpc.url),
    rpcName: pick(stored, 'rpc_name', config.rpc.name),
    rpcDetails: pick(stored, 'rpc_details', config.rpc.details),
    rpcState: pick(stored, 'rpc_state', config.rpc.defaultState),
    rpcImage: pick(stored, 'rpc_image', null),
    rpcLargeText: pick(stored, 'rpc_large_text', config.rpc.largeText),
    rpcSmallImage: pick(stored, 'rpc_small_image', null),
    rpcSmallText: pick(stored, 'rpc_small_text', null),
    rpcStartTimestamp: pick(stored, 'rpc_start_timestamp', null),
    rpcEndTimestamp: pick(stored, 'rpc_end_timestamp', null),
    rpcStatus: pick(stored, 'rpc_status', config.rpc.status),
    rpcButton1Label: stored.rpc_button1_label ?? config.rpc.buttons[0].label,
    rpcButton1Url: stored.rpc_button1_url ?? config.rpc.buttons[0].url,
    rpcButton2Label: stored.rpc_button2_label ?? config.rpc.buttons[1].label,
    rpcButton2Url: stored.rpc_button2_url ?? config.rpc.buttons[1].url,
    
    panelColor: pick(stored, 'panel_color', config.panelColor),
    panelBanner: pick(stored, 'panel_banner', config.panelBanner),
    panelFooter: pick(stored, 'panel_footer', config.panelFooter),
    
    orbsActive: pick(stored, 'orbs_active', '0') === '1',
    orbsVip: pick(stored, 'orbs_vip', '0') === '1',
    orbsCompleted: Math.max(0, Number(pick(stored, 'orbs_completed', '0')) || 0),
    orbsClaimed: Math.max(0, Number(pick(stored, 'orbs_claimed', '0')) || 0),
    orbsPending: Math.max(0, Number(pick(stored, 'orbs_pending', '0')) || 0),
    orbsLastEvent: pick(stored, 'orbs_last_event', null),
    orbsActivatedAt: Number(pick(stored, 'orbs_activated_at', '0')) || 0,
    orbsLastRunAt: Number(pick(stored, 'orbs_last_run_at', '0')) || 0,
    
    logChannelId: pick(stored, 'log_channel_id', null),
    logChannelAccount: pick(stored, 'log_channel_account', null),
    logChannelToken: pick(stored, 'log_channel_token', null),
    logChannelFarmCall: pick(stored, 'log_channel_farmcall', null),
    logWebhook: pick(stored, 'log_webhook', null),
    
    raw: stored,
  };
}

function set(workspaceId, key, value) {
  if (!KEYS.includes(key)) {
    throw new Error(`Configuração inválida: ${key}`);
  }

  let clean = value === undefined || value === null ? '' : String(value).trim();
  if (key === 'rpc_type') clean = clean.toUpperCase();
  if (key === 'rpc_status') clean = clean.toLowerCase();
  if (clean) validateValue(key, clean);
  if (clean && key === 'selfbot_profile') {
    const { normalizeProfileName } = require('./integrations/selfbot/identity');
    clean = normalizeProfileName(clean) || clean;
  }

  if (!clean && /^rpc_button[12]_(label|url)$/.test(key)) {
    database.setWorkspaceSetting(workspaceId, key, '');
  } else if (!clean) {
    database.deleteWorkspaceSetting(workspaceId, key);
  } else {
    database.setWorkspaceSetting(workspaceId, key, clean);
  }

  return resolve(workspaceId);
}

function resetRPC(workspaceId) {
  for (const key of KEYS.filter(key => key.startsWith('rpc_'))) database.deleteWorkspaceSetting(workspaceId, key);
  database.setWorkspaceSetting(workspaceId, 'rpc_mode', 'automatic');
  return resolve(workspaceId);
}

function clear(workspaceId) {
  database.clearWorkspaceSettings(workspaceId);
  return resolve(workspaceId);
}

 
function automaticConfig(value, enabled) {
  return {
    ...config.rpc,
    enabled,
    mode: 'automatic',
    type: 'STREAMING',
    name: 'Galery Painel',
    details: 'Galery Painel',
    defaultState: 'Gerenciando...',
    defaultImage: null,
    status: value.rpcStatus,
  };
}

 
function customConfig(value, enabled) {
  return {
    ...config.rpc,
    enabled,
    mode: 'custom',
    applicationId: value.rpcApplicationId,
    type: value.rpcType,
    url: value.rpcUrl,
    name: value.rpcName,
    details: value.rpcDetails,
    defaultState: value.rpcState,
    defaultImage: value.rpcImage,
    largeText: value.rpcLargeText,
    smallImage: value.rpcSmallImage,
    smallText: value.rpcSmallText,
    startTimestamp: value.rpcStartTimestamp,
    endTimestamp: value.rpcEndTimestamp,
    status: value.rpcStatus,
    buttons: [
      { label: value.rpcButton1Label, url: value.rpcButton1Url },
      { label: value.rpcButton2Label, url: value.rpcButton2Url },
    ],
  };
}





 
function rpcConfig(workspaceId) {
  const value = resolve(workspaceId);
  if (value.rpcMode !== 'custom') return automaticConfig(value, value.rpcEnabled);
  return customConfig(value, value.rpcEnabled);
}

module.exports = {
  KEYS,
  LABELS,
  resolve,
  set,
  clear,
  rpcConfig,
  resetRPC,
};
