#!/usr/bin/env node

import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  PROJECT_DIR,
  RUNTIME_DIR,
  TTS_DATA_DIR,
  findPython310,
  hasVoiceModel,
  venvPythonPath,
} from './lib/project-paths.mjs';
import { extractZip } from './lib/zip-store.mjs';
import { configureBertVits2 } from './configure-bert-vits2.mjs';

const DOWNLOAD_DIR = join(PROJECT_DIR, 'services', '.downloads');
const ARCHIVE = join(DOWNLOAD_DIR, 'Bert-VITS2-fix-4.zip');
const SOURCE_URL = 'https://github.com/fishaudio/Bert-VITS2/releases/download/v2.3/Bert-VITS2-fix-4.zip';
const CACHE_DIR = join(TTS_DATA_DIR, 'cache');

function parseDevice(args) {
  let device = 'auto';
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--device') {
      device = args[index + 1] ?? '';
      index += 1;
    } else {
      throw new Error(`未知选项：${args[index]}`);
    }
  }
  if (!['auto', 'cuda', 'cpu'].includes(device)) {
    throw new Error('设备参数必须是 auto、cuda 或 cpu。');
  }
  return device;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? PROJECT_DIR,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.quiet ? 'pipe' : 'inherit',
  });
  if (result.error) {
    throw new Error(`无法执行 ${command}：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} 执行失败。`);
  }
}

function runQuiet(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? PROJECT_DIR,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

async function downloadSource() {
  mkdirSync(DOWNLOAD_DIR, { recursive: true });
  if (existsSync(ARCHIVE)) {
    return;
  }
  console.log('正在下载官方 Bert-VITS2 v2.3 源码...');
  const response = await fetch(SOURCE_URL);
  if (!response.ok || !response.body) {
    throw new Error(`下载 Bert-VITS2 失败：HTTP ${response.status}`);
  }
  const partial = `${ARCHIVE}.tmp`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    renameSync(partial, ARCHIVE);
  } finally {
    rmSync(partial, { force: true });
  }
}

function findRuntimeRoot(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = findRuntimeRoot(path);
      if (nested) {
        return nested;
      }
    } else if (entry.name === 'server_fastapi.py') {
      return directory;
    }
  }
  return null;
}

async function installRuntimeSource() {
  if (existsSync(join(RUNTIME_DIR, 'server_fastapi.py'))) {
    return;
  }
  await downloadSource();
  const extractionDir = mkdtempSync(join(tmpdir(), 'atri-bert-source-'));
  try {
    await extractZip({ archivePath: ARCHIVE, destination: extractionDir });
    const sourceDir = findRuntimeRoot(extractionDir);
    if (!sourceDir) {
      throw new Error('下载的 Bert-VITS2 ZIP 中未找到 server_fastapi.py。');
    }
    mkdirSync(RUNTIME_DIR, { recursive: true });
    cpSync(sourceDir, RUNTIME_DIR, { recursive: true, force: true });
    console.log('Bert-VITS2 源码已安装至 services/Bert-VITS2。');
  } finally {
    rmSync(extractionDir, { recursive: true, force: true });
  }
}

function dependencyEnv() {
  const env = {
    ...process.env,
    PIP_CACHE_DIR: join(CACHE_DIR, 'pip'),
    HF_HOME: join(CACHE_DIR, 'huggingface'),
    HF_HUB_DISABLE_XET: '1',
    XDG_CACHE_HOME: CACHE_DIR,
    MPLCONFIGDIR: join(CACHE_DIR, 'matplotlib'),
  };
  for (const directory of [env.PIP_CACHE_DIR, env.HF_HOME, env.MPLCONFIGDIR]) {
    mkdirSync(directory, { recursive: true });
  }
  return env;
}

function pythonVersion(python) {
  const result = runQuiet(python, [
    '-c',
    'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}")',
  ]);
  return result.status === 0 ? result.stdout.trim() : '';
}

function pythonHasPip(python) {
  return runQuiet(python, ['-m', 'pip', '--version']).status === 0;
}

function hasRuntimeDependencies(python) {
  const result = runQuiet(python, [
    '-c',
    'import librosa, torch, transformers, fastapi, uvicorn',
  ]);
  return result.status === 0;
}

function ensurePip(python) {
  if (pythonHasPip(python)) {
    return;
  }
  run(python, ['-m', 'ensurepip', '--upgrade']);
}

function ensureVenv(launcher) {
  const python = venvPythonPath();
  const venvDir = join(RUNTIME_DIR, '.venv');
  if (existsSync(python)) {
    const version = pythonVersion(python);
    const isPython310 = /^3\.10\./.test(version);
    if (isPython310 && pythonHasPip(python)) {
      return;
    }

    console.warn(`检测到不可用的 Bert-VITS2 Python 环境：Python ${version || 'unknown'}。将重建 .venv。`);
    rmSync(venvDir, { recursive: true, force: true });
  }

  console.log('正在创建 Bert-VITS2 独立 Python 3.10 环境...');
  const venvResult = spawnSync(launcher.command, [...launcher.args, '-m', 'venv', venvDir], {
    cwd: PROJECT_DIR,
    env: process.env,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (venvResult.error) {
    throw new Error(`无法执行 ${launcher.command}：${venvResult.error.message}`);
  }
  if (venvResult.status !== 0) {
    console.warn('系统 venv 不可用，尝试使用 virtualenv 创建 Python 3.10 环境...');
    rmSync(venvDir, { recursive: true, force: true });
    run(launcher.command, [...launcher.args, '-m', 'virtualenv', venvDir]);
  }
  ensurePip(python);
}

function dependencyMarkers(device) {
  return [
    join(RUNTIME_DIR, `.atri-dependencies-${device}-installed`),
    join(RUNTIME_DIR, '.atri-dependencies-installed'),
  ];
}

function installDependencies(device) {
  const python = venvPythonPath();
  const [marker, legacyMarker] = dependencyMarkers(device);
  if ((existsSync(marker) || existsSync(legacyMarker)) && hasRuntimeDependencies(python)) {
    console.log('检测到现有 Bert-VITS2 Python 依赖，将直接复用。');
    return;
  }
  rmSync(marker, { force: true });
  rmSync(legacyMarker, { force: true });

  ensurePip(python);
  const env = dependencyEnv();
  const torchIndex = process.env.TORCH_INDEX_URL
    ?? (device === 'cpu'
      ? 'https://download.pytorch.org/whl/cpu'
      : 'https://download.pytorch.org/whl/cu128');
  console.log(`正在安装用于 ${device} 推理的 Python 依赖...`);
  run(python, ['-m', 'pip', 'install', '--upgrade', 'pip', 'setuptools', 'wheel'], { env });
  run(python, ['-m', 'pip', 'install', 'torch', '--index-url', torchIndex], { env });
  run(python, ['-m', 'pip', 'install', '-r', join(RUNTIME_DIR, 'requirements.txt')], { env });
  run(python, ['-m', 'pip', 'install', 'transformers==4.41.2'], { env });
  if (!hasRuntimeDependencies(python)) {
    throw new Error('Bert-VITS2 Python 依赖安装后仍无法导入核心模块，请检查 pip 输出。');
  }
  writeFileSync(marker, '', 'utf8');
}

export async function setupBertVits2({ device = 'auto' } = {}) {
  if (!hasVoiceModel()) {
    throw new Error('Data/tts/bert-vits2/ATRI 中缺少音色模型，请先导入包含音色的完整 Data 部署包。');
  }
  await installRuntimeSource();
  const selectedDevice = configureBertVits2({ device });
  const launcher = findPython310();
  if (!launcher) {
    throw new Error('需要 Python 3.10。Windows 请安装 Python 3.10；Linux 请安装 python3.10 与 python3.10-venv。');
  }
  ensureVenv(launcher);
  installDependencies(selectedDevice);
  console.log(`Bert-VITS2 已准备完成。设备：${selectedDevice}`);
  console.log('日语 BERT 底模会在首次启动时自动下载。');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setupBertVits2({ device: parseDevice(process.argv.slice(2)) }).catch((error) => {
    console.error(`错误：${error.message}`);
    process.exitCode = 1;
  });
}
