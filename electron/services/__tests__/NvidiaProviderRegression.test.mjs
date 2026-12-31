import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../../..', import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), 'utf8');

test('NVIDIA connection probes accept pending 202 responses', () => {
  const source = read('electron/ipcHandlers.ts');
  assert.match(source, /response\.status === 202/);
});

test('NVIDIA refresh replaces stale presets with the fetched catalogue', () => {
  const models = read('src/utils/modelUtils.ts');
  const card = read('src/components/settings/ProviderCard.tsx');
  const settings = read('src/components/settings/AIProvidersSettings.tsx');
  assert.match(models, /new Set\(\['agentrouter', 'nvidia_nim'\]\)/);
  assert.match(card, /onModelsFetched\?\.\(result\.models\)/);
  assert.match(settings, /onModelsFetched=\{\(models\) =>/);
});
