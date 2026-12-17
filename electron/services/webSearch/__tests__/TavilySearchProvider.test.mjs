import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const builtProviderPath = path.resolve(
  __dirname,
  '../../../../dist-electron/electron/services/webSearch/TavilySearchProvider.js',
);
const sourceProviderPath = path.resolve(__dirname, '../TavilySearchProvider.ts');

async function loadProvider() {
  if (fs.existsSync(builtProviderPath)) {
    return require(builtProviderPath).TavilySearchProvider;
  }
  const mod = await import(pathToFileURL(sourceProviderPath).href);
  return mod.TavilySearchProvider;
}

test('TavilySearchProvider parses results and normalizes fields', async () => {
  const TavilySearchProvider = await loadProvider();
  let capturedBody = null;
  const fakeFetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          { title: '  MyCue Docs  ', url: 'https://example.com/docs', content: 'Hello   world', score: 0.91 },
          { title: 'Invalid', url: 'javascript:alert(1)', content: 'skip me' },
        ],
      }),
    };
  };

  const provider = new TavilySearchProvider('tvly-test-key', fakeFetch);
  const hits = await provider.search('mycue architecture', 3);

  assert.equal(capturedBody.api_key, 'tvly-test-key');
  assert.equal(capturedBody.query, 'mycue architecture');
  assert.equal(capturedBody.max_results, 3);
  assert.equal(provider.quotaExhausted, false);
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0], {
    title: 'MyCue Docs',
    url: 'https://example.com/docs',
    link: 'https://example.com/docs',
    snippet: 'Hello world',
    content: 'Hello world',
    score: 0.91,
  });
});

test('TavilySearchProvider marks quotaExhausted on 429', async () => {
  const TavilySearchProvider = await loadProvider();
  const fakeFetch = async () => ({
    ok: false,
    status: 429,
    json: async () => ({}),
  });

  const provider = new TavilySearchProvider('tvly-test-key', fakeFetch);
  const hits = await provider.search('rate limited query');

  assert.deepEqual(hits, []);
  assert.equal(provider.quotaExhausted, true);
});
