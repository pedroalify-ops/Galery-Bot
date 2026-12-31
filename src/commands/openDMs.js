'use strict';




 
async function OpenDMs(client, onProgress, control) {
  try {
    const friends = client.relationships.friendCache;
    const friendsArray = Array.from(friends.keys());
    const total = friendsArray.length;
    let openedCount = 0;
    let processedCount = 0;

    if (total === 0) {
      return { success: true, count: 0 };
    }

    for (let i = 0; i < friendsArray.length; i++) {
      if (control && control.aborted) break;

      const userId = friendsArray[i];
      try {
        const user = await client.users.fetch(userId).catch(() => null);
        if (!user) continue;

        const channel = await user.createDM();
        await channel.sendTyping();
        openedCount++;
        await new Promise((r) => setTimeout(r, 600));
      } catch (error) {
        
      } finally {
        processedCount++;
        const user = client.users.cache.get(userId);
        const targetName = user ? user.globalName || user.username : userId;
        if (onProgress) onProgress(processedCount, total, targetName);
      }
    }

    return { success: true, count: openedCount };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

module.exports = { OpenDMs };
