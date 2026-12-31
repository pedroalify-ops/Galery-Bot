'use strict';

const axios = require('axios');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));




 
async function CloseAllDMs(client, onProgress, control) {
  const authToken = client.token;

  try {
    const response = await axios.get('https://discord.com/api/v10/users/@me/channels', {
      headers: { Authorization: authToken },
    });

    const dms = response.data.filter((ch) => ch.type === 1); 

    if (dms.length === 0) {
      return { success: true, count: 0 };
    }

    let closedCount = 0;
    for (let i = 0; i < dms.length; i++) {
      if (control && control.aborted) break;

      const dm = dms[i];
      try {
        await axios.delete(`https://discord.com/api/v10/channels/${dm.id}`, {
          headers: { Authorization: authToken },
        });
        closedCount++;
      } catch (error) {
        
      }

      const recipient = dm.recipients && dm.recipients[0];
      const targetName = recipient
        ? recipient.global_name || recipient.username
        : `DM ${i + 1}`;
      if (onProgress) onProgress(i + 1, dms.length, targetName);

      await delay(1000);
    }

    return { success: true, count: closedCount };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

module.exports = { CloseAllDMs };
