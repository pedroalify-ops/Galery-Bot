'use strict';

const { Routes } = require('discord.js');
const config = require('../config');
const { isSnowflake } = require('../utils/format');




 
const DEFAULT_DESCRIPTION = 'Conecte sua conta para acessar as ferramentas do painel.\n\n'
  + '-# Selecione uma opção abaixo para começar.';

 
const CACHE_TTL_MS = 60_000;

 
const MAX_CACHE_ENTRIES = 100;

 
const cache = new Map();

 
function remember(messageId, entry) {
  cache.delete(messageId);
  cache.set(messageId, entry);

  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}






 
function extractDescription(message) {
  if (!message) return null;

  const content = typeof message.content === 'string' ? message.content.trim() : '';
  if (content) return content;

  const texts = [];
  const walk = (list) => {
    for (const item of list || []) {
      if (Array.isArray(item.components)) walk(item.components);
      if (item.type === 10 && typeof item.content === 'string') texts.push(item.content);
    }
  };
  walk(message.components || []);

  const found = texts.find((text) => (
    !text.startsWith('# ')
    && !text.startsWith('-# ')
    && !text.startsWith('**')
  ));

  return found ? found.trim() : null;
}

async function fetchRawMessage(client, channelId, messageId) {
  try {
    return await client.rest.get(Routes.channelMessage(channelId, messageId));
  } catch (error) {
    return null;
  }
}

 
function candidateChannels(client, channelId) {
  const list = [];
  const push = (id) => {
    if (id && !list.includes(String(id))) list.push(String(id));
  };

  push(channelId);
  push(config.panelChannelId);

  if (client && client.channels && client.channels.cache) {
    for (const channel of client.channels.cache.values()) {
      if (channel.isTextBased && channel.isTextBased()) push(channel.id);
    }
  }

  return list;
}

 
async function findMessage(client, messageId, channelId) {
  if (!client || !messageId) return null;

  const cached = cache.get(messageId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.found || null;
  }

  for (const id of candidateChannels(client, channelId)) {
    const raw = await fetchRawMessage(client, id, messageId);
    if (raw) {
      const found = { message: raw, channelId: id, description: extractDescription(raw) };
      remember(messageId, { found, fetchedAt: Date.now() });
      return found;
    }
  }

  remember(messageId, { found: null, fetchedAt: Date.now() });
  return null;
}





 
async function getPanelSource({ client, channelId } = {}) {
  const raw = config.panelMessage;

  if (!raw) {
    return { messageId: null, channelId: null, description: DEFAULT_DESCRIPTION };
  }

  if (!isSnowflake(raw)) {
    return { messageId: null, channelId: null, description: raw };
  }

  const found = await findMessage(client, raw, channelId);
  if (!found) {
    
    return { messageId: null, channelId: null, description: DEFAULT_DESCRIPTION };
  }

  return {
    messageId: raw,
    channelId: found.channelId,
    description: found.description || DEFAULT_DESCRIPTION,
    message: found.message,
  };
}

 
async function editPanelMessage(client, { messageId, payload, channelId } = {}) {
  if (!client || !messageId || !payload) return null;

  const found = await findMessage(client, messageId, channelId);
  if (!found) return null;

  try {
    const channel = await client.channels.fetch(found.channelId);
    if (!channel || !channel.isTextBased()) return null;

    const message = await channel.messages.fetch(messageId);

    const options = { components: payload.components, flags: payload.flags };

    
    
    
    
    if (payload.files && payload.files.length) {
      options.files = payload.files;
      
      
      const replacementNames = new Set(
        payload.files.map((file) => file.name).filter(Boolean),
      );
      options.attachments = (message.attachments || [])
        .filter((attachment) => !replacementNames.has(attachment.name))
        .map((attachment) => attachment);
    }

    await message.edit(options);
    return message;
  } catch (error) {
    return null;
  }
}

function clearCache() {
  cache.clear();
}

module.exports = {
  DEFAULT_DESCRIPTION,
  extractDescription,
  findMessage,
  getPanelSource,
  editPanelMessage,
  clearCache,
};
