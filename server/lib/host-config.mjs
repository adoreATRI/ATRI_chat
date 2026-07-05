import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appConfigPath,
  assetsDir,
  configDir,
  dataDir,
  databaseDir,
  secretPath,
} from './paths.mjs';

export const defaultAppConfig = {
  host: '0.0.0.0',
  port: 8620,
  ai: {
    provider: 'openai',
    model: 'gpt-4o-mini',
    temperature: 0.7,
  },
  tts: {
    enabled: false,
    provider: 'bert-vits2',
    baseUrl: 'http://127.0.0.1:5000',
    endpoint: '/voice',
    modelId: 0,
    speaker: 'ATRI',
    language: 'JP',
    sdpRatio: 0.2,
    noise: 0.6,
    noiseW: 0.8,
    length: 1,
  },
  qq: {
    enabled: false,
    webhookPath: '/api/qq/onebot',
    webhookToken: '',
    commandPrefix: '/atri',
    oneBotHttpBaseUrl: '',
    oneBotAccessToken: '',
    respondToPrivate: true,
    respondToGroupMention: true,
    allowedUserIds: [],
    allowedGroupIds: [],
    maxContextMessages: 20,
    autoSave: {
      enabled: true,
      intervalMinutes: 10,
      title: '[ATRI] QQ聊天存档',
    },
    proactive: {
      enabled: false,
      intervalMinutes: 90,
      minIdleMinutes: 45,
      probability: 0.35,
      maxPerDay: 4,
      allowGroups: false,
      quietHours: {
        enabled: true,
        start: '23:30',
        end: '08:00',
      },
    },
    napcat: {
      autoStart: true,
      command: '',
      args: [],
      cwd: '',
      shell: 'auto',
      webuiUrl: 'http://127.0.0.1:6099',
    },
  },
};

export function ensureHostStorage() {
  for (const path of [
    dataDir,
    configDir,
    databaseDir,
    assetsDir,
    join(assetsDir, 'bgm'),
    join(assetsDir, 'backgrounds'),
    join(assetsDir, 'live2d'),
    join(assetsDir, 'mods'),
    join(assetsDir, 'title'),
    join(dataDir, 'backups'),
  ]) {
    mkdirSync(path, { recursive: true });
  }

  if (!existsSync(appConfigPath)) {
    writeFileSync(appConfigPath, `${JSON.stringify(defaultAppConfig, null, 2)}\n`, 'utf8');
  }
}

export function parseEnv(contents) {
  const config = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const split = line.indexOf('=');
    if (split === -1) continue;
    const key = line.slice(0, split).trim();
    let value = line.slice(split + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    config[key] = value;
  }
  return config;
}

export function hostConfig() {
  let appConfig = defaultAppConfig;
  try {
    appConfig = { ...defaultAppConfig, ...JSON.parse(readFileSync(appConfigPath, 'utf8')) };
    appConfig.ai = { ...defaultAppConfig.ai, ...(appConfig.ai || {}) };
    appConfig.tts = { ...defaultAppConfig.tts, ...(appConfig.tts || {}) };
    appConfig.qq = { ...defaultAppConfig.qq, ...(appConfig.qq || {}) };
    appConfig.qq.autoSave = { ...defaultAppConfig.qq.autoSave, ...(appConfig.qq.autoSave || {}) };
    appConfig.qq.proactive = { ...defaultAppConfig.qq.proactive, ...(appConfig.qq.proactive || {}) };
    appConfig.qq.proactive.quietHours = {
      ...defaultAppConfig.qq.proactive.quietHours,
      ...(appConfig.qq.proactive.quietHours || {}),
    };
    appConfig.qq.napcat = { ...defaultAppConfig.qq.napcat, ...(appConfig.qq.napcat || {}) };
  } catch (error) {
    console.warn(`Could not read ${appConfigPath}: ${error.message}`);
  }

  let secrets = {};
  if (existsSync(secretPath)) {
    secrets = parseEnv(readFileSync(secretPath, 'utf8'));
  }
  if (appConfig.qq) {
    if (secrets.QQ_WEBHOOK_TOKEN) appConfig.qq.webhookToken = secrets.QQ_WEBHOOK_TOKEN;
    if (secrets.QQ_ONEBOT_HTTP_BASE_URL) appConfig.qq.oneBotHttpBaseUrl = secrets.QQ_ONEBOT_HTTP_BASE_URL;
    if (secrets.QQ_ONEBOT_ACCESS_TOKEN) appConfig.qq.oneBotAccessToken = secrets.QQ_ONEBOT_ACCESS_TOKEN;
    if (secrets.QQ_ALLOWED_USER_IDS) {
      appConfig.qq.allowedUserIds = secrets.QQ_ALLOWED_USER_IDS.split(/[,\s]+/).filter(Boolean);
    }
    if (secrets.QQ_ALLOWED_GROUP_IDS) {
      appConfig.qq.allowedGroupIds = secrets.QQ_ALLOWED_GROUP_IDS.split(/[,\s]+/).filter(Boolean);
    }
    if (appConfig.qq.napcat) {
      if (secrets.NAPCAT_COMMAND) appConfig.qq.napcat.command = secrets.NAPCAT_COMMAND;
      if (secrets.NAPCAT_CWD) appConfig.qq.napcat.cwd = secrets.NAPCAT_CWD;
      if (secrets.NAPCAT_WEBUI_URL) appConfig.qq.napcat.webuiUrl = secrets.NAPCAT_WEBUI_URL;
      if (secrets.NAPCAT_ARGS) {
        appConfig.qq.napcat.args = secrets.NAPCAT_ARGS.split(/\s+/).filter(Boolean);
      }
    }
  }
  return { appConfig, secrets };
}

export function normalizeAiBaseUrl(baseUrl) {
  let url = String(baseUrl || '').trim().replace(/\/+$/, '');
  url = url.replace(/\/(?:v1\/)?(?:chat\/completions|models)$/i, '');
  url = url.replace(/\/v1$/i, '');
  return url;
}

export function aiCredentials(secrets) {
  return {
    apiKey: secrets.AI_API_KEY || secrets.OPENAI_API_KEY || '',
    baseUrl: secrets.AI_BASE_URL || secrets.OPENAI_BASE_URL || '',
  };
}

export function aiEndpoint(appConfig, baseUrl, resource) {
  const provider = String(appConfig.ai.provider || 'openai').toLowerCase();
  const prefix = provider === 'deepseek' ? '' : '/v1';
  return `${baseUrl}${prefix}/${resource}`;
}

export function publicConfig() {
  const { appConfig, secrets } = hostConfig();
  const credentials = aiCredentials(secrets);
  return {
    ai: {
      configured: Boolean(credentials.baseUrl),
      hasApiKey: Boolean(credentials.apiKey),
      model: appConfig.ai.model,
      provider: appConfig.ai.provider || 'openai',
    },
    tts: {
      configured: Boolean(appConfig.tts.enabled && appConfig.tts.baseUrl && appConfig.tts.speaker),
      provider: appConfig.tts.provider || 'bert-vits2',
      speaker: appConfig.tts.speaker || '',
    },
    qq: {
      enabled: Boolean(appConfig.qq?.enabled),
      webhookPath: appConfig.qq?.webhookPath || defaultAppConfig.qq.webhookPath,
      commandPrefix: appConfig.qq?.commandPrefix || defaultAppConfig.qq.commandPrefix,
      oneBotHttpConfigured: Boolean(appConfig.qq?.oneBotHttpBaseUrl),
      autoSave: {
        enabled: appConfig.qq?.autoSave?.enabled !== false,
        intervalMinutes: Number(appConfig.qq?.autoSave?.intervalMinutes || defaultAppConfig.qq.autoSave.intervalMinutes),
      },
      proactive: {
        enabled: appConfig.qq?.proactive?.enabled === true,
        intervalMinutes: Number(appConfig.qq?.proactive?.intervalMinutes || defaultAppConfig.qq.proactive.intervalMinutes),
        minIdleMinutes: Number(appConfig.qq?.proactive?.minIdleMinutes || defaultAppConfig.qq.proactive.minIdleMinutes),
        allowGroups: appConfig.qq?.proactive?.allowGroups === true,
      },
      napcatAutoStart: Boolean(appConfig.qq?.enabled && appConfig.qq?.napcat?.autoStart),
      napcatCommandConfigured: Boolean(appConfig.qq?.napcat?.command),
      napcatWebuiUrl: appConfig.qq?.napcat?.webuiUrl || '',
    },
    dataDir: 'Data',
  };
}
