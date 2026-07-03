import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const serverDir = dirname(fileURLToPath(new URL('../server.mjs', import.meta.url)));
export const projectDir = resolve(serverDir, '..');
export const dataDir = resolve(process.env.ATRI_DATA_DIR || join(projectDir, 'Data'));
export const configDir = join(dataDir, 'config');
export const databaseDir = join(dataDir, 'database');
export const assetsDir = join(dataDir, 'assets');
export const distDir = join(projectDir, 'dist');
export const appConfigPath = join(configDir, 'app.json');
export const secretPath = join(configDir, 'secret.env');
export const databasePath = join(databaseDir, 'atri.sqlite');
