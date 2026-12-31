'use strict';

const { isDM } = require('../integrations/selfbot');
const states = new WeakMap();

function stateFor(client) {
  if (!states.has(client)) {
    states.set(client, { prefix: null, active: false, listener: null, running: 0 });
  }
  return states.get(client);
}

function stopListener(client, state) {
  if (state.listener) {
    client.removeListener('messageCreate', state.listener);
    state.listener = null;
  }
}

function startListener(client, state, presence) {
  stopListener(client, state);

  state.listener = async (message) => {
    if (
      !state.active
      || message.author.id !== client.user.id
      || message.content.toLowerCase() !== state.prefix
    ) {
      return;
    }

    state.running++;
    const channel = message.channel;
    const isDm = isDM(channel);
    const recipient = isDm ? channel.recipient : null;
    const target = recipient?.nickname || recipient?.globalName || recipient?.username || null;
    const runId = Symbol('trigger-clear');
    const command = isDm ? 'clearDms' : 'triggerClear';
    let deleted = 0;
    let discovered = 0;
    const notify = (event, ...args) => {
      try { presence?.[event]?.(command, runId, ...args); }
      catch {   }
    };
    notify('started');
    try {
      await message.delete().catch(() => {});

      let lastId = null;
      let hasMore = true;

      while (hasMore) {
        const options = { limit: 100 };
        if (lastId) options.before = lastId;

        const messages = await message.channel.messages.fetch(options);
        if (messages.size === 0) break;

        const myMessages = messages.filter(
          (msg) => msg.author.id === client.user.id && !msg.system && msg.deletable,
        );

        discovered += myMessages.size;
        if (discovered > 0) notify('progress', deleted, discovered, target);
        let batchDeleted = 0;
        for (const msg of myMessages.values()) {
          try {
            await msg.delete();
            batchDeleted++;
            deleted++;
            notify('progress', deleted, discovered, target);
            await new Promise((resolve) => setTimeout(resolve, 400));
          } catch (error) {
            if (error.code === 50013) {
              hasMore = false;
              break;
            }
            if (error.code === 10008) continue;
          }
        }

        if (batchDeleted === 0) break;

        lastId = messages.last().id;
        if (messages.size < 100) hasMore = false;
      }
    } catch (error) {
      
    } finally {
      notify('finished');
      state.running--;
    }
  };

  client.on('messageCreate', state.listener);
}




 
async function manageTriggerClear(client, args = {}, presence) {
  const state = stateFor(client);
  const { action, newPrefix } = args;

  if (action === 'activate') {
    if (newPrefix) state.prefix = String(newPrefix).trim().toLowerCase();
    if (!state.prefix) {
      return { success: false, error: 'Palavra-chave do trigger não configurada.' };
    }
    state.active = true;
    startListener(client, state, presence);
    return { success: true, active: true, prefix: state.prefix };
  }

  if (action === 'deactivate') {
    state.active = false;
    stopListener(client, state);
    return { success: true, active: false, prefix: state.prefix };
  }

  return { success: true, active: state.active, prefix: state.prefix };
}

function getTriggerStatus(client) {
  const state = stateFor(client);
  return { prefix: state.prefix, active: state.active };
}

function isTriggerBusy(client) {
  const state = states.get(client);
  return Boolean(state && (state.active || state.running > 0));
}

module.exports = {
  isTriggerBusy,
  manageTriggerClear,
  getTriggerStatus,
};
