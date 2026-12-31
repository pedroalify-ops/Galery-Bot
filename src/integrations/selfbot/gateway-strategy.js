'use strict';












 

const { randomUUID } = require('node:crypto');
const { SimpleShardingStrategy, WebSocketShard } = require('@discordjs/ws');
const { GatewayOpcodes } = require('discord-api-types/v10');

const QOS_HEARTBEAT_OP = 40;
const UPDATE_TIME_SPENT_OP = 41;
const QOS_HEARTBEAT_VERSION = 32;
const TIME_SPENT_ROTATE_MS = 30 * 60_000;
const RESUME_RECOVERY = 1;

 
function normalizeSuperProperties(properties) {
  const result = {};
  for (const [key, value] of Object.entries(properties || {})) {
    result[key.startsWith('$') ? key.slice(1) : key] = value;
  }
  return result;
}

 
function buildIdentifyData({
  token,
  properties,
  capabilities,
  clientState,
  presence,
  compress,
  qosToken,
} = {}) {
  
  
  const identifyProperties = normalizeSuperProperties(properties);
  identifyProperties.is_fast_connect = false;
  identifyProperties.gateway_connect_reasons = 'AppSkeleton';
  const data = {
    token,
    capabilities,
    properties: identifyProperties,
    client_state: clientState || { guild_versions: {} },
  };
  if (typeof compress === 'boolean') data.compress = compress;
  if (qosToken) data.qos_token = qosToken;
  if (presence) data.presence = presence;
  return data;
}






 
function sendGatewayPayload(shard, payload) {
  const connection = shard && shard.connection;
  if (!connection || connection.readyState !== 1) return Promise.resolve(false);
  try {
    connection.send(JSON.stringify(payload));
    return Promise.resolve(true);
  } catch (error) {
    return Promise.resolve(false);
  }
}

function patchShard(shard, clientOptions, getToken, runtime) {
  const rawSend = WebSocketShard.prototype.send;

  shard.send = async function send(payload) {
    if (!payload || payload.op !== GatewayOpcodes.Identify) return rawSend.call(shard, payload);

    
    
    
    const transportCompression = Boolean(shard.inflate);
    if (!transportCompression) shard.useIdentifyCompress = true;

    const data = buildIdentifyData({
      token: getToken(),
      properties: clientOptions.ws.properties,
      capabilities: clientOptions.ws.capabilities,
      clientState: clientOptions.ws.client_state,
      presence: payload.d && payload.d.presence,
      compress: !transportCompression,
      qosToken: runtime.qosToken,
    });
    return rawSend.call(shard, { op: GatewayOpcodes.Identify, d: data });
  };

  shard.heartbeat = async function heartbeat(requested = false) {
    if (!shard.isAck && !requested) {
      return shard.destroy({ reason: 'Zombie connection', recover: RESUME_RECOVERY });
    }
    const session = await shard.strategy.retrieveSessionInfo(shard.id);
    await sendGatewayPayload(shard, {
      op: QOS_HEARTBEAT_OP,
      d: {
        seq: session && session.sequence !== undefined ? session.sequence : null,
        qos: { ver: QOS_HEARTBEAT_VERSION, active: true, reasons: ['foregrounded'] },
      },
    });
    shard.lastHeartbeatAt = Date.now();
    shard.isAck = false;
  };

  
  
  shard.on('dispatch', (event) => {
    const payload = event && event.data;
    if (payload && payload.t === 'READY' && payload.d
      && typeof payload.d.qos_token === 'string' && payload.d.qos_token) {
      runtime.qosToken = payload.d.qos_token;
    }
  });

  let timeSpentTimer = null;
  const stopTimeSpent = () => {
    if (timeSpentTimer) clearInterval(timeSpentTimer);
    timeSpentTimer = null;
  };

  const sendTimeSpent = async () => {
    const sent = await sendGatewayPayload(shard, {
      op: UPDATE_TIME_SPENT_OP,
      d: {
        initialization_timestamp: runtime.initializationTimestamp,
        session_id: runtime.sessionId,
        client_launch_id: runtime.clientLaunchId,
      },
    });
    
    if (sent) await shard.heartbeat(true);
  };

  const rotateAndSend = () => {
    runtime.sessionId = randomUUID();
    runtime.initializationTimestamp = Date.now();
    if (clientOptions.ws && clientOptions.ws.properties) {
      clientOptions.ws.properties.client_heartbeat_session_id = runtime.sessionId;
    }
    
    
    
    if (typeof runtime.onSessionRotate === 'function') {
      try {
        runtime.onSessionRotate(runtime.sessionId, clientOptions.ws && clientOptions.ws.properties);
      } catch (error) {
        
      }
    }
    sendTimeSpent().catch(() => {});
  };

  const startTimeSpent = () => {
    stopTimeSpent();
    sendTimeSpent().catch(() => {});
    timeSpentTimer = setInterval(rotateAndSend, TIME_SPENT_ROTATE_MS);
    if (timeSpentTimer.unref) timeSpentTimer.unref();
  };

  shard.on('ready', startTimeSpent);
  shard.on('resumed', startTimeSpent);
  shard.on('closed', stopTimeSpent);
}

class GalerySelfbotStrategy extends SimpleShardingStrategy {
  constructor(manager, clientOptions, getToken, runtime) {
    super(manager);
    this.clientOptions = clientOptions;
    this.getToken = getToken;
    this.runtime = runtime;
  }

  async spawn(shardIds) {
    await super.spawn(shardIds);
    for (const shard of this.shards.values()) {
      patchShard(shard, this.clientOptions, this.getToken, this.runtime);
    }
  }
}

function createSelfbotStrategy(manager, clientOptions, getToken, runtime) {
  return new GalerySelfbotStrategy(manager, clientOptions, getToken, runtime);
}

module.exports = {
  QOS_HEARTBEAT_OP,
  UPDATE_TIME_SPENT_OP,
  QOS_HEARTBEAT_VERSION,
  TIME_SPENT_ROTATE_MS,
  normalizeSuperProperties,
  buildIdentifyData,
  sendGatewayPayload,
  patchShard,
  GalerySelfbotStrategy,
  createSelfbotStrategy,
};
