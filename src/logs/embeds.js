'use strict';













const { EmbedBuilder } = require('discord.js');


const COLORS = {
  account: 0x00ff55, 
  token: 0x00d9ff, 
  idle: 0xfaa61a,
  farmCall: 0xff0000, 
  questDone: 0x57f287, 
  questInfo: 0x5865f2, 
  questWarn: 0xfaa61a, 
  toolOk: 0x5865f2,
  toolFail: 0xed4245,
};

const FALLBACK_TIMEZONE = 'America/Sao_Paulo';

 
function safeTimeZone(timeZone) {
  const value = String(timeZone || '').trim();
  if (!value) return FALLBACK_TIMEZONE;

  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: value });
    return value;
  } catch (error) {
    return FALLBACK_TIMEZONE;
  }
}

function toDate(value) {
  if (value instanceof Date) return value;
  const date = new Date(value === undefined ? Date.now() : value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

 
function formatDate(date, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: safeTimeZone(timeZone),
    dateStyle: 'full',
  }).format(toDate(date));
}

 
function formatTime(date, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: safeTimeZone(timeZone),
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(toDate(date));
}

 
function formatHour(date, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: safeTimeZone(timeZone),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(toDate(date));
}



const SECRET_PATTERN = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}|https:\/\/(?:canary\.|ptb\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]+/gi;

function redact(value) {
  return String(value === undefined || value === null ? '' : value).replace(SECRET_PATTERN, '[removido]');
}

function dash(value) {
  const text = redact(value).trim();
  return text || '—';
}

function idText(value) {
  const text = redact(value).trim();
  return text ? `\`${text}\`` : '—';
}

 
function memberField(member, inline = true) {
  return {
    name: 'Membro',
    value: `Tag: ${dash(member && member.tag)}\nID: ${idText(member && member.id)}`,
    inline,
  };
}

 
function accountField(account, inline = true) {
  const name = account && (account.tag || account.username);
  return {
    name: 'Conta',
    value: `Nome: ${dash(name)}\nID: ${idText(account && account.id)}`,
    inline,
  };
}

 
function dateField(date, timeZone, inline = true) {
  const value = toDate(date);
  return {
    name: 'Data',
    value: `${formatDate(value, timeZone)}\n${formatTime(value, timeZone)}`,
    inline,
  };
}

 
function guildField(guild, inline = true) {
  return {
    name: 'Servidor',
    value: `Nome: ${dash(guild && guild.name)}\nID: ${idText(guild && guild.id)}`,
    inline,
  };
}

 
function footer(bot, date, timeZone) {
  const name = (bot && bot.name) || 'Bot';
  const data = { text: `powered by ${name} • Hoje às ${formatHour(date, timeZone)}` };

  if (bot && bot.avatarURL) data.iconURL = bot.avatarURL;

  return data;
}

function applyThumbnail(embed, account) {
  const url = account && account.avatarURL;
  if (url) embed.setThumbnail(url);
  return embed;
}





 
function accountCreated(context) {
  const { date = new Date(), timeZone } = context;
  const code = (value) => {
    const text = redact(value).trim();
    return text ? `\`${text}\`` : '—';
  };
  
  const indent = '\u2800\u2800';
  const member = context.member || {};
  const account = context.account || {};
  const accountName = account.tag || account.username;
  const when = toDate(date);

  const embed = new EmbedBuilder()
    .setColor(COLORS.account)
    .setTitle('Nova Conta Configurada!')
    .addFields(
      {
        name: 'Membro',
        value: `${indent}**Tag:** ${code(member.tag)}\n${indent}**ID:** ${code(member.id)}`,
        inline: false,
      },
      {
        name: 'Data',
        value: `${indent}${code(`${formatDate(when, timeZone)} ${formatHour(when, timeZone)}`)}`,
        inline: false,
      },
      {
        name: 'Conta',
        value: `${indent}**Nome:** ${code(accountName)}\n${indent}**ID:** ${code(account.id)}`,
        inline: false,
      },
    )
    .setFooter(footer(context.bot, date, timeZone));

  return applyThumbnail(embed, context.account);
}






 
function tokenUpdated(context) {
  const { date = new Date(), timeZone } = context;

  const embed = new EmbedBuilder()
    .setColor(COLORS.token)
    .setTitle('Token Atualizado')
    .addFields(
      memberField(context.member, true),
      accountField(context.account, true),
      dateField(date, timeZone, false),
    )
    .setFooter(footer(context.bot, date, timeZone));

  return applyThumbnail(embed, context.account);
}





 
function farmCall(context) {
  const { date = new Date(), timeZone } = context;
  const channelName = dash(context.channel && context.channel.name);

  const embed = new EmbedBuilder()
    .setColor(COLORS.farmCall)
    .setTitle('Farm Call')
    .setDescription(
      `Conectou ao canal **${channelName}**\n`
      + `Status: **${context.muted ? 'Mutado' : 'Desmutado'}**`,
    )
    .addFields(
      memberField(context.member, true),
      accountField(context.account, true),
    )
    .addFields(
      dateField(date, timeZone, true),
      guildField(context.guild, true),
    )
    .setFooter(footer(context.bot, date, timeZone));

  return applyThumbnail(embed, context.account);
}


const QUEST_KINDS = {
  started: { title: 'Missões · Iniciado', color: 'questInfo' },
  stopped: { title: 'Missões · Parado', color: 'questInfo' },
  completed: { title: 'Missão Concluída', color: 'questDone' },
  claimed: { title: 'Recompensa Resgatada', color: 'questDone' },
  failed: { title: 'Falha em 1 missão', color: 'questWarn' },
  skipped: { title: 'Missão Pulada', color: 'questWarn' },
  finished: { title: 'Missões · Varredura concluída', color: 'questDone' },
};

 
function questEvent(context) {
  const { date = new Date(), timeZone, quest = null, detail = null } = context;
  const kind = QUEST_KINDS[context.kind] || { title: 'Missões', color: 'questInfo' };
  const lines = [];
  if (quest) {
    lines.push(`Missão: **${dash(quest.name)}**`);
    if (quest.reward) lines.push(`Recompensa: **${dash(quest.reward)}**`);
    if (quest.task) lines.push(`Tipo: \`${redact(quest.task)}\``);
  }
  if (detail) lines.push(detail);

  const embed = new EmbedBuilder()
    .setColor(COLORS[kind.color])
    .setTitle(kind.title)
    .addFields(
      memberField(context.member, true),
      accountField(context.account, true),
      dateField(date, timeZone, false),
    )
    .setFooter(footer(context.bot, date, timeZone));
  if (lines.length) embed.setDescription(lines.join('\n').slice(0, 3500));
  return applyThumbnail(embed, context.account);
}

 
function toolEvent(context) {
  const { date = new Date(), timeZone } = context;
  const failed = context.status === 'failed';
  const cancelled = context.status === 'cancelled';
  const title = `${dash(context.label)} · ${failed ? 'Falhou' : cancelled ? 'Cancelado' : 'Concluído'}`;
  const lines = [];
  if (context.durationMs) lines.push(`Duração: **${Math.max(1, Math.round(context.durationMs / 1000))}s**`);
  if (context.detail) lines.push(context.detail);

  const embed = new EmbedBuilder()
    .setColor(failed ? COLORS.toolFail : COLORS.toolOk)
    .setTitle(title.slice(0, 256))
    .addFields(
      memberField(context.member, true),
      accountField(context.account, true),
      dateField(date, timeZone, false),
    )
    .setFooter(footer(context.bot, date, timeZone));
  if (lines.length) embed.setDescription(lines.join('\n').slice(0, 3500));
  return applyThumbnail(embed, context.account);
}

function sessionEvent(context, type) {
  const { date = new Date(), timeZone } = context;
  return applyThumbnail(new EmbedBuilder()
    .setColor(type === 'reconnect' ? COLORS.account : COLORS.idle)
    .setTitle(type === 'reconnect' ? 'Conta Reconectada' : type === 'idle' ? 'Conta Desconectada por Inatividade' : 'Conta Desconectada')
    .setDescription(type === 'reconnect' ? 'Reconexão pelo painel.' : type === 'idle' ? '5 minutos sem atividade. Cadastro preservado.' : (context.reason || 'Desconexão manual. Cadastro removido.'))
    .addFields(memberField(context.member), accountField(context.account, true), dateField(date, timeZone, false))
    .setFooter(footer(context.bot, date, timeZone)), context.account);
}

module.exports = {
  COLORS,
  FALLBACK_TIMEZONE,
  safeTimeZone,
  formatDate,
  formatTime,
  formatHour,
  memberField,
  accountField,
  dateField,
  guildField,
  footer,
  accountCreated,
  tokenUpdated,
  farmCall,
  questEvent,
  toolEvent,
  sessionEvent,
};
