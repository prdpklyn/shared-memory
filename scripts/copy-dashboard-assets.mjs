import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'src', 'dashboard', 'public');
const target = resolve(root, 'dist', 'src', 'dashboard', 'public');

if (!existsSync(source)) {
  throw new Error(`Dashboard asset source directory not found: ${source}`);
}

rmSync(target, {
  recursive: true,
  force: true
});
mkdirSync(target, {
  recursive: true
});

cpSync(source, target, {
  recursive: true
});
