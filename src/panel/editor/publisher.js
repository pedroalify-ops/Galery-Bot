'use strict';

const { MessageFlags, PermissionsBitField } = require('discord.js');
const storage = require('./storage');
const { renderDocumentContainer, collectAssetFiles } = require('./renderer');
const { validateMessage } = require('./validator');





 
async function publishCategoryPanelUnsafe({
  client,
  guildId,
  categoryId,
  channelId,
  fallbackColor = '#610D8B',
  fixedRows = [],
  fixedComponents = 3,
  doc = null,
}) {
  if (!client) throw new Error('Client do bot indisponível.');
  if (!channelId) throw new Error('Defina o canal do painel antes de enviar.');

  const channel = client.channels.cache.get(channelId)
    || await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased || !channel.isTextBased()) {
    throw new Error('Canal do painel inválido ou inacessível.');
  }

  if (channel.guild && client.user) {
    const me = channel.guild.members.me
      || await channel.guild.members.fetchMe().catch(() => null);
    if (me) {
      const perms = channel.permissionsFor(me);
      if (perms && !perms.has(PermissionsBitField.Flags.SendMessages)) {
        throw new Error(`O bot não tem permissão de enviar mensagens em <#${channel.id}>.`);
      }
      if (perms && !perms.has(PermissionsBitField.Flags.ViewChannel)) {
        throw new Error(`O bot não tem permissão de ver o canal <#${channel.id}>.`);
      }
    }
  }

  const targetDoc = doc || storage.getSaved(guildId, categoryId);
  const check = validateMessage(targetDoc, { fixedComponents });
  if (!check.valid) {
    throw new Error(check.errors.join('\n'));
  }

  const container = renderDocumentContainer(targetDoc, {
    fallbackColor,
    preview: false,
    fixedRows,
  });

  const payload = {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    files: collectAssetFiles(targetDoc.blocks),
    
    attachments: [],
    allowedMentions: { parse: [] },
  };

  const publishedRef = storage.getPublishedRef(guildId, categoryId);
  if (publishedRef && publishedRef.channelId === channel.id && publishedRef.messageId) {
    try {
      const existing = await channel.messages.fetch(publishedRef.messageId);
      if (existing) {
        const edited = await existing.edit(payload);
        storage.markPublished(guildId, categoryId, channel.id, edited.id);
        return { action: 'updated', message: edited, channel };
      }
    } catch {
      
    }
  }

  const sent = await channel.send(payload);
  storage.markPublished(guildId, categoryId, channel.id, sent.id);
  return { action: 'created', message: sent, channel };
}




const publishQueues = new Map();

function publishCategoryPanel(options) {
  const key = `${options.guildId || 'global'}:${options.categoryId}`;
  const previous = publishQueues.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(() => publishCategoryPanelUnsafe(options));
  const tail = run.catch(() => {});
  publishQueues.set(key, tail);
  tail.then(() => {
    if (publishQueues.get(key) === tail) publishQueues.delete(key);
  });
  return run;
}

module.exports = {
  publishCategoryPanel,
};
