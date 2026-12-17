// electron/services/knowledge/profile/JdSourceResolver.ts
//
// Fetches and extracts clean readable job-description text from a URL.
// Uses Tavily's extractUrl when available, with a direct HTTP fetch + HTML strip
// fallback (guarded against private/loopback URLs). Cross-platform.

const PRIVATE_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[::1\])/i;

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ResolvedJdSource {
  text: string;
  sourceUrl: string;
  method: 'tavily' | 'fetch';
}

export async function resolveFromUrl(
  url: string,
  provider?: { extractUrl?: (u: string) => Promise<string | null> } | null,
  _hint?: string,
): Promise<ResolvedJdSource | null> {
  const trimmed = (url ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (PRIVATE_HOST_RE.test(parsed.hostname)) return null;

  if (provider && typeof provider.extractUrl === 'function') {
    try {
      const extracted = await provider.extractUrl(trimmed);
      if (typeof extracted === 'string' && extracted.trim().length >= 120) {
        return { text: extracted.trim(), sourceUrl: trimmed, method: 'tavily' };
      }
    } catch (err: any) {
      console.warn('[JdSourceResolver] Provider extractUrl failed, trying direct fetch:', err?.message ?? err);
    }
  }

  try {
    const res = await fetch(trimmed, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MyCue/1.0)',
        Accept: 'text/html,text/plain;q=0.9',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const raw = await res.text();
    const text = stripHtmlToText(raw);
    if (text.length < 120) return null;
    return { text: text.slice(0, 30_000), sourceUrl: trimmed, method: 'fetch' };
  } catch {
    return null;
  }
}
