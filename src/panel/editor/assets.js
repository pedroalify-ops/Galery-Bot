'use strict';








const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const axios = require('axios');
const { AttachmentBuilder } = require('discord.js');

const ASSET_DIR = path.resolve(__dirname, '..', '..', '..', 'data', 'panel-assets');
const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXT = new Set(['.png', '.jpg', '.gif', '.webp']);
const MIME_EXT = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
]);
const CDN_HOSTS = new Set([
  'cdn.discordapp.com',
  'media.discordapp.net',
  'images-ext-1.discordapp.net',
  'images-ext-2.discordapp.net',
]);
const FILE_NAME_RE = /^[a-z0-9-]{6,64}\.(png|jpg|gif|webp)$/i;

function ensureDir() {
  fs.mkdirSync(ASSET_DIR, { recursive: true });
}

function isSafeFileName(file) {
  return typeof file === 'string' && FILE_NAME_RE.test(file);
}

function filePath(file) {
  return path.join(ASSET_DIR, file);
}

function exists(file) {
  try {
    return isSafeFileName(file) && fs.statSync(filePath(file)).isFile();
  } catch {
    return false;
  }
}

function extensionOf(attachment) {
  const mime = String(attachment.contentType || '').split(';')[0].trim().toLowerCase();
  if (MIME_EXT.has(mime)) return MIME_EXT.get(mime);
  const ext = path.extname(String(attachment.name || '')).toLowerCase();
  const normalized = ext === '.jpeg' ? '.jpg' : ext;
  return ALLOWED_EXT.has(normalized) ? normalized : null;
}




 
async function saveAttachment(attachment) {
  if (!attachment || !attachment.url) throw new Error('Arquivo inválido.');

  const ext = extensionOf(attachment);
  if (!ext) throw new Error(`"${attachment.name || 'arquivo'}" não é uma imagem aceita (PNG, JPG, GIF ou WEBP).`);
  if (attachment.size && attachment.size > MAX_BYTES) {
    throw new Error(`"${attachment.name}" passa de ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);
  }

  let host = '';
  try {
    host = new URL(attachment.url).hostname.toLowerCase();
  } catch {
    throw new Error('URL do arquivo inválida.');
  }
  if (!CDN_HOSTS.has(host)) throw new Error('O arquivo precisa vir do upload do Discord.');

  const response = await axios.get(attachment.url, {
    responseType: 'arraybuffer',
    timeout: 30_000,
    maxContentLength: MAX_BYTES,
    maxBodyLength: MAX_BYTES,
  });

  const data = Buffer.from(response.data);
  if (!data.length) throw new Error(`"${attachment.name}" veio vazio.`);
  if (data.length > MAX_BYTES) throw new Error(`"${attachment.name}" passa de ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);

  ensureDir();
  const file = `${randomUUID().replace(/-/g, '').slice(0, 20)}${ext}`;
  fs.writeFileSync(filePath(file), data);
  return file;
}

function attachmentFor(file) {
  return new AttachmentBuilder(filePath(file), { name: file });
}

 
function filesOfBlocks(blocks) {
  const seen = new Set();
  const out = [];
  const add = (file) => {
    if (!file || seen.has(file) || !exists(file)) return;
    seen.add(file);
    out.push(file);
  };
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || typeof block !== 'object') continue;
    add(block.thumbFile);
    if (Array.isArray(block.files)) block.files.forEach(add);
  }
  return out;
}

function referencedFiles(blockLists) {
  const refs = new Set();
  for (const blocks of blockLists) {
    let list = blocks;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        continue;
      }
    }
    for (const block of Array.isArray(list) ? list : []) {
      if (!block || typeof block !== 'object') continue;
      if (block.thumbFile) refs.add(block.thumbFile);
      if (Array.isArray(block.files)) block.files.forEach((f) => refs.add(f));
    }
  }
  return refs;
}

 
function prune(blockLists) {
  try {
    if (!fs.existsSync(ASSET_DIR)) return 0;
    const refs = referencedFiles(blockLists);
    const cutoff = Date.now() - 10 * 60_000;
    let removed = 0;
    for (const name of fs.readdirSync(ASSET_DIR)) {
      if (refs.has(name) || !isSafeFileName(name)) continue;
      const full = path.join(ASSET_DIR, name);
      if (fs.statSync(full).mtimeMs > cutoff) continue;
      fs.rmSync(full, { force: true });
      removed += 1;
    }
    return removed;
  } catch (error) {
    console.error('[EDITOR] Falha ao limpar arquivos órfãos:', error.message);
    return 0;
  }
}

module.exports = {
  ASSET_DIR,
  MAX_BYTES,
  isSafeFileName,
  exists,
  saveAttachment,
  attachmentFor,
  filesOfBlocks,
  prune,
};
