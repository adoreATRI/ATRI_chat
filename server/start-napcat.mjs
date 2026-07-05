#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { hostConfig } from './lib/host-config.mjs';
import { IS_WINDOWS, PROJECT_DIR } from '../tools/lib/project-paths.mjs';

const { appConfig } = hostConfig();
const qqConfig = appConfig.qq || {};
const napcat = qqConfig.napcat || {};

function displayCommand(command, args = []) {
  return [command, ...args].filter(Boolean).join(' ');
}

function resolveCwd(value, command) {
  if (value) return resolve(PROJECT_DIR, value);
  if (command && /[\\/]/.test(command)) return dirname(resolve(PROJECT_DIR, command));
  return PROJECT_DIR;
}

function shouldUseShell(value, command) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return IS_WINDOWS || /\.(?:bat|cmd|ps1)$/i.test(String(command || ''));
}

function openWebUi(url) {
  if (!url) return;
  if (process.env.ATRI_OPEN_NAPCAT_WEBUI !== '1') return;
  const opener = IS_WINDOWS
    ? { command: 'cmd', args: ['/c', 'start', '', url] }
    : process.platform === 'darwin'
      ? { command: 'open', args: [url] }
      : { command: 'xdg-open', args: [url] };
  spawnSync(opener.command, opener.args, { stdio: 'ignore' });
}

if (!qqConfig.enabled) {
  console.log('QQ 聊天未启用，跳过 NapCatQQ。');
  process.exit(0);
}

if (napcat.autoStart === false) {
  console.log('NapCatQQ 自动启动已关闭。');
  process.exit(0);
}

const command = String(napcat.command || '').trim();
const args = Array.isArray(napcat.args) ? napcat.args.map(String) : [];

if (!command) {
  console.warn('QQ 聊天已启用，但未配置 qq.napcat.command，无法自动启动 NapCatQQ。');
  console.warn('请在 Data/config/app.json 填写 NapCat 启动脚本或可执行文件路径。');
  process.exit(0);
}

const cwd = resolveCwd(napcat.cwd, command);
const resolvedCommand = /[\\/]/.test(command) ? resolve(PROJECT_DIR, command) : command;
if (/[\\/]/.test(command) && !existsSync(resolvedCommand)) {
  console.warn(`NapCatQQ 启动文件不存在：${resolvedCommand}`);
  process.exit(0);
}

console.log(`正在启动 NapCatQQ：${displayCommand(command, args)}`);
const child = spawn(resolvedCommand, args, {
  cwd,
  env: {
    ...process.env,
    ATRI_QQ_WEBHOOK_URL: `http://127.0.0.1:${appConfig.port || 8620}${qqConfig.webhookPath || '/api/qq/onebot'}`,
    ATRI_QQ_WEBHOOK_TOKEN: qqConfig.webhookToken || '',
  },
  shell: shouldUseShell(napcat.shell, command),
  stdio: 'inherit',
});

openWebUi(napcat.webuiUrl);

function stop(signal = 'SIGTERM') {
  if (!child.pid) return;
  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill(signal);
  }
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

child.on('error', (error) => {
  console.error(`无法启动 NapCatQQ：${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
