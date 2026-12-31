'use strict';








 

const LIMITS = {
  MAX_COMPONENTS: 40,
  MAX_TEXT_CHARS: 4000,
  MAX_GALLERY_ITEMS: 10,
  MAX_ROW_BUTTONS: 5,
  MAX_TEXT_BLOCK_CHARS: 3500,
  MAX_LABEL_CHARS: 80,
};

const VALID_BLOCK_TYPES = new Set([
  'text',
  'image',
  'gallery',
  'separator',
  'section',
  'thumbnail_section',
  'text_section',
  'link_button',
]);

const HEX_COLOR_RE = /^#?[0-9a-f]{6}$/i;

function isValidHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.startsWith('attachment://')) return trimmed.length > 13;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeHexColor(raw, fallback = null) {
  const value = String(raw || '').trim();
  if (!value) return fallback;
  if (!HEX_COLOR_RE.test(value)) return null;
  return `#${value.replace(/^#/, '').toUpperCase()}`;
}

function countBlockText(block) {
  if (!block || typeof block !== 'object') return 0;
  let total = 0;
  if (block.type === 'text' && block.content) total += Array.from(String(block.content)).length;
  if (block.type === 'section' || block.type === 'thumbnail_section' || block.type === 'text_section') {
    if (block.content) total += Array.from(String(block.content)).length;
    if (block.title) total += Array.from(String(block.title)).length;
  }
  if (block.type === 'link_button' && block.description) {
    total += Array.from(String(block.description)).length;
  }
  return total;
}



 
function countBlockComponents(block) {
  if (!block || typeof block !== 'object') return 0;
  switch (block.type) {
    case 'text':
      return 1; 
    case 'separator':
      return 1; 
    case 'image':
      return 1; 
    case 'gallery':
      return 1; 
    case 'text_section': {
      const hasThumb = Boolean(block.thumbFile || block.thumbUrl);
      const hasButton = Boolean(block.buttonLabel && block.buttonUrl);
      if (hasThumb) return 3 + (hasButton ? 2 : 0); 
      if (hasButton) return 3; 
      return 1; 
    }
    case 'section': {
      let count = 1; 
      count += 1; 
      if (block.buttonUrl && block.buttonLabel) count += 1; 
      return count;
    }
    case 'thumbnail_section':
      return 3; 
    case 'link_button':
      return 2; 
    default:
      return 0;
  }
}




 
function computeStats(blocks, { fixedComponents = 3, fixedTextChars = 0 } = {}) {
  const safeBlocks = Array.isArray(blocks) ? blocks : [];
  let componentCount = 1; 
  let textChars = Math.max(0, Number(fixedTextChars) || 0);

  for (const block of safeBlocks) {
    componentCount += countBlockComponents(block);
    textChars += countBlockText(block);
  }

  componentCount += Math.max(0, Number(fixedComponents) || 0);

  return {
    blocks: safeBlocks.length,
    components: componentCount,
    maxComponents: LIMITS.MAX_COMPONENTS,
    textChars,
    maxTextChars: LIMITS.MAX_TEXT_CHARS,
    overComponentLimit: componentCount > LIMITS.MAX_COMPONENTS,
    overTextLimit: textChars > LIMITS.MAX_TEXT_CHARS,
  };
}

function validateBlock(block) {
  const errors = [];
  if (!block || typeof block !== 'object') return ['Bloco inválido.'];
  if (!VALID_BLOCK_TYPES.has(block.type)) {
    return [`Tipo de bloco não suportado: ${String(block.type)}`];
  }

  if (block.type === 'text') {
    const content = String(block.content || '').trim();
    if (!content) errors.push('O bloco de texto não pode ficar vazio.');
    if (Array.from(content).length > LIMITS.MAX_TEXT_BLOCK_CHARS) {
      errors.push(`Texto acima do limite de ${LIMITS.MAX_TEXT_BLOCK_CHARS} caracteres.`);
    }
  }

  if (block.type === 'image') {
    if (!isValidHttpUrl(block.url)) {
      errors.push('URL de imagem inválida. Use http:// ou https://.');
    }
  }

  if (block.type === 'gallery') {
    const urls = Array.isArray(block.urls) ? block.urls.filter(Boolean) : [];
    const files = Array.isArray(block.files) ? block.files.filter(Boolean) : [];
    const total = urls.length + files.length;
    if (total === 0) errors.push('A galeria precisa ter ao menos uma imagem (upload ou link).');
    if (total > LIMITS.MAX_GALLERY_ITEMS) {
      errors.push(`A galeria aceita no máximo ${LIMITS.MAX_GALLERY_ITEMS} imagens (envio + links).`);
    }
    for (const url of urls) {
      if (!isValidHttpUrl(url)) errors.push(`URL inválida na galeria: ${url}`);
    }
  }

  if (block.type === 'text_section') {
    const content = String(block.content || '').trim();
    if (!content) errors.push('O texto não pode ficar vazio.');
    if (Array.from(content).length > LIMITS.MAX_TEXT_BLOCK_CHARS) {
      errors.push(`Texto acima do limite de ${LIMITS.MAX_TEXT_BLOCK_CHARS} caracteres.`);
    }
    const label = String(block.buttonLabel || '').trim();
    const url = String(block.buttonUrl || '').trim();
    if (label || url) {
      if (!label) errors.push('Informe o texto do botão lateral.');
      if (!url) errors.push('Informe a URL do botão lateral.');
      if (url && !isValidHttpUrl(url)) errors.push('URL do botão lateral inválida. Use http:// ou https://.');
      if (Array.from(label).length > LIMITS.MAX_LABEL_CHARS) {
        errors.push(`Rótulo do botão acima de ${LIMITS.MAX_LABEL_CHARS} caracteres.`);
      }
    }
    if (block.thumbUrl && !isValidHttpUrl(block.thumbUrl)) errors.push('URL da thumbnail inválida.');
  }

  if (block.type === 'section') {
    const content = String(block.content || '').trim();
    if (!content) errors.push('A seção precisa de texto.');
    if (block.buttonUrl && !isValidHttpUrl(block.buttonUrl)) {
      errors.push('URL do botão da seção inválida.');
    }
  }

  if (block.type === 'thumbnail_section') {
    const content = String(block.content || '').trim();
    if (!content) errors.push('A seção com thumbnail precisa de texto.');
    if (!isValidHttpUrl(block.thumbnailUrl)) {
      errors.push('URL da thumbnail inválida. Use http:// ou https://.');
    }
  }

  if (block.type === 'link_button') {
    const label = String(block.label || '').trim();
    if (!label) errors.push('O botão de link precisa de um rótulo.');
    if (Array.from(label).length > LIMITS.MAX_LABEL_CHARS) {
      errors.push(`Rótulo do botão acima de ${LIMITS.MAX_LABEL_CHARS} caracteres.`);
    }
    if (!isValidHttpUrl(block.url)) {
      errors.push('URL do botão de link inválida. Use http:// ou https://.');
    }
  }

  return errors;
}

function validateMessage(doc, { fixedComponents = 3, fixedTextChars = 0 } = {}) {
  const errors = [];
  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];

  if (doc?.color && !normalizeHexColor(doc.color)) {
    errors.push('Cor HEX inválida. Use o formato #RRGGBB.');
  }

  for (let i = 0; i < blocks.length; i++) {
    const blockErrors = validateBlock(blocks[i]);
    for (const err of blockErrors) {
      errors.push(`Bloco #${i + 1}: ${err}`);
    }
  }

  const stats = computeStats(blocks, { fixedComponents, fixedTextChars });
  if (stats.overComponentLimit) {
    errors.push(`Limite de componentes excedido (${stats.components}/${stats.maxComponents}).`);
  }
  if (stats.overTextLimit) {
    errors.push(`Limite de texto excedido (${stats.textChars}/${stats.maxTextChars} caracteres).`);
  }

  return {
    valid: errors.length === 0,
    errors,
    stats,
  };
}

module.exports = {
  LIMITS,
  VALID_BLOCK_TYPES,
  isValidHttpUrl,
  normalizeHexColor,
  countBlockText,
  countBlockComponents,
  computeStats,
  validateBlock,
  validateMessage,
};
