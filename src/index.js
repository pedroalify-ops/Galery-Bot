'use strict';

const path = require('path');
const config = require('./config');
const { acquireLock } = require('./instance-lock');



let instanceLock = null;
try {
  instanceLock = acquireLock(path.join(path.dirname(config.databaseFile), 'galery-bot.lock'));
} catch (error) {
  console.error('[BOT]', error.message);
  process.exit(1);
}

function releaseInstanceLock() {
  if (!instanceLock) return;
  try {
    instanceLock.release();
  } catch (error) {
    
  }
  instanceLock = null;
}
process.on('exit', releaseInstanceLock);



require('./integrations/selfbot/gateway-ws').installGatewayWebSocketPatch();

const { startBot, client } = require('./bot/client');
const database = require('./database');
const sessions = require('./sessions');

let shuttingDown = false;




 
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[BOT] Encerrando (${signal})...`);

  const closed = (async () => {
    
    try {
      await require('./runner').cleanupActiveRunThreads(client);
    } catch (error) {
      console.error('[TOPICO] Falha ao apagar tópicos ao encerrar:', error.message);
    }

    for (const session of sessions.list()) {
      try {
        await sessions.logout(session.panelUserId);
      } catch (error) {
        console.error('[SELF] Falha ao desconectar ao encerrar:', error.message);
      }
    }

    try {
      client.destroy();
    } catch (error) {
      
    }

    try {
      database.close();
    } catch (error) {
      console.error('[DB] Falha ao fechar o SQLite:', error.message);
    }

    releaseInstanceLock();
  })();

  
  await Promise.race([
    closed,
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);

  process.exit(0);
}

process.once('SIGINT', () => {
  shutdown('SIGINT').catch((error) => {
    console.error('[BOT] Falha ao encerrar:', error.message);
    process.exit(1);
  });
});

process.once('SIGTERM', () => {
  shutdown('SIGTERM').catch((error) => {
    console.error('[BOT] Falha ao encerrar:', error.message);
    process.exit(1);
  });
});

process.on('unhandledRejection', (reason) => {
  const message = (reason && reason.message) || String(reason);
  console.error('[BOT] Promise não tratada:', message);
});

process.on('uncaughtException', (error) => {
  console.error('[BOT] Exceção não tratada:', error && error.message);
  shutdown('uncaughtException').catch(() => process.exit(1));
});

startBot().catch((error) => {
  console.error('[BOT] Falha ao iniciar:', error.message);
  process.exit(1);
});
