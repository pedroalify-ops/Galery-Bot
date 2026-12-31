'use strict';

const fs = require('fs');
const path = require('path');
const {
  AttachmentBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const config = require('../config');
const ui = require('../ui');
const { emojiFor } = require('../emojis');
const { DEFAULT_DESCRIPTION } = require('./source');

const BANNER_NAMES = ['banner.png', 'banner.jpg', 'banner.jpeg', 'banner.gif', 'banner.webp'];

function findLocalBanner() {
  const folder = path.join(__dirname, '..', '..', 'assets');
  for (const name of BANNER_NAMES) {
    const file = path.join(folder, name);
    if (fs.existsSync(file)) return { file, name };
  }
  return null;
}

const CATEGORY_OPTIONS = [
  {
    value: 'auth',
    label: 'Conectar',
    description: 'Vincule ou altere sua conta',
  },
  {
    value: 'logout',
    label: 'Desconectar',
    description: 'Encerre a sessão e remova a conta salva',
  },
];

const COMMAND_OPTIONS = [
  {
    value: 'richpresence',
    label: 'Rich Presence',
    description: 'Personalize a atividade exibida na sua conta',
  },
  {
    value: 'farmcall',
    label: 'Farm Call',
    description: 'Mantenha sua conta conectada em um canal de voz',
  },
  {
    value: 'cleardms',
    label: 'Limpar Mensagens (CL)',
    description: 'Apague suas mensagens em DMs',
  },
  {
    value: 'cleardmsall',
    label: 'Limpar todas as DMs',
    description: 'Apague suas mensagens em todas as DMs',
  },
  {
    value: 'leaveall',
    label: 'Sair de Servidores',
    description: 'Saia de todos os servidores',
  },
  {
    value: 'removefriends',
    label: 'Remover Amigos',
    description: 'Remova todos os amigos',
  },
  {
    value: 'opendms',
    label: 'Abrir DMs',
    description: 'Abra uma DM com todos os amigos',
  },
  {
    value: 'closedms',
    label: 'Fechar DMs',
    description: 'Feche todas as conversas privadas',
  },
  {
    value: 'triggerclear',
    label: 'Trigger Clear',
    description: 'Apague suas mensagens ao digitar uma palavra',
  },
];

function commandMenu() {
  const authOption = new StringSelectMenuOptionBuilder()
    .setLabel('Autenticar')
    .setDescription('Vincule ou altere sua conta')
    .setValue('auth')
    .setEmoji(emojiFor('auth'));

  const logoutOption = new StringSelectMenuOptionBuilder()
    .setLabel('Desconectar')
    .setDescription('Encerre a sessão e remova a conta salva')
    .setValue('logout')
    .setEmoji(emojiFor('logout'));

  return new StringSelectMenuBuilder()
    .setCustomId('panel:commands')
    .setPlaceholder('Selecione uma opção')
    .addOptions(
      authOption,
      logoutOption,
      ...COMMAND_OPTIONS.map((option) => {
        const item = new StringSelectMenuOptionBuilder()
          .setLabel(option.label)
          .setDescription(option.description)
          .setValue(option.value)
          .setEmoji(emojiFor(option.value));
        return item;
      }),
    );
}

function buildPanel({
  session, prefs, linkedAccount = null, description,
} = {}) {
  const color = (prefs && prefs.panelColor) || config.panelColor;
  const footer = (prefs && prefs.panelFooter) || config.panelFooter;

  const banner = (prefs && prefs.panelBanner) || config.panelBanner;
  let bannerUrl = banner || null;
  let localBanner = null;

  if (!bannerUrl) {
    localBanner = findLocalBanner();
    if (localBanner) bannerUrl = `attachment://${localBanner.name}`;
  }

  const fields = [];

  
  
  
  const panelText = (typeof description === 'string' && description.trim())
    ? description.trim()
    : DEFAULT_DESCRIPTION;

  
  let accountInfo = null;
  let accountThumbnail = null;

  if (session) {
    accountInfo = `**Conta conectada:** ${session.tag}\n**ID da conta:** \`${session.userId}\``;
    accountThumbnail = session.avatar;
  } else if (linkedAccount) {
    accountInfo = `**Conta salva:** ${linkedAccount.tag || linkedAccount.username}\n**ID da conta:** \`${linkedAccount.user_id}\`\n-# Sessão inativa — será reconectada automaticamente ao usar uma ferramenta.`;
    accountThumbnail = linkedAccount.avatar || null;
  }

  const box = ui.container({
    color,
    title: 'PAINEL',
    description: panelText,
    fields,
    thumbnail: accountThumbnail,
    banner: bannerUrl,
    footer,
    rows: [ui.row(commandMenu())],
  });

  
  if (accountInfo) {
    box.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
    box.addTextDisplayComponents(new TextDisplayBuilder().setContent(accountInfo));
  }

  const payload = ui.payload(box, { ephemeral: false });

  if (localBanner) {
    payload.files = [new AttachmentBuilder(localBanner.file, { name: localBanner.name })];
  }

  return payload;
}

module.exports = {
  buildPanel,
  commandMenu,
  CATEGORY_OPTIONS,
  COMMAND_OPTIONS,
  OPTIONS: [...CATEGORY_OPTIONS, ...COMMAND_OPTIONS],
};
