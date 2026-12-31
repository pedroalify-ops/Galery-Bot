'use strict';

const { REST, Routes } = require('discord.js');
const config = require('../config');



const commands = [];

async function main() {
  if (!config.token) throw new Error('DISCORD_TOKEN não configurado no .env');
  if (!config.clientId) throw new Error('CLIENT_ID não configurado no .env');

  const rest = new REST({ version: '10' }).setToken(config.token);

  const route = config.guildId
    ? Routes.applicationGuildCommands(config.clientId, config.guildId)
    : Routes.applicationCommands(config.clientId);

  await rest.put(route, { body: commands });

  console.log('[DEPLOY] Nenhum slash command registrado; os antigos foram removidos.');
}

main().catch((error) => {
  console.error('[DEPLOY] Falha:', error.message);
  process.exit(1);
});
