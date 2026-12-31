'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} = require('discord.js');
const { summarizeBlock } = require('./renderer');

const ADD_OPTIONS = [
  { value: 'text_section', label: 'Texto / Seção (com thumb/botão)', description: 'Adiciona texto (opcional com thumbnail e botão lateral)' },
  { value: 'gallery', label: 'Galeria (imagens na embed)', description: 'Adiciona até 10 imagens (upload ou links)' },
  { value: 'separator', label: 'Separador (linha/espaço)', description: 'Adiciona separador com/sem linha' },
  { value: 'reset', label: 'Resetar tudo', description: 'Limpa todas as configurações da embed' },
];

function addItemSelect(categoryId) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`editor:add:${categoryId}`)
      .setPlaceholder('Adicionar item')
      .addOptions(
        ADD_OPTIONS.map((opt) =>
          new StringSelectMenuOptionBuilder()
            .setValue(opt.value)
            .setLabel(opt.label)
            .setDescription(opt.description),
        ),
      ),
  );
}

const EDIT_PAGE_SIZE = 23; 

function editItemSelect(categoryId, blocks, { page = 0, selectedId = null } = {}) {
  const safeBlocks = Array.isArray(blocks) ? blocks : [];
  const select = new StringSelectMenuBuilder()
    .setCustomId(`editor:edit-select:${categoryId}`)
    .setPlaceholder(safeBlocks.length ? 'Editar item' : 'Nenhum bloco para editar');

  if (!safeBlocks.length) {
    select
      .setDisabled(true)
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setValue('__none__')
          .setLabel('Nenhum bloco adicionado')
          .setDescription('Use "Adicionar item" acima'),
      );
    return new ActionRowBuilder().addComponents(select);
  }

  const paged = safeBlocks.length > 25;
  const totalPages = paged ? Math.ceil(safeBlocks.length / EDIT_PAGE_SIZE) : 1;
  const current = paged ? Math.min(Math.max(0, page), totalPages - 1) : 0;
  const start = paged ? current * EDIT_PAGE_SIZE : 0;
  const slice = paged ? safeBlocks.slice(start, start + EDIT_PAGE_SIZE) : safeBlocks;

  const options = [];
  if (paged && current > 0) {
    options.push(new StringSelectMenuOptionBuilder().setValue('__prev__').setLabel('« Blocos anteriores'));
  }
  slice.forEach((block, i) => {
    const summary = summarizeBlock(block, start + i);
    options.push(
      new StringSelectMenuOptionBuilder()
        .setValue(String(block.id))
        .setLabel(summary.label)
        .setDescription(summary.description)
        .setDefault(Boolean(selectedId) && block.id === selectedId),
    );
  });
  if (paged && current < totalPages - 1) {
    options.push(new StringSelectMenuOptionBuilder().setValue('__next__').setLabel('Próximos blocos »'));
  }
  if (paged) select.setPlaceholder(`Editar item (página ${current + 1}/${totalPages})`);
  select.addOptions(options);

  return new ActionRowBuilder().addComponents(select);
}

function mainEditorButtons(categoryId, { dirty = false, canSend = true } = {}) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`editor:back:${categoryId}`)
      .setLabel('Voltar')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`editor:color:${categoryId}`)
      .setLabel('Cor')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`editor:save:${categoryId}`)
      .setLabel(dirty ? 'Salvar*' : 'Salvar')
      .setStyle(dirty ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`editor:send:${categoryId}`)
      .setLabel('Enviar')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canSend),
  );
}

function blockActionButtons(categoryId, blockId, index, total) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`editor:block-edit:${categoryId}:${blockId}`)
      .setLabel('Editar')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`editor:block-dup:${categoryId}:${blockId}`)
      .setLabel('Duplicar')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`editor:block-up:${categoryId}:${blockId}`)
      .setLabel('Subir')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(index <= 0),
    new ButtonBuilder()
      .setCustomId(`editor:block-down:${categoryId}:${blockId}`)
      .setLabel('Descer')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(index < 0 || index >= total - 1),
    new ButtonBuilder()
      .setCustomId(`editor:block-del:${categoryId}:${blockId}`)
      .setLabel('Excluir')
      .setStyle(ButtonStyle.Danger),
  );
}

module.exports = {
  ADD_OPTIONS,
  addItemSelect,
  editItemSelect,
  mainEditorButtons,
  blockActionButtons,
};
