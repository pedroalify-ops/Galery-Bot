'use strict';

const { MessageFlags } = require('discord.js');
const ui = require('../ui');

function errorBox(message) {
  return ui.container({
    color: 0xed4245,
    title: 'Erro',
    description: message,
  });
}

async function safeError(interaction, error) {
  const message = (error && error.message) || 'Erro inesperado.';

  try {
    if (interaction.deferred || interaction.replied) {
      try {
        await interaction.editReply({ components: [errorBox(message)], flags: ui.V2 });
        return;
      } catch (e) {
        
      }

      await interaction.followUp(ui.payload(errorBox(message), { ephemeral: true }));
      return;
    }

    if (interaction.isRepliable()) {
      await interaction.reply(ui.payload(errorBox(message), { ephemeral: true }));
    }
  } catch (e) {
    
  }
}

async function ephemeral(interaction, payload) {
  return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

module.exports = { safeError, ephemeral };
