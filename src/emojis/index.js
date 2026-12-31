'use strict';





const fs = require('fs');
const path = require('path');

const EMOJIS_DIR = path.join(__dirname, '..', 'emojis');
const EXTENSIONS = new Set(['.png', '.gif', '.webp', '.jpg', '.jpeg']);
const MAX_EMOJI_BYTES = 256 * 1024;
const BATCH_SIZE = 3;
const BATCH_DELAY_MS = 300;

const CUSTOM = {
  auth:       { name: 'Autenticar',    emoji: '<:Autenticar:1569560536822194369>' },
  logout:     { name: 'Disconect',     emoji: '<:Disconect:1569560542064935002>' },
  farmcall:   { name: 'FarmCall',     emoji: '<:FarmCall:1569560555830771752>' },
  cleardms:   { name: 'Cleardms',      emoji: null, fallback: '<:Cleardms:1569571100772540496>' },
  cleardmsall:{ name: 'CleardmsAll',  emoji: '<:CleardmsAll:1569560538709757952>' },
  leaveall:   { name: 'Leaveall',      emoji: '<:Leaveall:1569560557156179978>' },
  removefriends: { name: 'RemoveFriends', emoji: '<:RemoveFriends:1569560562218569728>' },
  opendms:    { name: 'Opendms',       emoji: '<:Opendms:1569560561098952794>' },
  closedms:   { name: 'Closedms',      emoji: '<:Closedms:1569560540446199848>' },
  triggerclear: { name: 'Triggerclear', emoji: '<:Triggerclear:1569560564936745131>' },
  richpresence: { name: 'RPC',          emoji: '<:RPC:1569659411977211934>' },
  orbs:       { name: 'Orbs',          fallback: '🌐' },
};

const RUNTIME_IDS = new Map();
const SYNCED_CLIENTS = new WeakSet();
const MAX_RUNTIME_IDS = 200;

 
function remember(name, id) {
  if (!name || !id) return;
  RUNTIME_IDS.delete(name);
  RUNTIME_IDS.set(name, String(id));
  while (RUNTIME_IDS.size > MAX_RUNTIME_IDS) {
    const oldest = RUNTIME_IDS.keys().next().value;
    RUNTIME_IDS.delete(oldest);
  }
}


const DEFAULT_EMOJI = '🔹';



const EMOJI_NAME_RE = /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*$/u;

function upperKey(key) {
  return String(key).toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

function listLocalEmojis() {
  if (!fs.existsSync(EMOJIS_DIR)) return [];
  const byName = new Map();
  for (const file of fs.readdirSync(EMOJIS_DIR).sort()) {
    const ext = path.extname(file).toLowerCase();
    if (!EXTENSIONS.has(ext)) continue;
    const name = path.basename(file, path.extname(file)).replace(/[^A-Za-z0-9_]/g, '_');
    if (name.length < 2 || name.length > 32) continue;
    const full = path.join(EMOJIS_DIR, file);
    const size = fs.statSync(full).size;
    if (size > MAX_EMOJI_BYTES) continue;
    const prev = byName.get(name);
    if (prev) continue;
    byName.set(name, { name, file: full });
  }
  return [...byName.values()];
}

async function uploadMissingEmojis(client) {
  if (!client || !client.application || !client.application.emojis) return [];
  
  if (SYNCED_CLIENTS.has(client)) return [];

  const uploaded = [];
  try {
    const local = listLocalEmojis();
    const remote = await client.application.emojis.fetch();
    const remoteNames = new Set();
    for (const emoji of remote.values()) {
      remoteNames.add(emoji.name);
      
      
      
      remember(emoji.name, emoji.id);
    }

    const toUpload = local.filter((item) => !remoteNames.has(item.name));

    for (let i = 0; i < toUpload.length; i += BATCH_SIZE) {
      const batch = toUpload.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async (item) => {
        try {
          const created = await client.application.emojis.create({ attachment: item.file, name: item.name });
          remember(item.name, created.id);
          uploaded.push({ name: item.name, id: created.id });
        } catch (error) {
          
          console.error(`[EMOJIS] Falha ao enviar ${item.name}:`, error.message);
        }
      }));
      if (i + BATCH_SIZE < toUpload.length) await new Promise((r) => setTimeout(r, BATCH_DELAY_MS));
    }
    SYNCED_CLIENTS.add(client);
  } catch (error) {
    console.error('[EMOJIS] Falha ao sincronizar emojis do painel:', error.message);
  }
  return uploaded;
}

function emojiFor(key) {
  const def = CUSTOM[key] || { name: key, fallback: key };

  const runtimeId = RUNTIME_IDS.get(def.name);
  if (runtimeId) return { name: def.name, id: runtimeId, animated: false };

  const custom = def.emoji || null;
  if (custom) {
    const match = custom.match(/^<:([^:]+):(\d+)>$/);
    if (match) {
      
      return { name: match[1], id: match[2], animated: false };
    }
  }

  const fallback = def.fallback || def.name;
  if (String(fallback).startsWith('<:')) {
    const fb = String(fallback).match(/^<:([^:]+):(\d+)>$/);
    if (fb) return { name: fb[1], id: fb[2], animated: false };
  }
  const customName = String(process.env['EMOJI_' + upperKey(key) + '_NAME'] || '').trim();
  const customId = String(process.env['EMOJI_' + upperKey(key) + '_ID'] || '').trim();

  if (customId) return { name: customName || def.name, id: customId, animated: false };

  const name = String(fallback);
  return { name: EMOJI_NAME_RE.test(name) ? name : DEFAULT_EMOJI };
}

module.exports = { emojiFor, CUSTOM, uploadMissingEmojis, listLocalEmojis };
