#!/usr/bin/env node

import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, PROJECT_DIR, hasVoiceModel, npmCommand } from './lib/project-paths.mjs';
import { importData } from './data-package.mjs';
import { setupBertVits2 } from './setup-bert-vits2.mjs';

function parseOptions(args) {
  const options = { data: null, device: 'auto', withoutTts: false };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--data') {
      options.data = args[index + 1];
      index += 1;
    } else if (args[index] === '--device') {
      options.device = args[index + 1] ?? '';
      index += 1;
    } else if (args[index] === '--without-tts') {
      options.withoutTts = true;
    } else {
      throw new Error(`未知选项：${args[index]}`);
    }
  }
  return options;
}

function runNpm(args) {
  const result = spawnSync(npmCommand(), args, { cwd: PROJECT_DIR, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} 执行失败。`);
  }
}

export async function deploy(options) {
  if (options.data) {
    await importData(options.data);
  }
  const configDir = join(DATA_DIR, 'config');
  const appConfig = join(configDir, 'app.json');
  const secret = join(configDir, 'secret.env');
  if (!existsSync(appConfig)) {
    copyFileSync(join(configDir, 'app.json.example'), appConfig);
  }
  if (!existsSync(secret)) {
    copyFileSync(join(configDir, 'secret.env.example'), secret);
    console.log('已创建 Data/config/secret.env，请在启动聊天前填写 API Key。');
  }
  console.log('正在安装网页依赖...');
  runNpm(['install', '--legacy-peer-deps']);
  if (options.withoutTts) {
    console.log('已按 --without-tts 跳过 Bert-VITS2 部署。');
  } else if (hasVoiceModel()) {
    await setupBertVits2({ device: options.device });
  } else {
    console.log('未找到 ATRI 音色模型，已跳过 Bert-VITS2 部署。');
    console.log('需要本地语音时，将音色放入 Data/tts/bert-vits2/ATRI 后运行 npm run setup:tts。');
  }
  runNpm(['run', 'build']);
  console.log('部署完成。');
  console.log('1. 编辑 Data/config/secret.env 并填写 API Key。');
  console.log('2. 运行：npm start');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  deploy(parseOptions(process.argv.slice(2))).catch((error) => {
    console.error(`错误：${error.message}`);
    process.exitCode = 1;
  });
}
