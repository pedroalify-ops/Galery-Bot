'use strict';




const config = require('../config');
const database = require('../database');
const { buildPanel } = require('./panel');
const { getPanelSource, editPanelMessage } = require('./source');

let running = false;
let queued = null;







 
async function refreshPanel(client, userId = null, { createIfMissing = false } = {}) {
  if (!client || !config.panelChannelId) return false;

  const target = client.channels.cache.get(config.panelChannelId)
    || await client.channels.fetch(config.panelChannelId).catch(() => null);
  if (!target || !target.isTextBased()) return false;

  const source = await getPanelSource({ client, channelId: target.id });

  
  
  const payload = buildPanel({
    session: null,
    prefs: null,
    linkedAccount: null,
    description: source.description,
  });

  const existingId = source.messageId || database.getSetting('panel_message_id');

  if (existingId) {
    const edited = await editPanelMessage(client, {
      messageId: existingId,
      payload,
      channelId: target.id,
    });

    if (edited) {
      database.setSetting('panel_message_id', edited.id);
      return true;
    }

    if (!createIfMissing) return false;
  }

  if (!createIfMissing) return false;

  const sent = await target.send(payload);
  database.setSetting('panel_message_id', sent.id);
  console.log(`[PANEL] Painel enviado para o canal fixo ${config.panelChannelId} (${sent.id}).`);
  return true;
}



 
function scheduleRefresh(client, userId = null) {
  if (!client) return;

  if (running) {
    queued = { client, userId };
    return;
  }

  running = true;
  refreshPanel(client, userId)
    .catch((error) => console.error('[PANEL] Falha ao atualizar o painel:', error.message))
    .finally(() => {
      running = false;
      if (queued) {
        const next = queued;
        queued = null;
        scheduleRefresh(next.client, next.userId);
      }
    });
}

module.exports = { refreshPanel, scheduleRefresh };
