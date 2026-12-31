'use strict';

const {
  ActionRowBuilder,
  CheckboxBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const assets = require('./assets');
const { LIMITS } = require('./validator');

function input(id, label, {
  style = TextInputStyle.Short,
  required = false,
  placeholder = '',
  value = '',
  maxLength = 4000,
} = {}) {
  const field = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label.slice(0, 45))
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(maxLength);
  if (placeholder) field.setPlaceholder(placeholder.slice(0, 100));
  if (value !== undefined && value !== null && String(value).length > 0) {
    field.setValue(String(value).slice(0, maxLength));
  }
  return new ActionRowBuilder().addComponents(field);
}






function labeledText(id, label, description, {
  style = TextInputStyle.Short,
  required = false,
  placeholder = '',
  value = '',
  maxLength = 4000,
} = {}) {
  const field = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(maxLength);
  if (placeholder) field.setPlaceholder(String(placeholder).slice(0, 100));
  if (value !== undefined && value !== null && String(value).length > 0) {
    field.setValue(String(value).slice(0, maxLength));
  }
  const wrap = new LabelBuilder().setLabel(label.slice(0, 45)).setTextInputComponent(field);
  if (description) wrap.setDescription(description.slice(0, 100));
  return wrap;
}

function labeledUpload(id, label, description, { max = 1, required = false } = {}) {
  const field = new FileUploadBuilder()
    .setCustomId(id)
    .setMinValues(required ? 1 : 0)
    .setMaxValues(max)
    .setRequired(required);
  const wrap = new LabelBuilder().setLabel(label.slice(0, 45)).setFileUploadComponent(field);
  if (description) wrap.setDescription(description.slice(0, 100));
  return wrap;
}

function labeledSelect(id, label, description, options, selected) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(id)
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(options.map((opt) => new StringSelectMenuOptionBuilder()
      .setValue(opt.value)
      .setLabel(opt.label)
      .setDefault(opt.value === selected)));
  const wrap = new LabelBuilder().setLabel(label.slice(0, 45)).setStringSelectMenuComponent(menu);
  if (description) wrap.setDescription(description.slice(0, 100));
  return wrap;
}

function labeledCheckbox(id, label, description) {
  const wrap = new LabelBuilder()
    .setLabel(label.slice(0, 45))
    .setCheckboxComponent(new CheckboxBuilder().setCustomId(id));
  if (description) wrap.setDescription(description.slice(0, 100));
  return wrap;
}

const POSITION_OPTIONS = [
  { value: 'top', label: 'Topo (Header)' },
  { value: 'bottom', label: 'Final (Footer)' },
];

 
function uploadedList(fields, id) {
  try {
    const files = fields.getUploadedFiles(id);
    return files ? [...files.values()] : [];
  } catch {
    return [];
  }
}

function checked(fields, id) {
  try {
    return Boolean(fields.getCheckbox(id));
  } catch {
    return false;
  }
}

function selected(fields, id, fallback) {
  try {
    const values = fields.getStringSelectValues(id);
    return values && values[0] ? values[0] : fallback;
  } catch {
    return fallback;
  }
}

function buildBlockModal(categoryId, blockType, existing = null) {
  const suffix = existing && existing.id ? `edit:${existing.id}` : `new:${blockType}`;
  const customId = `editor:modal:${categoryId}:${suffix}`;
  const editing = Boolean(existing);

  switch (blockType) {
    case 'text_section': {
      const modal = new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar Texto / Seção' : 'Adicionar Texto / Seção')
        .addLabelComponents(
          labeledText('content', 'Texto (markdown)', 'Texto principal do painel', {
            style: TextInputStyle.Paragraph,
            required: true,
            value: existing?.content || '',
            placeholder: '# Título\nSua mensagem aqui...',
            maxLength: LIMITS.MAX_TEXT_BLOCK_CHARS,
          }),
          labeledUpload(
            'thumb',
            'Thumbnail (upload)',
            editing && (existing?.thumbFile || existing?.thumbUrl)
              ? 'Opcional: envie 1 imagem para trocar a atual'
              : 'Opcional: envie 1 imagem para ficar ao lado do texto',
          ),
          labeledText('buttonLabel', 'Botão lateral (label)', 'Opcional: texto do botão lateral (Link)', {
            value: existing?.buttonLabel || '',
            maxLength: 80,
          }),
          labeledText('buttonUrl', 'Botão lateral (URL)', 'Opcional: link do botão lateral', {
            value: existing?.buttonUrl || '',
            placeholder: 'https://...',
            maxLength: 500,
          }),
        );
      if (editing && (existing?.thumbFile || existing?.thumbUrl)) {
        modal.addLabelComponents(labeledCheckbox('removeThumb', 'Remover thumbnail', 'Marque para tirar a thumbnail atual'));
      }
      return modal;
    }

    case 'gallery': {
      const modal = new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar Galeria (até 10)' : 'Adicionar Galeria (até 10)')
        .addLabelComponents(
          labeledUpload(
            'files',
            'Upload (opcional)',
            editing && existing?.files?.length
              ? `Já há ${existing.files.length} enviada(s); novas entram junto (máx. 10).`
              : 'Envie até 10 imagens/gifs (PNG/JPG/GIF/WEBP).',
            { max: 10 },
          ),
          labeledText('urls', 'Links de imagens (opcional)', 'Cole links de imagens (um por linha). Pode usar junto com upload.', {
            style: TextInputStyle.Paragraph,
            value: Array.isArray(existing?.urls) ? existing.urls.join('\n') : '',
            placeholder: 'https://exemplo.com/imagem1.png\nhttps://exemplo.com/imagem2.png',
            maxLength: 3500,
          }),
          labeledSelect(
            'position',
            'Posição da imagem',
            'Escolha onde a galeria ficará no painel',
            POSITION_OPTIONS,
            existing?.position === 'bottom' ? 'bottom' : 'top',
          ),
        );
      if (editing && existing?.files?.length) {
        modal.addLabelComponents(labeledCheckbox('clearFiles', 'Remover imagens enviadas', 'Marque para apagar os uploads atuais'));
      }
      return modal;
    }

    case 'separator':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar Separador' : 'Adicionar Separador')
        .addLabelComponents(
          labeledSelect('kind', 'Tipo', 'Escolha se terá linha divisória', [
            { value: 'line', label: 'Com linha' },
            { value: 'blank', label: 'Sem linha' },
          ], existing && existing.divider === false ? 'blank' : 'line'),
          labeledSelect('spacing', 'Espaçamento', 'Define o tamanho do espaçamento', [
            { value: 'small', label: 'Pequeno' },
            { value: 'large', label: 'Grande' },
          ], existing?.spacing === 'large' ? 'large' : 'small'),
        );

    case 'text':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar bloco de texto' : 'Adicionar texto')
        .addComponents(
          input('content', 'Conteúdo (Markdown suportado)', {
            style: TextInputStyle.Paragraph,
            required: true,
            value: existing?.content || '',
            placeholder: '# Título\nSua mensagem aqui...',
            maxLength: 3500,
          }),
        );

    case 'image':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar imagem' : 'Adicionar imagem')
        .addComponents(
          input('url', 'URL da imagem (http/https)', {
            required: true,
            value: existing?.url || '',
            placeholder: 'https://exemplo.com/imagem.png',
            maxLength: 500,
          }),
          input('alt', 'Descrição alternativa (opcional)', {
            required: false,
            value: existing?.alt || '',
            maxLength: 200,
          }),
        );

    case 'section':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar seção' : 'Adicionar seção')
        .addComponents(
          input('title', 'Título (opcional)', {
            required: false,
            value: existing?.title || '',
            maxLength: 200,
          }),
          input('content', 'Texto da seção', {
            style: TextInputStyle.Paragraph,
            required: true,
            value: existing?.content || '',
            maxLength: 2000,
          }),
          input('buttonLabel', 'Rótulo do botão link (opcional)', {
            required: false,
            value: existing?.buttonLabel || '',
            maxLength: 80,
          }),
          input('buttonUrl', 'URL do botão link (opcional)', {
            required: false,
            value: existing?.buttonUrl || '',
            placeholder: 'https://...',
            maxLength: 500,
          }),
        );

    case 'thumbnail_section':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar seção com thumbnail' : 'Adicionar seção com thumbnail')
        .addComponents(
          input('title', 'Título (opcional)', {
            required: false,
            value: existing?.title || '',
            maxLength: 200,
          }),
          input('content', 'Texto da seção', {
            style: TextInputStyle.Paragraph,
            required: true,
            value: existing?.content || '',
            maxLength: 2000,
          }),
          input('thumbnailUrl', 'URL da thumbnail (http/https)', {
            required: true,
            value: existing?.thumbnailUrl || '',
            placeholder: 'https://exemplo.com/thumb.png',
            maxLength: 500,
          }),
          input('alt', 'Descrição alternativa (opcional)', {
            required: false,
            value: existing?.alt || '',
            maxLength: 200,
          }),
        );

    case 'link_button':
      return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(editing ? 'Editar botão de link' : 'Adicionar botão de link')
        .addComponents(
          input('label', 'Texto do botão', {
            required: true,
            value: existing?.label || '',
            placeholder: 'Abrir site',
            maxLength: 80,
          }),
          input('url', 'URL de destino (http/https)', {
            required: true,
            value: existing?.url || '',
            placeholder: 'https://featx.xyz',
            maxLength: 500,
          }),
          input('description', 'Texto acima do botão (opcional)', {
            style: TextInputStyle.Paragraph,
            required: false,
            value: existing?.description || '',
            maxLength: 500,
          }),
        );

    default:
      return null;
  }
}

function buildColorModal(categoryId, currentColor = '') {
  return new ModalBuilder()
    .setCustomId(`editor:color-modal:${categoryId}`)
    .setTitle('Cor da mensagem do painel')
    .addComponents(
      input('color', 'Cor HEX (vazio para usar a cor global)', {
        required: false,
        value: currentColor || '',
        placeholder: '#610D8B',
        maxLength: 7,
      }),
    );
}




 
async function parseBlockModalSubmission(blockType, fields, existing = null) {
  switch (blockType) {
    case 'text_section': {
      const block = {
        type: 'text_section',
        content: fields.getTextInputValue('content').trim(),
        buttonLabel: fields.getTextInputValue('buttonLabel').trim() || undefined,
        buttonUrl: fields.getTextInputValue('buttonUrl').trim() || undefined,
        thumbFile: existing?.thumbFile,
        thumbUrl: existing?.thumbUrl,
      };
      if (checked(fields, 'removeThumb')) {
        block.thumbFile = undefined;
        block.thumbUrl = undefined;
      }
      const [thumb] = uploadedList(fields, 'thumb');
      if (thumb) {
        block.thumbFile = await assets.saveAttachment(thumb);
        block.thumbUrl = undefined;
      }
      return block;
    }
    case 'gallery': {
      const urls = fields.getTextInputValue('urls')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      let files = checked(fields, 'clearFiles') ? [] : [...(existing?.files || [])];
      const room = Math.max(0, LIMITS.MAX_GALLERY_ITEMS - files.length - urls.length);
      const incoming = uploadedList(fields, 'files');
      if (incoming.length > room) {
        throw new Error(`A galeria aceita no máximo ${LIMITS.MAX_GALLERY_ITEMS} imagens (envio + links). Cabem mais ${room}.`);
      }
      for (const attachment of incoming) files.push(await assets.saveAttachment(attachment));
      return {
        type: 'gallery',
        urls,
        files,
        position: selected(fields, 'position', 'top') === 'bottom' ? 'bottom' : 'top',
      };
    }
    case 'separator': {
      
      let divider;
      let spacing;
      try {
        divider = selected(fields, 'kind', 'line') !== 'blank';
        spacing = selected(fields, 'spacing', 'small') === 'large' ? 'large' : 'small';
      } catch {
        divider = true;
        spacing = 'small';
      }
      return { type: 'separator', divider, spacing };
    }
    case 'text':
      return {
        type: 'text',
        content: fields.getTextInputValue('content').trim(),
      };
    case 'image':
      return {
        type: 'image',
        url: fields.getTextInputValue('url').trim(),
        alt: fields.getTextInputValue('alt').trim() || undefined,
      };
    case 'section':
      return {
        type: 'section',
        title: fields.getTextInputValue('title').trim() || undefined,
        content: fields.getTextInputValue('content').trim(),
        buttonLabel: fields.getTextInputValue('buttonLabel').trim() || undefined,
        buttonUrl: fields.getTextInputValue('buttonUrl').trim() || undefined,
      };
    case 'thumbnail_section':
      return {
        type: 'thumbnail_section',
        title: fields.getTextInputValue('title').trim() || undefined,
        content: fields.getTextInputValue('content').trim(),
        thumbnailUrl: fields.getTextInputValue('thumbnailUrl').trim(),
        alt: fields.getTextInputValue('alt').trim() || undefined,
      };
    case 'link_button':
      return {
        type: 'link_button',
        label: fields.getTextInputValue('label').trim(),
        url: fields.getTextInputValue('url').trim(),
        description: fields.getTextInputValue('description').trim() || undefined,
      };
    default:
      return null;
  }
}

module.exports = {
  buildBlockModal,
  buildColorModal,
  parseBlockModalSubmission,
};
