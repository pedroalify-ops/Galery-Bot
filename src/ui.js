'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');

const V2 = MessageFlags.IsComponentsV2;
const V2_EPHEMERAL = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

 
function isEphemeralMessage(interaction) {
  const flags = interaction && interaction.message && interaction.message.flags;
  return Boolean(flags && typeof flags.has === 'function' && flags.has(MessageFlags.Ephemeral));
}

function text(content) {
  return new TextDisplayBuilder().setContent(String(content));
}

function field(name, value) {
  return text(`**${name}**\n${value}`);
}

function divider(withDivider = true) {
  return new SeparatorBuilder().setDivider(withDivider);
}

function row(...components) {
  return new ActionRowBuilder().addComponents(...components);
}

function gallery(url) {
  return new MediaGalleryBuilder().addItems((item) => item.setURL(url));
}

 
function toColor(value, fallback = 0xfdfdfd) {
  if (Array.isArray(value) && value.length === 3) {
    const [r, g, b] = value.map((item) => Math.max(0, Math.min(255, Number(item) || 0)));
    return (r << 16) + (g << 8) + b;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(0xffffff, Math.round(value)));
  }

  const hex = String(value || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(hex)) return parseInt(hex, 16);
  return fallback;
}




 
function container({
  color = 0xfdfdfd,
  title,
  description,
  fields = [],
  thumbnail,
  banner,
  footer,
  rows = [],
} = {}) {
  
  const box = new ContainerBuilder().setAccentColor(0xffffff);

  if (title) {
    const heading = text(`# ${title}`);
    if (thumbnail) {
      const head = new SectionBuilder()
        .addTextDisplayComponents(heading)
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail));
      box.addSectionComponents(head);
    } else {
      box.addTextDisplayComponents(heading);
    }
    box.addSeparatorComponents(divider(true));
  }

  if (description) {
    box.addTextDisplayComponents(text(description));
  }

  for (const item of fields) {
    if (!item || item.value === undefined || item.value === null || item.value === '') continue;
    box.addTextDisplayComponents(field(item.name, item.value));
  }

  if (banner) {
    box.addMediaGalleryComponents(gallery(banner));
  }

  if (footer) {
    box.addSeparatorComponents(divider(false));
    box.addTextDisplayComponents(text(`-# ${footer}`));
  }

  
  
  if (rows.some(Boolean) && (description || fields.length || banner || footer || title)) {
    box.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Large));
  }

  for (const actionRow of rows) {
    if (actionRow) box.addActionRowComponents(actionRow);
  }

  return box;
}

function payload(box, { ephemeral = true } = {}) {
  return {
    components: Array.isArray(box) ? box : [box],
    flags: ephemeral ? V2_EPHEMERAL : V2,
  };
}

function components(box) {
  return Array.isArray(box) ? box : [box];
}











 
async function respond(interaction, box, {
  ephemeral = true,
  update = false,
  allowPublicUpdate = false,
} = {}) {
  const items = components(box);

  
  if (interaction.replied || interaction.deferred) {
    try {
      return await interaction.editReply(payload(items, { ephemeral }));
    } catch (error) {
      try {
        return await interaction.followUp(payload(items, { ephemeral }));
      } catch (e) {
        return null; 
      }
    }
  }

  if (update) {
    const messageFlags = interaction.message && interaction.message.flags;
    const isV2 = Boolean(messageFlags && messageFlags.has(MessageFlags.IsComponentsV2));
    const messageEphemeral = isEphemeralMessage(interaction);
    const canUpdateInPlace = messageEphemeral || allowPublicUpdate === true;

    if (isV2 && canUpdateInPlace) {
      try {
        return await interaction.update({
          components: items,
          flags: messageEphemeral ? V2_EPHEMERAL : V2,
        });
      } catch (error) {
        
      }
    }
  }

  try {
    return await interaction.reply(payload(items, { ephemeral }));
  } catch (error) {
    try {
      return await interaction.editReply(payload(items, { ephemeral }));
    } catch (e) {
      try {
        return await interaction.followUp(payload(items, { ephemeral }));
      } catch (expired) {
        return null; 
      }
    }
  }
}




 
async function send(interaction, payloadOptions) {
  try {
    if (interaction.replied || interaction.deferred) {
      return await interaction.editReply(payloadOptions);
    }
    return await interaction.reply(payloadOptions);
  } catch (error) {
    try {
      return await interaction.followUp(payloadOptions);
    } catch (expired) {
      return null; 
    }
  }
}





 
async function deferUpdateOrEphemeral(interaction) {
  if (interaction.deferred || interaction.replied) return;
  if (isEphemeralMessage(interaction)) {
    await interaction.deferUpdate();
  } else {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }
}

 
async function edit(interaction, box) {
  const payloadOptions = { components: components(box), flags: V2_EPHEMERAL };
  try {
    return await interaction.editReply(payloadOptions);
  } catch (error) {
    try {
      return await interaction.followUp(payloadOptions);
    } catch (expired) {
      return null;
    }
  }
}





const MODAL_BUTTON_PREFIX = 'ui:modal:';
const pendingModals = new Map();
const PENDING_MODAL_TTL = 10 * 60_000;

function isAcknowledged(interaction) {
  return Boolean(interaction.replied || interaction.deferred);
}







 
async function openModal(interaction, modal) {
  if (!isAcknowledged(interaction)) {
    return interaction.showModal(modal);
  }

  const key = `${interaction.user.id}:${interaction.id}`;
  pendingModals.set(key, { modal, userId: interaction.user.id, expires: Date.now() + PENDING_MODAL_TTL });
  const timer = setTimeout(() => pendingModals.delete(key), PENDING_MODAL_TTL);
  if (timer.unref) timer.unref();

  const box = container({
    color: 0x2b6cff,
    title: 'Continuar',
    description: 'Clique no botão abaixo para abrir o formulário.',
    rows: [row(
      new ButtonBuilder()
        .setCustomId(`${MODAL_BUTTON_PREFIX}${key}`)
        .setLabel('Abrir formulário')
        .setStyle(ButtonStyle.Primary),
    )],
  });

  try {
    return await interaction.followUp(payload(box, { ephemeral: true }));
  } catch (error) {
    return null; 
  }
}

 
async function handleModalButton(interaction) {
  const cid = interaction.customId || '';
  if (!cid.startsWith(MODAL_BUTTON_PREFIX)) return false;

  const key = cid.slice(MODAL_BUTTON_PREFIX.length);
  const entry = pendingModals.get(key);

  if (!entry || entry.expires < Date.now() || entry.userId !== interaction.user.id) {
    await interaction.reply(payload(container({
      color: 0xfaa61a,
      title: 'Formulário expirado',
      description: 'Abra a opção novamente no painel.',
    }), { ephemeral: true })).catch(() => {});
    return true;
  }

  pendingModals.delete(key);
  await interaction.showModal(entry.modal).catch((error) => {
    console.error('[MODAL] Falha ao abrir formulário:', error.message);
  });
  return true;
}





 
function toViewPayload(view, { ephemeral = false } = {}) {
  if (!view) return null;
  if (Array.isArray(view)) return payload(view, { ephemeral });
  if (view.components && Array.isArray(view.components)) return view;
  return payload(view, { ephemeral });
}





 
async function resetSelectMenu(interaction, buildView) {
  try {
    const messageFlags = interaction.message && interaction.message.flags;
    const wasEphemeral = Boolean(messageFlags && messageFlags.has(MessageFlags.Ephemeral));
    const view = toViewPayload(await buildView(interaction), { ephemeral: wasEphemeral });
    if (!view) return;

    
    if (!isAcknowledged(interaction)) {
      await interaction.update(view);
      return;
    }

    
    
    const editPayload = { ...view, flags: V2 };
    try {
      await interaction.message.edit(editPayload);
    } catch (error) {
      await interaction.webhook.editMessage(interaction.message.id, editPayload);
    }
  } catch (error) {
    
  }
}

async function notifyHandlerError(interaction, error) {
  const body = payload(container({
    color: 0xed4245,
    title: 'Erro ao abrir a opção',
    description: (error && error.message) || 'Erro inesperado.',
  }), { ephemeral: true });
  try {
    if (isAcknowledged(interaction)) await interaction.followUp(body);
    else await interaction.reply(body);
  } catch (e) {
    
  }
}












 
async function handleSelectMenu(interaction, buildView, handleSelection, { skipPreReset, privateView = false } = {}) {
  const value = interaction.values[0];

  
  
  let consumedOriginal = false;
  const originalUpdate = interaction.update.bind(interaction);
  const originalDeferUpdate = interaction.deferUpdate.bind(interaction);
  interaction.update = async (...args) => {
    const result = await originalUpdate(...args);
    consumedOriginal = true;
    return result;
  };
  interaction.deferUpdate = async (...args) => {
    const result = await originalDeferUpdate(...args);
    consumedOriginal = true;
    return result;
  };

  
  
  
  
  
  const messageFlags = interaction.message && interaction.message.flags;
  const messageEphemeral = isEphemeralMessage(interaction);
  const canEditOriginal = messageEphemeral || !privateView;
  const canPreReset = canEditOriginal && !messageEphemeral && !(skipPreReset && skipPreReset(value));
  const preReset = canPreReset
    ? (async () => {
      try {
        const view = toViewPayload(await buildView(interaction), { ephemeral: false });
        if (!view) return false;
        await interaction.message.edit({ ...view, flags: V2 });
        return true;
      } catch (error) {
        return false;
      }
    })()
    : Promise.resolve(false);

  try {
    await handleSelection(interaction, value);
  } catch (error) {
    console.error('[SELECT_MENU] Erro ao executar ação:', error && error.message);
    await notifyHandlerError(interaction, error);
  }

  const reset = await preReset;
  if (canEditOriginal && !consumedOriginal && !reset) {
    await resetSelectMenu(interaction, buildView);
  }
}

module.exports = {
  V2,
  V2_EPHEMERAL,
  isEphemeralMessage,
  text,
  field,
  divider,
  row,
  gallery,
  toColor,
  container,
  payload,
  components,
  respond,
  send,
  edit,
  deferUpdateOrEphemeral,
  handleSelectMenu,
  openModal,
  handleModalButton,
};
