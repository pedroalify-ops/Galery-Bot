'use strict';

const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const {
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const config = require('./config');
const {
  commandStarted,
  commandProgress,
  commandFinished,
  commandFailed,
  commandCancelled,
} = require('./commands/rpc');
const ui = require('./ui');
const { formatDuration, truncate } = require('./utils/format');

const runs = new Map();

const RUN_RETENTION_MS = 15 * 60 * 1000;
const MAX_FINISHED_RUNS = 200;
const cleanupTimers = new Map();
const MAX_BACKUP_FILES = 500;



let activityListener = null;

 
function deleteFinishedRun(id) {
  const run = runs.get(id);
  if (!run || !run.finished || run.finishedAt == null) return;
  clearTimeout(cleanupTimers.get(id));
  cleanupTimers.delete(id);
  runs.delete(id);
}

function pruneRuns() {
  const now = Date.now();
  const completed = [];
  for (const [id, run] of runs) {
    if (!run.finished || run.finishedAt == null) continue;
    if (now - run.finishedAt >= RUN_RETENTION_MS) deleteFinishedRun(id);
    else completed.push(run);
  }
  
  completed.sort((a, b) => a.finishedAt - b.finishedAt);
  for (let i = 0; i < completed.length - MAX_FINISHED_RUNS; i++) {
    deleteFinishedRun(completed[i].id);
  }
}

function scheduleRunCleanup(run) {
  run.finishedAt = Date.now();
  const cleanup = setTimeout(() => {
    if (runs.get(run.id) === run) deleteFinishedRun(run.id);
  }, RUN_RETENTION_MS);
  if (cleanup.unref) cleanup.unref();
  cleanupTimers.set(run.id, cleanup);
  pruneRuns();
}

 
function safeRpc(fn, ...args) {
  try {
    const result = fn(...args);
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (error) {
    console.error('[RUN] Falha ao notificar RPC:', error.message);
  }
}

function setActivityListener(listener) {
  activityListener = typeof listener === 'function' ? listener : null;
}

function notifyActivity(client, userId) {
  if (!activityListener) return;
  try {
    const result = activityListener({ client, userId });
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (error) {
    
  }
}

 
function listActiveRuns() {
  return [...runs.values()].filter((run) => !run.finished);
}

 
function getActiveRun(userId) {
  if (!userId) return null;
  for (const run of runs.values()) {
    if (run.userId === userId && !run.finished) {
      return {
        id: run.id,
        command: run.command,
        label: LABELS[run.command] || run.command,
        startedAt: run.startedAt,
        aborted: run.aborted,
      };
    }
  }
  return null;
}

function getRun(runId) {
  return runs.get(runId) || null;
}

const LABELS = {
  clearDms: 'Limpar Mensagens (CL)',
  clearAllDms: 'Limpar todas as DMs',
  closeAllDms: 'Fechar DMs',
  openDms: 'Abrir DMs',
  leaveAllServers: 'Sair de Servidores',
  removeFriends: 'Remover Amigos',
  saveDms: 'Backups de conversas',
  triggerClear: 'Trigger Clear',
  farmCall: 'Farm Call',
};

function progressBar(current, total, size = 14) {
  if (!total || total <= 0) {
    const position = Math.floor((Date.now() / 500) % (size + 1));
    return '▰'.repeat(position) + '▱'.repeat(size - position);
  }
  const filled = Math.round(Math.min(1, current / total) * size);
  return '▰'.repeat(filled) + '▱'.repeat(size - filled);
}

function stopRow(runId) {
  return ui.row(
    new ButtonBuilder()
      .setCustomId(`run:stop:${runId}`)
      .setLabel('Parar')
      .setStyle(ButtonStyle.Danger),
  );
}

 
function farmCallFields(session) {
  if (!session || !session.client) return [];
  try {
    const { getVoiceState } = require('./commands/farmCall');
    const voice = getVoiceState(session.client);
    if (!voice.connected) return [];
    return [
      { name: 'Call', value: `${voice.guildName || '-'} / ${voice.channelName || '-'}` },
      { name: 'Microfone', value: voice.selfMute ? '🔇 Mutado' : '🎤 Ligado' },
      { name: 'Áudio', value: voice.selfDeaf ? '🔇 Desativado' : '🔊 Ligado' },
    ];
  } catch (error) {
    return [];
  }
}

 
function farmVoiceSignature(session) {
  try {
    const { getVoiceState } = require('./commands/farmCall');
    const voice = getVoiceState(session && session.client);
    return [voice.connected, voice.selfMute, voice.selfDeaf, voice.channelName].join('|');
  } catch (error) {
    return null;
  }
}

 
function voiceControlRow(session, runId) {
  if (!session || !session.client) return null;
  try {
    const { getVoiceState } = require('./commands/farmCall');
    const voice = getVoiceState(session.client);
    if (!voice.connected) return null;

    return ui.row(
      new ButtonBuilder()
        .setCustomId(`farm:mute:${runId}`)
        .setLabel(voice.selfMute ? 'Ativar microfone' : 'Mutar microfone')
        .setStyle(voice.selfMute ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`farm:deaf:${runId}`)
        .setLabel(voice.selfDeaf ? 'Ativar audio' : 'Desativar audio')
        .setStyle(voice.selfDeaf ? ButtonStyle.Success : ButtonStyle.Secondary),
    );
  } catch (error) {
    return null;
  }
}

function buildBox({
  runId, command, state, startedAt, finished, result, error, aborted, session,
}) {
  const label = LABELS[command] || command;
  const footer = `Tempo: ${formatDuration(Date.now() - startedAt)}`;
  const isFarm = String(command).toLowerCase() === 'farmcall';

  if (!finished && isFarm) {
    const voiceFields = farmCallFields(session);
    const connected = voiceFields.length > 0;
    const since = Math.floor(startedAt / 1000);
    const rows = [];
    const voiceRow = voiceControlRow(session, runId);
    if (voiceRow) rows.push(voiceRow);
    rows.push(stopRow(runId));

    return ui.container({
      color: connected ? 0x57f287 : 0xfaa61a,
      title: label,
      description: connected
        ? '🟢 **Conectado na call**'
        : `🟡 **Conectando...**${state.target ? `\nAlvo: **${truncate(state.target, 60)}**` : ''}`,
      fields: voiceFields,
      
      footer: `Iniciado <t:${since}:R>`,
      rows,
    });
  }

  if (!finished) {
    const hasTotal = state.total > 0;
    const percent = hasTotal
      ? Math.min(100, Math.round((state.current / state.total) * 100))
      : null;

    const lines = [
      hasTotal
        ? `\`${progressBar(state.current, state.total)}\` **${percent}%**`
        : `\`${progressBar(0, 0)}\` **processando...**`,
      hasTotal
        ? `**${state.current}** de **${state.total}**`
        : `Etapa: ${state.note || 'em andamento'}`,
    ];

    if (state.target) lines.push(`Alvo: **${truncate(state.target, 60)}**`);

    const rows = [];
    const voice = isFarm ? voiceControlRow(session, runId) : null;
    if (voice) rows.push(voice);
    rows.push(stopRow(runId));

    return ui.container({
      color: 0x2b6cff,
      title: label,
      description: lines.join('\n'),
      fields: isFarm ? farmCallFields(session) : [],
      footer,
      rows,
    });
  }

  if (error || (result && result.success === false)) {
    return ui.container({
      color: 0xed4245,
      title: `${label}`,
      description: `**Falha:** ${truncate(error || result.error || 'erro desconhecido', 300)}`,
      footer,
      rows: [],
    });
  }

  const details = [];
  if (result && typeof result.count === 'number') {
    details.push(`**${result.count}** item(ns) processado(s).`);
  }
  if (result && result.message) {
    details.push(result.message);
  }
  if (result && typeof result.active === 'boolean') {
    details.push(
      `Trigger: **${result.active ? 'ativo' : 'inativo'}**`
      + (result.prefix ? ` • palavra: \`${result.prefix}\`` : ''),
    );
  }
  if (result && result.path) {
    details.push(`Arquivo: \`${path.basename(result.path)}\``);
  }
  if (!details.length) {
    details.push(aborted ? 'Comando interrompido.' : 'Comando concluído.');
  }

  return ui.container({
    color: aborted ? 0xfaa61a : 0x57f287,
    title: label,
    description: details.join('\n'),
    footer,
    rows: [],
  });
}

async function dispatch({ session, command, args, onProgress, control }) {
  const client = session.client;

  switch (command) {
    case 'clearDms': {
      const { deleteMessages } = require('./commands/clearDMs');
      return deleteMessages(
        client,
        args.channelId || null,
        args.userId || null,
        onProgress,
        control,
      );
    }
    case 'clearAllDms': {
      const { clearAllDMs } = require('./commands/clearAllDMs');
      return clearAllDMs(client, onProgress, control);
    }
    case 'closeAllDms': {
      const { CloseAllDMs } = require('./commands/closeAllDMs');
      return CloseAllDMs(client, onProgress, control);
    }
    case 'openDms': {
      const { OpenDMs } = require('./commands/openDMs');
      return OpenDMs(client, onProgress, control);
    }
    case 'leaveAllServers': {
      const { LeaveAllServers } = require('./commands/leaveAllServers');
      return LeaveAllServers(client, onProgress, control);
    }
    case 'removeFriends': {
      const { RemoveFriends } = require('./commands/removeFriends');
      return RemoveFriends(client.token, onProgress, control);
    }
    case 'triggerClear': {
      const { manageTriggerClear } = require('./commands/triggerclear');
      return manageTriggerClear(client, args, {
        started: (kind, id) => safeRpc(commandStarted, session, kind, id),
        progress: (kind, id, current, total, target) => safeRpc(commandProgress, session, kind, current, total, target, id),
        finished: (kind, id) => safeRpc(commandFinished, session, kind, id),
      });
    }
    case 'farmCall': {
      const { FarmCall } = require('./commands/farmCall');
      return FarmCall(client, args.guildId, args.channelId, onProgress, control, {
        
        panelUserId: session.panelUserId,
        tag: session.tag,
      });
    }
    default:
      throw new Error(`Comando desconhecido: ${command}`);
  }
}

 
function isInsideDir(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

 
function folderSize(folder) {
  const pending = [folder];
  let files = 0;
  let bytes = 0;

  while (pending.length) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(full);
      } else if (entry.isFile()) {
        files++;
        bytes += fs.statSync(full).size;
        if (files > MAX_BACKUP_FILES) {
          throw new Error('O backup tem arquivos demais para ser enviado.');
        }
      }
      
    }
  }

  const maxBytes = Math.max(
    1024 * 1024,
    Number(config.anticl.maxBackupMediaBytes) || 200 * 1024 * 1024,
  );
  if (bytes > maxBytes) {
    throw new Error('O backup excede o limite de tamanho permitido.');
  }
  return bytes;
}

async function sendSavedDms(interaction, runId, result) {
  const filePath = result && result.path;
  if (typeof filePath !== 'string' || !filePath) {
    throw new Error('Arquivo de backup não encontrado.');
  }

  const folder = path.dirname(filePath);
  if (!isInsideDir(config.tempDir, folder)) {
    throw new Error('Pasta de backup fora do diretório temporário.');
  }

  const folderName = path.basename(folder);
  const zipName = `${folderName}.zip`;
  const zipPath = path.join(config.tempDir, `${runId}-${zipName}`);

  const box = ui.container({
    color: 0x57f287,
    title: `${LABELS.saveDms}`,
    description:
      `**${result.count}** mensagens salvas.\nArquivo: \`${zipName}\`\n`
      + 'Baixe o ZIP e abra o arquivo `.html`.'
      + (result.missingMedia ? `
Mídias indisponíveis: **${result.missingMedia}**.` : ''),
    rows: [],
  });

  try {
    const sourceStat = fs.statSync(folder);
    const fileStat = fs.statSync(filePath);
    if (!sourceStat.isDirectory() || !fileStat.isFile() || fileStat.size === 0) {
      throw new Error('Arquivo de backup vazio ou inválido.');
    }

    fs.mkdirSync(config.tempDir, { recursive: true });
    folderSize(folder);

    const zip = new AdmZip();
    zip.addLocalFolder(folder);
    zip.writeZip(zipPath);

    const zipSize = fs.statSync(zipPath).size;
    if (zipSize === 0) throw new Error('Não foi possível gerar o ZIP do backup.');
    const limit = Number(interaction.attachmentSizeLimit);
    if (Number.isFinite(limit) && limit > 0 && zipSize > limit) {
      throw new Error('O ZIP excede o limite de anexos deste canal.');
    }

    await interaction.editReply({
      components: [box],
      flags: ui.V2,
      files: [new AttachmentBuilder(zipPath, { name: zipName })],
    });
  } finally {
    try {
      fs.rmSync(zipPath, { force: true });
    } catch (error) {
      
    }
    
    try {
      fs.rmSync(folder, { recursive: true, force: true });
    } catch (error) {
      
    }
  }
}

 
function threadOwnerId(session, interaction) {
  const id = (session && session.panelUserId)
    || (interaction && interaction.user && interaction.user.id);
  return id ? String(id) : null;
}

function threadNameWithOwner(title, ownerId) {
  const base = String(title || 'Comando').slice(0, 100);
  if (!ownerId || !/^\d{17,20}$/.test(ownerId)) return base;
  const marker = ` [${ownerId}]`;
  
  return `${base.slice(0, 100 - marker.length)}${marker}`;
}

function threadOwnerFromName(name) {
  const match = /\[(\d{17,20})\]\s*$/.exec(String(name || ''));
  return match ? match[1] : null;
}

 
function isThreadActive(threadId, ownerId) {
  return listActiveRuns().some((run) => run.threadId === threadId
    || (ownerId && String(run.userId) === ownerId && String(run.command).toLowerCase() === 'farmcall'));
}





 
async function createPrivateThread(interaction, session, command) {
  const client = interaction.client;
  if (!client) return null;

  let parent = null;
  if (interaction.channel && interaction.channel.isTextBased() && !interaction.channel.isDMBased()) {
    parent = interaction.channel;
  } else if (config.panelChannelId) {
    parent = await client.channels.fetch(config.panelChannelId).catch(() => null);
  }

  if (!parent || !parent.isTextBased() || parent.isDMBased()) return null;
  if (typeof parent.threads === 'undefined' || !parent.threads.create) return null;

  const ownerId = threadOwnerId(session, interaction);
  const title = `${LABELS[command] || command} - ${(session && session.tag) || 'conta'}`;

  const thread = await parent.threads.create({
    name: threadNameWithOwner(title, ownerId),
    autoArchiveDuration: 60,
    type: 12, 
    invitable: false,
  }).catch(() => null);

  if (!thread) return null;

  
  try {
    await thread.members.add(interaction.user.id);
  } catch (error) {
    
  }

  console.log(`[TOPICO] Topico privado criado: ${thread.name} (${thread.id}) - usuario ${interaction.user.id}.`);

  return { channel: thread, messageId: null };
}







 
async function cleanupFarmThreads(client, target = null) {
  if (!client) return 0;

  const options = typeof target === 'string'
    ? { threadId: target }
    : (target && typeof target === 'object' ? target : {});
  const userId = options.userId ? String(options.userId) : null;
  const threadId = options.threadId ? String(options.threadId) : null;
  
  
  
  const bootSweep = !userId && !threadId;

  let removed = 0;

  const deleteOwned = async (thread) => {
    if (!thread || typeof thread.delete !== 'function') return false;
    const name = String(thread.name || '');
    if (!Object.values(LABELS).some((label) => name.startsWith(label))) return false;
    
    if (thread.ownerId && client.user && thread.ownerId !== client.user.id) return false;
    const owner = threadOwnerFromName(thread.name);
    
    if (!owner || (userId && owner !== userId)) return false;
    if (isThreadActive(thread.id, owner)) return false;
    try {
      await thread.delete();
      return true;
    } catch (error) {
      return false;
    }
  };

  if (threadId) {
    const thread = await client.channels.fetch(threadId).catch(() => null);
    if (await deleteOwned(thread)) removed++;
    return removed;
  }

  if (bootSweep) {
    for (const guild of client.guilds.cache.values()) {
      try {
        const res = await guild.channels.fetchActiveThreads();
        for (const thread of res.threads.values()) {
          if (await deleteOwned(thread)) removed++;
        }
      } catch (error) {
        
      }
    }
    return removed;
  }

  
  try {
    const parent = config.panelChannelId
      ? await client.channels.fetch(config.panelChannelId).catch(() => null)
      : null;
    if (!parent || !parent.threads || typeof parent.threads.fetchActive !== 'function') {
      return removed;
    }

    const res = await parent.threads.fetchActive();
    const list = res.threads ? [...res.threads.values()] : [...(res.values ? res.values() : res)];

    for (const thread of list) {
      if (await deleteOwned(thread)) removed++;
    }
  } catch (error) {
    
  }

  return removed;
}

 
async function cleanupActiveRunThreads(client) {
  let removed = 0;
  for (const run of listActiveRuns()) {
    if (!run.threadId) continue;
    try {
      const thread = await client.channels.fetch(run.threadId).catch(() => null);
      if (thread && typeof thread.delete === 'function') {
        await thread.delete();
        removed++;
      }
    } catch (error) {
      
    }
  }
  return removed;
}




 


const THREAD_COMMANDS = new Set([
  'farmCall', 'clearDms', 'clearAllDms', 'closeAllDms', 'openDms', 'leaveAllServers', 'removeFriends',
]);

async function execute({ interaction, session, command, args = {}, thread: wantsThread = false }) {
  const thread = wantsThread || THREAD_COMMANDS.has(command);
  let runId;
  do { runId = randomUUID().slice(0, 8); } while (runs.has(runId));
  const userId = interaction.user && interaction.user.id ? String(interaction.user.id) : null;

  
  
  let rejection = null;
  if (!session || !session.client || !userId) {
    rejection = 'Sessão inválida ou expirada.';
  } else if (session.panelUserId && String(session.panelUserId) !== userId) {
    rejection = 'Esta sessão pertence a outro usuário do painel.';
  } else {
    pruneRuns();
    const occupied = [...runs.values()].filter((run) => run.finishedAt == null).length;
    if (occupied >= config.runner.maxActiveRuns) {
      rejection = 'Limite de operações simultâneas atingido. Tente novamente quando uma operação terminar.';
    }
  }
  if (rejection) {
    await ui.respond(interaction, ui.container({
      color: 0xed4245,
      title: LABELS[command] || command,
      description: `**Falha:** ${rejection}`,
      rows: [],
    }), { ephemeral: true });
    return {
      id: runId, userId, command, aborted: false, finished: true,
      error: new Error(rejection), startedAt: Date.now(),
    };
  }

  const run = {
    id: runId,
    userId,
    command,
    aborted: false,
    finished: false,
    startedAt: Date.now(),
  };
  runs.set(runId, run);
  let ticker = null;
  let render = null;
  let pendingRender = null;
  try {
    notifyActivity(session.client, run.userId);

    const state = { current: 0, total: 0, target: null, note: 'iniciando' };
    run.state = state;

    const control = {
      get aborted() {
        return run.aborted;
      },
      
      setNote(note) {
        state.note = note || null;
      },
    };
    let rendering = false;

    
    
    let card = null;
    if (thread) {
      try {
        card = await createPrivateThread(interaction, session, command);
      } catch (error) {
        console.error('[RUN] Falha ao criar o tópico privado:', error.message);
        card = null;
      }
      run.threadId = card ? card.channel.id : null;
    }

    let lastRendered = null;
    render = async (finished = false, result = null, error = null) => {
      if (rendering) return;

      
      
      const signature = JSON.stringify([
        finished,
        run.aborted,
        state.current,
        state.total,
        state.target,
        state.note,
        result && result.success,
        result && result.count,
        result && result.message,
        result && result.path,
        error && String(error.message || error),
        command === 'farmCall' ? farmVoiceSignature(session) : null,
      ]);
      if (!finished && signature === lastRendered) return;
      lastRendered = signature;
      rendering = true;
      try {
        const payload = {
          components: [
            buildBox({
              runId,
              command,
              state,
              startedAt: run.startedAt,
              finished,
              result,
              error,
              aborted: run.aborted,
              session,
            }),
          ],
          flags: ui.V2,
        };

        if (card && card.messageId) {
          await card.channel.messages.edit(card.messageId, payload);
        } else {
          await interaction.editReply(payload);
        }
      } catch (err) {
        
        if (card && card.messageId) {
          console.error('[RUN] Falha ao atualizar o cartao:', err.message);
        }
      } finally {
        rendering = false;
      }
    };

    const onProgress = (current, total, target) => {
      state.current = Number(current) || 0;
      state.total = Number(total) || 0;
      if (target) state.target = target;
      state.note = null;
      safeRpc(commandProgress, session, command, current, total, target, runId);
    };

    
    
    if (card) {
      
      
      try {
        const message = await card.channel.send({
          components: [
            buildBox({
              runId,
              command,
              state,
              startedAt: run.startedAt,
              finished: false,
              result: null,
              error: null,
              aborted: false,
              session,
            }),
          ],
          flags: ui.V2,
        });
        card.messageId = message.id;
      } catch (error) {
        card = null;
      }

      if (card && !interaction.deferred && !interaction.replied) {
        try {
          await interaction.reply(ui.payload(
            ui.container({
              color: 0x2b6cff,
              title: LABELS[command] || command,
              description:
                `Iniciado no tópico <#${card.channel.id}>.\n`
                + 'Use os botões do tópico para mutar, desativar o áudio ou parar.',
            }),
            { ephemeral: true },
          ));
        } catch (error) {
          
        }
      }
    } else if (!interaction.deferred && !interaction.replied) {
      try {
        await interaction.reply(ui.payload(
          buildBox({
            runId,
            command,
            state,
            startedAt: run.startedAt,
            finished: false,
            result: null,
            error: null,
            aborted: false,
          }),
          { ephemeral: true },
        ));
      } catch (error) {
        
      }
    }

    await render(false);
    safeRpc(commandStarted, session, command, runId);

    ticker = setInterval(() => {
      if (run.finished || pendingRender) return;
      pendingRender = render(false).catch((error) => {
        console.error('[RUN] Falha ao atualizar o cartão:', error.message);
      }).finally(() => { pendingRender = null; });
    }, 1500);
    if (ticker.unref) ticker.unref();

    const result = await dispatch({ session, command, args, onProgress, control });
    clearInterval(ticker);
    if (pendingRender) await pendingRender;
    run.result = result;

    
    let sent = false;
    if (command === 'saveDms' && result && result.success && result.path) {
      await sendSavedDms(interaction, runId, result);
      sent = true;
    }

    if (run.aborted) {
      safeRpc(commandCancelled, session, command, runId);
    } else if (result && result.success === false) {
      safeRpc(
        commandFailed,
        session,
        command,
        result.error || 'erro desconhecido',
        LABELS[command],
        runId,
      );
    } else {
      safeRpc(commandFinished, session, command, runId);
    }

    if (!sent) await render(true, result);
  } catch (error) {
    run.error = error;
    clearInterval(ticker);
    if (pendingRender) await pendingRender;
    safeRpc(commandFailed, session, command, error, LABELS[command], runId);
    if (render) await render(true, null, error);
  } finally {
    clearInterval(ticker);
    run.finished = true;
    notifyActivity(session.client, run.userId);

    
    try {
      const failed = Boolean(run.error) || Boolean(run.result && run.result.success === false);
      const status = run.aborted ? 'cancelled' : (failed ? 'failed' : 'completed');
      const detail = failed
        ? String((run.error && run.error.message) || (run.result && run.result.error) || 'erro desconhecido')
        : (run.result && (run.result.message || (typeof run.result.count === 'number' ? `${run.result.count} item(ns) processado(s).` : null))) || null;
      Promise.resolve(require('./logs').toolEvent({
        panelUserId: run.userId,
        account: session,
        command,
        label: LABELS[command] || command,
        status,
        durationMs: Date.now() - run.startedAt,
        detail,
      })).catch((error) => console.error('[LOGS] Falha ao registrar ferramenta:', error.message));
    } catch (error) {
      console.error('[LOGS] Falha ao registrar ferramenta:', error.message);
    }

    try {

      
      
      if (run.threadId && run.aborted) {
        try {
          await cleanupFarmThreads(interaction.client, { userId: run.userId, threadId: run.threadId });
          
          run.threadId = null;
        } catch (error) {
          console.error('[RUN] Falha ao limpar o tópico do Farm Call:', error.message);
        }
      }

      
      const failed = Boolean(run.error) || (run.result && run.result.success === false);
      if (run.threadId && !run.aborted && failed) {
        const threadId = run.threadId;
        const timer = setTimeout(() => {
          cleanupFarmThreads(interaction.client, { userId: run.userId, threadId })
            .catch(() => {});
        }, 2 * 60 * 1000);
        if (timer.unref) timer.unref();
      }

      
      if (command === 'saveDms' && args.folder) {
        try {
          fs.rmSync(args.folder, { recursive: true, force: true });
        } catch (error) {
          
        }
      }

    } finally {
      
      scheduleRunCleanup(run);
    }

    try {
      require('./sessions').touch(run.userId);
    } catch (error) {
      console.error('[ORBS] Falha ao renovar o prazo após o comando:', error.message);
    }
  }

  return run;
}

 
function buildRunCard(runId, session) {
  const run = runs.get(runId);
  if (!run) return null;
  if (session && session.panelUserId && String(run.userId) !== String(session.panelUserId)) {
    return null;
  }

  return buildBox({
    runId,
    command: run.command,
    state: run.state || { current: 0, total: 0, target: null, note: 'em andamento' },
    startedAt: run.startedAt,
    finished: run.finished,
    result: run.result || null,
    error: run.error || null,
    aborted: run.aborted,
    session,
  });
}

function stopRun(runId, userId) {
  const run = runs.get(runId);
  if (!run || run.userId !== userId || run.finished) return false;
  run.aborted = true;
  return true;
}

module.exports = {
  execute,
  stopRun,
  LABELS,
  getRun,
  getActiveRun,
  listActiveRuns,
  buildRunCard,
  setActivityListener,
  cleanupFarmThreads,
  cleanupActiveRunThreads,
};
