'use strict';

const { isDM, isGroupDM, isGuildText, getDisplayChannelName } = require('../integrations/selfbot');




 
async function fetchMessages(client, channelId, userId, control) {
  let channel;
  let userName = 'desconhecido';

  if (userId) {
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user) throw new Error('Não foi possível localizar o usuário pelo ID informado.');
    userName = user.nickname || user.globalName || user.username;
    channel = user.dmChannel || (await user.createDM());
    if (!isDM(channel)) throw new Error('Não foi possível abrir a DM do usuário.');
  } else if (channelId) {
    channel = client.channels.cache.get(channelId);
    if (!channel) {
      try {
        channel = await client.channels.fetch(channelId);
      } catch (error) {
        return { messages: [], userName };
      }
    }
    if (!channel) return { messages: [], userName };

    userName = getDisplayChannelName(channel);
  } else {
    return { messages: [], userName };
  }

  if (!isDM(channel) && !isGuildText(channel) && !isGroupDM(channel)) {
    return { messages: [], userName };
  }

  let messages = [];
  let lastMessageId = null;

  while (true) {
    if (control && control.aborted) break;
    const options = { limit: 100 };
    if (lastMessageId) options.before = lastMessageId;

    try {
      const fetchedMessages = await channel.messages.fetch(options);
      if (fetchedMessages.size === 0) break;
      const messageArray = Array.from(fetchedMessages.values());
      messages.push(...messageArray);
      if (control && control.setNote) control.setNote(`buscando mensagens (${messages.length})`);
      lastMessageId = fetchedMessages.last().id;
      if (fetchedMessages.size < 100) break;
    } catch (error) {
      break;
    }
  }

  return { messages, userName };
}

async function deleteMessages(client, channelId, userId, onProgress, control) {
  try {
    const { messages, userName } = await fetchMessages(client, channelId, userId, control);
    if (messages.length === 0) return { success: true, count: 0 };

    if (control && control.setNote) control.setNote('apagando suas mensagens');
    const clientId = client.user.id;
    let deletedCount = 0;
    const botMessages = messages.filter((msg) => !msg.system && msg.author.id === clientId);

    if (botMessages.length === 0) return { success: true, count: 0 };

    if (onProgress) onProgress(0, botMessages.length, userName);
    for (let i = 0; i < botMessages.length; i++) {
      if (control && control.aborted) break;
      const message = botMessages[i];
      try {
        await message.delete();
        deletedCount++;
        if (onProgress) onProgress(deletedCount, botMessages.length, userName);
        await new Promise((resolve) => setTimeout(resolve, 800));
      } catch (error) {
        if (error.code === 50013) break;
        if (error.code === 10008) continue;
      }
    }

    return { success: true, count: deletedCount };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

module.exports = { deleteMessages, fetchMessages };
