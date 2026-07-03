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
  } catch (error) {
    console.warn(`Could not read ${appConfigPath}: ${error.message}`);
  }

  let secrets = {};
  if (existsSync(secretPath)) {
    secrets = parseEnv(readFileSync(secretPath, 'utf8'));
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
    dataDir: 'Data',
  };
}
