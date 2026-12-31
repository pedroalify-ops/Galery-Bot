'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const { toColor } = require('../../ui');
const { isValidHttpUrl } = require('./validator');
const assets = require('./assets');

function safeText(content) {
  const str = String(content || '').trim();
  return new TextDisplayBuilder().setContent(str || ' ');
}

function buildBlockComponents(container, block) {
  if (!block || typeof block !== 'object') return;

  switch (block.type) {
    case 'text': {
      const content = String(block.content || '').trim();
      if (!content) return;
      container.addTextDisplayComponents(safeText(content));
      return;
    }

    case 'separator': {
      const sep = new SeparatorBuilder()
        .setDivider(block.divider !== false)
        .setSpacing(block.spacing === 'large' ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
      container.addSeparatorComponents(sep);
      return;
    }

    case 'image': {
      if (!isValidHttpUrl(block.url)) return;
      const item = new MediaGalleryItemBuilder().setURL(String(block.url).trim());
      if (block.alt) item.setDescription(String(block.alt).slice(0, 1024));
      container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(item));
      return;
    }

    case 'gallery': {
      
      const uploaded = (Array.isArray(block.files) ? block.files : [])
        .filter((file) => assets.exists(file))
        .map((file) => `attachment://${file}`);
      const links = (Array.isArray(block.urls) ? block.urls : [])
        .map((u) => String(u || '').trim())
        .filter(isValidHttpUrl);
      const urls = [...uploaded, ...links].slice(0, 10);
      if (!urls.length) return;
      const gallery = new MediaGalleryBuilder();
      for (const url of urls) {
        gallery.addItems(new MediaGalleryItemBuilder().setURL(url));
      }
      container.addMediaGalleryComponents(gallery);
      return;
    }

    case 'text_section': {
      const content = String(block.content || '').trim();
      if (!content) return;

      const thumbUrl = block.thumbFile && assets.exists(block.thumbFile)
        ? `attachment://${block.thumbFile}`
        : (isValidHttpUrl(block.thumbUrl) ? String(block.thumbUrl).trim() : null);
      const hasButton = Boolean(block.buttonLabel && isValidHttpUrl(block.buttonUrl));
      const makeButton = () => new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel(String(block.buttonLabel).slice(0, 80))
        .setURL(String(block.buttonUrl).trim());

      if (thumbUrl) {
        
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(safeText(content))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbUrl)),
        );
        if (hasButton) container.addActionRowComponents(new ActionRowBuilder().addComponents(makeButton()));
      } else if (hasButton) {
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(safeText(content))
            .setButtonAccessory(makeButton()),
        );
      } else {
        container.addTextDisplayComponents(safeText(content));
      }
      return;
    }

    case 'section': {
      const textBody = [
        block.title ? `## ${String(block.title).trim()}` : '',
        String(block.content || '').trim(),
      ].filter(Boolean).join('\n');
      if (!textBody) return;

      if (block.buttonUrl && block.buttonLabel && isValidHttpUrl(block.buttonUrl)) {
        const sec = new SectionBuilder()
          .addTextDisplayComponents(safeText(textBody))
          .setButtonAccessory(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel(String(block.buttonLabel).slice(0, 80))
              .setURL(String(block.buttonUrl).trim()),
          );
        container.addSectionComponents(sec);
      } else {
        container.addTextDisplayComponents(safeText(textBody));
      }
      return;
    }

    case 'thumbnail_section': {
      const textBody = [
        block.title ? `## ${String(block.title).trim()}` : '',
        String(block.content || '').trim(),
      ].filter(Boolean).join('\n');
      if (!textBody) return;

      if (isValidHttpUrl(block.thumbnailUrl)) {
        const thumb = new ThumbnailBuilder().setURL(String(block.thumbnailUrl).trim());
        if (block.alt) thumb.setDescription(String(block.alt).slice(0, 1024));
        const sec = new SectionBuilder()
          .addTextDisplayComponents(safeText(textBody))
          .setThumbnailAccessory(thumb);
        container.addSectionComponents(sec);
      } else {
        container.addTextDisplayComponents(safeText(textBody));
      }
      return;
    }

    case 'link_button': {
      if (!block.label || !isValidHttpUrl(block.url)) return;
      const btn = new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel(String(block.label).slice(0, 80))
        .setURL(String(block.url).trim());
      if (block.description) {
        container.addTextDisplayComponents(safeText(block.description));
      }
      container.addActionRowComponents(new ActionRowBuilder().addComponents(btn));
      return;
    }

    default:
      return;
  }
}









 
function renderDocumentContainer(doc, {
  fallbackColor = '#610D8B',
  preview = false,
  fixedRows = [],
} = {}) {
  const color = toColor((doc && doc.color) || fallbackColor, 0x610d8b);
  const container = new ContainerBuilder().setAccentColor(color);
  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];

  if (!blocks.length) {
    if (preview) {
      container.addTextDisplayComponents(
        safeText('Nenhum bloco ainda. Adicione um texto, imagem ou separador.'),
      );
    } else {
      container.addTextDisplayComponents(
        safeText('## Featx Systems\nSelecione uma opção abaixo para começar.'),
      );
    }
  } else {
    for (const block of blocks) {
      try {
        buildBlockComponents(container, block);
      } catch (error) {
        if (preview) {
          container.addTextDisplayComponents(
            safeText(`⚠️ Erro ao renderizar bloco \`${block.type}\`: ${error.message}`),
          );
        }
      }
    }
  }

  
  
  const rows = fixedRows.filter(Boolean);
  if (rows.length) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Large),
    );
  }
  for (const row of rows) container.addActionRowComponents(row);

  return container;
}

 
function collectAssetFiles(blocks) {
  return assets.filesOfBlocks(blocks).map((file) => assets.attachmentFor(file));
}

const BLOCK_TYPE_LABELS = {
  text_section: 'Texto / Seção',
  text: 'Texto',
  image: 'Imagem',
  gallery: 'Galeria de imagens',
  separator: 'Separador',
  section: 'Seção',
  thumbnail_section: 'Seção com thumbnail',
  link_button: 'Botão de link',
};

function summarizeBlock(block, index) {
  const label = BLOCK_TYPE_LABELS[block?.type] || block?.type || 'Bloco';
  let preview = '';
  if (block?.type === 'text' || block?.type === 'section' || block?.type === 'thumbnail_section' || block?.type === 'text_section') {
    preview = String(block.title || block.content || '').replace(/\s+/g, ' ').trim();
  } else if (block?.type === 'image') {
    preview = String(block.alt || block.url || '').trim();
  } else if (block?.type === 'gallery') {
    const count = (Array.isArray(block.urls) ? block.urls.length : 0)
      + (Array.isArray(block.files) ? block.files.length : 0);
    preview = `${count} imagem(ns)`;
  } else if (block?.type === 'link_button') {
    preview = String(block.label || block.url || '').trim();
  } else if (block?.type === 'separator') {
    preview = block.divider === false ? 'espaço invisível' : 'linha divisória';
  }
  const short = preview.length > 48 ? `${preview.slice(0, 45)}...` : preview;
  return {
    label: `#${index + 1} · ${label}`.slice(0, 100),
    description: (short || 'Sem resumo').slice(0, 100),
  };
}

module.exports = {
  renderDocumentContainer,
  buildBlockComponents,
  collectAssetFiles,
  summarizeBlock,
  BLOCK_TYPE_LABELS,
};
