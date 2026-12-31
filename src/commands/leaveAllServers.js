'use strict';

const axios = require('axios');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));




 
async function LeaveAllServers(client, onProgress, control) {
  const authToken = client.token;

  try {
    const response = await axios.get('https://discord.com/api/v10/users/@me/guilds', {
      headers: { Authorization: authToken },
    });

    const guilds = response.data;

    if (guilds.length === 0) {
      return { success: true, count: 0 };
    }

    let leftCount = 0;

    for (let i = 0; i < guilds.length; i++) {
      if (control && control.aborted) break;

      const guild = guilds[i];
      let attempt = 0;

      const leaveServer = async () => {
        attempt++;
        try {
          await axios.delete(
            `https://discord.com/api/v10/users/@me/guilds/${guild.id}`,
            { headers: { Authorization: authToken } },
          );
          leftCount++;
        } catch (error) {
          if (error.response && error.response.status === 429 && attempt < 5) {
            const retryAfter = (Number(error.response.headers['retry-after']) || 5) * 1000;
            await delay(retryAfter);
            await leaveServer();
          }
        }
      };

      await leaveServer();
      if (onProgress) onProgress(i + 1, guilds.length, guild.name || guild.id);
      await delay(3000);
    }

    return { success: true, count: leftCount };
  } catch (error) {
    return {
      success: false,
      error: error.response && error.response.data
        ? JSON.stringify(error.response.data)
        : error.message,
    };
  }
}

module.exports = { LeaveAllServers };
