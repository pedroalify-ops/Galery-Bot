'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');

const checks = [];

function check(name, ok, detail) {
  checks.push({ name, ok, detail });
}

check('Node.js >= 22.5', Number(process.versions.node.split('.')[0]) >= 22, process.versions.node);
check('DISCORD_TOKEN configurado', Boolean(config.token), config.token ? 'ok' : 'faltando no .env');
check('CLIENT_ID configurado', Boolean(config.clientId), config.clientId || 'faltando no .env');
check('GUILD_ID (opcional)', true, config.guildId || 'global');
check('OWNER_IDS (opcional)', true, config.ownerIds.length ? `${config.ownerIds.length} id(s)` : 'painel aberto');

try {
  require('node:sqlite');
  check('SQLite nativo (node:sqlite)', true, process.versions.node);
} catch (error) {
  check('SQLite nativo (node:sqlite)', false, 'indisponível');
}

try {
  const database = require('./database');
  const stats = database.stats();
  check(
    'Banco SQLite',
    true,
    `${stats.accounts} conta(s)`,
  );
  check('IDs com token', true, `${stats.users} ID(s) vinculado(s)`);
} catch (error) {
  check('Banco SQLite', false, error.message);
}



const logTargets = [
  config.logs.accountChannelId && 'nova conta',
  config.logs.tokenChannelId && 'token',
  config.logs.farmCallChannelId && 'farm call',
  config.logs.channelId && 'geral',
  config.logs.webhook && 'webhook',
].filter(Boolean);

check(
  'Logs (destino global)',
  logTargets.length > 0,
  logTargets.length ? logTargets.join(', ') : 'sem destino global (use as configuracoes do painel)',
);
check('Fuso horario dos logs', Boolean(config.logs.timezone), config.logs.timezone);

const commandsDir = path.join(__dirname, 'commands');
const expected = [
  'clearAllDMs.js',
  'clearDMs.js',
  'closeAllDMs.js',
  'farmCall.js',
  'leaveAllServers.js',
  'openDMs.js',
  'removeFriends.js',
  'triggerclear.js',
];

for (const file of expected) {
  check(`Comando ${file}`, fs.existsSync(path.join(commandsDir, file)), 'ok');
}

for (const pkg of ['discord.js', '@trickstarcandina/discordjs-selfbot', '@snazzah/davey', 'axios', 'adm-zip', 'dotenv', 'form-data']) {
  try {
    require.resolve(pkg);
    check(`Dependência ${pkg}`, true, 'instalada');
  } catch (error) {
    check(`Dependência ${pkg}`, false, 'rode npm install');
  }
}

(async () => {
  try {
    const { ADAPTER_INFO } = require('./integrations/selfbot');
    check(
      'Biblioteca selfbot (@trickstarcandina/discordjs-selfbot)',
      true,
      `${ADAPTER_INFO.packageName}@${ADAPTER_INFO.version} • voice=${ADAPTER_INFO.hasVoice ? 'ok' : 'indisponível'} • davey=${ADAPTER_INFO.hasDavey ? 'ok' : 'ausente'}`,
    );
  } catch (error) {
    check('Biblioteca selfbot (@trickstarcandina/discordjs-selfbot)', false, error.message);
  }

  let failed = 0;
  for (const item of checks) {
    if (!item.ok) failed++;
    console.log(`${item.ok ? '[ok] ' : '[!!] '}${item.name} — ${item.detail}`);
  }

  console.log('');
  if (failed > 0) {
    console.log(` ${failed} verificação(ões) falharam.`);
    process.exit(1);
  }
  console.log('Tudo pronto. Rode: npm run deploy && npm start');
})();
