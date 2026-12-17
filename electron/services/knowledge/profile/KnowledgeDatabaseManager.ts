// electron/services/knowledge/profile/KnowledgeDatabaseManager.ts
//
// SQLite persistence for Profile Intelligence documents (Resume, JD),
// cached company dossiers, and generated profile artifacts (cover letter,
// negotiation script). Shares the app's existing better-sqlite3 handle.

import type { CompanyDossier, DocType, ProfileDocumentRecord } from './types';

export class KnowledgeDatabaseManager {
  private readonly db: any;

  constructor(sqliteDb: any) {
    this.db = sqliteDb;
    this.ensureSchema();
  }

  public getRawDb(): any {
    return this.db;
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_type TEXT NOT NULL,
        file_name TEXT NOT NULL,
        raw_text TEXT NOT NULL,
        structured_data TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_documents_type
        ON knowledge_documents(doc_type, updated_at DESC);

      CREATE TABLE IF NOT EXISTS company_dossiers (
        company_key TEXT PRIMARY KEY,
        company_name TEXT NOT NULL,
        dossier_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profile_artifacts (
        artifact_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  public upsertDocument(
    docType: DocType,
    fileName: string,
    rawText: string,
    structuredData: any,
  ): ProfileDocumentRecord {
    const now = new Date().toISOString();
    const serialized = JSON.stringify(structuredData ?? {});
    // Keep one active document per docType (resume / jd) for clean lookup.
    this.db.prepare('DELETE FROM knowledge_documents WHERE doc_type = ?').run(docType);
    const info = this.db
      .prepare(
        `INSERT INTO knowledge_documents (doc_type, file_name, raw_text, structured_data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(docType, fileName, rawText, serialized, now, now);

    return {
      id: Number(info.lastInsertRowid),
      doc_type: docType,
      file_name: fileName,
      raw_text: rawText,
      structured_data: structuredData ?? {},
      created_at: now,
      updated_at: now,
    };
  }

  public getLatestDocument(docType: DocType): ProfileDocumentRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, doc_type, file_name, raw_text, structured_data, created_at, updated_at
         FROM knowledge_documents
         WHERE doc_type = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 1`,
      )
      .get(docType);
    if (!row) return null;
    let parsed: any = {};
    try {
      parsed = row.structured_data ? JSON.parse(row.structured_data) : {};
    } catch {
      parsed = {};
    }
    return {
      id: row.id,
      doc_type: row.doc_type as DocType,
      file_name: row.file_name,
      raw_text: row.raw_text,
      structured_data: parsed,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  public deleteDocumentsByType(docType: DocType): void {
    this.db.prepare('DELETE FROM knowledge_documents WHERE doc_type = ?').run(docType);
  }

  public saveCompanyDossier(companyName: string, dossier: CompanyDossier): void {
    const key = companyName.trim().toLowerCase();
    if (!key) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO company_dossiers (company_key, company_name, dossier_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(company_key) DO UPDATE SET
           company_name = excluded.company_name,
           dossier_json = excluded.dossier_json,
           updated_at = excluded.updated_at`,
      )
      .run(key, companyName.trim(), JSON.stringify(dossier), now);
  }

  public getCompanyDossier(companyName: string): CompanyDossier | null {
    const key = companyName.trim().toLowerCase();
    if (!key) return null;
    const row = this.db
      .prepare('SELECT dossier_json FROM company_dossiers WHERE company_key = ?')
      .get(key);
    if (!row?.dossier_json) return null;
    try {
      return JSON.parse(row.dossier_json) as CompanyDossier;
    } catch {
      return null;
    }
  }

  public saveArtifact(key: string, payload: unknown): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO profile_artifacts (artifact_key, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(artifact_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(payload), now);
  }

  public getArtifact<T>(key: string): T | null {
    const row = this.db
      .prepare('SELECT payload_json FROM profile_artifacts WHERE artifact_key = ?')
      .get(key);
    if (!row?.payload_json) return null;
    try {
      return JSON.parse(row.payload_json) as T;
    } catch {
      return null;
    }
  }

  public deleteArtifact(key: string): void {
    this.db.prepare('DELETE FROM profile_artifacts WHERE artifact_key = ?').run(key);
  }
}
