// Web research for agents that have no search of their own: fetch a page as readable text, and search the web without an account.
// Reads only (GET). It refuses anything that is not plain http(s) to a public address, so a page cannot aim it at the Mac's own
// services (localhost, the router, cloud metadata). Whatever comes back is untrusted text, wrapped and labelled as such (ADR 0011).
import { isIP } from "node:net";

export class WebError extends Error {}
export const MAX_FETCH_BYTES = 2_000_000;
export const FETCH_TIMEOUT_MS = 15_000;

export type Fetcher = (url: string, init: { signal: AbortSignal; headers: Record<string, string>; redirect: "manual" }) => Promise<Response>;
export type Resolver = (host: string) => Promise<string[]>;

/** True for addresses that must never be fetched: loopback, private, link-local, carrier-grade NAT, multicast, unspecified. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    if (s.startsWith("::ffff:")) return isPrivateAddress(s.slice(7));
    return /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith("ff");
  }
  return true;
}

const defaultResolver: Resolver = async (host) => {
  const dns = await import("node:dns/promises");
  const r = await dns.lookup(host, { all: true });
  return r.map((x) => x.address);
};

/** Throws WebError unless the URL is http(s) and every address it resolves to is public. */
export async function checkUrl(raw: string, resolve: Resolver = defaultResolver): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new WebError("That is not a web address."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new WebError("Only http and https addresses can be opened.");
  if (u.username || u.password) throw new WebError("Addresses with a login in them are refused.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new WebError("That address is on this Mac or its network, not the web.");
  const addrs = isIP(host) ? [host] : await resolve(host).catch(() => { throw new WebError("That address could not be found."); });
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new WebError("That address is on this Mac or its network, not the web.");
  return u;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});

/** Readable text from HTML: scripts and styles gone, block tags become line breaks, links keep their address. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim());
  let s = html.replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const label = inner.replace(/<[^>]+>/g, "").trim();
    return label && /^https?:/i.test(href) ? `${label} (${href})` : label;
  });
  s = s.replace(/<\/?(p|div|section|article|header|footer|main|li|ul|ol|tr|table|h[1-6]|br|hr|blockquote|pre)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "");
  const text = decode(s).replace(/[ \t\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text };
}

export interface Page { url: string; status: number; contentType: string; title: string; text: string; truncated: boolean }

export class Web {
  constructor(private o: { fetch?: Fetcher; resolve?: Resolver; searchBase?: string } = {}) {}
  private get f(): Fetcher { return this.o.fetch ?? ((url, init) => fetch(url, init)); }

  /** GET with up to 4 redirects, each one checked again, a size cap, and a timeout. */
  async get(raw: string, accept = "text/html,text/plain,application/json;q=0.9,*/*;q=0.5"): Promise<Page> {
    let url = (await checkUrl(raw, this.o.resolve)).toString();
    for (let hop = 0; hop < 5; hop++) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await this.f(url, { signal: ac.signal, redirect: "manual", headers: { "user-agent": "Belay/0.2 (+local research)", accept } });
        if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
          if (hop === 4) throw new WebError("Too many redirects.");
          url = (await checkUrl(new URL(res.headers.get("location")!, url).toString(), this.o.resolve)).toString();
          continue;
        }
        const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (contentType && !/^(text\/|application\/(json|xml|xhtml|rss|atom|ld\+json))/.test(contentType)) throw new WebError(`That is ${contentType}, not a page of text. Download it with the browser if you need it.`);
        const reader = res.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0, truncated = false;
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > MAX_FETCH_BYTES) { chunks.push(value.slice(0, value.length - (size - MAX_FETCH_BYTES))); truncated = true; await reader.cancel().catch(() => undefined); break; }
          chunks.push(value);
        }
        const body = Buffer.concat(chunks).toString("utf8");
        const isHtml = contentType.includes("html") || /^\s*<(!doctype|html)/i.test(body);
        const { title, text } = isHtml ? htmlToText(body) : { title: "", text: body.trim() };
        return { url, status: res.status, contentType, title, text, truncated };
      } catch (e) {
        if (e instanceof WebError) throw e;
        throw new WebError(ac.signal.aborted ? "The page took too long to answer." : "The page could not be loaded.");
      } finally { clearTimeout(timer); }
    }
    throw new WebError("Too many redirects.");
  }

  /** A web search with no account or key, through DuckDuckGo's plain-HTML page. UNVERIFIED against the live page: if its markup changes this returns nothing and says so. */
  async search(query: string, limit = 8): Promise<{ title: string; url: string; snippet: string }[]> {
    const base = this.o.searchBase ?? "https://html.duckduckgo.com/html/";
    const page = await this.getRaw(`${base}?q=${encodeURIComponent(query)}`);
    const out: { title: string; url: string; snippet: string }[] = [];
    const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class="[^"]*result__a|$)/gi;
    for (let m = re.exec(page); m && out.length < limit; m = re.exec(page)) {
      let href = decode(m[1]!);
      const wrapped = href.match(/[?&]uddg=([^&]+)/);
      if (wrapped) href = decodeURIComponent(wrapped[1]!);
      if (href.startsWith("//")) href = `https:${href}`;
      if (!/^https?:\/\//i.test(href)) continue;
      const snip = m[3]!.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/i)?.[1] ?? "";
      out.push({ title: decode(m[2]!.replace(/<[^>]+>/g, "")).trim(), url: href, snippet: decode(snip.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() });
    }
    return out;
  }

  private async getRaw(url: string): Promise<string> {
    const u = await checkUrl(url, this.o.resolve);
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await this.f(u.toString(), { signal: ac.signal, redirect: "manual", headers: { "user-agent": "Belay/0.2 (+local research)", accept: "text/html" } });
      if (!res.ok) throw new WebError(`The search service answered ${res.status}.`);
      return (await res.text()).slice(0, MAX_FETCH_BYTES);
    } catch (e) {
      if (e instanceof WebError) throw e;
      throw new WebError("The search could not be reached.");
    } finally { clearTimeout(t); }
  }
}
