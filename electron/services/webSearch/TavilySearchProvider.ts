// electron/services/webSearch/TavilySearchProvider.ts
//
// Open-source Tavily Search API client implementing SearchProvider.
// Used by typed chat web search (chatWebSearch.ts) and company research
// (resolveCompanySearchProvider.ts). Pure fetch — identical on macOS and Windows.

import type { SearchProvider } from '../../premium/contracts';

export interface TavilySearchHit {
  title: string;
  url: string;
  link: string;
  snippet: string;
  content: string;
  score?: number;
}

const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';
const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';
const DEFAULT_MAX_RESULTS = 5;
const REQUEST_TIMEOUT_MS = 8000;

export class TavilySearchProvider implements SearchProvider {
  public quotaExhausted = false;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.apiKey = apiKey.trim();
    this.fetchImpl = fetchImpl;
  }

  async search(query: string, numResults: number = DEFAULT_MAX_RESULTS): Promise<TavilySearchHit[]> {
    const trimmed = (query ?? '').trim();
    if (!this.apiKey || !trimmed) return [];

    const maxResults = Math.max(1, Math.min(10, Math.floor(numResults) || DEFAULT_MAX_RESULTS));
    this.quotaExhausted = false;

    const response = await this.fetchImpl(TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        api_key: this.apiKey,
        query: trimmed,
        max_results: maxResults,
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 429 || response.status === 402 || response.status === 432 || response.status === 433) {
      this.quotaExhausted = true;
      console.warn(`[TavilySearch] Quota or rate limit hit (HTTP ${response.status}).`);
      return [];
    }

    if (!response.ok) {
      console.warn(`[TavilySearch] Request failed with HTTP ${response.status}.`);
      return [];
    }

    const data = (await response.json().catch(() => null)) as {
      results?: Array<{ title?: unknown; url?: unknown; content?: unknown; score?: unknown }>;
    } | null;

    if (!Array.isArray(data?.results)) return [];

    const hits: TavilySearchHit[] = [];
    for (const item of data.results) {
      const url = typeof item?.url === 'string' ? item.url.trim() : '';
      if (!/^https?:\/\//i.test(url)) continue;
      const title = typeof item?.title === 'string' && item.title.trim() ? item.title.trim() : url;
      const content = typeof item?.content === 'string' ? item.content.replace(/\s+/g, ' ').trim() : '';
      hits.push({
        title,
        url,
        link: url,
        snippet: content,
        content,
        score: typeof item?.score === 'number' ? item.score : undefined,
      });
    }
    return hits;
  }

  async extractUrl(url: string): Promise<string | null> {
    const trimmed = (url ?? '').trim();
    if (!this.apiKey || !/^https?:\/\//i.test(trimmed)) return null;

    const response = await this.fetchImpl(TAVILY_EXTRACT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this.apiKey,
        urls: [trimmed],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as {
      results?: Array<{ raw_content?: unknown; content?: unknown }>;
    } | null;
    const first = data?.results?.[0];
    const text =
      typeof first?.raw_content === 'string'
        ? first.raw_content
        : typeof first?.content === 'string'
          ? first.content
          : '';
    return text.trim() || null;
  }
}
