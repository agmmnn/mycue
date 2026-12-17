import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { openAutoAnswerPremium } from '../autoAnswer/index.ts';
import {
  NegotiationConversationTracker,
  textHasCompEvidence,
} from '../knowledge/profile/NegotiationConversationTracker.ts';
import { KnowledgeDatabaseManager } from '../knowledge/profile/KnowledgeDatabaseManager.ts';
import { KnowledgeOrchestrator } from '../knowledge/profile/KnowledgeOrchestrator.ts';
import { DocType } from '../knowledge/profile/types.ts';

test('AutoAnswer engine dispatches judged interviewer question and cancels on user barge-in', async () => {
  const dispatched = [];
  let bargeIns = 0;

  const engine = openAutoAnswerPremium.createEngine(
    {
      isEnabled: () => true,
      isMeetingActive: () => true,
      meetingGeneration: () => 1,
      engineAccepting: () => true,
      answerStreamActive: () => true,
      recentTurns: () => [],
      dispatch: (q) => {
        dispatched.push(q);
      },
      cancelAutomaticAnswer: () => {
        bargeIns += 1;
        return true;
      },
      judgeCandidate: async () => JSON.stringify({ answer: true, confidence: 0.92, question: 'How does React reconciliation work?' }),
    },
    { endpointSilenceMs: 50 },
  );

  engine.onMeetingStart();
  // Backchannel should be ignored
  engine.ingest({ speaker: 'interviewer', text: 'Okay, got it.', timestamp: Date.now(), final: true });
  // Real question
  engine.ingest({ speaker: 'interviewer', text: 'Can you explain how React reconciliation works?', timestamp: Date.now(), final: true });
  engine.onProviderEndpoint();

  await new Promise((r) => setTimeout(r, 350));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].text, 'How does React reconciliation work?');

  // User starts speaking -> barge-in cancel
  engine.ingest({ speaker: 'user', text: 'Sure, React uses a fiber tree...', timestamp: Date.now(), final: true });
  assert.equal(bargeIns, 1);
});

test('NegotiationConversationTracker detects comp cues and produces coaching', async () => {
  assert.equal(textHasCompEvidence('What are your salary expectations for this role?'), true);
  assert.equal(textHasCompEvidence('We can offer $185,000 base plus equity.'), true);
  assert.equal(textHasCompEvidence('Maaş beklentiniz nedir?'), true);
  assert.equal(textHasCompEvidence('Tell me about your favorite project.'), false);

  const tracker = new NegotiationConversationTracker();
  const coaching = await tracker.buildLiveCoaching('We are offering $185,000 base salary.', null);
  assert.equal(coaching.phase, 'anchor');
  assert.equal(coaching.theirOffer, 185000);
  assert.equal(coaching.currency, 'USD');
  assert.ok(coaching.tacticalNote.length > 10);
  assert.ok(coaching.exactScript.length > 10);
});

test('KnowledgeOrchestrator + RoleInsightService ingest resume/JD and analyse fit', async () => {
  const memDb = new DatabaseSync(':memory:');
  const knowledgeDb = new KnowledgeDatabaseManager(memDb);
  const orchestrator = new KnowledgeOrchestrator(knowledgeDb);
  orchestrator.attachRoleInsight(memDb);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mycue-test-'));
  const resumePath = path.join(tmpDir, 'resume.txt');
  const jdPath = path.join(tmpDir, 'jd.txt');

  await fs.writeFile(
    resumePath,
    'Ada Lovelace\nada@example.com\nSenior TypeScript & Distributed Systems Engineer\nSkills: TypeScript, React, Electron, SQLite, Node.js\nBuilt real-time low-latency audio pipelines.',
    'utf8',
  );
  await fs.writeFile(
    jdPath,
    'Staff Frontend Engineer at Acme\nRequirements:\n- Strong TypeScript and React architecture skills\n- Experience with Electron desktop applications\n- Familiarity with SQLite and local-first storage',
    'utf8',
  );

  try {
    const r1 = await orchestrator.ingestDocument(resumePath, DocType.RESUME);
    const r2 = await orchestrator.ingestDocument(jdPath, DocType.JD);
    assert.equal(r1.success, true);
    assert.equal(r2.success, true);

    orchestrator.setKnowledgeMode(true);
    assert.equal(orchestrator.isKnowledgeMode(), true);

    const intro = await orchestrator.processQuestion('Tell me about yourself');
    assert.equal(intro?.isIntroQuestion, true);
    assert.ok(intro?.contextBlock?.includes('Ada Lovelace'));

    const neg = await orchestrator.processQuestion('What is your expected salary range?');
    assert.ok(neg?.liveNegotiationResponse);

    const roleInsight = orchestrator.getRoleInsightService();
    assert.ok(roleInsight);
    const report = await roleInsight.analyse({});
    assert.ok(report.fitScore >= 0 && report.fitScore <= 100);
    assert.ok(report.requirements.length >= 2);
    assert.equal(roleInsight.listHistory().length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    memDb.close();
  }
});
