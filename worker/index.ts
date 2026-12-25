import { getBacklinkEngineStatus, importCompetitorBacklinkCsv, runBacklinkEngineDaily } from "./backlink-engine.js"
interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

interface D1Result<T> { results: T[]; success: boolean }
interface D1Statement {
  bind(...values: unknown[]): D1Statement
  run(): Promise<unknown>
  all<T>(): Promise<D1Result<T>>
}
interface D1Database { prepare(query: string): D1Statement }
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  API_RATE_LIMITER: RateLimitBinding
  TRANSFER_RATE_LIMITER: RateLimitBinding
  BENCHMARK_RATE_LIMITER: RateLimitBinding
  BENCHMARKS_DB: D1Database
  AFFILIATE_ADMIN_PASSWORD?: string
  AFFILIATE_SESSION_SECRET?: string
  BACKLINK_ENGINE_ENABLED?: string
  BACKLINK_COMPETITORS?: string
  BACKLINK_DISCOVERY_FEEDS?: string
}

const noStore = { "Cache-Control": "no-store, no-cache, must-revalidate", "X-Content-Type-Options": "nosniff" }

type NewsItem = { id: string; title: string; summary: string; source_name: string; article_url: string; image_url: string | null; published_at: string; category: string }
const NEWS_FEEDS = [
  "https://www.theverge.com/rss/index.xml",
  "https://techcrunch.com/feed/",
  "https://feeds.arstechnica.com/arstechnica/index",
  "https://www.engadget.com/rss.xml",
  "https://www.wired.com/feed/rss",
  "https://www.cnet.com/rss/news/",
  "https://www.pcmag.com/feeds/news",
  "https://www.tomshardware.com/feeds/all",
  "https://www.androidauthority.com/feed/",
  "https://9to5google.com/guides/rss/",
  "https://feeds.macrumors.com/MacRumors-All",
  "https://www.notebookcheck.net/News.152.100.html?&format=rss",
  "https://www.bleepingcomputer.com/feed/",
  "https://blog.cloudflare.com/rss/",
  "https://www.cisa.gov/cybersecurity-advisories/all.xml",
]
function decodeNewsEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity: string) => {
    const key = entity.toLowerCase()
    if (key === "amp") return "&"
    if (key === "lt") return "<"
    if (key === "gt") return ">"
    if (key === "quot") return '"'
    if (key === "apos") return "'"
    if (key === "nbsp") return " "
    const code = key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
  })
}
function cleanNewsText(value: string): string {
  return decodeNewsEntities(value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 500)
}
function xmlNewsField(block: string, name: string): string {
  const match = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + "\\s*>", "i"))
  return match?.[1] ?? ""
}
function classifyNews(value: string): string {
  const text = value.toLowerCase()
  if (/smartphone|iphone|android phone|pixel phone|galaxy phone|mobile handset|tablet|ipad|wearable|smartwatch/.test(text)) return "Phones & Tablets"
  if (/laptop|notebook|chromebook|desktop pc|gaming pc|mini pc|macbook/.test(text)) return "PCs & Laptops"
  if (/gpu|cpu|processor|graphics card|motherboard|ram|ssd|semiconductor|chipmaker|chipset/.test(text)) return "PC Hardware & Chips"
  if (/headphone|earbud|smart tv|television|camera|monitor|keyboard|mouse|gadget|consumer electronics/.test(text)) return "Gadgets & Electronics"
  if (/cyber|ransomware|malware|phishing|breach|vulnerability|cisa|security/.test(text)) return "Cybersecurity"
  if (/5g|6g|telecom|mobile network|carrier|spectrum|broadband|fiber|fibre|isp|satellite internet|starlink|wi-?fi|router|wireless|network|internet outage/.test(text)) return "Internet & Connectivity"
  if (/artificial intelligence|\bai\b|machine learning|large language model|robot|automation/.test(text)) return "AI & Robotics"
  if (/game|gaming|playstation|xbox|nintendo|steam deck/.test(text)) return "Gaming"
  if (/app |apps |software|windows|macos|linux|android|ios|operating system|browser|open source/.test(text)) return "Software & Apps"
  if (/electric vehicle|\bev\b|autonomous driving|self-driving|battery technology/.test(text)) return "Automotive Technology"
  if (/spacecraft|rocket|satellite launch| nasa |spacex|space technology/.test(text)) return "Space Technology"
  return "General Technology"
}
function isIrrelevantNewsHeadline(title: string, summary: string): boolean {
  const text = (title + " " + summary).toLowerCase()
  // Broad publisher feeds can include puzzle/editorial content unrelated to technology.
  return /\b(wordle|nyt strands|strands hint|nyt connections|connections hint|crossword clue|crossword answers?|spelling bee hints?|sudoku|daily puzzle)\b/.test(text)
    || /\b(hint|clue|answer|solution)\b/.test(title.toLowerCase()) && /\b(wordle|strands|connections|crossword|spelling bee|sudoku)\b/.test(text)
}
function sourceNameFromUrl(value: string): string {
  try { return new URL(value).hostname.replace(/^www\./, "") } catch { return "Publisher" }
}
async function newsId(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))
  return Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("")
}
async function readNewsResponseText(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("Content-Length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel()
    throw new Error("Publisher response exceeded the " + maxBytes + " byte safety limit")
  }
  if (!response.body) return ""
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel()
        throw new Error("Publisher response exceeded the " + maxBytes + " byte safety limit")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function isNewsFeedDocument(xml: string): boolean {
  // Validate nested XML elements and require one supported feed document root.
  const document = xml.replace(/^\uFEFF/, "")
  const stack: string[] = []
  let index = 0
  let rootName = ""
  let rootClosed = false
  let sawDoctype = false
  while (index < document.length) {
    if (document[index] !== "<") {
      const next = document.indexOf("<", index)
      const text = document.slice(index, next < 0 ? document.length : next)
      if (stack.length === 0 && text.trim()) return false
      if (text.includes("]]>")) return false
      index = next < 0 ? document.length : next
      continue
    }
    if (document.startsWith("<!--", index)) {
      const end = document.indexOf("-->", index + 4)
      if (end < 0 || document.slice(index + 4, end).includes("--")) return false
      index = end + 3
      continue
    }
    if (document.startsWith("<![CDATA[", index)) {
      if (stack.length === 0) return false
      const end = document.indexOf("]]>", index + 9)
      if (end < 0) return false
      index = end + 3
      continue
    }
    if (document.startsWith("<?", index)) {
      const end = document.indexOf("?>", index + 2)
      if (end < 0) return false
      index = end + 2
      continue
    }
    if (/^<!DOCTYPE\b/i.test(document.slice(index))) {
      if (stack.length !== 0 || rootName || sawDoctype) return false
      let cursor = index + 9
      let quote = ""
      let subsetDepth = 0
      for (; cursor < document.length; cursor++) {
        const char = document[cursor]
        if (quote) {
          if (char === quote) quote = ""
        } else if (char === '"' || char === "'") quote = char
        else if (char === "[") subsetDepth++
        else if (char === "]") subsetDepth--
        else if (char === ">" && subsetDepth === 0) break
        if (subsetDepth < 0) return false
      }
      if (cursor >= document.length || quote || subsetDepth !== 0) return false
      sawDoctype = true
      index = cursor + 1
      continue
    }
    if (document.startsWith("<!", index)) return false
    if (document.startsWith("</", index)) {
      const match = document.slice(index).match(/^<\/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*>/)
      if (!match || stack.pop() !== match[1]) return false
      index += match[0].length
      if (stack.length === 0) rootClosed = true
      continue
    }
    let cursor = index + 1
    let quote = ""
    for (; cursor < document.length; cursor++) {
      const char = document[cursor]
      if (quote) {
        if (char === quote) quote = ""
      } else if (char === '"' || char === "'") quote = char
      else if (char === ">") break
    }
    if (cursor >= document.length || quote) return false
    const body = document.slice(index + 1, cursor)
    const opening = body.match(/^([A-Za-z_:][A-Za-z0-9_.:-]*)(?=\s|\/|$)/)
    if (!opening || rootClosed) return false
    const name = opening[1]
    const selfClosing = /\/\s*$/.test(body)
    if (stack.length === 0) {
      if (rootName || !["rss", "feed", "rdf:RDF", "RDF"].includes(name) || selfClosing) return false
      rootName = name
    }
    if (!selfClosing) stack.push(name)
    else if (stack.length === 0) return false
    index = cursor + 1
  }
  return Boolean(rootName && rootClosed && stack.length === 0)
}async function ingestNewsFeed(feedUrl: string, env: Env): Promise<number> {
  const response = await fetch(feedUrl, { headers: { "User-Agent": "TEZZ-CONNECT-NewsBot/1.0 (+https://tezzconnect.online/news)", "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error("Feed returned HTTP " + response.status)
  const xml = await readNewsResponseText(response, 2_000_000)
  // Empty feeds are valid, but malformed documents and HTML error pages are not.
  if (!isNewsFeedDocument(xml)) throw new Error("Publisher response was not a valid RSS or Atom feed")
  const rss = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map(match => match[0])
  const entries = rss.length ? rss : [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map(match => match[0])
  let inserted = 0
  for (const block of entries.slice(0, 80)) {
    const title = cleanNewsText(xmlNewsField(block, "title"))
    const summary = cleanNewsText(xmlNewsField(block, "description") || xmlNewsField(block, "summary") || xmlNewsField(block, "content"))
    if (isIrrelevantNewsHeadline(title, summary)) continue
    const linkTag = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i)
    const rawLink = xmlNewsField(block, "link") || linkTag?.[1] || xmlNewsField(block, "guid")
    const articleUrl = decodeNewsEntities(rawLink.replace(/<!\[CDATA\[|\]\]>/g, "").trim())
    const mediaImage = block.match(/<(?:media:content|media:thumbnail|enclosure|itunes:image|image)\b[^>]*(?:url|href)=[\"']([^\"']+)[\"'][^>]*>/i)
    const nestedImageUrl = xmlNewsField(xmlNewsField(block, "image"), "url")
    const htmlContent = [xmlNewsField(block, "description"), xmlNewsField(block, "content:encoded"), xmlNewsField(block, "summary"), xmlNewsField(block, "content")].join(" ")
    const imageTag = htmlContent.match(/<(?:img|source)\b[^>]*>/i)?.[0] || ""
    const htmlImage = imageTag.match(/(?:src|data-src|data-original|data-lazy-src|srcset)=[\"']([^\"']+)[\"']/i)
    const rawImage = mediaImage?.[1] || nestedImageUrl || htmlImage?.[1]?.split(",")[0]?.trim().split(/\s+/)[0] || ""
    const imageUrl = rawImage.startsWith("//") ? "https:" + rawImage : rawImage.startsWith("http://") ? "https://" + rawImage.slice(7) : rawImage
    const rawDate = xmlNewsField(block, "pubDate") || xmlNewsField(block, "published") || xmlNewsField(block, "updated") || xmlNewsField(block, "dc:date")
    const published = new Date(cleanNewsText(rawDate))
    if (!title || !/^https:\/\//i.test(articleUrl) || !Number.isFinite(published.getTime())) continue
    const age = Date.now() - published.getTime()
    if (age < -30 * 60 * 1000 || age > 72 * 60 * 60 * 1000) continue
    const id = await newsId(articleUrl)
    const safeImageUrl = imageUrl && /^https:\/\//i.test(imageUrl) ? imageUrl.slice(0, 2048) : null
    const result = await env.BENCHMARKS_DB.prepare("INSERT INTO news_items (id,title,summary,source_name,article_url,image_url,published_at,category,fetched_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(article_url) DO UPDATE SET image_url=COALESCE(excluded.image_url,news_items.image_url),fetched_at=excluded.fetched_at")
      .bind(id, title.slice(0, 240), summary.slice(0, 360), sourceNameFromUrl(feedUrl), articleUrl.slice(0, 2048), safeImageUrl, published.toISOString(), classifyNews(title + " " + summary), new Date().toISOString()).run() as { meta?: { changes?: number } }
    if (result.meta?.changes) inserted += result.meta.changes
  }
  return inserted
}
const NEWS_ARTICLE_HOSTS = [
  "theverge.com",
  "techcrunch.com",
  "arstechnica.com",
  "engadget.com",
  "wired.com",
  "cnet.com",
  "pcmag.com",
  "tomshardware.com",
  "androidauthority.com",
  "9to5google.com",
  "macrumors.com",
  "notebookcheck.net",
  "bleepingcomputer.com",
  "cloudflare.com",
  "cisa.gov",
]

function isAllowedNewsArticleUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "")
    const allowed = NEWS_ARTICLE_HOSTS.some(domain => hostname === domain || hostname.endsWith("." + domain))
    return allowed ? url : null
  } catch {
    return null
  }
}
async function fetchNewsOpenGraphImage(articleUrl: string): Promise<string | null> {
  try {
    let currentUrl = isAllowedNewsArticleUrl(articleUrl)
    if (!currentUrl) return null
    let response: Response | null = null
    // Do not let publisher-controlled article links redirect this Worker to an
    // unrelated or internal host. Validate every hop against known publisher domains.
    for (let redirects = 0; redirects <= 3; redirects++) {
      response = await fetch(currentUrl.toString(), {
        redirect: "manual",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; TEZZ-CONNECT-NewsBot/1.0; +https://tezzconnect.online/news)", "Accept": "text/html" },
        signal: AbortSignal.timeout(6500),
      })
      if (![301, 302, 303, 307, 308].includes(response.status)) break
      const location = response.headers.get("Location")
      if (!location || redirects === 3) return null
      const nextUrl = isAllowedNewsArticleUrl(new URL(location, currentUrl).toString())
      if (!nextUrl) return null
      currentUrl = nextUrl
    }
    if (!response?.ok) return null
    const html = await readNewsResponseText(response, 350_000)
    const resolveImage = (value: string): string | null => {
      const candidate = decodeNewsEntities(value).trim().split(",")[0].trim().split(/\s+/)[0]
      if (!candidate) return null
      try {
        const resolved = new URL(candidate, currentUrl)
        return resolved.protocol === "https:" ? resolved.toString().slice(0, 2048) : null
      } catch { return null }
    }
    // Parse metadata attributes independent of their order and support both quote styles.
    for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
      const tag = match[0]
      const key = tag.match(/\b(?:property|name)\s*=\s*(["'])(.*?)\1/i)?.[2]?.toLowerCase()
      if (!key || !["og:image", "og:image:url", "twitter:image", "twitter:image:src"].includes(key)) continue
      const value = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2]
      if (value) {
        const image = resolveImage(value)
        if (image) return image
      }
    }
    // Accept publisher image_src and preload links when social metadata is absent.
    for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
      const tag = match[0]
      const rel = tag.match(/\brel\s*=\s*(["'])(.*?)\1/i)?.[2]?.toLowerCase() || ""
      const as = tag.match(/\bas\s*=\s*(["'])(.*?)\1/i)?.[2]?.toLowerCase() || ""
      if (rel.includes("image_src") || (rel.includes("preload") && as === "image")) {
        const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2]
        if (href) {
          const image = resolveImage(href)
          if (image) return image
        }
      }
    }
    // Some publishers expose the lead image only through JSON-LD Article metadata.
    for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const data = JSON.parse(match[2]) as Record<string, unknown>
        const queue: unknown[] = [data]
        while (queue.length) {
          const item = queue.shift()
          if (Array.isArray(item)) { queue.push(...item); continue }
          if (!item || typeof item !== "object") continue
          const record = item as Record<string, unknown>
          const imageValue = record.image
          const candidates = typeof imageValue === "string" ? [imageValue] : Array.isArray(imageValue) ? imageValue : imageValue && typeof imageValue === "object" ? [imageValue] : []
          for (const candidate of candidates) {
            const value = typeof candidate === "string" ? candidate : candidate && typeof candidate === "object" && "url" in candidate ? String((candidate as {url:unknown}).url) : ""
            const image = value ? resolveImage(value) : null
            if (image) return image
          }
          if (record["@graph"]) queue.push(record["@graph"])
        }
      } catch { /* Ignore invalid publisher JSON-LD. */ }
    }
    // Last-resort canonical image link or first substantial article image.
    const imageSource = html.match(/<link\b(?=[^>]*\brel\s*=\s*["'][^"']*image_src)(?=[^>]*\bhref\s*=\s*["']([^"']+)["'])[^>]*>/i)?.[1]
      || html.match(/<img\b(?=[^>]*\b(?:src|data-src)\s*=\s*["']([^"']+)["'])[^>]*>/i)?.[1]
    return imageSource ? resolveImage(imageSource) : null
  } catch {
    return null
  }
}
async function enrichNewsImages(env: Env): Promise<void> {
  // Thumbnail enrichment is best-effort and must never delay the News API response.
  const missingImages = await env.BENCHMARKS_DB.prepare("SELECT id,article_url FROM news_items WHERE image_url IS NULL AND published_at >= ? ORDER BY published_at DESC LIMIT 24").bind(new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()).all<{id:string;article_url:string}>()
  let imageFallbacksFound = 0
  for (let offset = 0; offset < missingImages.results.length; offset += 4) {
    const batch = missingImages.results.slice(offset, offset + 4)
    const found = await Promise.allSettled(batch.map(async item => {
      const imageUrl = await fetchNewsOpenGraphImage(item.article_url)
      if (imageUrl) {
        await env.BENCHMARKS_DB.prepare("UPDATE news_items SET image_url=? WHERE id=? AND image_url IS NULL").bind(imageUrl, item.id).run()
        return true
      }
      return false
    }))
    imageFallbacksFound += found.filter(result => result.status === "fulfilled" && result.value).length
  }
  console.log(JSON.stringify({ event: "news_image_enrichment", attempted: missingImages.results.length, found: imageFallbacksFound }))
}

async function runNewsRefresh(env: Env, context: ExecutionContext): Promise<void> {
  // Record the start time so an older overlapping refresh cannot overwrite a newer result.
  // The API bootstrap uses this shared timestamp to avoid redundant publisher fetches.
  const attemptAt = new Date().toISOString()
  await env.BENCHMARKS_DB.prepare("INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at")
    .bind(attemptAt).run()
  const results = await Promise.allSettled(NEWS_FEEDS.map(feed => ingestNewsFeed(feed, env)))
  const inserted = results.reduce((sum, result) => sum + (result.status === "fulfilled" ? result.value : 0), 0)
  const failedFeeds = results.flatMap((result, index) => result.status === "rejected"
    ? [new URL(NEWS_FEEDS[index]).hostname]
    : [])
  const feedResults = results.map((result, index) => ({
    publisher: new URL(NEWS_FEEDS[index]).hostname,
    status: result.status === "fulfilled" ? "success" : "failed",
    inserted: result.status === "fulfilled" ? result.value : 0,
  }))
  const successful = results.filter(result => result.status === "fulfilled").length
  const failed = failedFeeds.length
  const healthStatus = successful === 0 ? "failed" : failed === 0 ? "healthy" : "partial"
  const completedAt = new Date().toISOString()
  // A fulfilled feed is successful even when it inserted zero new stories.
  // Only a fully healthy refresh advances last_successful_at; partial/failed runs preserve it.
  await env.BENCHMARKS_DB.prepare("UPDATE news_feed_state SET last_completed_at=?,total_publishers=?,successful_publishers=?,failed_publishers=?,health_status=?,last_successful_at=CASE WHEN ? = ? THEN ? ELSE last_successful_at END WHERE id=1 AND last_attempt_at=?")
    .bind(completedAt, NEWS_FEEDS.length, successful, failed, healthStatus, successful, NEWS_FEEDS.length, completedAt, attemptAt).run()
  console.log(JSON.stringify({ event: "news_refresh", inserted, feeds: NEWS_FEEDS.length, failed, failedPublishers: failedFeeds, publisherResults: feedResults }))
  await env.BENCHMARKS_DB.prepare("DELETE FROM news_items WHERE published_at < ?").bind(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()).run()
  // Cloudflare keeps this bounded best-effort task alive after the response.
  context.waitUntil(enrichNewsImages(env).catch(error => {
    console.error(JSON.stringify({ event: "news_image_enrichment_error", error: error instanceof Error ? error.message : "unknown" }))
  }))
}


function json(message: string, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, message }), {
    status,
    headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" },
  })
}

type AffiliateSessionPayload = { exp: number }

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

async function hmac(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)))
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("Cookie") ?? ""
  for (const part of cookie.split(";")) {
    const index = part.indexOf("=")
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim()
  }
  return null
}

async function hasAffiliateSession(request: Request, env: Env): Promise<boolean> {
  const secret = env.AFFILIATE_SESSION_SECRET ?? ""
  const token = cookieValue(request, "tezz_affiliate_session")
  if (secret.length < 32 || !token) return false
  try {
    const [payloadPart, signaturePart, extra] = token.split(".")
    if (!payloadPart || !signaturePart || extra) return false
    const expected = await hmac(payloadPart, secret)
    if (!constantTimeEqual(expected, decodeBase64Url(signaturePart))) return false
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadPart))) as AffiliateSessionPayload
    return Number.isInteger(payload.exp) && payload.exp > Math.floor(Date.now() / 1000)
  } catch { return false }
}

function sameOrigin(request: Request): boolean {
  return request.headers.get("Origin") === "https://tezzconnect.online"
}

async function handleAffiliateSession(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    return affiliateJson({ ok: true, authenticated: await hasAffiliateSession(request, env) })
  }
  if (request.method !== "POST") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
  if (!sameOrigin(request)) return affiliateJson({ ok: false, message: "Invalid request origin." }, 403)
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown"
  const limit = await env.API_RATE_LIMITER.limit({ key: "affiliate-login:" + ip })
  if (!limit.success) return affiliateJson({ ok: false, message: "Too many login attempts. Try again later." }, 429)
  const password = env.AFFILIATE_ADMIN_PASSWORD ?? ""
  const secret = env.AFFILIATE_SESSION_SECRET ?? ""
  if (password.length < 16 || secret.length < 32) return affiliateJson({ ok: false, message: "Affiliate manager secrets are not configured." }, 503)
  let body: { password?: string; action?: string }
  try { body = await request.json() as typeof body } catch { return affiliateJson({ ok: false, message: "Invalid JSON." }, 400) }
  if (body.action === "logout") {
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "tezz_affiliate_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict" } })
  }
  if (typeof body.password !== "string" || body.password.length > 256) return affiliateJson({ ok: false, message: "Enter your admin password." }, 400)
  const [expected, supplied] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(password)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.password)),
  ])
  if (!constantTimeEqual(new Uint8Array(expected), new Uint8Array(supplied))) return affiliateJson({ ok: false, message: "Incorrect password." }, 401)
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60 })))
  const signature = base64UrlEncode(await hmac(payload, secret))
  return new Response(JSON.stringify({ ok: true, authenticated: true }), { status: 200, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "tezz_affiliate_session=" + payload + "." + signature + "; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Strict" } })
}


type AffiliateProduct = { id: string; name: string; url: string; image_data: string; position: number; active: number; updated_at: string }

function decodeBase64Url(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

function affiliateJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "https://tezzconnect.online" } })
}

async function handleBlogAffiliates(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    const rows = await env.BENCHMARKS_DB.prepare("SELECT id,name,url,image_data,position FROM blog_affiliate_products WHERE active=1 ORDER BY position ASC, updated_at DESC").all<Omit<AffiliateProduct, "active" | "updated_at">>()
    return affiliateJson({ ok: true, products: rows.results.map(row => ({ id: row.id, name: row.name, url: row.url, image: row.image_data, position: row.position })) })
  }
  if (!await hasAffiliateSession(request, env)) return affiliateJson({ ok: false, message: "Authentication required." }, 401)
  if (!sameOrigin(request)) return affiliateJson({ ok: false, message: "Invalid request origin." }, 403)
  if (request.method === "DELETE") {
    let body: { id?: string }
    try { body = await request.json() as { id?: string } } catch { return affiliateJson({ ok: false, message: "Invalid JSON." }, 400) }
    if (!body.id || body.id.length > 80) return affiliateJson({ ok: false, message: "Invalid product ID." }, 400)
    await env.BENCHMARKS_DB.prepare("DELETE FROM blog_affiliate_products WHERE id=?").bind(body.id).run()
    return affiliateJson({ ok: true })
  }
  if (request.method !== "POST") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
  const length = Number(request.headers.get("Content-Length") || 0)
  if (length > 260000) return affiliateJson({ ok: false, message: "Request is too large." }, 413)
  let body: { id?: string; name?: string; url?: string; image?: string }
  try { body = await request.json() as typeof body } catch { return affiliateJson({ ok: false, message: "Invalid JSON." }, 400) }
  if (!body.id || body.id.length > 80 || !body.name || body.name.trim().length > 120 ||
      !body.url || body.url.length > 2048 || !body.image || body.image.length > 180000 ||
      !body.image.startsWith("data:image/webp;base64,") || !/^[A-Za-z0-9+/=]+$/.test(body.image.slice(23))) {
    return affiliateJson({ ok: false, message: "Check the product name, Amazon URL and compressed WebP image (maximum 150 KB)." }, 400)
  }
  let productUrl: URL
  try { productUrl = new URL(body.url) } catch { return affiliateJson({ ok: false, message: "Invalid product URL." }, 400) }
  if (productUrl.protocol !== "https:" || !(productUrl.hostname === "amazon.in" || productUrl.hostname === "www.amazon.in" || productUrl.hostname.endsWith(".amazon.in") || productUrl.hostname === "amazon.com" || productUrl.hostname === "www.amazon.com" || productUrl.hostname.endsWith(".amazon.com") || productUrl.hostname === "link.amazon" || productUrl.hostname.endsWith(".link.amazon") || productUrl.hostname === "amzn.to")) return affiliateJson({ ok: false, message: "Use a valid HTTPS Amazon.in or Amazon.com product link." }, 400)
  const existing = await env.BENCHMARKS_DB.prepare("SELECT id FROM blog_affiliate_products WHERE id=?").bind(body.id).all<{id:string}>()
  const now = new Date().toISOString()
  if (existing.results.length) {
    await env.BENCHMARKS_DB.prepare("UPDATE blog_affiliate_products SET name=?,url=?,image_data=?,updated_at=? WHERE id=?").bind(body.name.trim(), productUrl.toString(), body.image, now, body.id).run()
  } else {
    const count = await env.BENCHMARKS_DB.prepare("SELECT COUNT(*) AS total FROM blog_affiliate_products").all<{total:number}>()
    if ((count.results[0]?.total ?? 0)  >= 12) return affiliateJson({ ok: false, message: "Product limit reached (12)." }, 400)
    const position = count.results[0]?.total ?? 0
    await env.BENCHMARKS_DB.prepare("INSERT INTO blog_affiliate_products(id,name,url,image_data,position,active,updated_at) VALUES(?,?,?,?,?,1,?)").bind(body.id, body.name.trim(), productUrl.toString(), body.image, position, now).run()
  }
  return affiliateJson({ ok: true })
}

const app: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if ((url.pathname === "/api/backlink-engine/import/bing" || url.pathname === "/api/backlink-engine/import/csv")) {
      if (request.method !== "POST") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
      if (!sameOrigin(request)) return affiliateJson({ ok: false, message: "Invalid request origin." }, 403)
      if (!await hasAffiliateSession(request, env)) return affiliateJson({ ok: false, message: "Authentication required." }, 401)
      const length = Number(request.headers.get("Content-Length") || 0)
      if (length > 1_100_000) return affiliateJson({ ok: false, message: "CSV exceeds the 1 MB limit." }, 413)
      let body: { csv?: string }
      try { body = await request.json() as typeof body } catch { return affiliateJson({ ok: false, message: "Send JSON containing the CSV text." }, 400) }
      if (typeof body.csv !== "string") return affiliateJson({ ok: false, message: "Missing CSV text." }, 400)
      try {
        const result = await importCompetitorBacklinkCsv(env.BENCHMARKS_DB, body.csv, (env.BACKLINK_COMPETITORS ?? "speedtest.net,fast.com").split(","))
        return affiliateJson({ ok: true, ...result })
      } catch (error) {
        return affiliateJson({ ok: false, message: error instanceof Error ? error.message : "CSV import failed." }, 400)
      }
    }
    if (url.pathname === "/backlink-admin" || url.pathname.startsWith("/backlink-admin/")) {
      if (!await hasAffiliateSession(request, env)) return new Response("Authentication required. Sign in at /affiliate-admin first.", { status: 401, headers: noStore })
      if (url.pathname === "/backlink-admin" || url.pathname === "/backlink-admin/") {
        // Let the static asset binding resolve the directory index directly.
        // Rewriting to /backlink-admin/index.html can trigger an asset
        // canonical redirect back to /backlink-admin/, re-entering this
        // Worker route and creating a redirect loop.
        return env.ASSETS.fetch(request)
      }
      // Protect direct requests to index.html and app.js as well as the friendly route.
      return env.ASSETS.fetch(request)
    }
    if (url.pathname === "/api/backlink-engine/approve" || url.pathname === "/api/backlink-engine/mark-placed") {
      if (request.method !== "POST") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
      if (!sameOrigin(request)) return affiliateJson({ ok: false, message: "Invalid request origin." }, 403)
      if (!await hasAffiliateSession(request, env)) return affiliateJson({ ok: false, message: "Authentication required." }, 401)
      let body: { domain?: string }
      try { body = await request.json() as typeof body } catch { return affiliateJson({ ok: false, message: "Invalid JSON." }, 400) }
      const domain = typeof body.domain === "string" ? body.domain.trim().toLowerCase() : ""
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return affiliateJson({ ok: false, message: "Invalid referring domain." }, 400)
      const approving = url.pathname.endsWith("/approve")
      const now = new Date().toISOString()
      const update = approving
        ? await env.BENCHMARKS_DB.prepare("UPDATE backlink_opportunities SET decision='approved_for_outreach',status='approved',acquisition_status='approved_for_editorial_outreach',review_reason='Human-approved; publisher contact remains manual' WHERE domain=? AND status='evaluated' AND decision='pending_review' RETURNING domain").bind(domain).all<{domain:string}>()
        : await env.BENCHMARKS_DB.prepare("UPDATE backlink_opportunities SET status='placed',acquisition_status='publisher_claimed_published',placed_at=?,review_reason='Publisher placement claimed; awaiting independent live-link verification' WHERE domain=? AND status='approved' AND decision='approved_for_outreach' RETURNING domain").bind(now,domain).all<{domain:string}>()
      if (!update.results.length) return affiliateJson({ ok: false, message: approving ? "Only evaluated prospects can be approved." : "Only approved prospects can be marked published." }, 409)
      await env.BENCHMARKS_DB.prepare("INSERT INTO backlink_engine_events(id,domain,event_type,details_json,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),domain,approving?"human_editorial_approval":"publisher_placement_claimed",JSON.stringify({source:"backlink_admin"}),now).run()
      return affiliateJson({ ok: true, domain, status: approving ? "approved" : "placed", message: approving ? "Editorial opportunity approved. Contact the publisher manually." : "Marked for independent live-link verification." })
    }
    if (url.pathname === "/api/backlink-engine/status") {
      if (request.method !== "GET") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
      if (!await hasAffiliateSession(request, env)) return affiliateJson({ ok: false, message: "Authentication required." }, 401)
      const settings = await env.BENCHMARKS_DB.prepare("SELECT activated_at FROM backlink_engine_settings WHERE id=1").all<{ activated_at: string }>()
      const activatedAt = settings.results[0]?.activated_at
      if (!activatedAt) return affiliateJson({ ok: false, message: "Backlink engine migration is not installed." }, 503)
      const status = await getBacklinkEngineStatus(env.BENCHMARKS_DB, activatedAt)
      return affiliateJson({ ok: true, enabled: env.BACKLINK_ENGINE_ENABLED === "true", ...status })
    }
    if (url.pathname === "/api/blog-affiliates/session") return handleAffiliateSession(request, env)
    if (url.pathname === "/api/blog-affiliates") {
      if (request.method !== "GET" && request.method !== "POST" && request.method !== "DELETE") return affiliateJson({ ok: false, message: "Method not allowed." }, 405)
      return handleBlogAffiliates(request, env)
    }
    if (url.pathname === "/affiliate-admin" || url.pathname === "/affiliate-admin/") {
      // Let the asset binding resolve the directory index from the original
      // request. Rewriting to index.html can canonical-redirect to the
      // directory URL and re-enter this Worker route indefinitely.
      return env.ASSETS.fetch(request)
    }
    // Consolidate HTTP and www variants onto the single HTTPS canonical host.
    if (url.hostname === "www.tezzconnect.online" ||
        (url.hostname === "tezzconnect.online" && url.protocol === "http:")) {
      url.protocol = "https:"
      url.hostname = "tezzconnect.online"
      return new Response(null, {
        status: 308,
        headers: { Location: url.toString(), "Cache-Control": "public, max-age=3600" },
      })
    }
    // Versioned public API. Legacy paths remain aliases during migration.
    const legacyApiAliases: Record<string, string> = {
      "/api/speed/ping": "/api/v1/speed/ping",
      "/api/speed/download": "/api/v1/speed/download",
      "/api/speed/upload": "/api/v1/speed/upload",
      "/api/network/edge": "/api/v1/network/info",
      "/api/services/check": "/api/v1/services/check",
    }
    const pathname = legacyApiAliases[url.pathname] ?? url.pathname
    const apiPath = pathname.startsWith("/api/v1/")

    // Receive CSP Report-Only diagnostics without storing raw browser URLs or payloads.
    if (url.pathname === "/api/csp-report") {
      if (request.method !== "POST") {
        return new Response(null, { status: 405, headers: { ...noStore, "Allow": "POST" } })
      }
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown"
      const reportLimit = await env.API_RATE_LIMITER.limit({ key: clientIp })
      if (!reportLimit.success) {
        return new Response(null, { status: 429, headers: { ...noStore, "Retry-After": "60" } })
      }
      const contentType = (request.headers.get("content-type") ?? "").toLowerCase()
      if (!contentType.includes("application/csp-report") &&
          !contentType.includes("application/reports+json") &&
          !contentType.includes("application/json")) {
        return new Response(null, { status: 415, headers: noStore })
      }
      const reader = request.body?.getReader()
      if (!reader) return new Response(null, { status: 400, headers: noStore })
      const chunks: Uint8Array[] = []
      let totalBytes = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          totalBytes += value.byteLength
          if (totalBytes > 16_384) {
            await reader.cancel()
            return new Response(null, { status: 413, headers: noStore })
          }
          chunks.push(value)
        }
      } catch {
        return new Response(null, { status: 400, headers: noStore })
      }
      const bytes = new Uint8Array(totalBytes)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      let parsed: unknown
      try { parsed = JSON.parse(new TextDecoder().decode(bytes)) } catch {
        return new Response(null, { status: 400, headers: noStore })
      }
      const reports = Array.isArray(parsed)
        ? parsed.slice(0, 10)
        : parsed && typeof parsed === "object"
          ? [(parsed as Record<string, unknown>)["csp-report"] ?? parsed]
          : []
      const safeOrigin = (value: unknown): string => {
        if (typeof value !== "string" || !value) return "unknown"
        try { return new URL(value).origin } catch {
          return ["inline", "eval", "wasm-eval", "data", "blob", "self"].includes(value) ? value : "other"
        }
      }
      const safeText = (value: unknown, max = 100): string =>
        typeof value === "string" ? value.slice(0, max).replace(/[\r\n\t]/g, " ") : "unknown"
      for (const item of reports) {
        if (!item || typeof item !== "object") continue
        const report = item as Record<string, unknown>
        const body = (report.body && typeof report.body === "object"
          ? report.body : report["csp-report"] && typeof report["csp-report"] === "object"
            ? report["csp-report"] : report) as Record<string, unknown>
        console.log(JSON.stringify({
          event: "csp_report_only",
          document_origin: safeOrigin(body.documentURL ?? body["document-uri"]),
          blocked_origin: safeOrigin(body.blockedURL ?? body["blocked-uri"]),
          effective_directive: safeText(body.effectiveDirective ?? body["effective-directive"]),
          violated_directive: safeText(body.violatedDirective ?? body["violated-directive"]),
          disposition: safeText(body.disposition),
          source_origin: safeOrigin(body.sourceFile ?? body["source-file"]),
          line: Number.isInteger(body.lineNumber ?? body["line-number"]) ? body.lineNumber ?? body["line-number"] : null,
        }))
      }
      return new Response(null, { status: 204, headers: noStore })
    }

    // Apply per-client limits at the edge before expensive API work.
    if (apiPath && pathname !== "/api/v1/health") {
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown"
      const generalLimit = await env.API_RATE_LIMITER.limit({ key: clientIp })
      if (!generalLimit.success) {
        return new Response(JSON.stringify({ ok: false, message: "API request limit reached. Please retry shortly." }), {
          status: 429,
          headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Retry-After": "60", "X-API-Version": "v1" },
        })
      }
      if (pathname === "/api/v1/speed/download" || pathname === "/api/v1/speed/upload") {
        const transferLimit = await env.TRANSFER_RATE_LIMITER.limit({ key: clientIp })
        if (!transferLimit.success) {
          return new Response(JSON.stringify({ ok: false, message: "Transfer test limit reached. Please retry in one minute." }), {
            status: 429,
            headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Retry-After": "60", "X-API-Version": "v1" },
          })
        }
      }
    }

    // Serve the expanded AI discovery index as a static text asset.
    if (url.pathname === "/llms-full.txt") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      return env.ASSETS.fetch(request)
    }

    // Agent discovery files are served explicitly so SPA fallback never returns HTML.
    if (url.pathname === "/llms.txt") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      const body = `# TEZZ CONNECT

TEZZ CONNECT is a free, browser-based internet performance toolkit and Internet Knowledge Hub. It helps people measure their browser-to-edge connection, understand network behaviour, and troubleshoot everyday connectivity issues.

## Main tools
- [Free internet speed test](https://tezzconnect.online/): measure download and upload throughput, plus browser-based HTTP response timing and variation.
- [Internet Doctor](https://tezzconnect.online/internet-doctor): investigate slow or unstable connections with practical checks and explanations.
- [Network tools](https://tezzconnect.online/tools): explore browser-accessible network and connection diagnostics.
- [Global Network](https://tezzconnect.online/global-network): view aggregate regional measurements from participating TEZZ CONNECT tests when sample thresholds are met.
- [About TEZZ CONNECT](https://tezzconnect.online/about): read about the project, measurement approach, privacy and limitations.

## Knowledge Hub and guides
- [Internet Knowledge Hub](https://tezzconnect.online/guides/): browse practical internet, Wi-Fi and networking guides.
- [Internet speed explained: Mbps, download and upload](https://tezzconnect.online/guides/internet-speed-explained/): understand speed units, throughput and household requirements.
- [Latency, ping and jitter explained](https://tezzconnect.online/guides/latency-and-jitter/): understand response time, variation and packet loss.
- [Improve Wi-Fi speed](https://tezzconnect.online/guides/improve-wifi-speed/): practical Wi-Fi placement and troubleshooting advice.
- [Upload speed explained](https://tezzconnect.online/guides/upload-speed-explained/): understand upstream throughput and common uses.
- [Internet speed for gaming](https://tezzconnect.online/guides/internet-speed-for-gaming/): understand latency, jitter, packet loss and stable gameplay.
- [What is the internet?](https://tezzconnect.online/guides/what-is-the-internet/): learn how devices and networks connect.
- [How the internet works](https://tezzconnect.online/guides/how-the-internet-works/): follow a website request across a network.
- [Internet connection troubleshooter](https://tezzconnect.online/guides/connection-troubleshooter/): work through common connection symptoms.
- [Home network planner](https://tezzconnect.online/guides/home-network-planner/): explore router, mesh, access point and Ethernet layouts.
- [Networking buying guides](https://tezzconnect.online/guides/networking-buying-guides/): understand routers, mesh systems, extenders and switches.
- [Interactive network lab](https://tezzconnect.online/guides/interactive-network-lab/): explore network behaviour through interactive examples.
- [Internet learning roadmap](https://tezzconnect.online/guides/internet-learning-roadmap/): follow a structured beginner-to-advanced learning path.
- [Networking glossary](https://tezzconnect.online/guides/networking-glossary/): look up common internet and networking terms.
- [Home Wi-Fi security checkup](https://tezzconnect.online/guides/wifi-security-checkup/): review common router and wireless security settings.
- [Wi-Fi signal simulator](https://tezzconnect.online/guides/wifi-signal-simulator/): explore illustrative router placement and signal conditions.

## Measurement methodology and limitations
- Download and upload measurements run in the visitor's browser against TEZZ CONNECT endpoints. They estimate throughput between that browser/device and the TEZZ CONNECT network edge; they are not a guaranteed measurement of every route or service on the public internet.
- Latency and jitter figures use browser-based HTTP request-and-response timing to the TEZZ CONNECT network edge. They are not ICMP ping measurements.
- Results can vary with device performance, browser activity, Wi-Fi signal and interference, local network use, routing, test server conditions and network congestion.
- A speed test is a time-specific sample. Repeat tests under comparable conditions before drawing conclusions.
- Regional benchmark summaries use opt-in completed TEZZ CONNECT tests, require explicit consent, aggregate by country and region, cover a recent seven-day window, and display a region only when at least 30 samples are available.
- Benchmark data describes participating TEZZ CONNECT tests. It is not a census of all users, ISPs or networks and does not guarantee an individual's service quality.
- TEZZ CONNECT does not expose a public MCP or autonomous-agent execution API.

## Site discovery
- [XML sitemap](https://tezzconnect.online/sitemap.xml)
- [Robots policy](https://tezzconnect.online/robots.txt)
- [About and privacy information](https://tezzconnect.online/about)
`
      return new Response(request.method === "HEAD" ? null : body, { status: 200, headers: { ...noStore, "Content-Type": "text/markdown; charset=utf-8" } })
    }

    if (url.pathname === "/.well-known/ard.json" || url.pathname === "/.well-known/ai-catalog.json") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      const body = JSON.stringify({ specVersion: "0.91", entries: [] })
      return new Response(request.method === "HEAD" ? null : body, { status: 200, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } })
    }

    // Serve robots.txt directly from the Worker so crawlers receive a plain-text
    // response independent of the static asset fallback.
    // Serve the repository sitemap through the static asset binding.
    // This keeps the live sitemap (including localized URLs and hreflang links)
    // in sync with public/sitemap.xml instead of maintaining a stale Worker copy.
    if (url.pathname === "/sitemap.xml") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      return env.ASSETS.fetch(request)
    }

    if (url.pathname === "/robots.txt") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      const body = `User-agent: *
Allow: /

# AI answer and search discovery crawlers
User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: Claude-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Perplexity-User
Allow: /

# Google-Extended is a control token; allowing it permits Gemini training and non-Search grounding.
User-agent: Google-Extended
Allow: /

# Bing index also supports Microsoft Copilot discovery.
User-agent: Bingbot
Allow: /

Sitemap: https://tezzconnect.online/sitemap.xml
Sitemap: https://tezzconnect.online/blog/sitemap.xml
`
      return new Response(request.method === "HEAD" ? null : body, {
        status: 200,
        headers: { ...noStore, "Content-Type": "text/plain; charset=utf-8" },
      })
    }


    if (pathname === "/api/v1/news") {
      if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405)
      try {
        const category = (url.searchParams.get("category") ?? "").trim().slice(0, 40)
        const requestedLimit = Number(url.searchParams.get("limit") ?? 60)
        const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(100, Math.floor(requestedLimit))) : 60
        const since = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString()
        // Preview deployments do not execute Cron Triggers. Use the shared refresh-attempt
        // timestamp so an empty refresh does not repeatedly trigger publisher requests.
        // The conditional upsert below remains the concurrency-safe 10-minute bootstrap lock.
        const feedState = await env.BENCHMARKS_DB.prepare("SELECT last_attempt_at FROM news_feed_state WHERE id=1").all<{last_attempt_at:string}>()
        const lastAttemptAt = feedState.results[0]?.last_attempt_at ? Date.parse(feedState.results[0].last_attempt_at) : 0
        const feedIsStale = !lastAttemptAt || !Number.isFinite(lastAttemptAt) || Date.now() - lastAttemptAt > 10 * 60 * 1000
        if (feedIsStale) {
          const now = new Date().toISOString()
          const lock = await env.BENCHMARKS_DB.prepare("INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at WHERE news_feed_state.last_attempt_at < ? RETURNING id")
            .bind(now, new Date(Date.now() - 10 * 60 * 1000).toISOString()).all<{id:number}>()
          if (lock.results.length) {
            try { await runNewsRefresh(env, context) }
            catch (error) { console.error(JSON.stringify({ event: "news_refresh_error", error: error instanceof Error ? error.message : "unknown" })) }
          }
        }
        const relevantNewsFilter = " AND lower(title || ' ' || summary) NOT LIKE '%wordle%' AND lower(title || ' ' || summary) NOT LIKE '%strands%' AND lower(title || ' ' || summary) NOT LIKE '%connections hint%' AND lower(title || ' ' || summary) NOT LIKE '%crossword clue%' AND lower(title || ' ' || summary) NOT LIKE '%crossword answer%' AND lower(title || ' ' || summary) NOT LIKE '%spelling bee hint%' AND lower(title || ' ' || summary) NOT LIKE '%sudoku%' AND lower(title || ' ' || summary) NOT LIKE '%daily puzzle%'"
        const rows = category && category !== "All"
          ? await env.BENCHMARKS_DB.prepare("SELECT id,title,summary,source_name,article_url,image_url,published_at,category FROM news_items WHERE category=? AND published_at >= ?" + relevantNewsFilter + " ORDER BY published_at DESC LIMIT ?").bind(category, since, limit).all<NewsItem>()
          : await env.BENCHMARKS_DB.prepare("SELECT id,title,summary,source_name,article_url,image_url,published_at,category FROM news_items WHERE published_at >= ?" + relevantNewsFilter + " ORDER BY published_at DESC LIMIT ?").bind(since, limit).all<NewsItem>()
        // Re-read after the refresh attempt: the initial feedState snapshot predates
        // the bootstrap lock update and can otherwise return a stale timestamp.
        const refreshedFeedState = await env.BENCHMARKS_DB.prepare("SELECT last_attempt_at,last_completed_at,total_publishers,successful_publishers,failed_publishers,last_successful_at,health_status FROM news_feed_state WHERE id=1").all<{last_attempt_at:string;last_completed_at:string|null;total_publishers:number;successful_publishers:number;failed_publishers:number;last_successful_at:string|null;health_status:string}>()
        const state = refreshedFeedState.results[0]
        const refreshCheckedAt = state?.last_attempt_at ?? null
        const completedAt = state?.last_completed_at ?? null
        const completedMs = completedAt ? Date.parse(completedAt) : NaN
        const attemptMs = refreshCheckedAt ? Date.parse(refreshCheckedAt) : NaN
        // A failed refresh can leave last_attempt_at newer than last_completed_at.
// Bound the checking state so an interrupted refresh eventually reports stale.
        const refreshInProgress = Number.isFinite(attemptMs) && (!Number.isFinite(completedMs) || attemptMs > completedMs) && Date.now() - attemptMs <= 30 * 60 * 1000
        const stale = !Number.isFinite(completedMs) || Date.now() - completedMs > 30 * 60 * 1000
        const storedStatus = state?.health_status ?? "unknown"
        const publisherHealth = {
          status: refreshInProgress ? "checking" : !completedAt || storedStatus === "unknown" ? "unknown" : stale ? "stale" : storedStatus,
          lastStatus: storedStatus,
          totalPublishers: state?.total_publishers ?? 0,
          successfulPublishers: state?.successful_publishers ?? 0,
          failedPublishers: state?.failed_publishers ?? 0,
          lastAttemptAt: refreshCheckedAt,
          lastCompletedAt: completedAt,
          lastSuccessfulAt: state?.last_successful_at ?? null,
        }
        return new Response(request.method === "HEAD" ? null : JSON.stringify({ ok: true, items: rows.results, updatedAt: refreshCheckedAt, publisherHealth, refreshIntervalSeconds: 60 }), {
          status: 200,
          headers: { ...noStore, "Cache-Control": "public, max-age=60, stale-while-revalidate=120", "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
        })
      } catch (error) {
        console.error(JSON.stringify({ event: "news_api_error", error: error instanceof Error ? error.message : "unknown" }))
        return json("Live news is temporarily unavailable.", 503)
      }
    }

    if (pathname === "/api/v1/network/public-ip") {
      if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405)
      const address = request.headers.get("CF-Connecting-IP")
      if (!address) return json("The edge could not determine the public client address.", 503)
      // Return the request address to the same browser request only. It is not persisted.
      return new Response(request.method === "HEAD" ? null : JSON.stringify({ ok: true, ip: address }), {
        status: 200,
        headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
      })
    }

    if (pathname === "/api/v1/health") {
      if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405)
      return new Response(request.method === "HEAD" ? null : JSON.stringify({
        ok: true,
        service: "TEZZ CONNECT API",
        version: "v1",
        timestamp: new Date().toISOString(),
      }), {
        status: 200,
        headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
      })
    }

    if (pathname === "/api/v1/benchmarks/submit") {
      if (request.method !== "POST") return json("Method not allowed", 405)
      // Limit benchmark writes separately from normal diagnostics. The IP is used
      // only as an ephemeral rate-limit key and is never written to D1.
      const benchmarkIp = request.headers.get("CF-Connecting-IP") ?? "unknown"
      const benchmarkLimit = await env.BENCHMARK_RATE_LIMITER.limit({ key: benchmarkIp })
      if (!benchmarkLimit.success) {
        return new Response(JSON.stringify({ ok: false, message: "Benchmark contribution limit reached. Please retry in one minute." }), {
          status: 429,
          headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Retry-After": "60", "X-API-Version": "v1" },
        })
      }
      if (request.headers.get("content-type")?.toLowerCase().includes("application/json") !== true) return json("Content-Type must be application/json", 415)
      const country = (request as Request & { cf?: { country?: string; region?: string } }).cf?.country
      const region = (request as Request & { cf?: { country?: string; region?: string } }).cf?.region
      if (!country || !/^[A-Z]{2}$/.test(country)) return json("Regional metadata is unavailable; no benchmark was stored.", 422)
      let body: unknown
      try {
        const raw = await request.text()
        if (raw.length > 2048) return json("Request body is too large", 413)
        body = JSON.parse(raw)
      } catch {
        return json("Invalid JSON payload", 400)
      }
      if (!body || typeof body !== "object") return json("Invalid benchmark payload", 400)
      const input = body as Record<string, unknown>
      if (input.consent !== true) return json("Explicit consent is required", 400)
      if (input.protocolVersion !== "v1") return json("Unsupported measurement protocol", 400)
      const metrics = ["downloadMbps", "uploadMbps", "latencyMs", "jitterMs"] as const
      const values = metrics.map(key => input[key])
      if (values.some(value => typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 10000)) {
        return json("Metrics must be finite numbers between 0 and 10,000", 400)
      }
      const [download, upload, latency, jitter] = values as number[]
      if (download <= 0 || upload <= 0 || latency <= 0) return json("A completed speed test is required", 400)
      const now = new Date()
      const bucket = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString()
      const safeRegion = (region ?? "unknown").trim().slice(0, 64) || "unknown"
      try {
        await env.BENCHMARKS_DB.prepare(`
          INSERT INTO benchmark_hourly (
            bucket_start, country_code, region_code, asn, sample_count,
            download_count, download_sum_mbps, download_sum_sq,
            upload_count, upload_sum_mbps, upload_sum_sq,
            latency_count, latency_sum_ms, latency_sum_sq,
            jitter_count, jitter_sum_ms, jitter_sum_sq, updated_at
          ) VALUES (?, ?, ?, -1, 1, 1, ?, ?, 1, ?, ?, 1, ?, ?, 1, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(bucket_start, country_code, region_code, asn) DO UPDATE SET
            sample_count = sample_count + 1,
            download_count = download_count + 1,
            download_sum_mbps = download_sum_mbps + excluded.download_sum_mbps,
            download_sum_sq = download_sum_sq + excluded.download_sum_sq,
            upload_count = upload_count + 1,
            upload_sum_mbps = upload_sum_mbps + excluded.upload_sum_mbps,
            upload_sum_sq = upload_sum_sq + excluded.upload_sum_sq,
            latency_count = latency_count + 1,
            latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
            latency_sum_sq = latency_sum_sq + excluded.latency_sum_sq,
            jitter_count = jitter_count + 1,
            jitter_sum_ms = jitter_sum_ms + excluded.jitter_sum_ms,
            jitter_sum_sq = jitter_sum_sq + excluded.jitter_sum_sq,
            updated_at = CURRENT_TIMESTAMP
        `).bind(
          bucket, country, safeRegion,
          download, download * download,
          upload, upload * upload,
          latency, latency * latency,
          jitter, jitter * jitter,
        ).run()
        return new Response(JSON.stringify({ ok: true, message: "Anonymous aggregate contribution recorded." }), {
          status: 202,
          headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
        })
      } catch {
        return json("Benchmark storage is temporarily unavailable.", 503)
      }
    }

    if (pathname === "/api/v1/benchmarks/summary") {
      if (request.method !== "GET") return json("Method not allowed", 405)
      try {
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const result = await env.BENCHMARKS_DB.prepare(`
          SELECT country_code, region_code,
            SUM(sample_count) AS sample_count,
            SUM(download_sum_mbps) / NULLIF(SUM(download_count), 0) AS download_avg_mbps,
            SUM(upload_sum_mbps) / NULLIF(SUM(upload_count), 0) AS upload_avg_mbps,
            SUM(latency_sum_ms) / NULLIF(SUM(latency_count), 0) AS latency_avg_ms,
            SUM(jitter_sum_ms) / NULLIF(SUM(jitter_count), 0) AS jitter_avg_ms
          FROM benchmark_hourly
          WHERE bucket_start >= ?
          GROUP BY country_code, region_code
          HAVING SUM(sample_count) >= 30
          ORDER BY sample_count DESC
          LIMIT 100
        `).bind(since).all<{
          country_code: string; region_code: string; sample_count: number;
          download_avg_mbps: number; upload_avg_mbps: number;
          latency_avg_ms: number; jitter_avg_ms: number;
        }>()
        return new Response(JSON.stringify({
          ok: true,
          window: "last_7_days",
          protocolVersion: "v1",
          minimumSamples: 30,
          scope: "participating TEZZ CONNECT tests",
          regions: result.results,
        }), { headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" } })
      } catch {
        return json("Benchmark summary is temporarily unavailable.", 503)
      }
    }

    if (pathname === "/api/v1/services/check") {
      if (request.method !== "GET") return json("Method not allowed", 405)
      const targets: Record<string, string> = {
        facebook: "https://www.facebook.com/",
        instagram: "https://www.instagram.com/",
        youtube: "https://www.youtube.com/",
        whatsapp: "https://www.whatsapp.com/",
        netflix: "https://www.netflix.com/",
        google: "https://www.gstatic.com/generate_204",
        x: "https://x.com/",
        tiktok: "https://www.tiktok.com/",
      }
      const site = (url.searchParams.get("site") ?? "").toLowerCase()
      const target = targets[site]
      if (!target) return json("Unknown service", 400)
      try {
        const upstream = await fetch(target, {
          method: "GET",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; TEZZCONNECT/1.0)", "Range": "bytes=0-0" },
          redirect: "follow",
          signal: AbortSignal.timeout(8000),
        })
        // Some platforms intentionally block automated probes (403/429). Treat those
        // responses as inconclusive, not as an outage or a successful user connection.
        if (upstream.status >= 200 && upstream.status < 400) {
          return new Response(JSON.stringify({ status: "responding" }), { headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } })
        }
        if (upstream.status >= 400 && upstream.status < 500 && upstream.status !== 403 && upstream.status !== 429) {
          return new Response(JSON.stringify({ status: "unavailable" }), { headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } })
        }
        return new Response(JSON.stringify({ status: "inconclusive" }), { headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } })
      } catch {
        return new Response(JSON.stringify({ status: "inconclusive" }), { headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } })
      }
    }

    if (pathname === "/api/v1/geolocation") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(JSON.stringify({ ok: false, message: "Method not allowed" }), {
          status: 405,
          headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
        })
      }

      // Cloudflare's IP geolocation is an approximate network-derived estimate,
      // not GPS. Do not return the visitor's IP address or persist location data.
      const cf = (request as Request & { cf?: {
        city?: string
        region?: string
        regionCode?: string
        country?: string
        continent?: string
        timezone?: string
        latitude?: string
        longitude?: string
      } }).cf

      const latitude = cf?.latitude ? Number(cf.latitude) : null
      const longitude = cf?.longitude ? Number(cf.longitude) : null
      const hasCoordinates =
        latitude !== null && longitude !== null &&
        Number.isFinite(latitude) && Number.isFinite(longitude) &&
        latitude >= -90 && latitude <= 90 &&
        longitude >= -180 && longitude <= 180

      const location = {
        city: cf?.city ?? null,
        region: cf?.region ?? null,
        regionCode: cf?.regionCode ?? null,
        countryCode: cf?.country ?? null,
        continentCode: cf?.continent ?? null,
        timezone: cf?.timezone ?? null,
        coordinates: hasCoordinates ? { latitude, longitude } : null,
      }
      const available = Object.values(location).some(value => value !== null)

      return new Response(request.method === "HEAD" ? null : JSON.stringify({
        ok: true,
        available,
        source: "cloudflare-ip-geolocation",
        method: "ip",
        precision: "approximate",
        location,
        privacy: {
          ipAddressReturned: false,
          locationStored: false,
          gpsPermissionRequired: false,
        },
        timestamp: new Date().toISOString(),
      }), {
        status: 200,
        headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "X-API-Version": "v1" },
      })
    }

    if (pathname === "/api/v1/network/info") {
      if (request.method !== "GET") return json("Method not allowed", 405)
      const cf = (request as Request & { cf?: {
        colo?: string
        country?: string
        region?: string
        asn?: number
        asOrganization?: string
      } }).cf
      return new Response(JSON.stringify({
        colo: cf?.colo ?? null,
        country: cf?.country ?? null,
        region: cf?.region ?? null,
        asn: cf?.asn ?? null,
        organization: cf?.asOrganization ?? null,
      }), {
        headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" },
      })
    }

    if (pathname === "/api/v1/speed/ping") {
      if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405)
      return new Response(null, { status: 204, headers: noStore })
    }

    if (pathname === "/api/v1/speed/download") {
      if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405)
      const durationMs = Number(url.searchParams.get("durationMs") ?? "6000")
      const maxBytes = Number(url.searchParams.get("maxBytes") ?? "25000000")
      if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > 10000 ||
          !Number.isSafeInteger(maxBytes) || maxBytes < 1_000_000 || maxBytes > 25_000_000) {
        return json("Download test must be between 1 and 10 seconds and no more than 25 MB", 400)
      }
      if (request.method === "HEAD") return new Response(null, { status: 200, headers: { ...noStore, "Content-Type": "application/octet-stream" } })
      const startedAt = Date.now()
      let emittedBytes = 0
      let closed = false
      let durationTimer: ReturnType<typeof setTimeout> | undefined
      const randomChunk = new Uint8Array(65_536)
      crypto.getRandomValues(randomChunk)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // Close independently of pull(). Under network backpressure the browser
          // may not request another chunk promptly; relying on pull() alone can
          // leave fetch() waiting until its client-side timeout.
          durationTimer = setTimeout(() => {
            if (closed) return
            closed = true
            controller.close()
          }, durationMs)
        },
        pull(controller) {
          if (closed) return
          if (Date.now() - startedAt >= durationMs || emittedBytes >= maxBytes) {
            closed = true
            if (durationTimer !== undefined) clearTimeout(durationTimer)
            controller.close()
            return
          }
          const remaining = maxBytes - emittedBytes
          const size = Math.min(randomChunk.byteLength, remaining)
          emittedBytes += size
          controller.enqueue(randomChunk.slice(0, size))
          if (emittedBytes >= maxBytes) {
            closed = true
            if (durationTimer !== undefined) clearTimeout(durationTimer)
            controller.close()
          }
        },
        cancel() {
          closed = true
          if (durationTimer !== undefined) clearTimeout(durationTimer)
        },
      })
      return new Response(body, {
        status: 200,
        headers: {
          ...noStore,
          "Content-Type": "application/octet-stream",
          "Cache-Control": "no-store, no-transform",
          "Content-Encoding": "identity",
        },
      })
    }

    if (pathname === "/api/v1/speed/upload") {
      if (request.method !== "POST") return json("Method not allowed", 405)
      if (!request.body) return json("Upload payload is missing", 400)
      try {
        const expectedBytes = Number(url.searchParams.get("bytes") ?? "1000000")
        if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > 10_000_000) {
          return json("Upload size must be between 1 byte and 10 MB", 400)
        }
        const declaredLength = request.headers.get("content-length")
        if (declaredLength !== null && Number(declaredLength) !== expectedBytes) {
          return json("Upload Content-Length does not match the expected payload size", 400)
        }
        const startedAt = performance.now()
        const reader = request.body.getReader()
        let receivedBytes = 0
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          receivedBytes += value.byteLength
          if (receivedBytes > expectedBytes) {
            await reader.cancel()
            return json("Upload payload exceeded the expected size", 400)
          }
        }
        const elapsedMs = Math.max(performance.now() - startedAt, 0.1)
        if (receivedBytes !== expectedBytes) {
          return json(`Upload payload size mismatch: received ${receivedBytes} bytes; expected ${expectedBytes}`, 400)
        }
        const mbps = (receivedBytes * 8) / (elapsedMs / 1000) / 1_000_000
        return new Response(JSON.stringify({ ok: true, receivedBytes, elapsedMs, mbps }), {
          status: 200,
          headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" },
        })
      } catch {
        return json("Upload payload could not be read completely", 400)
      }
    }

    if (url.pathname === "/locale-country") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...noStore, "Allow": "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" } })
      const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? "XX"
      return new Response(request.method === "HEAD" ? null : JSON.stringify({ country }), {
        status: 200,
        headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Vary": "CF-IPCountry" },
      })
    }

    // Keep real application routes working while allowing unknown paths to
    // receive an actual 404 from the static-assets router. With
    // not_found_handling="none", client-side routes must explicitly fetch
    // the SPA entry point instead of relying on a global index.html fallback.
    const appShellPaths = new Set([
      "/",
      "/about",
      "/contact",
      "/privacy-policy",
      "/terms-of-use",
      "/internet-doctor",
      "/tools",
      "/global-network",
      "/news",
      "/history",
      "/report",
      "/fast",
      "/speed",
    ])
    const legacyLocaleRoute = url.pathname.match(/^\/(hi|mr|bn|zh-CN|pt-BR|es|fr|ar)(\/.*)?$/)
    if (legacyLocaleRoute && (request.method === "GET" || request.method === "HEAD")) {
      const englishPath = legacyLocaleRoute[2] || "/"
      return Response.redirect(new URL(englishPath + url.search, url.origin), 301)
    }
    const normalizedPath = url.pathname.replace(/\/+$/, "") || "/"
    if (normalizedPath === "/speed" && url.pathname !== "/speed/" && (request.method === "GET" || request.method === "HEAD")) {
      return Response.redirect(new URL("/speed/" + url.search, url.origin), 308)
    }
    const localizedAppMatch = normalizedPath.match(/^\/(hi|mr|bn|zh-CN|pt-BR|es|fr|ar)(\/.*)?$/)
    const localizedAppPath = localizedAppMatch
      ? (localizedAppMatch[2] ?? "/").replace(/\/+$/, "") || "/"
      : null
    const isAppShellRoute = appShellPaths.has(normalizedPath) ||
      (localizedAppPath !== null && appShellPaths.has(localizedAppPath))
    // Serve maintained static legal documents to crawlers instead of the SPA shell.
    const isPolicyCrawler = /Googlebot|Google-Extended|Mediapartners-Google|AdsBot-Google|Google-Display-Ads-Bot|Bingbot|DuckDuckBot|Baiduspider|YandexBot|Slurp|facebookexternalhit|Twitterbot|LinkedInBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User|OpenSEO|SEO.?crawler|crawler|spider|HeadlessChrome|Lighthouse|PageSpeed/i.test(request.headers.get("User-Agent") ?? "")
    const isPolicyDocument = normalizedPath === "/privacy-policy" || normalizedPath === "/terms-of-use"
    if (isPolicyCrawler && isPolicyDocument &&
        (request.method === "GET" || request.method === "HEAD") &&
        (url.pathname === "/privacy-policy" || url.pathname === "/terms-of-use")) {
      const canonicalUrl = new URL(url)
      canonicalUrl.pathname = normalizedPath + "/"
      return Response.redirect(canonicalUrl, 301)
    }
    // Let the static-assets binding resolve guide directory URLs using the
    // same request path as every other working Knowledge Hub page. Rewriting
    // selected guide URLs to index.html or rebuilding their directory URL here
    // causes Cloudflare's asset router to emit a 307 redirect in production.
    // Only SPA routes need to be rewritten to the application shell.
    const assetRequest = isAppShellRoute &&
      !(isPolicyCrawler && isPolicyDocument) &&
      (request.method === "GET" || request.method === "HEAD")
      ? new Request(new URL("/", url.origin), request)
      : request
    const response = await env.ASSETS.fetch(assetRequest)

    // Prevent shared caches from masking updated public legal documents for crawlers.
    if (isPolicyCrawler && isPolicyDocument && response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const headers = new Headers(response.headers)
      headers.set("Cache-Control", "no-store")
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    }

    
    // Blog and Knowledge Hub share the homepage consent manager. Load it
    // synchronously before AdSense so consent defaults and CMP callbacks exist
    // before the advertising library starts. Never add a second consent banner.
    const isEditorialPage = url.pathname === "/blog" || url.pathname.startsWith("/blog/") ||
      url.pathname === "/guides" || url.pathname.startsWith("/guides/")
    const editorialType = response.headers.get("content-type") ?? ""
    if (isEditorialPage && request.method === "GET" && response.ok && editorialType.includes("text/html")) {
      const editorialResponse = new HTMLRewriter()
        .on("head", { element(element) {
          element.append('<script src="/ads/tezz-consent.js"></script>', { html: true })
        } })
        .transform(response)
      const headers = new Headers(editorialResponse.headers)
      headers.set("Cache-Control", "no-store")
      return new Response(editorialResponse.body, {
        status: editorialResponse.status,
        statusText: editorialResponse.statusText,
        headers,
      })
    }

    // History and report contain browser-local, user-specific results. Keep
    // these utility views out of search indexes while allowing link discovery.
    const privateUtilityPaths = new Set(["/history", "/history/", "/report", "/report/"])
    if (response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html") &&
        (privateUtilityPaths.has(url.pathname) || normalizedPath.endsWith("/fast"))) {
      const utilityDescription = normalizedPath.endsWith("/fast")
        ? "Start a browser-based TEZZ CONNECT internet speed test automatically."
        : url.pathname.startsWith("/history")
          ? "Review speed-test results saved locally in this browser. Your history is private to this device and is not uploaded or synced."
          : "View and export a private summary of speed, latency and connection-stability measurements saved in this browser."
      const noIndexResponse = new HTMLRewriter()
        .on("head", { element(element) {
          element.append('<meta name="robots" content="noindex,follow">', { html: true })
        } })
        .on('meta[name="description"]', { element(element) {
          element.setAttribute("content", utilityDescription)
        } })
        .on('meta[property="og:description"]', { element(element) {
          element.setAttribute("content", utilityDescription)
        } })
        .transform(response)
      const headers = new Headers(noIndexResponse.headers)
      headers.set("X-Robots-Tag", "noindex, follow")
      headers.set("Cache-Control", "no-store")
      return new Response(noIndexResponse.body, {
        status: noIndexResponse.status,
        statusText: noIndexResponse.statusText,
        headers,
      })
    }

    // Route-specific metadata is sent in the initial HTML. Search crawlers
    // also receive concise, useful page content; normal browsers only receive
    // the React app shell, preventing the old SEO fallback flash.
    const seoPages: Record<string, { title: string; description: string; canonical: string; fallback: string }> = {
      "/": {
        title: "Internet Speed Test – TEZZ CONNECT",
        description: "Test your internet speed with TEZZ CONNECT. Measure download, upload, HTTP latency and response variation on Wi-Fi, broadband or mobile data.",
        canonical: "https://tezzconnect.online/",
        fallback: `<main id="seo-fallback">
          <header><p>INTERNET SPEED TEST</p><h1>Internet <em>Speed Test</em> – Check Download, Upload &amp; Latency</h1><p>TEZZ CONNECT is an online internet speed test that measures download speed, upload speed, HTTP latency and response variation. Check how your connection performs on Wi-Fi, mobile data or broadband, and understand your results in seconds.</p></header>
          <section><h2>What does each speed test result mean?</h2><ul><li><strong>Download speed:</strong> how quickly data travels from the TEZZ CONNECT test endpoint to your device.</li><li><strong>Upload speed:</strong> how quickly your device sends data to the test endpoint.</li><li><strong>HTTP response time:</strong> how long a browser request takes to receive a response from TEZZ CONNECT.</li><li><strong>Response variation:</strong> how much successive HTTP response-time samples differ during the test.</li></ul></section>
          <section><h2>Why can your internet speed change?</h2><p>Results are snapshots, not permanent ratings. Router distance, walls, wireless interference, other devices, background downloads, device performance, browser activity, network congestion and ISP routing can all affect a test.</p></section>
          <section><h2>What should you check next?</h2><p>Use the result as a starting point. <a href="/internet-doctor">Internet Doctor</a> helps investigate common connection problems. <a href="/tools">Network tools</a> provide browser-accessible checks. The <a href="/guides/improve-wifi-speed/">Wi-Fi guide</a> covers router placement and interference, while the <a href="/guides/latency-and-jitter/">latency guide</a> explains response time and variation.</p></section>
          <section><h2>How TEZZ CONNECT measures your connection</h2><p>Download and upload tests run in your browser against TEZZ CONNECT endpoints. They estimate throughput between your browser/device and our network edge; they do not measure every route, website or service on the public internet.</p><p>Response time and variation use HTTP request-and-response timing to the TEZZ CONNECT edge. They are not traditional ICMP ping measurements and do not show the exact latency to a game server or another website. Results can vary with your device, browser activity, Wi-Fi, local network use, routing and test conditions.</p><p>Standard browser APIs do not expose your router's radio signal strength or full gateway details to this page. Wi-Fi guidance is troubleshooting advice, not a direct radio-strength reading.</p><p><a href="/about">Read our measurement approach and privacy information</a>.</p></section>
          <section><h2>Internet speed test questions, answered</h2>
          <h3>Why is my Wi-Fi speed different from the speed in my ISP plan?</h3><p>Your provider's advertised plan speed is generally the capacity of the broadband service under stated conditions; the speed reaching a phone or laptop over Wi-Fi can be lower. Walls, distance from the router, neighbouring wireless networks, interference, older devices, crowded Wi-Fi channels and other people using the connection all affect the result. The router, Ethernet cable, device processor and test server route can also become limiting factors. For a useful comparison, pause large downloads, move close to the router, connect one device and run several tests. If possible, compare a wired Ethernet result with Wi-Fi. Contact your provider with repeat results if a wired test remains consistently below the plan's stated performance.</p>
          <h3>What ping is ideal for gaming or video calls?</h3><p>For many interactive games, latency below about 20–30 ms is excellent, 30–60 ms is often comfortable, and above 100 ms may feel noticeably delayed; the game server's location and route matter just as much as the number. Video calls are often workable at higher latency, but stable timing is important for natural conversation. These are practical guidelines, not guarantees or universal pass/fail thresholds. Tezz measures browser HTTP response time to its own edge, not ICMP ping to a game or meeting server, so use it as one indicator and check the service you actually use when diagnosing a problem.</p>
          <h3>What causes high jitter or inconsistent response times?</h3><p>Jitter means response timing changes between samples. Common causes include weak or congested Wi-Fi, interference from nearby networks or household devices, several users streaming or uploading at once, overloaded routers, busy ISP networks and changing routes to a destination. A single average can hide these spikes. Try testing near the router, using Ethernet, pausing background transfers and repeating the test at different times. Tezz reports variation between consecutive HTTP timing samples to its edge; it is not a packet-level jitter or packet-loss measurement.</p>
          <h3>How can I improve my broadband speed?</h3><p>Restart your modem and router if the connection has become unusually slow, place the router in an open and central position, keep it away from enclosed cabinets and sources of interference, and use the 5 GHz or 6 GHz Wi-Fi band when your device is nearby and supports it. Update router firmware, secure your Wi-Fi, disconnect devices you do not recognise and pause large cloud backups or downloads while testing. For fixed devices, Ethernet is usually more consistent than Wi-Fi. If several wired tests at different times remain below the service you pay for, share the results and timestamps with your internet provider.</p>
          <h3>How does the Tezz internet speed test work?</h3><p>When you start a test, your browser requests data from TEZZ CONNECT's first-party network endpoints and measures the transfer rate. It sends a bounded upload payload and measures how quickly the endpoint confirms it. The test also records several browser HTTP request-and-response times and calculates their median and the average difference between consecutive samples. These values are displayed as download, upload, latency and response variation. The test does not install software, does not run an ICMP ping, and does not measure every route on the internet. Results reflect your device, browser, local network, provider routing and current endpoint conditions.</p>
          </section>
          <p><a href="/guides/">Explore the Internet Knowledge Hub</a> · <a href="/blog/">Visit the Blog</a> · <a href="/about">About TEZZ CONNECT</a></p>
          <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Why is my Wi-Fi speed different from the speed in my ISP plan?","acceptedAnswer":{"@type":"Answer","text":"Your provider's advertised plan speed is generally the capacity of the broadband service under stated conditions; the speed reaching a phone or laptop over Wi-Fi can be lower. Walls, distance from the router, neighbouring wireless networks, interference, older devices, crowded Wi-Fi channels and other people using the connection all affect the result. The router, Ethernet cable, device processor and test server route can also become limiting factors. For a useful comparison, pause large downloads, move close to the router, connect one device and run several tests. If possible, compare a wired Ethernet result with Wi-Fi. Contact your provider with repeat results if a wired test remains consistently below the plan's stated performance."}},{"@type":"Question","name":"What ping is ideal for gaming or video calls?","acceptedAnswer":{"@type":"Answer","text":"For many interactive games, latency below about 20–30 ms is excellent, 30–60 ms is often comfortable, and above 100 ms may feel noticeably delayed; the game server's location and route matter just as much as the number. Video calls are often workable at higher latency, but stable timing is important for natural conversation. These are practical guidelines, not guarantees or universal pass/fail thresholds. Tezz measures browser HTTP response time to its own edge, not ICMP ping to a game or meeting server, so use it as one indicator and check the service you actually use when diagnosing a problem."}},{"@type":"Question","name":"What causes high jitter or inconsistent response times?","acceptedAnswer":{"@type":"Answer","text":"Jitter means response timing changes between samples. Common causes include weak or congested Wi-Fi, interference from nearby networks or household devices, several users streaming or uploading at once, overloaded routers, busy ISP networks and changing routes to a destination. A single average can hide these spikes. Try testing near the router, using Ethernet, pausing background transfers and repeating the test at different times. Tezz reports variation between consecutive HTTP timing samples to its edge; it is not a packet-level jitter or packet-loss measurement."}},{"@type":"Question","name":"How can I improve my broadband speed?","acceptedAnswer":{"@type":"Answer","text":"Restart your modem and router if the connection has become unusually slow, place the router in an open and central position, keep it away from enclosed cabinets and sources of interference, and use the 5 GHz or 6 GHz Wi-Fi band when your device is nearby and supports it. Update router firmware, secure your Wi-Fi, disconnect devices you do not recognise and pause large cloud backups or downloads while testing. For fixed devices, Ethernet is usually more consistent than Wi-Fi. If several wired tests at different times remain below the service you pay for, share the results and timestamps with your internet provider."}},{"@type":"Question","name":"How does the Tezz internet speed test work?","acceptedAnswer":{"@type":"Answer","text":"When you start a test, your browser requests data from TEZZ CONNECT's first-party network endpoints and measures the transfer rate. It sends a bounded upload payload and measures how quickly the endpoint confirms it. The test also records several browser HTTP request-and-response times and calculates their median and the average difference between consecutive samples. These values are displayed as download, upload, latency and response variation. The test does not install software, does not run an ICMP ping, and does not measure every route on the internet. Results reflect your device, browser, local network, provider routing and current endpoint conditions."}}]}</script>
        </main>`,
      },
      "/contact": {
        title: "Contact TEZZ CONNECT Support | Internet Speed Test Help",
        description: "Contact TEZZ CONNECT about the internet speed test, website features, accessibility, privacy or technical issues. Find support contact details and prepare an email.",
        canonical: "https://tezzconnect.online/contact",
        fallback: `<main id="seo-fallback"><header><p>TEZZ CONNECT SUPPORT</p><h1>Contact our support team</h1><p>Questions about a test result, a website feature, accessibility or privacy? Contact TEZZ CONNECT for support and general enquiries.</p></header><section><h2>Support contact</h2><p>For support and general enquiries, email <a href="mailto:support@tezzconnect.online">support@tezzconnect.online</a>.</p><p>For a technical report, include the page or tool you used, the date and approximate time, your device and browser, what you expected to happen, what happened instead and the steps that reproduce the issue. If an error message appeared, include its wording. This information helps us understand the problem without requiring access to your device.</p></section><section><h2>Prepare a message</h2><p>You can prepare an email to <a href="mailto:support@tezzconnect.online">support@tezzconnect.online</a> using your device email application. The Contact page form opens that email application; it does not submit information directly to a TEZZ CONNECT server.</p><p>Please do not send passwords, one-time codes, payment-card details, private documents or other sensitive information. If your enquiry concerns privacy or personal information, describe the request without including unnecessary personal data and review our <a href="/privacy-policy">Privacy Policy</a>.</p></section><section><h2>Other useful information</h2><p>For background on how the tools work, see <a href="/about">About TEZZ CONNECT</a>. For internet measurement guidance, browse the <a href="/guides/">Internet Knowledge Hub</a> and <a href="/blog/">TEZZ CONNECT Blog</a>.</p></section><p><a href="/">Return to the free internet speed test</a> · <a href="/privacy-policy">Privacy Policy</a> · <a href="/terms-of-use">Terms of Use</a></p></main>`,
      },
      "/contact/": {
        title: "Contact TEZZ CONNECT Support | Internet Speed Test Help",
        description: "Contact TEZZ CONNECT about the internet speed test, website features, accessibility, privacy or technical issues. Find support contact details and prepare an email.",
        canonical: "https://tezzconnect.online/contact",
        fallback: `<main id="seo-fallback"><header><p>TEZZ CONNECT SUPPORT</p><h1>Contact our support team</h1><p>Questions about a test result, a website feature, accessibility or privacy? Contact TEZZ CONNECT for support and general enquiries.</p></header><section><h2>Support contact</h2><p>For support and general enquiries, email <a href="mailto:support@tezzconnect.online">support@tezzconnect.online</a>.</p><p>For a technical report, include the page or tool you used, the date and approximate time, your device and browser, what you expected to happen, what happened instead and the steps that reproduce the issue. If an error message appeared, include its wording. This information helps us understand the problem without requiring access to your device.</p></section><section><h2>Prepare a message</h2><p>You can prepare an email to <a href="mailto:support@tezzconnect.online">support@tezzconnect.online</a> using your device email application. The Contact page form opens that email application; it does not submit information directly to a TEZZ CONNECT server.</p><p>Please do not send passwords, one-time codes, payment-card details, private documents or other sensitive information. If your enquiry concerns privacy or personal information, describe the request without including unnecessary personal data and review our <a href="/privacy-policy">Privacy Policy</a>.</p></section><section><h2>Other useful information</h2><p>For background on how the tools work, see <a href="/about">About TEZZ CONNECT</a>. For internet measurement guidance, browse the <a href="/guides/">Internet Knowledge Hub</a> and <a href="/blog/">TEZZ CONNECT Blog</a>.</p></section><p><a href="/">Return to the free internet speed test</a> · <a href="/privacy-policy">Privacy Policy</a> · <a href="/terms-of-use">Terms of Use</a></p></main>`,
      },
      "/about": {
        title: "About TEZZ CONNECT | Internet Performance Tools",
        description: "Learn how TEZZ CONNECT measures internet performance with free browser-based tools and practical network guides.",
        canonical: "https://tezzconnect.online/about",
        fallback: `<main id="seo-fallback"><header><p>ABOUT TEZZ CONNECT</p><h1>Understand your connection.</h1><p>TEZZ CONNECT is a free, browser-based toolkit that helps you measure internet performance, understand network behaviour and make more informed connectivity decisions.</p></header><section><h2>Useful network insight, without the guesswork.</h2><p>Simple tools turn technical measurements into information you can act on.</p><h3>Measure performance</h3><p>Run download and upload throughput tests, plus browser-based HTTP response-time and variation estimates.</p><h3>Understand connection issues</h3><p>Explore practical recommendations for common causes such as congestion, weak Wi-Fi conditions and competing network traffic.</p><h3>Explore your network</h3><p>Review available network-edge information, connection signals and public website endpoint checks.</p></section><section><h2>Built in India. Connecting the world.</h2><p>TEZZ CONNECT is an independent internet performance and networking education platform. It focuses on browser-based connection testing, practical network diagnostics and clear learning resources.</p></section><section><h2>How measurements work</h2><p>Speed tests run in your browser against TEZZ CONNECT endpoints. Latency and response variation use HTTP request and response timing to our network edge; they are not ICMP ping measurements.</p></section><section><h2>Privacy and control</h2><p>Local test history stays in your browser. Regional benchmark contributions are optional and require your consent. The tools do not need your GPS location or street address.</p></section><section><h2>Contact us</h2><p>Questions, issues or ideas? Email <a href="mailto:tezzconnect.contact@gmail.com">tezzconnect.contact@gmail.com</a>.</p></section><p><a href="/">Start a speed test</a></p></main>`,
      },
      "/about/": {
        title: "About TEZZ CONNECT | Internet Performance Tools",
        description: "Learn how TEZZ CONNECT measures internet performance with free browser-based tools and practical network guides.",
        canonical: "https://tezzconnect.online/about",
        fallback: `<main id="seo-fallback"><header><p>ABOUT TEZZ CONNECT</p><h1>Understand your connection.</h1><p>TEZZ CONNECT is a free, browser-based toolkit that helps you measure internet performance, understand network behaviour and make more informed connectivity decisions.</p></header><section><h2>Useful network insight, without the guesswork.</h2><p>Simple tools turn technical measurements into information you can act on.</p><h3>Measure performance</h3><p>Run download and upload throughput tests, plus browser-based HTTP response-time and variation estimates.</p><h3>Understand connection issues</h3><p>Explore practical recommendations for common causes such as congestion, weak Wi-Fi conditions and competing network traffic.</p><h3>Explore your network</h3><p>Review available network-edge information, connection signals and public website endpoint checks.</p></section><section><h2>Built in India. Connecting the world.</h2><p>TEZZ CONNECT is an independent internet performance and networking education platform. It focuses on browser-based connection testing, practical network diagnostics and clear learning resources.</p></section><section><h2>How measurements work</h2><p>Speed tests run in your browser against TEZZ CONNECT endpoints. Latency and response variation use HTTP request and response timing to our network edge; they are not ICMP ping measurements.</p></section><section><h2>Privacy and control</h2><p>Local test history stays in your browser. Regional benchmark contributions are optional and require your consent. The tools do not need your GPS location or street address.</p></section><section><h2>Contact us</h2><p>Questions, issues or ideas? Email <a href="mailto:tezzconnect.contact@gmail.com">tezzconnect.contact@gmail.com</a>.</p></section><p><a href="/">Start a speed test</a></p></main>`,
      },
      "/internet-doctor": {
        title: "Internet Doctor: Fix Slow Internet | TEZZ CONNECT",
        description: "Troubleshoot slow or unstable internet with practical checks for speed, response time, Wi-Fi and connection stability.",
        canonical: "https://tezzconnect.online/internet-doctor",
        fallback: `<main id="seo-fallback"><header><p>INTERNET CONNECTION TROUBLESHOOTING</p><h1>Find out why your internet feels slow or unstable.</h1><p>Internet Doctor brings common connection checks together and explains what each result can—and cannot—tell you.</p></header><section><h2>Check the signals behind a connection problem</h2><ul><li><strong>Throughput:</strong> compare download and upload measurements with the needs of your activity.</li><li><strong>Response time:</strong> review browser-to-edge HTTP response timing; this is not an ICMP ping measurement.</li><li><strong>Stability:</strong> look for failed or unusually slow responses across repeated checks.</li><li><strong>Device and network state:</strong> check whether the browser reports an offline connection and whether network information is available.</li></ul></section><section><h2>Practical steps to try</h2><p>Move closer to the router, pause large downloads and cloud backups, restart network equipment when appropriate, and compare results on another device or connection. Change one thing at a time and test again.</p><p>Start with the <a href="/">free internet speed test</a>, then read the <a href="/guides/connection-troubleshooter/">connection troubleshooting guide</a> and <a href="/guides/latency-and-jitter/">latency and jitter guide</a>.</p></section><section><h2>Understand the limits</h2><p>Browser checks are useful clues, not a complete diagnosis of your ISP, router or every website. Results can vary with Wi-Fi conditions, device load, congestion and routing.</p></section></main>`,
      },
      "/tools": {
        title: "Free Network Tools & Diagnostics | TEZZ CONNECT",
        description: "Explore free IP, DNS, Wi-Fi and browser-based network diagnostic tools from TEZZ CONNECT.",
        canonical: "https://tezzconnect.online/tools",
        fallback: `<main id="seo-fallback"><header><p>FREE BROWSER-BASED NETWORK UTILITIES</p><h1>Practical network tools to understand your connection.</h1><p>Use simple checks to explore connection status, response timing and the network information your browser can access.</p></header><section><h2>Free tools included on this page</h2><h3>Check your public IP address</h3><p>The public IP check shows the address that your request presents to the TEZZ CONNECT network edge. It is different from the private address assigned to your phone, laptop or other device inside your home network. The endpoint returns the detected address to your browser and does not save it in a TEZZ database.</p><h3>Look up DNS records</h3><p>Enter a domain name and choose an A, AAAA, MX, TXT or CNAME record. DNS records help explain how a domain points to an IPv4 or IPv6 address, mail service, text value or another hostname. The lookup uses Cloudflare DNS over HTTPS. TXT records can contain verification details, so only inspect domains you are authorised to manage.</p><h3>Troubleshoot common Wi-Fi problems</h3><p>Select whether the connection feels slow, drops unexpectedly, affects video calls or causes gaming lag. Then indicate whether the issue happens mainly far from the router or even nearby. The guided checklist suggests practical next steps; it does not directly measure radio signal strength or diagnose your ISP.</p></section><section><h2>Understand the network checks</h2><ul><li><strong>Connection status:</strong> see whether your browser currently reports that the device is online. This does not prove that every website is reachable.</li><li><strong>HTTP response timing:</strong> measure how quickly a TEZZ CONNECT endpoint responds to browser requests. This is not an ICMP ping or a complete route measurement.</li><li><strong>Response variation:</strong> compare repeated samples to notice changing response times or failed requests.</li><li><strong>Browser network information:</strong> review connection hints such as effective type, estimated downlink and estimated RTT where the browser supports them. These estimates can be approximate or unavailable.</li></ul></section><section><h2>How to use the results</h2><p>Run a check more than once and compare results under similar conditions. If Wi-Fi is slow in one room, test beside the router and then in the affected room. If the problem continues beside the router, compare another device or a wired connection where possible. Pause large downloads before repeating a response-time test.</p><p>Browser tools provide useful clues, not a complete diagnosis of your router, ISP or every website. Device load, Wi-Fi interference, network congestion and routing can all affect results.</p><p>Continue with <a href="/internet-doctor">Internet Doctor</a>, the <a href="/">internet speed test</a>, <a href="/global-network">Global Network benchmarks</a> or the <a href="/guides/how-the-internet-works/">guide to how the internet works</a>.</p></section></main>`,
      },
      "/global-network": {
        title: "Global Network Benchmarks | TEZZ CONNECT",
        description: "Explore opt-in regional internet performance benchmarks and understand what participating TEZZ CONNECT test samples can show.",
        canonical: "https://tezzconnect.online/global-network",
        fallback: `<main id="seo-fallback"><header><p>COMMUNITY NETWORK BENCHMARKS</p><h1>Explore regional internet performance signals.</h1><p>Global Network presents aggregate measurements from people who choose to contribute completed TEZZ CONNECT tests. It combines information about the network edge serving your test with optional community summaries and a private view of your own recent results.</p></header><section><h2>Regional performance overview</h2><p>Available summaries group opted-in test contributions by reported country and region over the previous seven days. A region is published only after at least 30 contributions meet the threshold. Regions below that threshold are withheld; no placeholder or estimated figures are displayed.</p><ul><li><strong>Average download and upload:</strong> throughput measured by participating browser tests.</li><li><strong>Average HTTP response time and variation:</strong> request-and-response timing to TEZZ CONNECT network endpoints, not a measurement to every website or game server.</li><li><strong>Contribution count:</strong> the number of submitted test samples in the reporting window, not the number of unique people or devices. One participant may contribute more than once.</li></ul></section><section><h2>Understand the network edge</h2><p>The network-edge information identifies the TEZZ CONNECT connection point handling a request and may show approximate network or provider information separately. It is not a full map of internet routes, a precise location record or a rating of an internet service provider.</p></section><section><h2>Your personal performance baseline</h2><p>The interactive page can calculate a summary from recent completed speed tests saved in your current browser. This personal baseline is local to that browser and is not the same as the public regional benchmark. If you have not run tests on this device, there may be no personal baseline to display.</p></section><section><h2>Privacy and interpretation</h2><p>Community contributions are optional and require explicit consent. The contribution includes selected speed and response measurements for regional aggregation; it does not include your saved test history or precise GPS coordinates. You can use the speed test without enabling benchmark sharing.</p><p>Regional averages describe participating samples, not all users in a region, every ISP or a guaranteed service level. Repeat tests, different devices, connection types, routing and local conditions can influence results. Use the figures as context, not as a substitute for testing your own connection.</p><p>Run your own <a href="/">internet speed test</a> to compare your connection, or use <a href="/internet-doctor">Internet Doctor</a> to investigate issues. Read our <a href="/privacy-policy">Privacy Policy</a> for more about information handling.</p></section></main>`,
      },
    };
    const seoPage = seoPages[url.pathname]
    if (response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html") &&
        seoPage) {
      const { title, description, canonical, fallback } = seoPage
      // Keep the crawlable fallback for search crawlers, but do not flash it
      // in normal browsers while the React application is starting.
      const userAgent = request.headers.get("User-Agent") ?? ""
      // Lighthouse and PageSpeed are real browser audits, not search crawlers. They must receive the same React app as visitors so performance results measure the actual homepage.
      const isCrawler = /Googlebot|Mediapartners-Google|AdsBot-Google|Google-Display-Ads-Bot|Bingbot|DuckDuckBot|Baiduspider|YandexBot|Slurp|facebookexternalhit|Twitterbot|LinkedInBot|OpenSEO|SEO.?crawler|crawler|spider/i.test(userAgent)
      const fallbackStyles = `
        :root{color-scheme:dark;background:#090f1f}
        html,body{min-height:100%;margin:0;background:#090f1f;color:#edf3ff;font-family:Manrope,system-ui,-apple-system,"Segoe UI",sans-serif}
        #root{min-height:100vh;background:radial-gradient(ellipse at 72% -15%,rgba(34,211,238,.12),transparent 42%),#090f1f}
        #seo-fallback{width:min(1080px,calc(100% - 64px));margin:0 auto;padding:clamp(48px,8vh,88px) 0 64px;line-height:1.7;color:#dce8f5}
        #seo-fallback header{max-width:760px;padding:34px 38px;border:1px solid #24384e;border-radius:16px;background:linear-gradient(145deg,#102235,#0c1625);box-shadow:0 18px 55px #0004}
        #seo-fallback header>p:first-child{font:500 10px ui-monospace,monospace;letter-spacing:2px;color:#63d9d6}
        #seo-fallback h1{margin:14px 0;font-size:clamp(32px,4.5vw,54px);line-height:1.12;letter-spacing:-1.8px;color:#f5f9ff}
        #seo-fallback header p:last-child{max-width:680px;color:#9aabc0;font-size:15px}
        #seo-fallback section{max-width:900px;margin:28px 0;padding:22px 26px;border:1px solid #202e43;border-radius:13px;background:#0e1929}
        #seo-fallback h2{margin:0 0 12px;color:#edf5ff;font-size:20px;letter-spacing:-.4px}
        #seo-fallback h3{margin:18px 0 4px;color:#dce9f7;font-size:14px}
        #seo-fallback p,#seo-fallback li{color:#91a0b5;font-size:13px;line-height:1.8}
        #seo-fallback ul{padding-left:20px}
        #seo-fallback a{color:#63d9d6;text-decoration:none}
        #seo-fallback a:hover{text-decoration:underline}
        #seo-fallback section p:last-child{margin-bottom:0}
        @media(max-width:720px){#seo-fallback{width:calc(100% - 32px);padding:28px 0 40px}#seo-fallback header{padding:24px 20px}#seo-fallback h1{font-size:34px}#seo-fallback header p:last-child{font-size:13px}#seo-fallback section{padding:18px 16px;margin:16px 0}#seo-fallback h2{font-size:17px}}
      `
      if (isCrawler) {
        // Serve a complete crawlable document instead of mutating the static SPA shell.
        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#090f1f" />
  <title>${title}</title>
  <meta name="description" content="${description}" />
  <link rel="canonical" href="${canonical}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:url" content="${canonical}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <style>${fallbackStyles}</style>
</head>
<body>${fallback}</body>
</html>`
        return new Response(html, { status: 200, headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        } })
      }
      const transformed = new HTMLRewriter()
        .on("head", { element(element) { if (isCrawler) element.append(`<style id="tezz-initial-fallback">${fallbackStyles}</style>`, { html: true }) } })
        .on("title", { element(element) { element.setInnerContent(title) } })
        .on('meta[name="description"]', { element(element) { element.setAttribute("content", description) } })
        .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", canonical) } })
        .on('meta[property="og:title"]', { element(element) { element.setAttribute("content", title) } })
        .on('meta[property="og:description"]', { element(element) { element.setAttribute("content", description) } })
        .on('meta[property="og:url"]', { element(element) { element.setAttribute("content", canonical) } })
        .on('meta[name="twitter:title"]', { element(element) { element.setAttribute("content", title) } })
        .on('meta[name="twitter:description"]', { element(element) { element.setAttribute("content", description) } })
        .on("#root", { element(element) { if (isCrawler) element.append(fallback, { html: true }) } })
        .transform(response)
      // Crawler and browser responses differ by User-Agent. Prevent shared
      // edge/browser caches from serving one variant to the other.
      const headers = new Headers(transformed.headers)
      headers.set("Cache-Control", "no-store")
      return new Response(transformed.body, {
        status: transformed.status,
        statusText: transformed.statusText,
        headers,
      })
    }

    if ((url.pathname === "/news" || url.pathname === "/news/") && response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const newsResponse = new HTMLRewriter()
        .on("title", { element(element) { element.setInnerContent("Live Internet News Worldwide | TEZZ CONNECT") } })
        .on('meta[name="description"]', { element(element) { element.setAttribute("content", "Follow the latest internet, telecom, cybersecurity, Wi-Fi and connectivity headlines from trusted publishers around the world.") } })
        .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", "https://tezzconnect.online/news") } })
        .on('meta[property="og:title"]', { element(element) { element.setAttribute("content", "Live Internet News Worldwide | TEZZ CONNECT") } })
        .on('meta[property="og:description"]', { element(element) { element.setAttribute("content", "Latest internet and connectivity headlines from trusted publishers worldwide.") } })
        .on('meta[property="og:url"]', { element(element) { element.setAttribute("content", "https://tezzconnect.online/news") } })
        .transform(response)
      return newsResponse
    }

    // Give the standalone speed-test route its own canonical metadata and useful crawler HTML.
    if ((url.pathname === "/speed" || url.pathname === "/speed/") && response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const title = "Internet Speed Test – Download, Upload & Ping | TEZZ CONNECT"
      const description = "Run the TEZZ CONNECT internet speed test to measure download and upload throughput and browser HTTP response timing. Test Wi-Fi, broadband or mobile data and understand your results."
      const canonical = "https://tezzconnect.online/speed/"
      const userAgent = request.headers.get("User-Agent") ?? ""
      const isCrawler = /Googlebot|Mediapartners-Google|AdsBot-Google|Bingbot|DuckDuckBot|Baiduspider|YandexBot|facebookexternalhit|Twitterbot|LinkedInBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User|OpenSEO|SEO.?crawler|crawler|spider|HeadlessChrome|Lighthouse|PageSpeed/i.test(userAgent)
      const schema = {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        "@id": canonical + "#application",
        name: "TEZZ CONNECT Internet Speed Test",
        url: canonical,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any",
        description,
        isPartOf: { "@id": "https://tezzconnect.online/#website" },
      }
      const fallback = '<main id="speed-test-seo-fallback"><h1>Internet Speed Test</h1><p>' + description +
        '</p><h2>Measure download and upload speed</h2><p>Check how quickly your browser receives and sends data, then review HTTP response timing and variation to the TEZZ CONNECT network edge. These are browser measurements, not ICMP ping or packet-level jitter.</p>' +
        '<h2>Get a more consistent result</h2><p>Pause large transfers, test near your Wi-Fi router, compare Ethernet when available, and repeat under similar conditions.</p>' +
        '<nav aria-label="Related resources"><a href="/">TEZZ CONNECT home</a> · <a href="/guides/internet-speed-explained/">Internet speed explained</a> · <a href="/guides/latency-and-jitter/">Latency and jitter</a> · <a href="/guides/speed-test-methodology/">Measurement methodology</a></nav></main>'
      const transformed = new HTMLRewriter()
        .on("title", { element(element) { element.setInnerContent(title) } })
        .on('meta[name="description"]', { element(element) { element.setAttribute("content", description) } })
        .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", canonical) } })
        .on('meta[property="og:title"]', { element(element) { element.setAttribute("content", title) } })
        .on('meta[property="og:description"]', { element(element) { element.setAttribute("content", description) } })
        .on('meta[property="og:url"]', { element(element) { element.setAttribute("content", canonical) } })
        .on('meta[name="twitter:title"]', { element(element) { element.setAttribute("content", title) } })
        .on('meta[name="twitter:description"]', { element(element) { element.setAttribute("content", description) } })
        .on("head", { element(element) { element.append('<script type="application/ld+json">' + JSON.stringify(schema).replace(/</g, "\\u003c") + '</script>', { html: true }) } })
        .on("#root", { element(element) { if (isCrawler) element.append(fallback, { html: true }) } })
        .transform(response)
      const headers = new Headers(transformed.headers)
      headers.set("Cache-Control", "no-store")
      return new Response(transformed.body, { status: transformed.status, statusText: transformed.statusText, headers })
    }

    // The About route is a client-rendered SPA view. Set its SEO metadata at
    // the edge as well, so crawlers receive the route-specific canonical and
    // description in the initial HTML before React hydrates.
    if ((url.pathname === "/about" || url.pathname === "/about/") &&
        response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      return new HTMLRewriter()
        .on("title", {
          element(element) {
            element.setInnerContent("About TEZZ CONNECT | Internet Performance Tools")
          },
        })
        .on('link[rel="canonical"]', {
          element(element) {
            element.setAttribute("href", "https://tezzconnect.online/about")
          },
        })
        .on('meta[name="description"]', {
          element(element) {
            element.setAttribute("content", "Learn how TEZZ CONNECT measures internet performance with free browser-based tools and practical network guides.")
          },
        })
        .on('meta[property="og:title"]', {
          element(element) {
            element.setAttribute("content", "About TEZZ CONNECT | Internet Performance Tools")
          },
        })
        .on('meta[property="og:description"]', {
          element(element) {
            element.setAttribute("content", "Learn how TEZZ CONNECT measures internet performance with free browser-based tools and practical network guides.")
          },
        })
        .on('meta[property="og:url"]', {
          element(element) {
            element.setAttribute("content", "https://tezzconnect.online/about")
          },
        })
        .transform(response)
    }

    // Localized SPA routes need route-specific metadata in the first HTML response.
    // This keeps their canonical URLs and language signals correct before React hydrates.
    const localizedRoute = url.pathname.match(/^\/(hi|mr|bn|zh-CN|pt-BR|es|fr|ar)(\/.*)?$/)
    if (localizedRoute && response.status === 200 &&
        (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const locale = localizedRoute[1]
      const suffix = localizedRoute[2] ?? "/"
      const routePath = suffix === "/" ? "/" : (suffix.replace(/\/+$/, "") || "/")
      const pageByPath: Record<string, string> = {
        "/": "Overview",
        "/about": "About",
        "/contact": "Contact",
        "/privacy-policy": "Privacy",
        "/terms-of-use": "Terms",
        "/internet-doctor": "Internet Doctor",
        "/tools": "Network",
        "/global-network": "Global Network",
      }
      const page = pageByPath[routePath]
      if (page) {
        const defaults: Record<string, { title: string; description: string }> = {
          Overview: { title: "Free Internet Speed Test | TEZZ CONNECT", description: "Run a free internet speed test with TEZZ CONNECT. Measure download and upload speed, browser response time and connection stability." },
          "Internet Doctor": { title: "Internet Doctor: Fix Slow Internet | TEZZ CONNECT", description: "Troubleshoot slow or unstable internet with practical checks for speed, response time, Wi-Fi and connection stability." },
          Network: { title: "Free Network Tools & Diagnostics | TEZZ CONNECT", description: "Explore free IP, DNS, Wi-Fi and browser-based network diagnostic tools from TEZZ CONNECT." },
          "Global Network": { title: "Global Network Benchmarks | TEZZ CONNECT", description: "Explore opt-in regional internet performance benchmarks and understand what participating TEZZ CONNECT test samples can show." },
          About: { title: "About TEZZ CONNECT | Internet Performance Tools", description: "Learn how TEZZ CONNECT measures internet performance with free browser-based tools and practical network guides." },
          Contact: { title: "Contact TEZZ CONNECT Support", description: "Contact TEZZ CONNECT support about the internet speed test, website, privacy or technical issues." },
          Privacy: { title: "Privacy Policy | TEZZ CONNECT", description: "Read how TEZZ CONNECT handles test data, cookies, Google AdSense advertising and third-party services." },
          Terms: { title: "Terms & Disclaimer | TEZZ CONNECT", description: "Read the terms, measurement limitations and disclaimer for TEZZ CONNECT internet diagnostics." },
        }
        let localeMeta: { title?: string; description?: string; pageTitles?: Record<string, string>; pageDescriptions?: Record<string, string> } = {}
        try {
          const localeResponse = await env.ASSETS.fetch(new Request(new URL("/locales/" + locale + "/common.json", url.origin)))
          if (localeResponse.ok) {
            const localeData = await localeResponse.json() as { _meta?: typeof localeMeta }
            localeMeta = localeData._meta ?? {}
          }
        } catch {
          // Keep the safe English metadata fallback if a locale bundle is unavailable.
        }
        const title = localeMeta.pageTitles?.[page] ?? (page === "Overview" ? localeMeta.title : undefined) ?? defaults[page].title
        const description = localeMeta.pageDescriptions?.[page] ?? (page === "Overview" ? localeMeta.description : undefined) ?? defaults[page].description
        const canonical = "https://tezzconnect.online/" + locale + (routePath === "/" ? "/" : routePath)
        const languages = ["en", "hi", "mr", "bn", "zh-CN", "pt-BR", "es", "fr", "ar"]
        const alternates = languages.map((language) => {
          const path = routePath === "/" ? "/" : routePath
          const href = language === "en"
            ? "https://tezzconnect.online" + path
            : "https://tezzconnect.online/" + language + path
          return '<link rel="alternate" hreflang="' + language + '" href="' + href + '" />'
        }).join("\n") + '\n<link rel="alternate" hreflang="x-default" href="https://tezzconnect.online' + routePath + '" />'
        // Give every localized route its own language-aware WebPage entity.
        // The existing Organization, WebSite and WebApplication entities remain
        // the site-wide source of truth in the base document.
        const pageSchema = {
          "@context": "https://schema.org",
          "@type": "WebPage",
          "@id": canonical + "#webpage",
          "url": canonical,
          "name": title,
          "description": description,
          "inLanguage": locale,
          "isPartOf": { "@id": "https://tezzconnect.online/#website" },
          "publisher": { "@id": "https://tezzconnect.online/#organization" },
        }
        const pageSchemaHtml = '<script type="application/ld+json">' +
          JSON.stringify(pageSchema).replace(/</g, "\u003c").replace(/>/g, "\u003e").replace(/&/g, "\u0026") +
          '</script>'
        const localizedResponse = new HTMLRewriter()
          .on("html", { element(element) {
            element.setAttribute("lang", locale)
            if (locale === "ar") element.setAttribute("dir", "rtl")
          } })
          .on("head", { element(element) {
            element.append(alternates, { html: true })
            element.append(pageSchemaHtml, { html: true })
          } })
          .on("title", { element(element) { element.setInnerContent(title) } })
          .on('meta[name="description"]', { element(element) { element.setAttribute("content", description) } })
          .on('link[rel="canonical"]', { element(element) { element.setAttribute("href", canonical) } })
          .on('meta[property="og:title"]', { element(element) { element.setAttribute("content", title) } })
          .on('meta[property="og:description"]', { element(element) { element.setAttribute("content", description) } })
          .on('meta[property="og:url"]', { element(element) { element.setAttribute("content", canonical) } })
          .on('meta[name="twitter:title"]', { element(element) { element.setAttribute("content", title) } })
          .on('meta[name="twitter:description"]', { element(element) { element.setAttribute("content", description) } })
          .transform(response)

        // Provide meaningful initial HTML to crawlers and link-preview agents.
        // The React app remains unchanged for normal visitors; this fallback is
        // appended only to crawler responses and uses the locale bundle's own
        // translated labels and page metadata.
        const userAgent = request.headers.get("User-Agent") ?? ""
        const isCrawler = /Googlebot|Mediapartners-Google|AdsBot-Google|Google-Display-Ads-Bot|Bingbot|DuckDuckBot|Baiduspider|YandexBot|Slurp|facebookexternalhit|Twitterbot|LinkedInBot|OpenSEO|SEO.?crawler|crawler|spider|HeadlessChrome|Lighthouse|PageSpeed/i.test(userAgent)
        if (isCrawler && (request.method === "GET" || request.method === "HEAD")) {
          let localeData: Record<string, unknown> = {}
          try {
            const localeResponse = await env.ASSETS.fetch(new Request(new URL("/locales/" + locale + "/common.json", url.origin)))
            if (localeResponse.ok) localeData = await localeResponse.json() as Record<string, unknown>
          } catch {
            // The translated metadata above remains available if a bundle cannot be read.
          }
          const label = (key: string, fallback: string) =>
            typeof localeData[key] === "string" ? String(localeData[key]) : fallback
          const pageTitles = localeMeta.pageTitles ?? {}
          const doctorLabel = pageTitles["Internet Doctor"] ?? "Internet Doctor"
          const aboutLabel = pageTitles.About ?? "About TEZZ CONNECT"
          const escapeHtml = (value: string) => value
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;")
          const heading = title.replace(/\s*[|–-]\s*TEZZ CONNECT\s*$/i, "")
          const fallback = '<main id="seo-fallback"><header><p>TEZZ CONNECT</p><h1>' +
            escapeHtml(heading) + '</h1><p>' + escapeHtml(description) +
            '</p></header><nav aria-label="Primary"><a href="/' + locale + '/">' +
            escapeHtml(label("common.home", "Home")) + '</a> · <a href="/' + locale +
            '/internet-doctor">' + escapeHtml(doctorLabel) +
            '</a> · <a href="/guides/">' + escapeHtml(label("common.hub", "Knowledge Hub")) +
            '</a> · <a href="/' + locale + '/about">' + escapeHtml(aboutLabel) +
            '</a></nav></main>'
          const crawlerHtml = new HTMLRewriter()
            .on("head", { element(element) {
              element.append('<meta name="robots" content="index,follow"><style>' +
                'body{font-family:system-ui,sans-serif;background:#090f1f;color:#edf3ff;margin:0}' +
                '#seo-fallback{max-width:960px;margin:0 auto;padding:48px 20px;line-height:1.7}' +
                '#seo-fallback header,#seo-fallback section{padding:24px;margin:18px 0;border:1px solid #26364b;border-radius:14px;background:#101c2d}' +
                '#seo-fallback h1{font-size:clamp(28px,4vw,46px);line-height:1.15}' +
                '#seo-fallback p{color:#b8c7d9}#seo-fallback a{color:#70d8d3;text-decoration:none}' +
                '</style>', { html: true })
            } })
            .on("#root", { element(element) { element.append(fallback, { html: true }) } })
            .transform(localizedResponse)
          const headers = new Headers(crawlerHtml.headers)
          headers.set("Cache-Control", "no-store")
          headers.set("X-Content-Type-Options", "nosniff")
          return new Response(request.method === "HEAD" ? null : crawlerHtml.body, {
            status: crawlerHtml.status,
            statusText: crawlerHtml.statusText,
            headers,
          })
        }
        const headers = new Headers(localizedResponse.headers)
        headers.set("Cache-Control", "no-store")
        return new Response(localizedResponse.body, {
          status: localizedResponse.status,
          statusText: localizedResponse.statusText,
          headers,
        })
      }
    }

    if (apiPath) {
      const headers = new Headers(response.headers)
      headers.set("X-API-Version", "v1")
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    }
    return response
  },
}

export default {
  async scheduled(controller: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
    // Preserve the original daily maintenance path. The 15-minute trigger
    // refreshes headlines only; unknown/manual test invocations do not refresh feeds.
    if (controller.cron !== "*/15 * * * *") {
      await env.BENCHMARKS_DB.prepare(
        "DELETE FROM benchmark_hourly WHERE bucket_start < ?"
      ).bind(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()).run()
    }
    if (controller.cron === "*/15 * * * *") {
      try {
        await runNewsRefresh(env, context)
      } catch (error) {
        console.error(JSON.stringify({ event: "news_refresh_error", error: error instanceof Error ? error.message : "unknown" }))
      }
    }
    if (controller.cron !== "17 3 * * *") return
    try {
      const result = await runBacklinkEngineDaily(env)
      if (result.enabled) console.log(JSON.stringify({ event: "backlink_engine_daily", ...result }))
    } catch (error) {
      console.error(JSON.stringify({ event: "backlink_engine_daily_error", error: error instanceof Error ? error.message : "unknown" }))
    }
  },
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const startedAt = Date.now()
    const requestId = crypto.randomUUID()
    const url = new URL(request.url)
    const apiPath = url.pathname.startsWith("/api/")
    try {
      const response = await app.fetch(request, env, context)
      const durationMs = Date.now() - startedAt
      const headers = new Headers(response.headers)
      headers.set("X-Request-ID", requestId)
      headers.set("Server-Timing", `app;dur=${durationMs}`)
      // Apply baseline browser security headers to every Worker response,
      // including API responses and HTML generated by early-return routes.
      // Keep CSP separate until inline scripts and third-party integrations
      // have been inventoried and a report-only policy has been validated.
      headers.set("Strict-Transport-Security", "max-age=31536000")
      headers.set("X-Content-Type-Options", "nosniff")
      headers.set("X-Frame-Options", "DENY")
      headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
      headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
      // Report-Only first: this policy intentionally omits inline allowances so
      // browser reports reveal inline scripts/styles and third-party dependencies.
      if ((headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
        headers.set("Content-Security-Policy-Report-Only",
          "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://pagead2.googlesyndication.com https://www.googletagmanager.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-src 'self' https:; worker-src 'self' blob:; manifest-src 'self'; media-src 'self' https: blob:; report-uri /api/csp-report")
      }
      if (apiPath) {
        console.log(JSON.stringify({
          event: "api_request",
          request_id: requestId,
          method: request.method,
          route: url.pathname,
          status: response.status,
          duration_ms: durationMs,
          colo: (request as Request & { cf?: { colo?: string } }).cf?.colo ?? null,
        }))
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    } catch (error) {
      const durationMs = Date.now() - startedAt
      console.error(JSON.stringify({
        event: "api_unhandled_error",
        request_id: requestId,
        method: request.method,
        route: url.pathname,
        duration_ms: durationMs,
        error: error instanceof Error ? error.name : "UnknownError",
      }))
      return new Response(JSON.stringify({
        ok: false,
        message: "An unexpected server error occurred.",
        requestId,
      }), {
        status: 500,
        headers: {
          ...noStore,
          "Content-Type": "application/json; charset=utf-8",
          "X-Request-ID": requestId,
          "Server-Timing": `app;dur=${durationMs}`,
          "Strict-Transport-Security": "max-age=31536000",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        },
      })
    }
  },
} satisfies ExportedHandler<Env>
