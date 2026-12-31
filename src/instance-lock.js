'use strict';

const fs = require('fs');
const path = require('path');

 
function isProcessAlive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

function readLockPid(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const pid = Number.parseInt(String(raw).trim().split(/\s+/)[0], 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch (error) {
    return null;
  }
}





 
function acquireLock(file, { pid = process.pid } = {}) {
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const fd = fs.openSync(target, 'wx');
      try {
        fs.writeSync(fd, `${pid}\n${Date.now()}\n`);
      } finally {
        fs.closeSync(fd);
      }
      let released = false;
      return {
        file: target,
        pid,
        release() {
          if (released) return;
          released = true;
          try {
            if (readLockPid(target) === pid) fs.unlinkSync(target);
          } catch (error) {
            
          }
        },
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;

      const holder = readLockPid(target);
      if (holder && isProcessAlive(holder)) {
        const locked = new Error(`Já existe outra instância do bot em execução (PID ${holder}).`);
        locked.code = 'ELOCKED';
        locked.holderPid = holder;
        throw locked;
      }

      
      try {
        fs.unlinkSync(target);
      } catch (unlinkError) {
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      }
    }
  }

  const failed = new Error('Não foi possível reservar o arquivo de instância do bot.');
  failed.code = 'ELOCKED';
  throw failed;
}

module.exports = { acquireLock, isProcessAlive, readLockPid };
