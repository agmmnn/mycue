import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '../..', 'CropperWindowHelper.ts'), 'utf8');
const showBlock = source.slice(source.indexOf("this.cropperWindow.on('show'"), source.indexOf("this.cropperWindow.on('closed'"));

test('Windows cropper show does not tear down the native stealth tap', () => {
  assert.match(showBlock, /if \(process\.platform !== 'darwin'\) return;/);
  assert.doesNotMatch(showBlock, /process\.platform !== 'darwin' && process\.platform !== 'win32'/);
});

