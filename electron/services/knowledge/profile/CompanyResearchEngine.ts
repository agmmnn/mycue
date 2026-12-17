// electron/services/knowledge/profile/CompanyResearchEngine.ts
//
// Researches a target company using the configured SearchProvider (e.g., Tavily)
// and synthesizes an interview-focused CompanyDossier via LLM, cached in SQLite.

import type { SearchProvider } from '../../../premium/contracts';
import type { KnowledgeDatabaseManager } from './KnowledgeDatabaseManager';
import type { CompanyDossier, GenerateContentFn } from './types';

export class CompanyResearchEngine {
  public searchProvider: SearchProvider | null = null;
  private readonly db: KnowledgeDatabaseManager;
  private generateFn: GenerateContentFn | null = null;

  constructor(db: KnowledgeDatabaseManager) {
    this.db = db;
  }

  public setGenerateContentFn(fn: GenerateContentFn | null): void {
    this.generateFn = fn;
  }

  public setSearchProvider(provider: SearchProvider | null): void {
    this.searchProvider = provider;
  }

  public getCachedDossier(companyName: string): CompanyDossier | null {
    if (!companyName?.trim()) return null;
    return this.db.getCompanyDossier(companyName);
  }

  public async researchCompany(
    companyName: string,
    jdContext: Record<string, unknown> = {},
    forceRefresh = false,
  ): Promise<CompanyDossier | null> {
    const cleanName = (companyName ?? '').trim();
    if (!cleanName) return null;

    if (!forceRefresh) {
      const cached = this.getCachedDossier(cleanName);
      if (cached) return cached;
    }

    const sources: Array<{ title: string; url: string; snippet: string }> = [];
    if (this.searchProvider) {
      const queries = [
        `${cleanName} products engineering culture values`,
        `${cleanName} recent news funding strategy interview process`,
      ];
      for (const q of queries) {
        try {
          const raw = await this.searchProvider.search(q);
          if (Array.isArray(raw)) {
            for (const item of raw as Array<Record<string, unknown>>) {
              const url = typeof item?.url === 'string' ? item.url : typeof item?.link === 'string' ? item.link : '';
              const title = typeof item?.title === 'string' ? item.title : url;
              const snippet = typeof item?.snippet === 'string' ? item.snippet : typeof item?.content === 'string' ? item.content : '';
              if (url && !sources.some((s) => s.url === url)) {
                sources.push({ title, url, snippet: snippet.slice(0, 450) });
              }
            }
          }
        } catch (err: any) {
          console.warn('[CompanyResearchEngine] Search query failed:', err?.message ?? err);
        }
      }
    }

    const now = new Date().toISOString();
    let dossier: CompanyDossier | null = null;

    if (this.generateFn) {
      try {
        const evidenceBlock = sources.length
          ? sources.map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`).join('\n\n')
          : 'No live web search results available; rely on general knowledge and avoid fabricating specific recent metrics.';

        const roleInfo = jdContext?.title ? `Target role: ${String(jdContext.title)}` : '';
        const prompt = [
          `Create an interview-ready company research dossier for "${cleanName}".`,
          roleInfo,
          'Return ONLY valid JSON with this shape:',
          '{"company":"","summary":"","products":[],"culture":[],"hiring_strategy":"","recent_news":[],"interview_tips":[]}',
          '',
          'Web evidence:',
          evidenceBlock.slice(0, 8000),
        ]
          .filter(Boolean)
          .join('\n');

        const raw = await this.generateFn([{ text: prompt }]);
        const match = raw?.match?.(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as Partial<CompanyDossier>;
          dossier = {
            company: parsed.company || cleanName,
            summary: parsed.summary || `Overview for ${cleanName}.`,
            products: Array.isArray(parsed.products) ? parsed.products : [],
            culture: Array.isArray(parsed.culture) ? parsed.culture : [],
            hiring_strategy: parsed.hiring_strategy || '',
            recent_news: Array.isArray(parsed.recent_news) ? parsed.recent_news : [],
            interview_tips: Array.isArray(parsed.interview_tips) ? parsed.interview_tips : [],
            sources: sources.map(({ title, url }) => ({ title, url })),
            updated_at: now,
          };
        }
      } catch (err: any) {
        console.warn('[CompanyResearchEngine] LLM synthesis failed:', err?.message ?? err);
      }
    }

    if (!dossier) {
      dossier = {
        company: cleanName,
        summary: sources.length
          ? sources.slice(0, 3).map((s) => s.snippet).filter(Boolean).join(' ')
          : `No live research data found for ${cleanName}. Configure a Tavily API key or LLM provider to enrich this dossier.`,
        products: [],
        culture: [],
        hiring_strategy: '',
        recent_news: sources.slice(0, 4).map((s) => s.title),
        interview_tips: [],
        sources: sources.map(({ title, url }) => ({ title, url })),
        updated_at: now,
      };
    }

    this.db.saveCompanyDossier(cleanName, dossier);
    return dossier;
  }
}
