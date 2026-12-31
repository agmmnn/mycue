import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const profile = '../../../dist-electron/electron/services/knowledge/profile';
const { KnowledgeDatabaseManager } = require(`${profile}/KnowledgeDatabaseManager.js`);
const { KnowledgeOrchestrator } = require(`${profile}/KnowledgeOrchestrator.js`);
const { DocType } = require(`${profile}/types.js`);

test('saved uploads hydrate the Identity and Profile display fields after reopening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mycue-profile-'));
  const sqlite = new DatabaseSync(':memory:');
  try {
    const db = new KnowledgeDatabaseManager(sqlite);
    const uploader = new KnowledgeOrchestrator(db);
    const resume = join(dir, 'candidate.txt');
    const jd = join(dir, 'opening.txt');
    const extractedResume = {
      identity: { name: 'Alex Example' },
      summary: 'Designs bridges.',
      experience: [{ title: 'Structural Engineer', company: 'Example Works' }],
      education: [{ institution: 'Example University', graduation_year: '2020' }],
      projects: [{ name: 'Bridge inspection' }],
      skills: { design: ['ETABS', 'SAFE'], analysis: ['etabs'] },
    };
    await writeFile(resume, 'Alex Example designs bridges and inspects structures.');
    await writeFile(jd, 'Bridge engineer opening at Example Works with inspection duties.');
    uploader.setGenerateContentFn(async () => JSON.stringify(extractedResume));
    assert.equal((await uploader.ingestDocument(resume, DocType.RESUME)).success, true);
    uploader.setGenerateContentFn(async () => JSON.stringify({ title: 'Bridge Engineer' }));
    assert.equal((await uploader.ingestDocument(jd, DocType.JD)).success, true);

    const reopened = new KnowledgeOrchestrator(db);
    reopened.setKnowledgeMode(true);
    assert.equal(reopened.getStatus().activeMode, true);
    const data = reopened.getProfileData();
    assert.equal(data.hasProfile, true);
    assert.equal(data.hasActiveJD, true);
    assert.equal(data.resumeFileName, 'candidate.txt');
    assert.equal(data.activeJD.title, 'Bridge Engineer');
    assert.equal(data.identity.name, 'Alex Example');
    assert.equal(data.identity.summary, 'Designs bridges.');
    assert.equal(data.experience[0].role, 'Structural Engineer');
    assert.equal(data.experienceCount, 1);
    assert.deepEqual(data.education, extractedResume.education);
    assert.deepEqual(data.projects, extractedResume.projects);
    assert.deepEqual(data.skillsFlat, ['ETABS', 'SAFE']);

    reopened.deleteDocumentsByType(DocType.RESUME);
    const afterDelete = reopened.getProfileData();
    assert.equal(afterDelete.identity, null);
    assert.equal(afterDelete.hasActiveJD, true);
  } finally {
    sqlite.close();
    await rm(dir, { recursive: true, force: true });
  }
});
