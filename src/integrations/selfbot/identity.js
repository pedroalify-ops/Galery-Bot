'use strict';









 

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../../config');


let generateLaunchSignature = () => randomUUID();
try {
  const defaults = require('@trickstarcandina/discordjs-selfbot/src/util/SelfbotDefaults');
  if (typeof defaults.generateLaunchSignature === 'function') {
    generateLaunchSignature = defaults.generateLaunchSignature;
  }
} catch (error) {
  
}

 
function encodeSuperProperties(properties) {
  const normalized = {};
  for (const [key, value] of Object.entries(properties || {})) {
    normalized[key.startsWith('$') ? key.slice(1) : key] = value;
  }
  return Buffer.from(JSON.stringify(normalized), 'utf8').toString('base64');
}

const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const GREASE_VERSIONS = ['8', '99', '24'];
const BRAND_ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

const ALIASES = {
  chrome: 'chrome-windows',
  'chrome-windows': 'chrome-windows',
  'google-chrome': 'chrome-windows',
  'google chrome': 'chrome-windows',
  brave: 'brave-windows',
  'brave-windows': 'brave-windows',
  'brave browser': 'brave-windows',
  edge: 'edge-windows',
  'edge-windows': 'edge-windows',
  'microsoft-edge': 'edge-windows',
  'microsoft edge': 'edge-windows',
  firefox: 'firefox-windows',
  'firefox-windows': 'firefox-windows',
  'mozilla-firefox': 'firefox-windows',
  'mozilla firefox': 'firefox-windows',
  discord: 'discord-desktop-windows',
  desktop: 'discord-desktop-windows',
  'discord-desktop': 'discord-desktop-windows',
  'discord-desktop-windows': 'discord-desktop-windows',
  'discord-app': 'discord-desktop-windows',
  'discord app': 'discord-desktop-windows',
};

const PROFILE_IDS = [
  'chrome-windows',
  'brave-windows',
  'edge-windows',
  'firefox-windows',
  'discord-desktop-windows',
];

const WINDOWS_PLATFORM = 'Windows NT 10.0; Win64; x64';
const DESKTOP_CHROMIUM_VERSION = '152.0.7977.169';
const DESKTOP_ELECTRON_VERSION = '44.13.2';
const DESKTOP_CHROMIUM_MAJOR = 152;
const DESKTOP_NATIVE_BUILD = 101989;

const IDENTIFY_CAPABILITIES = 1767421;
const DEFAULT_ACCEPT_LANGUAGE = 'en-US,en;q=0.9';



const HEADER_NAMES = {
  'accept-language': 'Accept-Language',
  priority: 'Priority',
  'sec-ch-ua': 'Sec-Ch-Ua',
  'sec-ch-ua-mobile': 'Sec-Ch-Ua-Mobile',
  'sec-ch-ua-platform': 'Sec-Ch-Ua-Platform',
  'alt-used': 'Alt-Used',
  te: 'TE',
};

function majorOf(version) {
  const major = Number.parseInt(String(version || ''), 10);
  return Number.isFinite(major) && major > 0 ? major : 0;
}

function compareVersions(a, b) {
  const pa = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(pa.length, pb.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (pa[index] || 0) - (pb[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

 
function newestVersionDir(directory) {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d+(?:\.\d+){1,3}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort(compareVersions)
      .pop() || null;
  } catch (error) {
    return null;
  }
}

function readFirefoxVersion(directory) {
  try {
    const ini = fs.readFileSync(path.join(directory, 'application.ini'), 'utf8');
    const match = /^Version=([^\r\n]+)$/m.exec(ini);
    return match ? match[1].trim() : null;
  } catch (error) {
    return null;
  }
}






 
function detectInstalledBrowserVersions(roots = {}) {
  const result = { chrome: null, brave: null, edge: null, firefox: null, discord: null };
  if (process.platform !== 'win32' && !roots.force) return result;

  const programFiles = roots.programFiles || process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = roots.programFilesX86
    || process.env['ProgramFiles(x86)']
    || 'C:\\Program Files (x86)';
  const localAppData = roots.localAppData
    || process.env.LOCALAPPDATA
    || path.join(os.homedir(), 'AppData', 'Local');

  const reduced = (full) => {
    if (!full) return null;
    const major = majorOf(full);
    return major ? `${major}.0.0.0` : null;
  };

  const chrome = newestVersionDir(path.join(programFiles, 'Google', 'Chrome', 'Application'))
    || newestVersionDir(path.join(programFilesX86, 'Google', 'Chrome', 'Application'))
    || newestVersionDir(path.join(localAppData, 'Google', 'Chrome', 'Application'));
  result.chrome = reduced(chrome);

  const brave = newestVersionDir(path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application'))
    || newestVersionDir(path.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application'))
    || newestVersionDir(path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application'));
  result.brave = reduced(brave);

  const edge = newestVersionDir(path.join(programFilesX86, 'Microsoft', 'Edge', 'Application'))
    || newestVersionDir(path.join(programFiles, 'Microsoft', 'Edge', 'Application'))
    || newestVersionDir(path.join(localAppData, 'Microsoft', 'Edge', 'Application'));
  result.edge = reduced(edge);

  const firefoxFull = readFirefoxVersion(path.join(programFiles, 'Mozilla Firefox'))
    || readFirefoxVersion(path.join(programFilesX86, 'Mozilla Firefox'))
    || readFirefoxVersion(path.join(localAppData, 'Mozilla Firefox'));
  if (firefoxFull) {
    const major = majorOf(firefoxFull);
    result.firefox = major ? `${major}.0` : null;
  }

  try {
    const discord = fs.readdirSync(path.join(localAppData, 'Discord'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^app-\d+\.\d+\.\d+$/.test(entry.name))
      .map((entry) => entry.name.slice('app-'.length))
      .sort(compareVersions)
      .pop() || null;
    result.discord = discord;
  } catch (error) {
    
  }

  return result;
}

 
function resolveVersions() {
  const detected = detectInstalledBrowserVersions();
  const env = process.env;
  const choose = (envKey, configured, installed) => {
    const fromEnv = String(env[envKey] || '').trim();
    if (fromEnv) return fromEnv;
    return installed || String(configured);
  };
  return {
    chrome: choose('SELFBOT_CHROME_VERSION', config.selfbot.versions.chrome, detected.chrome),
    brave: choose('SELFBOT_BRAVE_VERSION', config.selfbot.versions.brave, detected.brave),
    edge: choose('SELFBOT_EDGE_VERSION', config.selfbot.versions.edge, detected.edge),
    firefox: choose('SELFBOT_FIREFOX_VERSION', config.selfbot.versions.firefox, detected.firefox),
    discord: choose('SELFBOT_DISCORD_VERSION', config.selfbot.versions.discord, detected.discord),
  };
}

 
function chromiumBrands(major, brand, brandVersion) {
  const brands = [
    [
      `Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand`,
      GREASE_VERSIONS[major % 3],
    ],
    ['Chromium', String(major)],
  ];
  if (brand) brands.push([brand, String(brandVersion || major)]);
  const order = BRAND_ORDERS[major % 6];
  const shuffled = new Array(brands.length).fill(null);
  order.forEach((position, index) => {
    shuffled[position] = brands[index];
  });
  return shuffled;
}

function secChUa(major, brand, brandVersion) {
  return chromiumBrands(major, brand, brandVersion)
    .map(([name, version]) => `"${name}";v="${version}"`)
    .join(', ');
}

function chromiumHeaders(major, brand) {
  return {
    'accept-language': DEFAULT_ACCEPT_LANGUAGE,
    priority: 'u=0, i',
    'sec-ch-ua': secChUa(major, brand, major),
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
  };
}

function buildProfiles() {
  const versions = resolveVersions();
  const chromeVersion = String(versions.chrome);
  const braveVersion = String(versions.brave);
  const edgeVersion = String(versions.edge);
  const firefoxVersion = String(versions.firefox);
  const discordVersion = String(versions.discord);

  const chromeMajor = majorOf(chromeVersion);
  const braveMajor = majorOf(braveVersion);
  const edgeMajor = majorOf(edgeVersion);
  const firefoxMajor = String(firefoxVersion).split('.')[0];

  return {
    'chrome-windows': {
      id: 'chrome-windows',
      label: 'Chrome (Windows)',
      browser: 'Chrome',
      os: 'Windows',
      osVersion: '10',
      browserVersion: chromeVersion,
      userAgent:
        `Mozilla/5.0 (${WINDOWS_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) `
        + `Chrome/${chromeVersion} Safari/537.36`,
      headers: chromiumHeaders(chromeMajor, 'Google Chrome'),
      properties: {},
    },
    'brave-windows': {
      id: 'brave-windows',
      label: 'Brave (Windows)',
      browser: 'Chrome',
      os: 'Windows',
      osVersion: '10',
      browserVersion: braveVersion,
      userAgent:
        `Mozilla/5.0 (${WINDOWS_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) `
        + `Chrome/${braveVersion} Safari/537.36`,
      headers: chromiumHeaders(braveMajor, 'Brave'),
      properties: {},
    },
    'edge-windows': {
      id: 'edge-windows',
      label: 'Microsoft Edge (Windows)',
      browser: 'Edge',
      os: 'Windows',
      osVersion: '10',
      browserVersion: edgeVersion,
      userAgent:
        `Mozilla/5.0 (${WINDOWS_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) `
        + `Chrome/${edgeVersion} Safari/537.36 Edg/${edgeVersion}`,
      headers: chromiumHeaders(edgeMajor, 'Microsoft Edge'),
      properties: {},
    },
    'firefox-windows': {
      id: 'firefox-windows',
      label: 'Firefox (Windows)',
      browser: 'Firefox',
      os: 'Windows',
      osVersion: '10',
      browserVersion: firefoxVersion,
      userAgent:
        `Mozilla/5.0 (${WINDOWS_PLATFORM}; rv:${firefoxMajor}.0) `
        + `Gecko/20100101 Firefox/${firefoxMajor}.0`,
      
      
      headers: {
        'accept-language': DEFAULT_ACCEPT_LANGUAGE,
        'alt-used': 'discord.com',
        te: 'trailers',
      },
      properties: {},
    },
    'discord-desktop-windows': {
      id: 'discord-desktop-windows',
      label: 'Discord Desktop (Windows)',
      browser: 'Discord Client',
      os: 'Windows',
      osVersion: '10.0.26100',
      browserVersion: DESKTOP_ELECTRON_VERSION,
      userAgent:
        `Mozilla/5.0 (${WINDOWS_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) `
        + `discord/${discordVersion} Chrome/${DESKTOP_CHROMIUM_VERSION} `
        + `Electron/${DESKTOP_ELECTRON_VERSION} Safari/537.36`,
      headers: {
        'accept-language': DEFAULT_ACCEPT_LANGUAGE,
        priority: 'u=0, i',
        'sec-ch-ua': `"Not?A_Brand";v="24", "Chromium";v="${DESKTOP_CHROMIUM_MAJOR}"`,
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
      },
      properties: {
        client_version: discordVersion,
        release_channel: 'stable',
        os_version_is_release: true,
        os_sdk_version: '26100',
        os_build_revision: '4893',
        native_build_number: DESKTOP_NATIVE_BUILD,
        os_arch: 'x64',
        app_arch: 'x64',
        client_app_state: 'focused',
      },
    },
  };
}

 
function normalizeProfileName(value) {
  const key = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (!key) return '';
  return ALIASES[key] || null;
}

 
function resolveProfile(value) {
  const profiles = buildProfiles();
  const requested = normalizeProfileName(value);
  const fallback = normalizeProfileName(config.selfbot.profile) || 'chrome-windows';
  return profiles[requested || fallback] || profiles['chrome-windows'];
}




 
function buildGatewayHeaders(value) {
  const profile = resolveProfile(value);
  const headers = {
    'User-Agent': profile.userAgent,
    'Accept': '*/*',
    'Accept-Language': profile.headers['accept-language'] || DEFAULT_ACCEPT_LANGUAGE,
    'Origin': 'https://discord.com',
    'Sec-Fetch-Dest': 'websocket',
    'Sec-Fetch-Mode': 'websocket',
    'Sec-Fetch-Site': 'cross-site',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
  };
  for (const [key, headerValue] of Object.entries(profile.headers)) {
    if (key === 'accept-language') continue;
    headers[HEADER_NAMES[key] || key] = headerValue;
  }
  return headers;
}






 
function buildIdentityOptions(value, runtime = {}) {
  const profile = resolveProfile(value);
  const clientLaunchId = randomUUID();
  const launchSignature = generateLaunchSignature();
  const heartbeatSessionId = randomUUID();
  const initializationTimestamp = Date.now();
  const buildNumber = Number(runtime.buildNumber) > 0
    ? Number(runtime.buildNumber)
    : config.selfbot.buildNumber;
  const headers = { ...profile.headers };
  if (runtime.cookie) headers.cookie = runtime.cookie;

  return {
    profile: profile.id,
    profileLabel: profile.label,
    ws: {
      capabilities: IDENTIFY_CAPABILITIES,
      properties: {
        os: profile.os,
        browser: profile.browser,
        device: '',
        device_model_name: '',
        system_locale: 'en-US',
        has_client_mods: false,
        browser_user_agent: profile.userAgent,
        browser_version: profile.browserVersion,
        os_version: profile.osVersion,
        referrer: '',
        referring_domain: '',
        referrer_current: '',
        referring_domain_current: '',
        release_channel: 'stable',
        client_build_number: buildNumber,
        client_event_source: null,
        ...profile.properties,
        
        
        client_launch_id: clientLaunchId,
        launch_signature: launchSignature,
        client_heartbeat_session_id: heartbeatSessionId,
        client_app_state: profile.properties.client_app_state || 'unfocused',
      },
    },
    heartbeat: {
      initializationTimestamp,
      sessionId: heartbeatSessionId,
      clientLaunchId,
      launchSignature,
    },
    http: {
      headers,
    },
    gateway: {
      headers: buildGatewayHeaders(profile.id),
    },
  };
}








 
function buildDesktopHeartbeatHeaders(runtime = {}) {
  const profile = buildProfiles()['discord-desktop-windows'];
  const buildNumber = Number(runtime.buildNumber) > 0
    ? Number(runtime.buildNumber)
    : config.selfbot.buildNumber;
  const properties = {
    os: profile.os,
    browser: profile.browser,
    device: '',
    system_locale: 'en-US',
    has_client_mods: false,
    browser_user_agent: profile.userAgent,
    browser_version: profile.browserVersion,
    os_version: profile.osVersion,
    referrer: '',
    referring_domain: '',
    referrer_current: '',
    referring_domain_current: '',
    release_channel: 'stable',
    client_build_number: buildNumber,
    client_event_source: null,
    ...profile.properties,
    client_launch_id: runtime.clientLaunchId || randomUUID(),
    launch_signature: runtime.launchSignature || generateLaunchSignature(),
    client_heartbeat_session_id: runtime.heartbeatSessionId || randomUUID(),
    client_app_state: profile.properties.client_app_state || 'focused',
  };

  return {
    'user-agent': profile.userAgent,
    'x-super-properties': Buffer.from(JSON.stringify(properties)).toString('base64'),
    ...profile.headers,
  };
}

module.exports = {
  PROFILE_IDS,
  IDENTIFY_CAPABILITIES,
  DEFAULT_ACCEPT_LANGUAGE,
  normalizeProfileName,
  resolveProfile,
  buildIdentityOptions,
  buildGatewayHeaders,
  buildDesktopHeartbeatHeaders,
  encodeSuperProperties,
  detectInstalledBrowserVersions,
  resolveVersions,
};
