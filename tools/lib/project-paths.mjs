import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PROJECT_DIR = resolve(fileURLToPath(new URL('../../', import.meta.url)));
export const DATA_DIR = join(PROJECT_DIR, 'Data');
export const TTS_DATA_DIR = join(DATA_DIR, 'tts', 'bert-vits2');
export const RUNTIME_DIR = join(PROJECT_DIR, 'services', 'Bert-VITS2');
export const IS_WINDOWS = process.platform === 'win32';

export function venvPythonPath() {
  return join(RUNTIME_DIR, '.venv', IS_WINDOWS ? 'Scripts/python.exe' : 'bin/python');
}

export function npmCommand() {
  return IS_WINDOWS ? 'npm.cmd' : 'npm';
}

export function findPython310() {
  const candidates = process.env.PYTHON_BIN
    ? [{ command: process.env.PYTHON_BIN, args: [] }]
    : IS_WINDOWS
      ? [{ command: 'py', args: ['-3.10'] }, { command: 'python', args: [] }]
      : [{ command: 'python3.10', args: [] }, { command: 'python3', args: [] }];

  for (const candidate of candidates) {
    const result = spawnSync(candidate.command, [...candidate.args, '--version'], {
      encoding: 'utf8',
    });
    const version = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    if (result.status === 0 && /^Python 3\.10(?:\.|$)/.test(version)) {
      return candidate;
    }
  }
  return null;
}

export function hasVoiceModel() {
  const configPath = join(TTS_DATA_DIR, 'ATRI', 'config.json');
  if (!existsSync(configPath)) {
    return false;
  }
  try {
    return readdirSync(join(TTS_DATA_DIR, 'ATRI')).some((name) => /^G_\d+\.pth$/.test(name));
  } catch {
    return false;
  }
}
