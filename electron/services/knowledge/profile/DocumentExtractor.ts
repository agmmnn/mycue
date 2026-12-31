// electron/services/knowledge/profile/DocumentExtractor.ts
//
// Cross-platform document text reader (PDF, DOCX, TXT, MD) and structured
// resume/JD extractor using LLM with deterministic regex fallback.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { GenerateContentFn, StructuredJD, StructuredResume } from './types';

export async function readDocumentText(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.doc') {
    throw new Error('Legacy Word .doc files are not supported. Save the file as .docx and upload it again.');
  }

  if (ext === '.pdf') {
    const buffer = await fs.readFile(filePath);
    const pdfParseMod = require('pdf-parse');
    if (typeof pdfParseMod === 'function') {
      const parsed = await pdfParseMod(buffer);
      return String(parsed?.text ?? '').trim();
    }
    if (typeof pdfParseMod?.PDFParse === 'function') {
      const parser = new pdfParseMod.PDFParse({ data: buffer });
      const res = await parser.getText();
      return String(res?.text ?? '').trim();
    }
    throw new Error('PDF parser unavailable.');
  }

  if (ext === '.docx') {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    return String(result?.value ?? '').trim();
  }

  const raw = await fs.readFile(filePath, 'utf8');
  return raw.trim();
}

function parseJsonObject(raw: string): Record<string, any> | null {
  if (!raw) return null;
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

/** A résumé upload must contain at least one usable candidate fact. */
export function resumeFactsAreUsable(value: Partial<StructuredResume> | null | undefined): boolean {
  if (!value) return false;
  const identity = value.identity ?? {};
  const skillsCount = Array.isArray(value.skills)
    ? value.skills.length
    : value.skills && typeof value.skills === 'object'
      ? Object.values(value.skills).reduce((count, group) => count + (Array.isArray(group) ? group.length : 0), 0)
      : 0;
  return Boolean(
    identity.name?.trim() ||
    identity.email?.trim() ||
    value.summary?.trim() ||
    value.experience?.length ||
    value.projects?.length ||
    skillsCount ||
    value.education?.length,
  );
}

/** Prevent a job description from being silently stored as a résumé. */
export function looksLikeJobDescription(rawText: string): boolean {
  const text = rawText.toLowerCase();
  const jobSignals = [
    'job description',
    'position overview',
    'responsibilities',
    'qualifications',
    'requirements',
    'preferred qualifications',
    'role focus',
  ].filter((signal) => text.includes(signal)).length;
  const resumeSignals = ['linkedin.com', 'github.com', 'education', 'professional experience', 'projects'].filter(
    (signal) => text.includes(signal),
  ).length;
  return jobSignals >= 2 && jobSignals > resumeSignals;
}

/** A résumé parser result must contain facts before it is accepted as LLM output. */
export function jdFactsAreUsable(value: Partial<StructuredJD> | null | undefined): boolean {
  if (!value) return false;
  return Boolean(
    value.title?.trim() ||
    value.summary?.trim() ||
    value.requirements?.length ||
    value.responsibilities?.length ||
    value.technologies?.length ||
    value.keywords?.length,
  );
}

export function extractResumeHeuristic(rawText: string): StructuredResume {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const email = rawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const github = rawText.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i)?.[0];
  const linkedin = rawText.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+/i)?.[0];
  const firstLine = lines[0] ?? '';
  const name = firstLine.length > 1 && firstLine.length < 60 && !firstLine.includes('@') ? firstLine : undefined;

  const skillLine = lines.find((l) => /^skills?\s*[:\-]/i.test(l));
  const skills = skillLine
    ? skillLine
        .replace(/^skills?\s*[:\-]\s*/i, '')
        .split(/[,|•·]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 1 && s.length < 40)
    : [];

  return {
    identity: { name, email, github, linkedin },
    summary: lines.slice(1, 5).join(' ').slice(0, 400),
    experience: [],
    projects: [],
    skills,
    education: [],
    _extraction_mode: 'heuristic',
  };
}

export function extractJdHeuristic(rawText: string): StructuredJD {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const title = lines[0]?.slice(0, 120) || 'Target Role';
  const companyMatch = rawText.match(/(?:at|company|organization|about)\s+([A-Z][A-Za-z0-9&.\- ]{1,40})/);
  const yearsMatch = rawText.match(/(\d{1,2})\+?\s+years?\s+of\s+experience/i);
  const bullets = lines
    .filter((l) => /^[-•*]\s+/.test(l))
    .map((l) => l.replace(/^[-•*]\s+/, '').trim())
    .slice(0, 15);

  return {
    title,
    company: companyMatch?.[1]?.trim(),
    summary: lines.slice(0, 6).join(' ').slice(0, 500),
    requirements: bullets,
    technologies: [],
    keywords: [],
    min_years_experience: yearsMatch ? Number(yearsMatch[1]) : undefined,
    _extraction_mode: 'heuristic',
  };
}

export async function extractStructuredResume(
  rawText: string,
  generateFn: GenerateContentFn | null,
): Promise<StructuredResume> {
  if (looksLikeJobDescription(rawText)) {
    throw new Error('This file looks like a job description, not a résumé. Please choose the résumé file.');
  }

  if (generateFn) {
    try {
      const prompt = [
        'Extract structured JSON from the résumé below. Return ONLY valid JSON with this shape:',
        '{"identity":{"name":"","email":"","location":"","github":"","linkedin":"","headline":""},"summary":"","experience":[{"company":"","title":"","start_date":"","end_date":"","highlights":[],"technologies":[]}],"projects":[{"name":"","description":"","technologies":[],"highlights":[]}],"skills":[],"education":[{"institution":"","degree":"","field":"","graduation_year":""}]}',
        'Do not invent facts not present in the résumé.',
        '',
        rawText.slice(0, 14_000),
      ].join('\n');
      const raw = await generateFn([{ text: prompt }]);
      const parsed = parseJsonObject(raw);
      if (parsed && resumeFactsAreUsable(parsed as StructuredResume)) {
        return { ...(parsed as StructuredResume), _extraction_mode: 'llm' };
      }
      console.warn('[DocumentExtractor] LLM resume extraction returned no usable facts; using heuristic fallback.');
    } catch (err: any) {
      console.warn('[DocumentExtractor] LLM resume extraction fell back to heuristic:', err?.message ?? err);
    }
  }
  return extractResumeHeuristic(rawText);
}

export async function extractStructuredJd(
  rawText: string,
  generateFn: GenerateContentFn | null,
): Promise<StructuredJD> {
  if (generateFn) {
    try {
      const prompt = [
        'Extract structured JSON from the job description below. Return ONLY valid JSON with this shape:',
        '{"title":"","company":"","location":"","level":"","summary":"","requirements":[],"preferred":[],"responsibilities":[],"technologies":[],"keywords":[],"compensation_hint":"","min_years_experience":null}',
        'Do not invent facts not present in the job description.',
        '',
        rawText.slice(0, 14_000),
      ].join('\n');
      const raw = await generateFn([{ text: prompt }]);
      const parsed = parseJsonObject(raw);
      if (parsed && jdFactsAreUsable(parsed as StructuredJD)) {
        return { ...(parsed as StructuredJD), _extraction_mode: 'llm' };
      }
      console.warn('[DocumentExtractor] LLM JD extraction returned no usable facts; using heuristic fallback.');
    } catch (err: any) {
      console.warn('[DocumentExtractor] LLM JD extraction fell back to heuristic:', err?.message ?? err);
    }
  }
  return extractJdHeuristic(rawText);
}
