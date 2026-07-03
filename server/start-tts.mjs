#!/usr/bin/env node

import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { RUNTIME_DIR, TTS_DATA_DIR, venvPythonPath } from '../tools/lib/project-paths.mjs';

const python = venvPythonPath();
const config = join(TTS_DATA_DIR, 'config.yml');
const cache = join(TTS_DATA_DIR, 'cache');

if (!existsSync(python)) {
  console.error(`Bert-VITS2 环境尚未安装：${python}`);
  console.error('请先运行：npm run setup:tts -- --device cuda');
  process.exit(1);
}
if (!existsSync(config)) {
  console.error(`缺少 Bert-VITS2 配置：${config}`);
  process.exit(1);
}

const dependencyCheck = spawnSync(python, [
  '-c',
  'import librosa, torch, transformers, fastapi, uvicorn',
], { encoding: 'utf8' });
if (dependencyCheck.status !== 0) {
  console.error('Bert-VITS2 Python 依赖不完整，请重新运行：npm run setup:tts -- --device cuda');
  console.error('如果没有 NVIDIA 显卡，请使用：npm run setup:tts -- --device cpu');
  process.exit(1);
}

const env = {
  ...process.env,
  HF_HOME: join(cache, 'huggingface'),
  HF_HUB_DISABLE_XET: '1',
  XDG_CACHE_HOME: cache,
  MPLCONFIGDIR: join(cache, 'matplotlib'),
  NLTK_DATA: join(cache, 'nltk'),
};
delete env.PYTHONPATH;
mkdirSync(env.HF_HOME, { recursive: true });
mkdirSync(env.MPLCONFIGDIR, { recursive: true });
mkdirSync(env.NLTK_DATA, { recursive: true });

const child = spawn(python, ['server_fastapi.py', '-y', config], {
  cwd: RUNTIME_DIR,
  env,
  stdio: 'inherit',
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (error) => {
  console.error(`无法启动 Bert-VITS2：${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
