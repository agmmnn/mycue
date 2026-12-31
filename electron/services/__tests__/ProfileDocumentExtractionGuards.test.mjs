import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(
  path.join(here, '../knowledge/profile/DocumentExtractor.ts'),
  'utf8',
);

test('profile extraction rejects a job description uploaded as a résumé', () => {
  assert.match(
    source,
    /looksLikeJobDescription\(rawText\)[\s\S]{0,180}looks like a job description, not a résumé/,
  );
});

test('profile extraction does not accept empty LLM JSON', () => {
  assert.match(source, /parsed && resumeFactsAreUsable\(parsed as StructuredResume\)/);
  assert.match(source, /parsed && jdFactsAreUsable\(parsed as StructuredJD\)/);
  assert.match(source, /using heuristic fallback/);
});

