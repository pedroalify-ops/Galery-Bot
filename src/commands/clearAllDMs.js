'use strict';

const { isDM, isGroupDM, getDisplayChannelName } = require('../integrations/selfbot');




 
async function clearAllDMs(client, onProgress, control) {
  try {
    const dmChannels = client.channels.cache.filter(
      (c) => isDM(c) || isGroupDM(c),
    );
    const channelsArray = Array.from(dmChannels.values());
    const totalChannels = channelsArray.length;
    let totalDeleted = 0;
    let processedChannels = 0;

    if (totalChannels === 0) {
      return { success: true, count: 0 };
    }

    for (let i = 0; i < channelsArray.length; i++) {
      if (control && control.aborted) break;

      const channel = channelsArray[i];
      const targetName = getDisplayChannelName(channel);

      if (onProgress) onProgress(processedChannels, totalChannels, targetName);
      let lastMessageId = null;

      while (true) {
        if (control && control.aborted) break;

        const messages = await channel.messages
          .fetch({ limit: 100, before: lastMessageId })
          .catch(() => null);
        if (!messages || messages.size === 0) break;

        const botMessages = messages.filter((m) => m.author.id === client.user.id);
        for (const msg of botMessages.values()) {
          if (control && control.aborted) break;
          try {
            await msg.delete();
            totalDeleted++;
            await new Promise((r) => setTimeout(r, 800));
          } catch (e) {
            
          }
        }

        if (control && control.aborted) break;
        lastMessageId = messages.last().id;
        if (messages.size < 100) break;
      }

      processedChannels++;
      if (onProgress) onProgress(processedChannels, totalChannels, targetName);
    }

    return { success: true, count: totalDeleted };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

module.exports = { clearAllDMs };
