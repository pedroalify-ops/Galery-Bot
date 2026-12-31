'use strict';








 

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const TOKEN_MARKER = 'dQw4w9WgXcQ:';
const TOKEN_RE = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}$/;
const TOKENS_KEY_RE = /^_https?:\/\/[^\x00]+\x00\x01tokens$/;
const LEVELDB_BLOCK_SIZE = 32768;

const TABLE_MAGIC = Buffer.from([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]);
const MAX_SNAPPY_OUTPUT = 64 * 1024 * 1024;




const BROWSER_CLIENTS = Object.freeze([
  { profile: 'chrome-windows', userDataDir: ['Google', 'Chrome', 'User Data'] },
  { profile: 'brave-windows', userDataDir: ['BraveSoftware', 'Brave-Browser', 'User Data'] },
  { profile: 'edge-windows', userDataDir: ['Microsoft', 'Edge', 'User Data'] },
]);


const DISCORD_CLIENTS = Object.freeze([
  { profile: 'discord-desktop-windows', dirName: 'discord' },
]);



function readVarint(buf, pos) {
  let value = 0;
  let shift = 0;
  let index = pos;
  while (index < buf.length && shift <= 49) {
    const byte = buf[index];
    index += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) return { value, next: index };
    shift += 7;
  }
  return null;
}

 
function snappyUncompress(input) {
  if (!input || !input.length) return Buffer.alloc(0);
  let pos = 0;
  let length = 0;
  let shift = 0;
  while (pos < input.length) {
    const byte = input[pos];
    pos += 1;
    length += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) break;
    shift += 7;
    if (shift > 35) return null;
  }
  if (!length || length > MAX_SNAPPY_OUTPUT) return null;

  const out = Buffer.allocUnsafe(length);
  let op = 0;
  while (pos < input.length && op < length) {
    const tag = input[pos];
    pos += 1;
    const type = tag & 3;
    if (type === 0) {
      let len = tag >> 2;
      if (len < 60) {
        len += 1;
      } else {
        const extra = len - 59;
        if (pos + extra > input.length) return null;
        len = 0;
        for (let i = 0; i < extra; i += 1) len += input[pos + i] * 2 ** (8 * i);
        len += 1;
        pos += extra;
      }
      if (pos + len > input.length || op + len > length) return null;
      input.copy(out, op, pos, pos + len);
      pos += len;
      op += len;
    } else {
      let len;
      let offset;
      if (type === 1) {
        len = 4 + ((tag >> 2) & 7);
        if (pos >= input.length) return null;
        offset = ((tag & 0xe0) << 3) | input[pos];
        pos += 1;
      } else if (type === 2) {
        len = (tag >> 2) + 1;
        if (pos + 2 > input.length) return null;
        offset = input[pos] | (input[pos + 1] << 8);
        pos += 2;
      } else {
        len = (tag >> 2) + 1;
        if (pos + 4 > input.length) return null;
        offset = input.readUInt32LE(pos);
        pos += 4;
      }
      if (!offset || offset > op || op + len > length) return null;
      for (let i = 0; i < len; i += 1) {
        out[op] = out[op - offset];
        op += 1;
      }
    }
  }
  return op === length ? out.subarray(0, op) : null;
}

function readBlock(buf, handle) {
  const { offset, size } = handle || {};
  if (!(size > 0) || !(offset >= 0) || offset + size + 5 > buf.length) return null;
  const compression = buf[offset + size];
  const raw = buf.subarray(offset, offset + size);
  if (compression === 0) return raw;
  if (compression === 1) return snappyUncompress(raw);
  return null; 
}

 
function parseBlockEntries(block) {
  const entries = [];
  if (!block || block.length < 4) return entries;
  const numRestarts = block.readUInt32LE(block.length - 4);
  const restartsOffset = block.length - 4 - numRestarts * 4;
  if (restartsOffset < 0 || restartsOffset > block.length) return entries;

  let pos = 0;
  let lastKey = Buffer.alloc(0);
  while (pos < restartsOffset) {
    const shared = readVarint(block, pos);
    const nonShared = shared && readVarint(block, shared.next);
    const valueLen = nonShared && readVarint(block, nonShared.next);
    if (!valueLen) break;
    pos = valueLen.next;
    if (shared.value > lastKey.length) break;
    if (pos + nonShared.value + valueLen.value > restartsOffset) break;

    const key = Buffer.concat([
      lastKey.subarray(0, shared.value),
      block.subarray(pos, pos + nonShared.value),
    ]);
    pos += nonShared.value;
    const value = block.subarray(pos, pos + valueLen.value);
    pos += valueLen.value;

    entries.push({ key, value });
    lastKey = key;
  }
  return entries;
}

 
function readTableEntries(buf) {
  const entries = [];
  if (!buf || buf.length < 48) return entries;
  if (!buf.subarray(buf.length - 8).equals(TABLE_MAGIC)) return entries;

  const footer = buf.subarray(buf.length - 48);
  const metaOffset = readVarint(footer, 0);
  const metaSize = metaOffset && readVarint(footer, metaOffset.next);
  const idxOffset = metaSize && readVarint(footer, metaSize.next);
  const idxSize = idxOffset && readVarint(footer, idxOffset.next);
  if (!idxSize) return entries;

  const indexBlock = readBlock(buf, { offset: idxOffset.value, size: idxSize.value });
  for (const indexEntry of parseBlockEntries(indexBlock)) {
    const offset = readVarint(indexEntry.value, 0);
    const size = offset && readVarint(indexEntry.value, offset.next);
    if (!size) continue;
    const block = readBlock(buf, { offset: offset.value, size: size.value });
    for (const entry of parseBlockEntries(block)) {
      
      if (entry.key.length > 8) {
        entries.push({ key: entry.key.subarray(0, entry.key.length - 8), value: entry.value });
      }
    }
  }
  return entries;
}



function addWriteBatch(record, out) {
  if (!record || record.length < 12) return;
  const count = record.readUInt32LE(8);
  let pos = 12;
  for (let i = 0; i < count && pos < record.length; i += 1) {
    const tag = record[pos];
    pos += 1;
    const keyLen = readVarint(record, pos);
    if (!keyLen) break;
    pos = keyLen.next;
    if (pos + keyLen.value > record.length) break;
    const key = record.subarray(pos, pos + keyLen.value);
    pos += keyLen.value;
    if (tag === 1) {
      const valueLen = readVarint(record, pos);
      if (!valueLen) break;
      pos = valueLen.next;
      if (pos + valueLen.value > record.length) break;
      const value = record.subarray(pos, pos + valueLen.value);
      pos += valueLen.value;
      out.push({ key, value });
    } else if (tag === 0) {
      out.push({ key, value: null });
    }
  }
}

function readLogEntries(buf) {
  const entries = [];
  if (!buf || !buf.length) return entries;
  let pending = [];
  for (let blockStart = 0; blockStart < buf.length; blockStart += LEVELDB_BLOCK_SIZE) {
    const blockEnd = Math.min(buf.length, blockStart + LEVELDB_BLOCK_SIZE);
    let pos = blockStart;
    while (pos + 7 <= blockEnd) {
      const length = buf.readUInt16LE(pos + 4);
      const type = buf[pos + 6];
      pos += 7;
      if (type === 0 && length === 0) break; 
      if (pos + length > blockEnd) break;
      const data = buf.subarray(pos, pos + length);
      pos += length;
      if (type === 1) {
        pending = [];
        addWriteBatch(data, entries);
      } else if (type === 2) {
        pending = [data];
      } else if (type === 3) {
        if (pending.length) pending.push(data);
      } else if (type === 4) {
        if (pending.length) {
          pending.push(data);
          addWriteBatch(Buffer.concat(pending), entries);
        }
        pending = [];
      }
    }
  }
  return entries;
}



function decodeLocalStorageValue(value) {
  if (!value || !value.length) return '';
  const format = value[0];
  const body = value.subarray(1);
  if (format === 0) return body.toString('utf16le');
  if (format === 1) return body.toString('latin1');
  return value.toString('utf8');
}




 
function readStorageEntries(leveldb) {
  let names;
  try {
    names = fs.readdirSync(leveldb);
  } catch (error) {
    return [];
  }

  const files = names
    .filter((name) => /\.(ldb|log)$/i.test(name))
    .map((name) => {
      const num = Number.parseInt(name, 10);
      return { name, num: Number.isFinite(num) ? num : 0, isLog: /\.log$/i.test(name) };
    })
    .sort((a, b) => {
      if (a.isLog !== b.isLog) return a.isLog ? -1 : 1;
      return b.num - a.num;
    });

  const out = [];
  for (const file of files) {
    let buf;
    try {
      buf = fs.readFileSync(path.join(leveldb, file.name));
    } catch (error) {
      continue;
    }
    let entries = [];
    try {
      entries = file.isLog ? readLogEntries(buf) : readTableEntries(buf);
    } catch (error) {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.value || !entry.value.length) continue;
      out.push({ key: entry.key, value: entry.value, file: file.name });
    }
  }
  return out;
}




 
function tokenEntriesFromDir(clientDir) {
  const leveldb = path.join(clientDir, 'Local Storage', 'leveldb');
  const found = [];
  for (const entry of readStorageEntries(leveldb)) {
    const key = entry.key.toString('latin1');
    if (!TOKENS_KEY_RE.test(key)) continue;
    const decoded = decodeLocalStorageValue(entry.value);
    if (!decoded) continue;
    let map;
    try {
      map = JSON.parse(decoded);
    } catch (error) {
      continue;
    }
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    for (const [userId, raw] of Object.entries(map)) {
      
      if (!/^\d{15,25}$/.test(userId)) continue;
      if (typeof raw === 'string' && raw) found.push({ userId, raw, file: entry.file });
    }
  }
  return found;
}

 
function browserTokenValues(root) {
  const values = [];
  let profileDirs;
  try {
    profileDirs = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    return values;
  }
  const keyRe = /^_https?:\/\/(?:[a-z0-9-]+\.)?discord\.com\x00\x01tokens?$/;
  for (const dirName of profileDirs) {
    const leveldb = path.join(root, dirName, 'Local Storage', 'leveldb');
    if (!fs.existsSync(leveldb)) continue;
    for (const entry of readStorageEntries(leveldb)) {
      const key = entry.key.toString('latin1');
      if (!keyRe.test(key)) continue;
      const decoded = decodeLocalStorageValue(entry.value);
      if (!decoded) continue;
      let parsed;
      try {
        parsed = JSON.parse(decoded);
      } catch (error) {
        continue;
      }
      if (typeof parsed === 'string' && parsed) {
        values.push(parsed);
      } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [userId, raw] of Object.entries(parsed)) {
          if (/^\d{15,25}$/.test(userId) && typeof raw === 'string' && raw) values.push(raw);
        }
      }
    }
  }
  return values;
}



function decryptV10(blob, key) {
  if (!blob || blob.length < 3 + 12 + 16) throw new Error('blob criptografado inválido');
  if (blob.subarray(0, 3).toString('latin1') !== 'v10') throw new Error('versão do blob não suportada');
  const nonce = blob.subarray(3, 15);
  const ciphertext = blob.subarray(15, blob.length - 16);
  const tag = blob.subarray(blob.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function tryDecryptToken(raw, key) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    if (value.startsWith(TOKEN_MARKER)) {
      return decryptV10(Buffer.from(value.slice(TOKEN_MARKER.length), 'base64'), key);
    }
    if (value.startsWith('v10')) {
      try {
        return decryptV10(Buffer.from(value, 'latin1'), key);
      } catch (error) {
        return decryptV10(Buffer.from(value, 'base64'), key);
      }
    }
  } catch (error) {
    return null;
  }
  return TOKEN_RE.test(value) ? value : null;
}

 
function getClientEncryptionKey(clientDir) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('DPAPI disponível somente no Windows'));
      return;
    }
    let localState;
    try {
      localState = JSON.parse(fs.readFileSync(path.join(clientDir, 'Local State'), 'utf8'));
    } catch (error) {
      reject(new Error('Local State não encontrado'));
      return;
    }
    const encoded = localState && localState.os_crypt && localState.os_crypt.encrypted_key;
    if (typeof encoded !== 'string' || !encoded) {
      reject(new Error('Chave do cliente ausente'));
      return;
    }
    const blob = Buffer.from(encoded, 'base64');
    if (blob.subarray(0, 5).toString('latin1') !== 'DPAPI') {
      reject(new Error('Chave do cliente não usa DPAPI'));
      return;
    }
    const payload = blob.subarray(5).toString('base64');
    const script = "Add-Type -AssemblyName System.Security; "
      + `$b=[Convert]::FromBase64String('${payload}'); `
      + '$r=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); '
      + '[Convert]::ToBase64String($r)';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const key = Buffer.from(String(stdout || '').trim(), 'base64');
        if (!key.length) {
          reject(new Error('DPAPI não retornou a chave'));
          return;
        }
        resolve(key);
      },
    );
  });
}







 
function firefoxHasToken(value, appData) {
  const profilesRoot = path.join(appData, 'Mozilla', 'Firefox', 'Profiles');
  let profiles;
  try {
    profiles = fs.readdirSync(profilesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    return false;
  }
  const needleAscii = Buffer.from(value, 'ascii');
  const needleUtf16 = Buffer.from(value, 'utf16le');
  for (const profile of profiles) {
    const storage = path.join(profilesRoot, profile, 'storage', 'default');
    let hosts;
    try {
      hosts = fs.readdirSync(storage, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /discord\.com$/.test(entry.name))
        .map((entry) => entry.name);
    } catch (error) {
      hosts = [];
    }
    for (const host of hosts) {
      const dir = path.join(storage, host, 'ls');
      let files;
      try {
        files = fs.readdirSync(dir).filter((name) => /^data\.sqlite/.test(name));
      } catch (error) {
        continue;
      }
      for (const file of files) {
        try {
          const buf = fs.readFileSync(path.join(dir, file));
          if (buf.includes(needleAscii) || buf.includes(needleUtf16)) return true;
        } catch (error) {
          
        }
      }
    }
  }
  return false;
}





 
async function detectTokenProfile(token, options = {}) {
  const value = String(token || '').trim();
  if (!TOKEN_RE.test(value)) return null;
  const appData = options.appData || process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const localAppData = options.localAppData || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

  
  for (const browser of BROWSER_CLIENTS) {
    const root = path.join(localAppData, ...browser.userDataDir);
    if (!fs.existsSync(root)) continue;
    const values = browserTokenValues(root);
    let key = null;
    let keyTried = false;
    for (const raw of values) {
      const trimmed = String(raw || '').trim();
      if (TOKEN_RE.test(trimmed) && trimmed === value) return browser.profile;
      if (trimmed.startsWith(TOKEN_MARKER) || trimmed.startsWith('v10')) {
        if (!keyTried) {
          keyTried = true;
          try {
            key = await getClientEncryptionKey(root);
          } catch (error) {
            key = null;
          }
        }
        if (key && tryDecryptToken(trimmed, key) === value) return browser.profile;
      }
    }
  }

  
  if (firefoxHasToken(value, appData)) return 'firefox-windows';

  
  for (const client of DISCORD_CLIENTS) {
    const dir = path.join(appData, client.dirName);
    if (!fs.existsSync(dir)) continue;
    const entries = tokenEntriesFromDir(dir);
    if (!entries.length) continue;
    let key = null;
    let keyTried = false;
    for (const entry of entries) {
      const raw = String(entry.raw || '').trim();
      let candidate = null;
      if (TOKEN_RE.test(raw)) {
        candidate = raw;
      } else {
        if (!keyTried) {
          keyTried = true;
          try {
            key = await getClientEncryptionKey(dir);
          } catch (error) {
            key = null;
          }
        }
        if (key) candidate = tryDecryptToken(raw, key);
      }
      if (candidate === value) return client.profile;
    }
  }

  return null;
}

module.exports = {
  TOKEN_MARKER,
  TOKEN_RE,
  detectTokenProfile,
};
