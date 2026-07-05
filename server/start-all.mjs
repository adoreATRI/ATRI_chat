#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { IS_WINDOWS, PROJECT_DIR } from '../tools/lib/project-paths.mjs';

const children = new Map();
let stopping = false;

function launch(script, { required = true, name = script } = {}) {
  const child = spawn(process.execPath, [join(PROJECT_DIR, script)], {
    cwd: PROJECT_DIR,
    stdio: 'inherit',
  });
  children.set(child, { required, name });
  child.on('exit', (code) => {
    const metadata = children.get(child);
    children.delete(child);
    if (!stopping && metadata?.required) {
      stop(code ?? 1);
    } else if (!stopping && code !== 0) {
      console.warn(`${metadata?.name ?? script} 已退出，主机服务继续运行。`);
    }
  });
  return child;
}

function terminate(child) {
  if (!child.pid) {
    return;
  }
  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function stop(code = 0) {
  if (stopping) {
    return;
  }
  stopping = true;
  for (const child of children.keys()) {
    terminate(child);
  }
  process.exitCode = code;
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));

console.log('正在启动 NapCatQQ、Bert-VITS2 与 ATRI Chat 主机服务...');
launch('server/start-napcat.mjs', { required: false, name: 'NapCatQQ' });
launch('server/start-tts.mjs', { required: false, name: 'Bert-VITS2' });
launch('server/server.mjs', { name: 'ATRI Chat host' });
