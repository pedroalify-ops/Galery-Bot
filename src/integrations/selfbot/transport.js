'use strict';






 

const undici = require('undici');

let ciphers = null;
try {
  ({ DefaultCiphers: ciphers } = require('@trickstarcandina/discordjs-selfbot/src/util/SelfbotDefaults'));
} catch (error) {
  ciphers = null;
}

let dispatcher = null;

function getDispatcher() {
  if (dispatcher) return dispatcher;
  if (!Array.isArray(ciphers) || !ciphers.length) return null;
  dispatcher = new undici.Agent({
    connect: undici.buildConnector({ ciphers: ciphers.join(':') }),
    keepAliveTimeout: 10_000,
  });
  return dispatcher;
}

 
function requestWithDesktopTls(url, init = {}) {
  const agent = getDispatcher();
  return agent ? undici.fetch(url, { ...init, dispatcher: agent }) : undici.fetch(url, init);
}

module.exports = {
  getDispatcher,
  requestWithDesktopTls,
};
