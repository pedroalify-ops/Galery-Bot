'use strict';

const axios = require('axios');




 
async function RemoveFriend(authToken, friendId) {
  await axios.delete(`https://discord.com/api/v10/users/@me/relationships/${friendId}`, {
    headers: { Authorization: authToken },
  });
}

async function RemoveFriends(authToken, onProgress, control) {
  try {
    const response = await axios.get('https://discord.com/api/v10/users/@me/relationships', {
      headers: { Authorization: authToken },
    });

    const relationships = response.data;
    const friends = relationships.filter((friend) => friend.type === 1);

    if (friends.length === 0) {
      return { success: true, count: 0, message: 'Nenhum amigo para remover.' };
    }

    let removedCount = 0;
    for (let i = 0; i < friends.length; i++) {
      if (control && control.aborted) break;
      const friend = friends[i];
      try {
        await RemoveFriend(authToken, friend.id);
        removedCount++;
        await new Promise((resolve) => setTimeout(resolve, 650));
      } catch (error) {
        
      }
      if (onProgress) {
        const user = friend.user || {};
        onProgress(i + 1, friends.length, user.global_name || user.username || friend.id);
      }
    }

    return { success: true, count: removedCount };
  } catch (error) {
    return { success: false, error: 'Falha ao obter a lista de amigos.' };
  }
}

module.exports = { RemoveFriends, RemoveFriend };
