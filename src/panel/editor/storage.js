'use strict';

const { randomUUID } = require('node:crypto');
const database = require('../../database');

const FORMAT_VERSION = 1;

 
const drafts = new Map();

function draftKey(guildId, adminId, categoryId) {
  return `${guildId || 'global'}:${adminId}:${categoryId}`;
}

function defaultDocument(categoryId) {
  if (categoryId === 'tools') {
    return {
      version: FORMAT_VERSION,
      color: null,
      blocks: [
        {
          id: 'default-title',
          type: 'text',
          content: '# PAINEL\nConecte sua conta para acessar as ferramentas do Featx.\n\n-# Selecione uma opção abaixo para começar.',
        },
      ],
      updatedAt: null,
      updatedBy: null,
      revision: 0,
    };
  }
  if (categoryId === 'orbs') {
    return {
      version: FORMAT_VERSION,
      color: null,
      blocks: [
        {
          id: 'default-orbs',
          type: 'text',
          content: '# Painel de Missões (ORBS)\nGerencie e acompanhe suas missões do Discord por aqui.',
        },
      ],
      updatedAt: null,
      updatedBy: null,
      revision: 0,
    };
  }
  return {
    version: FORMAT_VERSION,
    color: null,
    blocks: [],
    updatedAt: null,
    updatedBy: null,
    revision: 0,
  };
}

function cloneDoc(doc) {
  return JSON.parse(JSON.stringify(doc));
}

function getSaved(guildId, categoryId) {
  const row = database.getPanelMessage(guildId || 'global', categoryId);
  if (!row) return defaultDocument(categoryId);

  const published = {
    publishedChannelId: row.published_channel_id || null,
    publishedMessageId: row.published_message_id || null,
    publishedAt: Number(row.published_at) || null,
  };

  
  
  
  const neverSaved = (Number(row.revision) || 0) === 0;
  if (neverSaved || !row.blocks_json) {
    return { ...defaultDocument(categoryId), ...published };
  }

  try {
    const blocks = JSON.parse(row.blocks_json);
    if (!Array.isArray(blocks)) throw new Error('blocks_json não é uma lista');
    return {
      version: Number(row.format_version) || FORMAT_VERSION,
      color: row.color || null,
      blocks: dedupeBlockIds(blocks),
      updatedAt: Number(row.updated_at) || null,
      updatedBy: row.updated_by || null,
      revision: Number(row.revision) || 0,
      ...published,
    };
  } catch (error) {
    console.error(`[EDITOR] blocks_json inválido em ${categoryId}:`, error.message);
    return { ...defaultDocument(categoryId), ...published };
  }
}

 
function dedupeBlockIds(blocks) {
  const seen = new Set();
  return blocks
    .filter((b) => b && typeof b === 'object')
    .map((b) => {
      let id = b.id ? String(b.id) : '';
      while (!id || seen.has(id)) id = randomUUID().slice(0, 8);
      seen.add(id);
      return { ...b, id };
    });
}

function save(guildId, categoryId, doc, adminId, { expectedRevision = null } = {}) {
  const gId = guildId || 'global';
  const current = database.getPanelMessage(gId, categoryId);
  const currentRev = Number(current?.revision) || 0;

  if (expectedRevision !== null && Number(expectedRevision) !== currentRev) {
    const error = new Error(
      'Outro administrador salvou alterações nesta mensagem antes de você. Recarregue o editor para evitar sobrescrever o trabalho dele.',
    );
    error.code = 'CONFLICT';
    throw error;
  }

  const nextRev = currentRev + 1;
  const now = Date.now();
  const safeBlocks = dedupeBlockIds(Array.isArray(doc?.blocks) ? doc.blocks : []);
  const blocksJson = JSON.stringify(safeBlocks);

  const row = database.savePanelMessage({
    guildId: gId,
    categoryId,
    color: doc?.color || null,
    blocksJson,
    formatVersion: FORMAT_VERSION,
    revision: nextRev,
    updatedBy: adminId || null,
    updatedAt: now,
  });

  
  
  if (!row || Number(row.revision) !== nextRev || row.blocks_json !== blocksJson) {
    const error = new Error('O banco de dados não confirmou a gravação da mensagem. Nada foi marcado como salvo.');
    error.code = 'PERSIST_MISMATCH';
    throw error;
  }

  return getSaved(gId, categoryId);
}

function markPublished(guildId, categoryId, channelId, messageId) {
  database.setPanelMessagePublished(guildId || 'global', categoryId, channelId, messageId, Date.now());
}

function getPublishedRef(guildId, categoryId) {
  const row = database.getPanelMessage(guildId || 'global', categoryId);
  if (!row || !row.published_channel_id || !row.published_message_id) return null;
  return {
    channelId: row.published_channel_id,
    messageId: row.published_message_id,
    publishedAt: Number(row.published_at) || null,
  };
}

function getOrCreateDraft(guildId, adminId, categoryId, { forceRefresh = false } = {}) {
  const key = draftKey(guildId, adminId, categoryId);
  let draft = drafts.get(key);

  if (!draft || forceRefresh) {
    
    const saved = getSaved(guildId, categoryId);
    draft = {
      guildId: guildId || 'global',
      adminId,
      categoryId,
      baseRevision: saved.revision || 0,
      doc: cloneDoc({
        version: saved.version,
        color: saved.color,
        blocks: saved.blocks,
      }),
      dirty: false,
      selectedIndex: null,
      editPage: 0,
      touchedAt: Date.now(),
    };
    drafts.set(key, draft);
  } else {
    draft.touchedAt = Date.now();
  }
  return draft;
}




 
function refreshDraft(guildId, adminId, categoryId) {
  
  const existing = drafts.get(draftKey(guildId, adminId, categoryId));
  if (existing && existing.dirty) {
    existing.touchedAt = Date.now();
    return existing;
  }
  return getOrCreateDraft(guildId, adminId, categoryId, { forceRefresh: true });
}

function getDraft(guildId, adminId, categoryId) {
  return drafts.get(draftKey(guildId, adminId, categoryId)) || null;
}

function discardDraft(guildId, adminId, categoryId) {
  drafts.delete(draftKey(guildId, adminId, categoryId));
}

 
function listDraftBlocks() {
  return [...drafts.values()].map((draft) => (draft.doc && draft.doc.blocks) || []);
}

function newBlockId() {
  return randomUUID().slice(0, 8);
}

function mutateDraft(draft, fn) {
  fn(draft.doc);
  draft.dirty = true;
  draft.touchedAt = Date.now();
  return draft;
}

function commitDraft(guildId, adminId, categoryId) {
  const draft = getOrCreateDraft(guildId, adminId, categoryId);
  const saved = save(guildId, categoryId, draft.doc, adminId, {
    expectedRevision: draft.baseRevision,
  });
  draft.baseRevision = saved.revision;
  draft.doc = cloneDoc({
    version: saved.version,
    color: saved.color,
    blocks: saved.blocks,
  });
  draft.dirty = false;
  draft.touchedAt = Date.now();

  
  try {
    const assets = require('./assets');
    assets.prune([...database.listPanelMessageBlocks(), ...listDraftBlocks()]);
  } catch (error) {
    console.error('[EDITOR] Falha ao limpar arquivos órfãos:', error.message);
  }

  return { saved, draft };
}


const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [key, draft] of drafts) {
    if (draft.touchedAt < cutoff) drafts.delete(key);
  }
}, 15 * 60 * 1000);
if (cleanupTimer.unref) cleanupTimer.unref();

module.exports = {
  FORMAT_VERSION,
  getSaved,
  save,
  markPublished,
  getPublishedRef,
  getOrCreateDraft,
  refreshDraft,
  getDraft,
  discardDraft,
  mutateDraft,
  commitDraft,
  newBlockId,
  listDraftBlocks,
  defaultDocument,
};
