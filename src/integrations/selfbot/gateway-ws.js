'use strict';














 

const { AsyncLocalStorage } = require('node:async_hooks');

const gatewayContext = new AsyncLocalStorage();
let installed = false;

function installGatewayWebSocketPatch() {
  if (installed) return true;
  installed = true;

  let wsPath;
  let OriginalWebSocket;
  try {
    wsPath = require.resolve('ws');
    OriginalWebSocket = require('ws');
  } catch (error) {
    return false;
  }
  if (typeof OriginalWebSocket !== 'function' || OriginalWebSocket.__galeryGatewayPatched) {
    return true;
  }

  class GatewayWebSocket extends OriginalWebSocket {
    constructor(address, protocols, options) {
      const store = gatewayContext.getStore();
      const extraHeaders = store && store.headers;
      if (!extraHeaders) {
        super(address, protocols, options);
        return;
      }

      let nextProtocols = protocols;
      let nextOptions = options;
      
      if (nextProtocols && !Array.isArray(nextProtocols) && typeof nextProtocols !== 'string') {
        nextOptions = nextProtocols;
        nextProtocols = undefined;
      }
      const merged = { ...(nextOptions || {}) };
      merged.headers = { ...(merged.headers || {}), ...extraHeaders };
      super(address, nextProtocols === undefined ? [] : nextProtocols, merged);
    }
  }

  Object.defineProperty(GatewayWebSocket, '__galeryGatewayPatched', { value: true });
  GatewayWebSocket.WebSocket = GatewayWebSocket;

  
  
  try {
    const cached = require.cache[wsPath];
    if (cached) cached.exports = GatewayWebSocket;
  } catch (error) {
    
  }
  try {
    OriginalWebSocket.WebSocket = GatewayWebSocket;
  } catch (error) {
    
  }
  return true;
}

 
function runWithGatewayIdentity(headers, fn) {
  return gatewayContext.run({ headers: headers || {} }, fn);
}

 
function getGatewayIdentity() {
  return gatewayContext.getStore() || null;
}

module.exports = {
  installGatewayWebSocketPatch,
  runWithGatewayIdentity,
  getGatewayIdentity,
};
