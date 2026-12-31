"use strict";

const { RichPresence } = require("../integrations/selfbot");
const settings = require("../settings");
const quests = require("./quests");
const states = new WeakMap();
const MIN_INTERVAL = 5000;
const RPC_REVISION = "2026-12-18-rpc-v2-realtime";



 
const START_STATES = {
  clearDms: "Iniciando limpeza de DM...",
  clearAllDms: "Iniciando limpeza geral...",
  closeAllDms: "Fechando DMs...",
  saveDms: "Salvando mensagens...",
  removeFriends: "Removendo amigos...",
  leaveAllServers: "Saindo de servidores...",
  triggerClear: "Aguardando trigger...",
  openDms: "Abrindo DMs...",
  farmCall: "Entrando na call...",
  orbs: "Gerenciando missões...",
};



 
const PROGRESS_BASE = {
  clearDms: "Limpando DM",
  clearAllDms: "Limpando DM",
  closeAllDms: "Fechando DMs",
  saveDms: "Salvando mensagens",
  removeFriends: "Removendo amigos",
  leaveAllServers: "Saindo de servidores",
  triggerClear: "Limpando por trigger",
  openDms: "Abrindo DMs",
  farmCall: "Call",
};



 
const DONE_STATES = {
  orbs: "Gerenciando missões...",
  clearDms: "DM limpa!",
  clearAllDms: "Todas as DMs limpas!",
  closeAllDms: "DMs fechadas!",
  saveDms: "Mensagens salvas!",
  removeFriends: "Amigos removidos!",
  leaveAllServers: "Servidores saídos!",
  triggerClear: "Trigger finalizado!",
  openDms: "DMs abertas!",
  farmCall: "Call encerrada!",
};

function clamp(value, max = 128) {
  const chars = Array.from(
    String(value ?? "")
      .replace(/[\r\n]+/g, " ")
      .trim(),
  );
  return chars.length > max
    ? chars.slice(0, max - 1).join("") + "…"
    : chars.join("");
}

function elapsedTime(startedAt, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function effective(session) {
  const id = session?.panelUserId;
  return id
    ? settings.rpcConfig(String(id))
    : { ...settings.rpcConfig(null), enabled: false, buttons: [] };
}

function ensureState(session) {
  let state = states.get(session);
  if (!state) {
    state = {
      startedAt: session.connectedAt || Date.now(),
      operations: new Map(),
      recent: null,
      mission: null,
      missionTimer: null,
      timer: null,
      pendingTimer: null,
      resumeHandler: null,
      avatarHandler: null,
      lastUpdate: 0,
      lastError: null,
      revision: 0,
      image: undefined,
      lastSent: null,
    };
    states.set(session, state);
  }
  return state;
}

function clearTimer(state, key) {
  if (state[key]) clearTimeout(state[key]);
  state[key] = null;
}

function avatarURL(session) {
  try {
    return session.client.user.displayAvatarURL({ format: "png", size: 1024 });
  } catch {
    return session.avatar || null;
  }
}




 
function activeText(state, rpc) {
  if (rpc.mode === "custom") return rpc.defaultState;

  const operations = [...state.operations.values()];

  
  const foreground = operations
    .filter(
      (operation) =>
        operation.command !== "farmCall" && operation.command !== "orbs",
    )
    .at(-1);

  if (foreground?.text) return foreground.text;

  
  if (state.mission?.active && state.mission.text) {
    return state.mission.text;
  }

  
  if (operations.length > 0) {
    return operations.at(-1).text;
  }

  
  if (state.recent) return state.recent;

  
  if (state.mission?.text) return state.mission.text;

  return rpc.defaultState;
}




 
function missionStatus(session) {
  const snapshot = quests.status(session.panelUserId);
  if (!snapshot.running) return null;

  if (snapshot.current && snapshot.busy) {
    const name = clamp(snapshot.current.name || "Missão", 80);
    const value = snapshot.current.percent;
    const percent =
      value == null || !Number.isFinite(Number(value))
        ? null
        : Math.max(0, Math.min(100, Math.floor(Number(value))));

    const progressText = percent === null ? "" : ` · ${percent}%`;
    return {
      active: true,
      text: clamp(`Missão: ${name}${progressText}`),
    };
  }

  if (snapshot.busy)
    return { active: true, text: "Missão: Consultando missões..." };

  if (snapshot.lastError)
    return { active: false, text: "Missão: Atenção necessária" };

  if (snapshot.pending === 0 && snapshot.lastScanAt)
    return { active: false, text: "Missão: Missões concluídas" };

  return { active: false, text: "Missão: Aguardando missões" };
}

function refreshMissionStatus(session, notify = true) {
  if (!session?.client || session.closing || !session.panelUserId) return false;
  const rpc = effective(session);
  if (!rpc.enabled || rpc.mode !== "automatic") return false;
  const state = ensureState(session);
  const before = activeText(state, rpc);
  try {
    state.mission = missionStatus(session);
    state.missionErrorLogged = false;
  } catch (error) {
    state.mission = null;
    if (!state.missionErrorLogged)
      console.warn(
        "[RPC] Falha na leitura do status ORBS:",
        error?.name || "Error",
      );
    state.missionErrorLogged = true;
  }
  if (notify && before !== activeText(state, rpc)) return push(session);
  return true;
}

function imageFor(state, rpc) {
  return rpc.mode === "automatic"
    ? null
    : state.image !== undefined
      ? state.image
      : rpc.defaultImage;
}

function displayState(state, rpc) {
  return clamp(activeText(state, rpc));
}

function displayClock(state) {
  return `${elapsedTime(state.startedAt)} decorridos`;
}






 
const ASSET_RETRY_MS = 60_000;

function resolveAsset(session, state, rpc, value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!/^https?:\/\//i.test(raw)) return raw; 

  if (!state.assets) state.assets = new Map();
  const entry = state.assets.get(raw);
  if (entry?.path) return entry.path;
  if (entry && (entry.pending || Date.now() - entry.at < ASSET_RETRY_MS)) return null;

  state.assets.set(raw, { path: null, pending: true, at: Date.now() });
  Promise.resolve()
    .then(() => RichPresence.getExternal(session.client, rpc.applicationId, raw))
    .then((result) => {
      const external = Array.isArray(result) ? result[0]?.external_asset_path : null;
      if (!external) throw new Error("sem external_asset_path");
      const path = external.startsWith("mp:") ? external : `mp:${external}`;
      state.assets.set(raw, { path, pending: false, at: Date.now() });
      if (!session.closing) push(session, { force: true });
    })
    .catch((error) => {
      state.assets.set(raw, { path: null, pending: false, at: Date.now() });
      console.warn("[RPC] Não foi possível resolver a imagem externa:", error?.message || error);
    });
  return null;
}





 
const ACTIVITY_TYPES = { PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 };
function activityType(type) {
  if (typeof type === "number") return type;
  return ACTIVITY_TYPES[String(type || "").toUpperCase()] ?? 0;
}

function buildPresence(session, state, rpc) {
  const presence = new RichPresence(session.client)
    .setApplicationId(rpc.applicationId)
    .setType(activityType(rpc.type))
    .setName(clamp(rpc.name))
    .setDetails(clamp(rpc.details))
    .setState(displayState(state, rpc))
    .setStartTimestamp(state.startedAt);
  const image = imageFor(state, rpc);
  
  const largeSource = image || avatarURL(session);
  let large = resolveAsset(session, state, rpc, largeSource);
  if (!large && image) large = resolveAsset(session, state, rpc, avatarURL(session));
  if (large) presence.setAssetsLargeImage(large);
  if (rpc.largeText) presence.setAssetsLargeText(clamp(rpc.largeText));
  if (rpc.smallImage) {
    const small = resolveAsset(session, state, rpc, rpc.smallImage);
    if (small) presence.setAssetsSmallImage(small);
  }
  if (rpc.smallText) presence.setAssetsSmallText(clamp(rpc.smallText));
  if (rpc.startTimestamp) {
    const startTs = Number(rpc.startTimestamp);
    if (Number.isFinite(startTs) && startTs > 0) presence.setStartTimestamp(startTs);
  }
  if (rpc.endTimestamp) {
    const endTs = Number(rpc.endTimestamp);
    if (Number.isFinite(endTs) && endTs > 0) presence.setEndTimestamp(endTs);
  }
  if (activityType(rpc.type) === 1 && rpc.url) presence.setURL(rpc.url);
  for (const button of rpc.buttons || []) {
    if (button?.label && button.url)
      presence.addButton(clamp(button.label, 32), button.url);
  }
  return presence;
}

function reportFailure(state, revision, error) {
  if (state.revision !== revision) return;
  state.lastError = "Não foi possível enviar a atividade ao Discord.";
  console.error("[RPC] Falha ao atualizar atividade:", error?.name || "Error");
}

function push(session, { force = false } = {}) {
  if (!session?.client?.user || session.closing) return false;
  const rpc = effective(session);
  if (!rpc.enabled) return false;
  const state = ensureState(session);
  const now = Date.now();
  if (!force && now - state.lastUpdate < MIN_INTERVAL) {
    if (!state.pendingTimer) {
      state.pendingTimer = setTimeout(
        () => {
          state.pendingTimer = null;
          push(session);
        },
        MIN_INTERVAL - (now - state.lastUpdate),
      );
      state.pendingTimer.unref?.();
    }
    return true;
  }
  clearTimer(state, "pendingTimer");
  const revision = ++state.revision;
  try {
    const activity = buildPresence(session, state, rpc);
    const payload = activity.toJSON();
    
    
    
    const result = session.client.user.setPresence({
      activities: [activity],
      status: rpc.status,
    });
    state.lastError = null;
    state.lastUpdate = now;
    const sentDetails = payload.details ?? payload.Details;
    const sentState = payload.state ?? payload.State;
    state.lastSent = {
      at: now,
      mode: rpc.mode,
      text:
        sentState ?? sentDetails ?? displayState(state, rpc),
      clock: rpc.mode === "automatic" ? displayClock(state) : null,
    };
    if (result?.catch)
      result.catch((error) => reportFailure(state, revision, error));
    return true;
  } catch (error) {
    reportFailure(state, revision, error);
    return false;
  }
}

function startRPC(session) {
  if (!session?.client || session.closing) return false;
  const state = ensureState(session);
  state.image = undefined;
  if (!state.resumeHandler) {
    
    
    state.resumeHandler = () =>
      effective(session).enabled
        ? push(session, { force: true })
        : disableRPC(session);
    state.avatarHandler = (before, after) => {
      if (
        after?.id === session.client.user?.id &&
        (before?.avatar !== after.avatar ||
          before?.globalName !== after.globalName)
      )
        push(session);
    };
    session.client.on("clientReady", state.resumeHandler);
    session.client.on("resumed", state.resumeHandler);
    session.client.on("shardResume", state.resumeHandler);
    session.client.on("userUpdate", state.avatarHandler);
  }
  const rpc = effective(session);
  if (rpc.enabled && rpc.mode === "automatic") {
    refreshMissionStatus(session, false);
    if (!state.missionTimer) {
      state.missionTimer = setInterval(
        () => refreshMissionStatus(session),
        MIN_INTERVAL,
      );
      state.missionTimer.unref?.();
    }
  } else {
    clearInterval(state.missionTimer);
    state.missionTimer = null;
    state.mission = null;
  }
  return rpc.enabled ? push(session, { force: true }) : disableRPC(session);
}




 
function disableRPC(session) {
  if (!session?.client) return false;
  const state = ensureState(session);
  clearTimer(state, "pendingTimer");
  clearInterval(state.missionTimer);
  state.missionTimer = null;
  state.mission = null;
  if (!session.client.user) return false;
  const revision = ++state.revision;
  try {
    const result = session.client.user.setPresence({
      activities: [],
      status: effective(session).status,
    });
    state.lastError = null;
    if (result?.catch)
      result.catch((error) => reportFailure(state, revision, error));
    return true;
  } catch (error) {
    reportFailure(state, revision, error);
    return false;
  }
}

function stopRPC(session) {
  if (!session?.client) return false;
  const state = states.get(session);
  if (!state) return false;
  disableRPC(session);
  clearTimer(state, "timer");
  clearTimer(state, "pendingTimer");
  if (state.resumeHandler) {
    session.client.off("clientReady", state.resumeHandler);
    session.client.off("resumed", state.resumeHandler);
    session.client.off("shardResume", state.resumeHandler);
    session.client.off("userUpdate", state.avatarHandler);
  }
  return states.delete(session);
}

function updateRPC(session, { state, image } = {}, { force = false } = {}) {
  if (!session?.client) return false;
  const current = ensureState(session);
  if (state) current.recent = state;
  if (image !== undefined) current.image = image || null;
  return push(session, { force });
}

function setRPCImage(session, image) {
  return updateRPC(session, { image: image || null }, { force: true });
}



 
function commandStarted(session, command, runId = command) {
  if (!session?.client || session.closing) return false;
  const state = ensureState(session);
  clearTimer(state, "timer");
  state.recent = null;
  state.operations.set(runId, {
    command,
    text: START_STATES[command] || "Executando comando...",
  });
  return effective(session).mode === "custom" ? true : push(session);
}



 
function commandProgress(
  session,
  command,
  current,
  total,
  target,
  runId = command,
) {
  if (!session?.client || session.closing) return false;
  const state = ensureState(session);
  const count = Math.max(0, Number(current) || 0);
  const max = Math.max(0, Number(total) || 0);
  const progress = max > 0 ? `${count}/${max}` : `${count}`;
  const baseAction = PROGRESS_BASE[command] || "Executando comando";

  let text;
  switch (command) {
    case "farmCall":
      text = target
        ? `Call · ${clamp(target, 110)}`
        : "Entrando na call...";
      break;
    case "clearDms":
    case "clearAllDms":
      
      text = target
        ? `${baseAction} ${progress} · ${clamp(target, 60)}`
        : `${baseAction} ${progress}`;
      break;
    case "closeAllDms":
    case "removeFriends":
    case "openDms":
    case "leaveAllServers":
      
      text = `${baseAction}... ${progress}`;
      break;
    default:
      text = target
        ? `${baseAction} ${progress} · ${clamp(target, 60)}`
        : `${baseAction} ${progress}`;
  }

  state.operations.set(runId, { command, text: clamp(text) });
  return effective(session).mode === "custom" ? true : push(session);
}



 
function finish(session, runId, text) {
  if (!session?.client || session.closing) return false;
  const state = ensureState(session);
  state.operations.delete(runId);
  clearTimer(state, "timer");
  state.recent = text;
  const ok = effective(session).mode === "custom" ? true : push(session);
  
  state.timer = setTimeout(() => {
    state.timer = null;
    state.recent = null;
    
    if (effective(session).mode !== "custom") {
      const hasOtherOps = state.operations.size > 0;
      const hasActiveMission = state.mission?.active === true;
      if (!hasOtherOps && !hasActiveMission) {
        push(session);
      }
    }
  }, 5000);
  state.timer.unref?.();
  return ok;
}

function commandFinished(session, command, runId = command) {
  return finish(session, runId, DONE_STATES[command] || "Concluído!");
}

function commandFailed(session, command, error, label, runId = command) {
  return finish(
    session,
    runId,
    clamp(`Falha em ${label || command || "comando"}`),
  );
}

function commandCancelled(session, command, runId = command) {
  return finish(session, runId, "Operação cancelada");
}

function getRPCInfo(session, workspaceId) {
  const rpc = session ? effective(session) : settings.rpcConfig(workspaceId);
  const state = session?.client ? ensureState(session) : null;
  const image = state ? imageFor(state, rpc) : rpc.defaultImage;
  return {
    ...rpc,
    state: state ? activeText(state, rpc) : rpc.defaultState,
    image,
    avatar: session ? avatarURL(session) : null,
    usingAvatar: !image,
    displayState: state ? displayState(state, rpc) : rpc.defaultState,
    displayClock:
      state && rpc.mode === "automatic" ? displayClock(state) : null,
    lastSentAt: state?.lastSent?.at || null,
    revision: RPC_REVISION,
    startedAt: state?.startedAt || null,
    lastError: state?.lastError || null,
    connected: Boolean(session?.client?.user && !session.closing),
  };
}

module.exports = {
  startRPC,
  stopRPC,
  disableRPC,
  updateRPC,
  setRPCImage,
  commandStarted,
  commandProgress,
  commandFinished,
  commandFailed,
  commandCancelled,
  getRPCInfo,
  refreshMissionStatus,
  START_STATES,
  DONE_STATES,
  PROGRESS_BASE,
};