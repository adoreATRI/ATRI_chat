import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { extname, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

import {
  aiCredentials,
  aiEndpoint,
  defaultAppConfig,
  ensureHostStorage,
  hostConfig,
  normalizeAiBaseUrl,
  publicConfig,
} from './lib/host-config.mjs';
import { contentTypeFor, json, readBody, readJson, text } from './lib/http.mjs';
import { assetsDir, dataDir, databasePath, distDir, projectDir } from './lib/paths.mjs';
import { handleQqOneBot, qqPublicStatus, startQqAutomation } from './lib/qq-bot.mjs';

let aiRequestSequence = 0;
let ttsRequestSequence = 0;

const assetKinds = new Set(['bgm', 'backgrounds', 'title']);
ensureHostStorage();

const db = new DatabaseSync(databasePath);
db.exec(`
  CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assets (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    stored_file TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  );

  CREATE TABLE IF NOT EXISTS live2d_models (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    manifest TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

const selectState = db.prepare('SELECT value FROM state WHERE key = ?');
const putState = db.prepare(`
  INSERT INTO state (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);
const selectAssets = db.prepare('SELECT kind, id, name, content_type, stored_file FROM assets WHERE kind = ? ORDER BY updated_at DESC');
const selectAsset = db.prepare('SELECT kind, id, name, content_type, stored_file FROM assets WHERE kind = ? AND id = ?');
const putAsset = db.prepare(`
  INSERT INTO assets (kind, id, name, content_type, stored_file, updated_at) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(kind, id) DO UPDATE SET
    name = excluded.name,
    content_type = excluded.content_type,
    stored_file = excluded.stored_file,
    updated_at = excluded.updated_at
`);
const removeAsset = db.prepare('DELETE FROM assets WHERE kind = ? AND id = ?');
const selectModels = db.prepare('SELECT id, name, manifest FROM live2d_models ORDER BY updated_at DESC');
const selectModel = db.prepare('SELECT id, name, manifest FROM live2d_models WHERE id = ?');
const putModel = db.prepare(`
  INSERT INTO live2d_models (id, name, manifest, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, manifest = excluded.manifest, updated_at = excluded.updated_at
`);
const removeModel = db.prepare('DELETE FROM live2d_models WHERE id = ?');

function readStateValue(key, fallback = null) {
  const row = selectState.get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch (error) {
    console.warn(`Invalid state JSON for ${key}: ${error.message}`);
    return fallback;
  }
}

function writeStateValue(key, value) {
  putState.run(key, JSON.stringify(value), now());
}

function bootstrapRepositoryAssets() {
  const bootstrapPath = join(dataDir, 'bootstrap', 'assets.json');
  if (!existsSync(bootstrapPath)) return;

  let bootstrap;
  try {
    bootstrap = JSON.parse(readFileSync(bootstrapPath, 'utf8'));
  } catch (error) {
    console.warn(`Could not read ${bootstrapPath}: ${error.message}`);
    return;
  }

  for (const asset of bootstrap.assets || []) {
    if (!assetKinds.has(asset.kind) || !asset.id || !asset.stored_file) continue;
    if (selectAsset.get(asset.kind, asset.id)) continue;
    if (!existsSync(join(dataDir, asset.stored_file))) continue;
    putAsset.run(
      asset.kind,
      asset.id,
      asset.name || asset.id,
      asset.content_type || 'application/octet-stream',
      asset.stored_file,
      now(),
    );
  }

  for (const model of bootstrap.models || []) {
    if (!model.id || !Array.isArray(model.files) || selectModel.get(model.id)) continue;
    if (!existsSync(modelDirectory(model.id))) continue;
    putModel.run(model.id, model.name || model.id, JSON.stringify({ files: model.files }), now());
  }

  for (const [key, value] of Object.entries(bootstrap.state || {})) {
    if (selectState.get(key)) continue;
    putState.run(key, JSON.stringify(value), now());
  }
}

bootstrapRepositoryAssets();

function now() {
  return new Date().toISOString();
}

function logPreview(value, maxLength = 90) {
  const textValue = String(value || '').replace(/\s+/g, ' ').trim();
  return textValue.length > maxLength ? `${textValue.slice(0, maxLength)}...` : textValue;
}

function aiMessageFromResponse(buffer) {
  try {
    const data = JSON.parse(buffer.toString('utf8'));
    return data.choices?.[0]?.message?.content || data.message || data.error?.message || '';
  } catch (error) {
    return '';
  }
}

function safeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160) || 'item';
}

function safeBackupSegment(value) {
  let segment = String(value ?? '')
    .trim()
    .replace(/[<>:"|?*\x00-\x1F]/g, '_')
    .replace(/[\\/]/g, '_')
    .replace(/[. ]+$/g, '_')
    .slice(0, 160);
  if (!segment || segment === '.' || segment === '..') return '';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(segment)) segment = `_${segment}`;
  return segment;
}

function safeBackupSubdir(value) {
  const segments = String(value ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map(segment => segment.trim())
    .filter(segment => segment && segment !== '.' && segment !== '..')
    .map(segment => safeBackupSegment(segment))
    .filter(Boolean);
  return segments.join(sep);
}

function removeStoredFile(path) {
  if (path && existsSync(path)) rmSync(path, { force: true });
}

function sanitizeState(key, value) {
  if (!key.includes('settings') || !value || typeof value !== 'object') return value;
  const clean = structuredClone(value);
  delete clean.openaiApiKey;
  delete clean.plotApiKey;
  delete clean.openaiBaseUrl;
  delete clean.plotBaseUrl;
  delete clean.ttsUrlTemplate;
  delete clean.ttsMobileMode;
  delete clean.ttsRefAudio;
  delete clean.ttsRefText;
  delete clean.ttsRefLang;
  if (Array.isArray(clean.apiProfiles)) {
    clean.apiProfiles = clean.apiProfiles.map(({ apiKey, baseUrl, ...profile }) => profile);
  }
  return clean;
}

function assetJson(row) {
  const url = `/api/assets/${encodeURIComponent(row.kind)}/${encodeURIComponent(row.id)}/content`;
  if (row.kind === 'bgm') return { id: row.id, name: row.name, url };
  return { id: row.id, name: row.name, dataUrl: url, url };
}

async function handleState(req, res, key) {
  if (req.method === 'GET') {
    const row = selectState.get(key);
    return json(res, 200, { value: row ? sanitizeState(key, JSON.parse(row.value)) : null });
  }
  if (req.method === 'PUT') {
    const value = sanitizeState(key, await readJson(req));
    putState.run(key, JSON.stringify(value), now());
    return json(res, 200, { value });
  }
  return text(res, 405, 'Method not allowed.');
}

async function handleAsset(req, res, kind, id, action, url) {
  if (!assetKinds.has(kind)) return text(res, 404, 'Unknown asset kind.');
  if (!id && req.method === 'GET') {
    return json(res, 200, selectAssets.all(kind).map(assetJson));
  }
  if (!id) return text(res, 400, 'Asset id is required.');

  if (action === 'content' && req.method === 'GET') {
    const row = selectAsset.get(kind, id);
    if (!row) return text(res, 404, 'Asset not found.');
    const filePath = join(dataDir, row.stored_file);
    if (!existsSync(filePath)) return text(res, 404, 'Asset file not found.');
    res.writeHead(200, {
      'Cache-Control': 'private, max-age=3600',
      'Content-Type': row.content_type || 'application/octet-stream',
    });
    return createReadStream(filePath).pipe(res);
  }

  if (!action && req.method === 'PUT') {
    const body = await readBody(req);
    const name = url.searchParams.get('name') || id;
    const extension = extname(name).slice(0, 12);
    const storedRelative = join('assets', kind, `${safeSegment(id)}${extension}`);
    const storedPath = join(dataDir, storedRelative);
    const old = selectAsset.get(kind, id);
    if (old && old.stored_file !== storedRelative) {
      removeStoredFile(join(dataDir, old.stored_file));
    }
    writeFileSync(storedPath, body);
    putAsset.run(
      kind,
      id,
      name,
      req.headers['content-type'] || 'application/octet-stream',
      storedRelative,
      now(),
    );
    return json(res, 200, assetJson(selectAsset.get(kind, id)));
  }

  if (!action && req.method === 'DELETE') {
    const row = selectAsset.get(kind, id);
    if (row) removeStoredFile(join(dataDir, row.stored_file));
    removeAsset.run(kind, id);
    res.writeHead(204);
    return res.end();
  }
  return text(res, 405, 'Method not allowed.');
}

function modelDirectory(id) {
  return join(assetsDir, 'live2d', safeSegment(id));
}

function modelFilesFromManifest(manifestText) {
  try {
    const manifest = JSON.parse(manifestText);
    if (Array.isArray(manifest)) return manifest;
    return Array.isArray(manifest?.files) ? manifest.files : [];
  } catch (error) {
    console.warn('Invalid Live2D model manifest:', error.message);
    return [];
  }
}

async function handleModels(req, res, id, fileIndex) {
  if (!id && req.method === 'GET') {
    const models = selectModels.all().map((row) => ({ id: row.id, name: row.name }));
    return json(res, 200, models);
  }
  if (!id) return text(res, 400, 'Model id is required.');

  if (fileIndex !== undefined && req.method === 'PUT') {
    const row = selectModel.get(id);
    if (!row) return text(res, 404, 'Create model metadata before uploading files.');
    const files = modelFilesFromManifest(row.manifest);
    if (!files[Number(fileIndex)]) return text(res, 404, 'Unknown model file.');
    mkdirSync(modelDirectory(id), { recursive: true });
    writeFileSync(join(modelDirectory(id), `${Number(fileIndex)}.bin`), await readBody(req));
    return json(res, 200, { ok: true });
  }

  if (fileIndex !== undefined && req.method === 'GET') {
    const row = selectModel.get(id);
    if (!row) return text(res, 404, 'Model not found.');
    const entry = modelFilesFromManifest(row.manifest)[Number(fileIndex)];
    const filePath = join(modelDirectory(id), `${Number(fileIndex)}.bin`);
    if (!entry || !existsSync(filePath)) return text(res, 404, 'Model file not found.');
    res.writeHead(200, {
      'Cache-Control': 'private, max-age=3600',
      'Content-Type': entry.type || 'application/octet-stream',
    });
    return createReadStream(filePath).pipe(res);
  }

  if (req.method === 'PUT') {
    const body = await readJson(req);
    if (!body.name || !Array.isArray(body.files)) return text(res, 400, 'Invalid model manifest.');
    const files = body.files.map((file, index) => ({
      path: String(file.path || `file-${index}`),
      type: String(file.type || 'application/octet-stream'),
    }));
    mkdirSync(modelDirectory(id), { recursive: true });
    putModel.run(id, String(body.name), JSON.stringify({ files }), now());
    return json(res, 200, { id, name: String(body.name), files });
  }

  if (req.method === 'GET') {
    const row = selectModel.get(id);
    if (!row) return text(res, 404, 'Model not found.');
    const files = modelFilesFromManifest(row.manifest);
    return json(res, 200, {
      id: row.id,
      name: row.name,
      files: files.map((file, index) => ({
        ...file,
        url: `/api/models/${encodeURIComponent(id)}/files/${index}`,
      })),
    });
  }

  if (req.method === 'DELETE') {
    removeModel.run(id);
    rmSync(modelDirectory(id), { force: true, recursive: true });
    res.writeHead(204);
    return res.end();
  }

  return text(res, 405, 'Method not allowed.');
}

async function handleAiCompletion(req, res) {
  const requestBody = await readJson(req);
  const { appConfig, secrets } = hostConfig();
  const credentials = aiCredentials(secrets);
  const baseUrl = normalizeAiBaseUrl(credentials.baseUrl);
  if (!baseUrl) {
    return json(res, 503, { error: { message: '请先在电脑的 Data/config/secret.env 配置 AI_BASE_URL。' } });
  }
  const requestId = ++aiRequestSequence;
  const requestPurpose = requestBody.purpose === 'tts-translation' ? '日语语音转换' : '对话';
  const forwardBody = { ...requestBody };
  delete forwardBody.purpose;
  const body = {
    ...forwardBody,
    model: appConfig.ai.model || requestBody.model,
  };
  if (body.temperature === undefined) body.temperature = appConfig.ai.temperature;
  if (String(appConfig.ai.provider || '').toLowerCase() === 'deepseek') {
    const thinkingEnabled = appConfig.ai.thinking === true;
    body.thinking = { type: thinkingEnabled ? 'enabled' : 'disabled' };
    if (thinkingEnabled) delete body.temperature;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (credentials.apiKey) headers.Authorization = `Bearer ${credentials.apiKey}`;
  const sourceText = body.messages?.[body.messages.length - 1]?.content;
  const sourceSummary = requestPurpose === '日语语音转换' ? ` text="${logPreview(sourceText)}"` : '';
  console.log(`[AI #${requestId} ${requestPurpose}] request model=${body.model} stream=${body.stream === true}${sourceSummary}`);

  let upstream;
  try {
    upstream = await fetch(aiEndpoint(appConfig, baseUrl, 'chat/completions'), {
      body: JSON.stringify(body),
      headers,
      method: 'POST',
    });
  } catch (error) {
    console.error(`[AI #${requestId} ${requestPurpose}] connection failed: ${error.message}`);
    return json(res, 502, { error: { message: `无法连接 AI 服务：${error.message}` } });
  }

  const responseHeaders = {
    'Cache-Control': 'no-store',
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
  };
  if (body.stream !== true) {
    const responseBody = Buffer.from(await upstream.arrayBuffer());
    const resultText = logPreview(aiMessageFromResponse(responseBody));
    console.log(`[AI #${requestId} ${requestPurpose}] response status=${upstream.status}${resultText ? ` text="${resultText}"` : ''}`);
    res.writeHead(upstream.status, responseHeaders);
    return res.end(responseBody);
  }

  console.log(`[AI #${requestId} ${requestPurpose}] response status=${upstream.status} stream started`);
  res.writeHead(upstream.status, responseHeaders);
  if (!upstream.body) return res.end();
  const responseStream = Readable.fromWeb(upstream.body);
  responseStream.on('end', () => console.log(`[AI #${requestId} ${requestPurpose}] stream completed`));
  responseStream.on('error', (error) => console.error(`[AI #${requestId} ${requestPurpose}] stream failed: ${error.message}`));
  return responseStream.pipe(res);
}

async function completeAiText(messages, options = {}) {
  const { appConfig, secrets } = hostConfig();
  const credentials = aiCredentials(secrets);
  const baseUrl = normalizeAiBaseUrl(credentials.baseUrl);
  if (!baseUrl) throw new Error('请先在电脑的 Data/config/secret.env 配置 AI_BASE_URL。');

  const requestId = ++aiRequestSequence;
  const body = {
    messages,
    stream: false,
    temperature: options.temperature ?? appConfig.ai.temperature,
    model: appConfig.ai.model,
  };
  if (String(appConfig.ai.provider || '').toLowerCase() === 'deepseek') {
    const thinkingEnabled = appConfig.ai.thinking === true;
    body.thinking = { type: thinkingEnabled ? 'enabled' : 'disabled' };
    if (thinkingEnabled) delete body.temperature;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (credentials.apiKey) headers.Authorization = `Bearer ${credentials.apiKey}`;
  console.log(`[AI #${requestId} QQ] request model=${body.model}`);

  let upstream;
  try {
    upstream = await fetch(aiEndpoint(appConfig, baseUrl, 'chat/completions'), {
      body: JSON.stringify(body),
      headers,
      method: 'POST',
    });
  } catch (error) {
    console.error(`[AI #${requestId} QQ] connection failed: ${error.message}`);
    throw new Error(`无法连接 AI 服务：${error.message}`);
  }

  const responseBody = Buffer.from(await upstream.arrayBuffer());
  const resultText = aiMessageFromResponse(responseBody);
  console.log(`[AI #${requestId} QQ] response status=${upstream.status}${resultText ? ` text="${logPreview(resultText)}"` : ''}`);
  if (!upstream.ok) {
    throw new Error(resultText || `AI 服务返回 HTTP ${upstream.status}`);
  }
  return resultText;
}

async function handleAiModels(req, res) {
  const { appConfig, secrets } = hostConfig();
  const credentials = aiCredentials(secrets);
  const baseUrl = normalizeAiBaseUrl(credentials.baseUrl);
  if (!baseUrl) return json(res, 503, { error: { message: 'AI endpoint is not configured on the host.' } });
  const headers = {};
  if (credentials.apiKey) headers.Authorization = `Bearer ${credentials.apiKey}`;
  const upstream = await fetch(aiEndpoint(appConfig, baseUrl, 'models'), { headers });
  res.writeHead(upstream.status, {
    'Cache-Control': 'no-store',
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
  });
  return res.end(Buffer.from(await upstream.arrayBuffer()));
}

function ttsLanguage(value, fallback = 'JP') {
  const language = String(value || fallback).toUpperCase();
  return { ZH: 'ZH', JA: 'JP', JP: 'JP', EN: 'EN' }[language] || 'JP';
}

function ttsNumber(value, fallback, min, max) {
  if (value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

async function handleTts(req, res, url) {
  const { appConfig } = hostConfig();
  const config = appConfig.tts;
  if (!config.enabled || String(config.provider).toLowerCase() !== 'bert-vits2') {
    return json(res, 503, { error: { message: '请先在电脑的 Data/config/app.json 开启 Bert-VITS2 TTS。' } });
  }

  const textValue = String(url.searchParams.get('text') || '').trim();
  if (!textValue) return json(res, 400, { error: { message: 'TTS 文本不能为空。' } });
  const requestId = ++ttsRequestSequence;
  console.log(`[TTS #${requestId}] request text="${logPreview(textValue)}"`);

  let upstreamUrl;
  try {
    const baseUrl = String(config.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Bert-VITS2 服务地址未配置。');
    upstreamUrl = new URL(String(config.endpoint || '/voice'), `${baseUrl}/`);
  } catch (error) {
    return json(res, 503, { error: { message: error.message } });
  }

  upstreamUrl.searchParams.set('text', textValue);
  upstreamUrl.searchParams.set('model_id', String(Number(config.modelId) || 0));
  upstreamUrl.searchParams.set('speaker_name', String(config.speaker || 'ATRI'));
  upstreamUrl.searchParams.set('language', ttsLanguage(config.language, 'JP'));
  upstreamUrl.searchParams.set('sdp_ratio', String(ttsNumber(url.searchParams.get('sdp_ratio'), config.sdpRatio, 0, 1)));
  upstreamUrl.searchParams.set('noise', String(ttsNumber(url.searchParams.get('noise'), config.noise, 0, 2)));
  upstreamUrl.searchParams.set('noisew', String(ttsNumber(url.searchParams.get('noisew'), config.noiseW, 0, 2)));
  upstreamUrl.searchParams.set('length', String(ttsNumber(url.searchParams.get('length'), config.length, 0.1, 4)));

  let upstream;
  try {
    upstream = await fetch(upstreamUrl);
  } catch (error) {
    console.error(`[TTS #${requestId}] connection failed: ${error.message}`);
    return json(res, 502, { error: { message: `无法连接电脑端 Bert-VITS2 服务：${error.message}` } });
  }
  console.log(`[TTS #${requestId}] response status=${upstream.status}`);

  res.writeHead(upstream.status, {
    'Cache-Control': 'no-store',
    'Content-Type': upstream.headers.get('content-type') || 'audio/wav',
  });
  if (!upstream.body) return res.end();
  return Readable.fromWeb(upstream.body).pipe(res);
}

async function handleClientDiagnostic(req, res) {
  const payload = await readJson(req);
  const scope = logPreview(payload.scope || 'Browser', 30);
  const message = logPreview(payload.message || '', 120);
  console.log(`[Browser ${scope}] ${message}`);
  return json(res, 200, { ok: true });
}

async function handleMemoryExport(req, res) {
  if (req.method !== 'POST') return text(res, 405, 'Method not allowed.');
  const payload = await readJson(req);
  const directory = safeBackupSubdir(payload.directory ?? '');
  const targetDir = join(dataDir, 'backups', directory);
  mkdirSync(targetDir, { recursive: true });

  const title = safeSegment(payload.sessionTitle || 'memory');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = join(targetDir, `${timestamp}_${title}.json`);
  const content = {
    version: 1,
    exportedAt: new Date().toISOString(),
    sessionTitle: payload.sessionTitle || '新剧情',
    memorySummary: payload.memorySummary || '',
    memoryBook: payload.memoryBook || null,
  };
  writeFileSync(filePath, `${JSON.stringify(content, null, 2)}\n`, 'utf8');

  return json(res, 200, {
    ok: true,
    path: relative(projectDir, filePath) || filePath,
    directory: relative(projectDir, targetDir) || targetDir,
  });
}

function listBackupDirectories(root, prefix = '', depth = 0) {
  if (!existsSync(root) || depth > 3) return [];
  const directories = [];

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = safeBackupSegment(entry.name);
    if (!name) continue;
    const relativeName = prefix ? `${prefix}/${name}` : name;
    directories.push(relativeName);
    directories.push(...listBackupDirectories(join(root, entry.name), relativeName, depth + 1));
  }

  return directories;
}

async function handleMemoryDirectories(req, res) {
  if (req.method !== 'GET') return text(res, 405, 'Method not allowed.');
  const backupsDir = join(dataDir, 'backups');
  mkdirSync(backupsDir, { recursive: true });
  const directories = ['', ...listBackupDirectories(backupsDir).sort((a, b) => a.localeCompare(b, 'zh-CN'))];
  return json(res, 200, {
    root: relative(projectDir, backupsDir) || backupsDir,
    directories,
  });
}

function handleShutdown(req, res) {
  if (req.method !== 'POST') return text(res, 405, 'Method not allowed.');
  json(res, 202, { ok: true, message: 'ATRI Chat host is shutting down.' });
  setTimeout(() => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800).unref?.();
  }, 250).unref?.();
}

function serveStatic(res, pathname) {
  if (!existsSync(distDir)) {
    return text(res, 503, 'Front-end files are not built. Run npm run build first.');
  }
  let requestedPath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  let target = resolve(distDir, requestedPath);
  if (target !== distDir && !target.startsWith(`${distDir}${sep}`)) return text(res, 403, 'Forbidden.');
  if (!existsSync(target) || statSync(target).isDirectory()) target = join(distDir, 'index.html');
  res.writeHead(200, { 'Content-Type': contentTypeFor(target) });
  return createReadStream(target).pipe(res);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (url.pathname === '/api/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, config: publicConfig() });
    }
    if (url.pathname === '/api/qq/status' && req.method === 'GET') {
      const { appConfig } = hostConfig();
      return json(res, 200, qqPublicStatus(appConfig.qq));
    }
    {
      const { appConfig } = hostConfig();
      const qqWebhookPath = appConfig.qq?.webhookPath || defaultAppConfig.qq.webhookPath;
      if (url.pathname === qqWebhookPath) {
        return await handleQqOneBot(req, res, {
          qqConfig: appConfig.qq,
          readState: readStateValue,
          writeState: writeStateValue,
          completeChat: completeAiText,
        });
      }
    }
    if (parts[0] === 'api' && parts[1] === 'config' && req.method === 'GET') {
      return json(res, 200, publicConfig());
    }
    if (parts[0] === 'api' && parts[1] === 'state' && parts[2]) {
      return await handleState(req, res, parts.slice(2).join('/'));
    }
    if (parts[0] === 'api' && parts[1] === 'assets') {
      return await handleAsset(req, res, parts[2], parts[3], parts[4], url);
    }
    if (parts[0] === 'api' && parts[1] === 'models') {
      const fileIndex = parts[3] === 'files' && parts[4] !== undefined ? parts[4] : undefined;
      return await handleModels(req, res, parts[2], fileIndex);
    }
    if (url.pathname === '/api/ai/chat/completions' && req.method === 'POST') {
      return await handleAiCompletion(req, res);
    }
    if (url.pathname === '/api/ai/models' && req.method === 'GET') {
      return await handleAiModels(req, res);
    }
    if (url.pathname === '/api/tts' && req.method === 'GET') {
      return await handleTts(req, res, url);
    }
    if (url.pathname === '/api/diagnostics' && req.method === 'POST') {
      return await handleClientDiagnostic(req, res);
    }
    if (url.pathname === '/api/memory/export') {
      return await handleMemoryExport(req, res);
    }
    if (url.pathname === '/api/memory/directories') {
      return await handleMemoryDirectories(req, res);
    }
    if (url.pathname === '/api/shutdown') {
      return handleShutdown(req, res);
    }
    if (parts[0] === 'api') return text(res, 404, 'API endpoint not found.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 405, 'Method not allowed.');
    return serveStatic(res, url.pathname);
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: { message: error.message } });
  }
});

const { appConfig } = hostConfig();
const host = process.env.HOST || appConfig.host || defaultAppConfig.host;
const port = Number(process.env.PORT || appConfig.port || defaultAppConfig.port);
server.listen(port, host, () => {
  console.log(`ATRI Chat host is listening at http://${host}:${port}`);
  console.log(`Data directory: ${relative(projectDir, dataDir) || dataDir}`);
});

const stopQqAutomation = startQqAutomation({
  getQqConfig: () => hostConfig().appConfig.qq,
  readState: readStateValue,
  writeState: writeStateValue,
  completeChat: completeAiText,
});
server.on('close', stopQqAutomation);
