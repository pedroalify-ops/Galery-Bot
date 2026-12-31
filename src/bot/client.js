'use strict';

const { Client, Events, GatewayIntentBits } = require('discord.js');
const config = require('../config');
const database = require('../database');
const sessions = require('../sessions');
const { handleInteraction } = require('../panel/router');
const { uploadMissingEmojis } = require('../emojis');
const { registerPrefix } = require('../prefix');
const logs = require('../logs');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMessages,
    
    
    GatewayIntentBits.MessageContent,
  ],
});

registerPrefix(client);



logs.setClient(client);





 
async function ensureInvisible(force = false) {
  const user = client.user;
  if (!user) return false;

  const current = client.presence && client.presence.status;
  if (!force && current === 'invisible') return false;

  try {
    await user.setPresence({ activities: [], status: 'invisible' });
    return true;
  } catch (error) {
    console.error('[BOT] Falha ao definir status invisível:', error.message);
    return false;
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`[BOT] Online como ${readyClient.user.tag}`);
  console.log(`[BOT] Servidores: ${readyClient.guilds.cache.size} • Sessões ativas: ${sessions.count()}`);

  try {
    const settingsService = require('../settings/service');
    settingsService.migrateEnvToDb(process.env);
    const stats = database.stats();
    console.log(
      `[DB] SQLite: ${stats.users} ID(s) com token • ${stats.accounts} conta(s)`,
    );
  } catch (error) {
    console.error('[DB] Falha ao inicializar o SQLite:', error.message);
  }

  
  if (await ensureInvisible(true)) {
    console.log(
      `[BOT] Status do bot definido como invisível (status: ${client.presence ? client.presence.status : '?'}).`,
    );
  }

  
  
  
  
  try {
    const uploaded = await uploadMissingEmojis(client);
    if (uploaded.length > 0) {
      console.log(`[EMOJIS] Sincronizados ${uploaded.length} emoji(s) do painel no Discord.`);
    }
  } catch (error) {
    console.error('[EMOJIS] Falha ao sincronizar emojis:', error.message);
  }

  
  if (config.panelChannelId) {
    try {
      const { refreshPanel } = require('../panel/live');
      const ok = await refreshPanel(client, null, { createIfMissing: true });
      if (ok) {
        const messageId = database.getSetting('panel_message_id');
        console.log(`[PANEL] Painel atualizado na mensagem ${messageId}.`);
      }
    } catch (error) {
      console.error('[PANEL] Falha ao enviar painel para o canal fixo:', error.message);
    }
  }

  if (config.orbsChannelId) {
    try {
      const channel = await client.channels.fetch(config.orbsChannelId);
      if (!channel?.isTextBased() || !channel.messages || typeof channel.send !== 'function') {
        throw new Error('ORBS_CHANNEL_ID precisa apontar para um canal de texto acessível.');
      }
      const { sendOrbsPanel } = require('../prefix');
      const message = await sendOrbsPanel(channel);
      console.log(`[ORBS] Painel sincronizado no canal ${channel.id}, mensagem ${message.id}.`);
    } catch (error) {
      console.error('[ORBS] Falha ao sincronizar o painel fixo:', error.message);
    }
  }

  
  
  try {
    for (const account of database.listAccounts()) {
      if (Number(account.active) === 1 && !sessions.get(account.panel_user_id)) {
        database.markLogout(account.panel_user_id, account.user_id);
      }
    }
  } catch (error) {
    console.error('[DB] Falha ao limpar estado de sessões antigas:', error.message);
  }

  
  try {
    sessions.resetStaleOrbs();
  } catch (error) {
    console.error('[ORBS] Falha ao limpar estado antigo do ORBS:', error.message);
  }
});






const { cleanupFarmThreads } = require('../runner');


client.once(Events.ClientReady, () => {
cleanupFarmThreads(client)
  .then((removed) => {
    if (removed > 0) console.log(`[TOPICO] ${removed} tópico(s) antigo(s) removido(s).`);
  })
  .catch((error) => console.error('[TOPICO] Falha ao limpar topicos antigos:', error.message));
});



client.on(Events.InteractionCreate, (interaction) => {
  Promise.resolve(handleInteraction(interaction)).catch((error) => {
    console.error('[INTERACTION] Falha não tratada:', error && error.message);
  });
});

client.on(Events.Error, (error) => {
  console.error('[BOT] Erro:', error.message);
});



client.on(Events.ShardResume, () => {
  ensureInvisible(true).then((changed) => {
    if (changed) console.log('[BOT] Status invisível reassertado após retomar a sessão.');
  });
});


const invisibleTimer = setInterval(() => {
  ensureInvisible(false).then((changed) => {
    if (changed) console.log('[BOT] Status invisível reassertado.');
  });
}, 60_000);

if (invisibleTimer.unref) invisibleTimer.unref();

async function startBot() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN não configurado. Copie .env.example para .env e preencha.');
  }

  try {
    await client.login(config.token);
  } catch (error) {
    if (String(error.message).toLowerCase().includes('disallowed intents')) {
      throw new Error(
        'Ative o "Message Content Intent" no Discord Developer Portal '
        + '(Bot → Privileged Gateway Intents) para usar os comandos por prefixo.',
      );
    }
    throw error;
  }
}

module.exports = { startBot, client };
