#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, PROJECT_DIR, RUNTIME_DIR } from './lib/project-paths.mjs';
import { createStoredZip, extractZip } from './lib/zip-store.mjs';

const EXPORTS_DIR = join(PROJECT_DIR, 'exports');

function parseOptions(args) {
  const options = {
    includeSecret: false,
    skipBackup: false,
    withoutTts: false,
    output: null,
    archive: null,
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--include-secret') {
      options.includeSecret = true;
    } else if (argument === '--skip-backup') {
      options.skipBackup = true;
    } else if (argument === '--without-tts') {
      options.withoutTts = true;
    } else if (argument === '--output') {
      options.output = args[index + 1];
      index += 1;
    } else if (!argument.startsWith('--') && !options.archive) {
      options.archive = argument;
    } else {
      throw new Error(`未知选项：${argument}`);
    }
  }
  return options;
}

function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
}

function isWithin(child, parent) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

function shouldExclude(name, options) {
  if (name === 'Data/backups/' || name.startsWith('Data/backups/')) {
    return true;
  }
  if (name === 'Data/tts/bert-vits2/cache/' || name.startsWith('Data/tts/bert-vits2/cache/')) {
    return true;
  }
  if (name.endsWith('/.DS_Store') || name === 'Data/.DS_Store') {
    return true;
  }
  if (!options.includeSecret && name === 'Data/config/secret.env') {
    return true;
  }
  return options.withoutTts && (name === 'Data/tts/' || name.startsWith('Data/tts/'));
}

async function exportData(options = {}) {
  if (!existsSync(DATA_DIR)) {
    throw new Error('未找到 Data 目录。');
  }
  const archive = resolve(options.output ?? join(EXPORTS_DIR, `ATRI_Data_${timestamp()}.zip`));
  if (isWithin(archive, DATA_DIR)) {
    throw new Error('ZIP 输出路径不能放在 Data 内部，否则会将压缩包自身打包。');
  }
  if (existsSync(archive)) {
    throw new Error(`输出文件已存在，请更换文件名：${archive}`);
  }
  mkdirSync(dirname(archive), { recursive: true });

  console.log(`正在创建${options.label ?? ' Data 部署包'}：${archive}`);
  console.log('此压缩包可能包含对话、导入素材与语音模型文件。');
  if (options.includeSecret) {
    console.warn('警告：此包包含 API Key，只能保存在可信的私人存储中。');
  } else {
    console.log('已排除 API Key：Data/config/secret.env');
  }
  if (options.withoutTts) {
    console.log('已按 --without-tts 排除语音模型。');
  }

  await createStoredZip({
    sourceDir: DATA_DIR,
    rootName: 'Data',
    outputPath: archive,
    exclude: (name) => shouldExclude(name, options),
  });
  console.log(`完成：${archive}`);
  return archive;
}

function hasExistingUserData() {
  const candidates = [
    join(DATA_DIR, 'config', 'app.json'),
    join(DATA_DIR, 'config', 'secret.env'),
    join(DATA_DIR, 'database'),
    join(DATA_DIR, 'assets'),
    join(DATA_DIR, 'tts'),
  ];
  return candidates.some((path) => {
    if (!existsSync(path)) {
      return false;
    }
    try {
      return readdirSync(path).length > 0;
    } catch {
      return true;
    }
  });
}

function importedDevicePreference() {
  const config = join(DATA_DIR, 'tts', 'bert-vits2', 'config.yml');
  if (!existsSync(config)) {
    return 'auto';
  }
  const content = readFileSync(config, 'utf8');
  const serverSection = content.split(/\nserver:\s*\n/, 2)[1] ?? '';
  return serverSection.match(/^\s+device:\s*["']?(cuda|cpu)/m)?.[1] ?? 'auto';
}

async function importData(archiveArgument, { skipBackup = false } = {}) {
  if (!archiveArgument) {
    throw new Error('请提供要导入的 ZIP 文件。');
  }
  const archive = resolve(archiveArgument);
  if (!existsSync(archive)) {
    throw new Error(`ZIP 文件不存在：${archive}`);
  }
  if (!skipBackup && hasExistingUserData()) {
    await exportData({
      includeSecret: true,
      output: join(EXPORTS_DIR, `pre-import_${timestamp()}.zip`),
      label: '导入前私有回退包',
    });
  }

  const extractionDir = mkdtempSync(join(tmpdir(), 'atri-data-import-'));
  try {
    await extractZip({ archivePath: archive, destination: extractionDir, requiredRoot: 'Data' });
    cpSync(join(extractionDir, 'Data'), DATA_DIR, { recursive: true, force: true });
  } finally {
    rmSync(extractionDir, { recursive: true, force: true });
  }

  console.log(`已从压缩包导入 Data：${archive}`);
  const runtimeEntry = join(RUNTIME_DIR, 'server_fastapi.py');
  const voiceConfig = join(DATA_DIR, 'tts', 'bert-vits2', 'ATRI', 'config.json');
  if (existsSync(runtimeEntry) && existsSync(voiceConfig)) {
    console.log('正在为当前电脑刷新 Bert-VITS2 路径...');
    const configure = await import('./configure-bert-vits2.mjs');
    configure.configureBertVits2({ device: importedDevicePreference() });
  }
}

function usage() {
  console.log(`用法：
  npm run data:export -- [--output ./exports/ATRI_Data.zip] [--include-secret] [--without-tts]
  npm run data:import -- ./exports/ATRI_Data.zip [--skip-backup]

export 默认包括 Data 设置、数据库、素材与音色权重。
除非为私人备份明确添加 --include-secret，否则不会导出 API Key。
import 会覆盖导入 Data，并先创建一份私有回退 ZIP。`);
}

export { exportData, importData };

async function main() {
  const [command, ...argumentsList] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') {
    usage();
  } else if (command === 'export') {
    await exportData(parseOptions(argumentsList));
  } else if (command === 'import') {
    const options = parseOptions(argumentsList);
    await importData(options.archive, options);
  } else {
    throw new Error(`未知命令：${command}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`错误：${error.message}`);
    process.exitCode = 1;
  });
}
