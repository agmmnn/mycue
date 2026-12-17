// electron/services/knowledge/profile/types.ts
//
// Shared types for mycue's open-source Profile Intelligence, Company Research,
// Negotiation Coaching, and Role Insight engines.

export enum DocType {
  RESUME = 'resume',
  JD = 'jd',
  COVER_LETTER = 'cover_letter',
  COMPANY_DOSSIER = 'company_dossier',
}

export interface ResumeExperience {
  company: string;
  title: string;
  start_date?: string;
  end_date?: string;
  location?: string;
  highlights?: string[];
  technologies?: string[];
}

export interface ResumeProject {
  name: string;
  description?: string;
  technologies?: string[];
  highlights?: string[];
  url?: string;
}

export interface ResumeEducation {
  institution: string;
  degree?: string;
  field?: string;
  graduation_year?: string;
  gpa?: string;
}

export interface StructuredResume {
  identity?: {
    name?: string;
    email?: string;
    phone?: string;
    location?: string;
    linkedin?: string;
    github?: string;
    headline?: string;
  };
  summary?: string;
  experience?: ResumeExperience[];
  projects?: ResumeProject[];
  skills?: string[] | Record<string, string[]>;
  education?: ResumeEducation[];
  certifications?: string[];
  languages?: string[];
  _extraction_mode?: 'llm' | 'heuristic';
}

export interface StructuredJD {
  title?: string;
  company?: string;
  location?: string;
  level?: string;
  summary?: string;
  requirements?: string[];
  preferred?: string[];
  responsibilities?: string[];
  technologies?: string[];
  keywords?: string[];
  compensation_hint?: string;
  min_years_experience?: number;
  _extraction_mode?: 'llm' | 'heuristic';
}

export interface ProfileDocumentRecord {
  id: number;
  doc_type: DocType;
  file_name: string;
  raw_text: string;
  structured_data: any;
  created_at: string;
  updated_at: string;
}

export interface CompanyDossier {
  company: string;
  summary: string;
  products?: string[];
  culture?: string[];
  hiring_strategy?: string;
  recent_news?: string[];
  interview_tips?: string[];
  sources?: Array<{ title: string; url: string }>;
  updated_at: string;
}

export interface NegotiationScript {
  summary: string;
  anchor_range?: string;
  opening_line: string;
  value_pillars: string[];
  counter_responses: Array<{ objection: string; response: string }>;
  closing_line: string;
  generated_at: string;
}

export interface CoverLetter {
  subject?: string;
  body: string;
  company?: string;
  role?: string;
  generated_at: string;
}

export type NegotiationPhase = 'idle' | 'discovery' | 'anchor' | 'counter' | 'closing';

export interface NegotiationState {
  phase: NegotiationPhase;
  theirOffer: number | null;
  yourTarget: number | null;
  currency: string;
  turnCount: number;
  lastUpdatedAt: string | null;
}

export interface LiveNegotiationCoaching {
  tacticalNote: string;
  exactScript: string;
  showSilenceTimer: boolean;
  phase: NegotiationPhase;
  theirOffer: number | null;
  yourTarget: number | null;
  currency: string;
}

export type GenerateContentFn = (contents: Array<{ text: string } | string>) => Promise<string>;
