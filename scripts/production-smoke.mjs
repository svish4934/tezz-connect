const baseUrl = (process.env.TEZZ_BASE_URL || 'https://tezzconnect.online').replace(/\/$/, '')
const timeoutMs = 12_000
let failures = 0

async function check(name, path, validate, init) {
  try {
    const response = await fetch(new URL(path, baseUrl), {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    })
    const body = init?.method === 'HEAD' ? '' : (path.includes('/speed/download') || path.endsWith('/thumbnail.webp')) && response.ok ? await response.arrayBuffer() : await response.text()
    const result = validate(response, body)
    if (result !== true) throw new Error(typeof result === 'string' ? result : `unexpected HTTP ${response.status}`)
    process.stdout.write(`PASS  ${name}\n`)
  } catch (error) {
    failures++
    process.stderr.write(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}\n`)
  }
}


const appRoutes = [
  ['Home route', '/'],
  ['Internet Doctor direct route', '/internet-doctor'],
  ['Network tools direct route', '/tools'],
  ['Global Network direct route', '/global-network'],
  ['History direct route', '/history'],
  ['Report direct route', '/report'],
  ['About direct route', '/about'],
]
for (const [name, path] of appRoutes) {
  await check(name, path, (r, body) =>
    r.status === 200 &&
    r.headers.get('content-type')?.includes('text/html') &&
    body.includes('<div id="root"') &&
    body.includes('/assets/'))
}


await check('Blog homepage HTML and data scripts', '/blog/', (r, body) =>
  r.status === 200 && r.headers.get('content-type')?.includes('text/html') &&
  body.includes('/blog/blog-data.js') && body.includes('/blog/blog.js'))

// Knowledge Hub pages must be tested through the deployed Worker-first route,
// not merely by checking that their source files exist in the repository.
for (const [name, path] of [
  ['Upload speed guide direct route', '/guides/upload-speed-explained/'],
  ['Connection troubleshooter direct route', '/guides/connection-troubleshooter/'],
  ['How the internet works direct route', '/guides/how-the-internet-works/'],
  ['Interactive network lab direct route', '/guides/interactive-network-lab/'],
  ['Home network planner direct route', '/guides/home-network-planner/'],
]) {
  await check(name, path, (r, body) =>
    r.status === 200 &&
    r.headers.get('content-type')?.includes('text/html') &&
    /<title>[^<]+<[/]title>/i.test(body) &&
    /<h1[^>]*>[^<]+<[/]h1>/i.test(body) &&
    !/404|not found/i.test(body.slice(0, 1200)))
}

await check('Blog article data is served', '/blog/blog-data.js', (r, body) => {
  const match = body.match(/window\.TC_BLOG_ARTICLES=(\[.*?\]);/s)
  if (!match) return 'article data array is missing'
  const articles = JSON.parse(match[1])
  return r.status === 200 && articles.length >= 1 &&
    articles.every(article => typeof article.slug === 'string' && typeof article.image === 'string')
})

// Read the same source manifest used by the build and verify every bundled local
// thumbnail against the deployed Worker asset route.
const { readFile } = await import('node:fs/promises')
const blogDataSource = await readFile(new URL('../public/blog/blog-data.js', import.meta.url), 'utf8')
const blogDataMatch = blogDataSource.match(/window\.TC_BLOG_ARTICLES=(\[.*?\]);/s)
if (!blogDataMatch) {
  failures++
  process.stderr.write('FAIL  Local Blog thumbnail manifest: article array is missing\n')
} else {
  const localBlogArticles = JSON.parse(blogDataMatch[1]).filter(article =>
    typeof article.image === 'string' && article.image.startsWith('/blog/'))
  for (const article of localBlogArticles) {
    await check(`Blog thumbnail: ${article.slug}`, article.image, (r, body) =>
      r.status === 200 &&
      (r.headers.get('content-type') ?? '').toLowerCase().includes('image/webp') &&
      body instanceof ArrayBuffer && body.byteLength > 1000 &&
      new Uint8Array(body, 0, 4).every((byte, index) => byte === [0x52, 0x49, 0x46, 0x46][index]) &&
      new Uint8Array(body, 8, 4).every((byte, index) => byte === [0x57, 0x45, 0x42, 0x50][index]))
  }
}

await check('Homepage referrer policy supports Google CMP', '/', r =>
  r.status === 200 && r.headers.get('referrer-policy') === 'strict-origin-when-cross-origin')

await check('CSP Report-Only policy is present without enforcement', '/', r => {
  const policy = r.headers.get('content-security-policy-report-only') ?? ''
  return r.status === 200 && policy.includes("report-uri /api/csp-report") &&
    policy.includes("script-src 'self'") && !policy.includes("'unsafe-inline'") &&
    !r.headers.has('content-security-policy')
})
await check('CSP report endpoint rejects GET', '/api/csp-report', r =>
  r.status === 405 && r.headers.get('allow') === 'POST')
await check('CSP report endpoint accepts and safely acknowledges a report', '/api/csp-report', r =>
  r.status === 204,
  { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: JSON.stringify({
    'csp-report': {
      'document-uri': 'https://tezzconnect.online/?private=not-logged',
      'blocked-uri': 'inline',
      'effective-directive': 'script-src-elem',
      'violated-directive': 'script-src-elem',
      disposition: 'report'
    }
  }) })

await check('CSP report endpoint rejects unsupported content types', '/api/csp-report', r =>
  r.status === 415,
  { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not a report' })
await check('CSP report endpoint rejects malformed JSON', '/api/csp-report', r =>
  r.status === 400,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{invalid json' })
await check('CSP report endpoint enforces the 16 KiB body limit', '/api/csp-report', r =>
  r.status === 413,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: 'x'.repeat(16_500) }) })

await check('Global security response headers', '/', r => {
  const expected = {
    'strict-transport-security': 'max-age=31536000',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  }
  return r.status === 200 && Object.entries(expected).every(([name, value]) =>
    r.headers.get(name) === value)
})


for (const [name, path, destination] of [
  ['Hindi legacy homepage redirect', '/hi/', '/'],
  ['Marathi legacy homepage redirect', '/mr/', '/'],
  ['Bengali legacy homepage redirect', '/bn/', '/'],
  ['Chinese legacy homepage redirect', '/zh-CN/', '/'],
  ['Portuguese legacy tools redirect', '/pt-BR/tools', '/tools'],
  ['Spanish legacy homepage redirect', '/es/', '/'],
  ['French legacy homepage redirect', '/fr/', '/'],
  ['Arabic legacy homepage redirect', '/ar/', '/'],
]) {
  await check(name, path, r =>
    r.status === 301 && r.headers.get('location') === new URL(destination, baseUrl).toString())
}

await check('Cloudflare country locale endpoint', '/locale-country', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 200 && r.headers.get('content-type')?.includes('application/json') &&
    typeof data.country === 'string'
})
await check('Simplified Chinese static locale bundle', '/locales/zh-CN/common.json', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 200 && data['INTERNET SPEED TEST'] === '互联网速度测试' &&
    typeof data._meta?.pageTitles?.Overview === 'string' && typeof data._meta?.pageDescriptions?.Overview === 'string'
})
await check('Arabic locale bundle and RTL metadata', '/locales/ar/common.json', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 200 && data['INTERNET SPEED TEST'] === 'اختبار سرعة الإنترنت' &&
    typeof data._meta?.pageTitles?.Overview === 'string' && typeof data._meta?.pageDescriptions?.Overview === 'string'
})

for (const [name, path, expected, title, canonical, description] of [
  ['Home crawler SEO fallback', '/', 'Free Internet Speed Test', 'Free Internet Speed Test – Download, Upload & Response Time | TEZZ CONNECT', 'https://tezzconnect.online/', 'Check your internet speed for free. Measure download and upload throughput, browser-based response time and variation, then get clear guidance for your connection.'],
  ['About crawler SEO fallback', '/about', 'Understand your connection.', 'About TEZZ CONNECT | Internet Performance Tools', 'https://tezzconnect.online/about'],
  ['Internet Doctor crawler SEO fallback', '/internet-doctor', 'Find out why your internet feels slow or unstable.', 'Internet Doctor: Fix Slow Internet | TEZZ CONNECT', 'https://tezzconnect.online/internet-doctor'],
  ['Network tools crawler SEO fallback', '/tools', 'Practical network tools to understand your connection.', 'Free Network Tools & Diagnostics | TEZZ CONNECT', 'https://tezzconnect.online/tools'],
  ['Global Network crawler SEO fallback', '/global-network', 'Explore regional internet performance signals.', 'Global Network Benchmarks | TEZZ CONNECT', 'https://tezzconnect.online/global-network'],
]) {
  await check(name, path, (r, body) => {
    const missing = []
    if (r.status !== 200) missing.push(`status=${r.status}`)
    if (!body.includes('id="seo-fallback"')) missing.push('fallback markup missing')
    if (!body.includes(expected)) missing.push('expected page text missing')
    if (!body.includes(`<title>${title}</title>`)) missing.push('expected title missing')
    if (!body.includes(`href="${canonical}"`)) missing.push('expected canonical missing')
    if (description && !body.includes(`<meta name="description" content="${description}"`)) missing.push('expected meta description missing')
    if (description && !body.includes(`<meta property="og:description" content="${description}"`)) missing.push('expected Open Graph description missing')
    if (description && !body.includes(`<meta name="twitter:description" content="${description}"`)) missing.push('expected Twitter description missing')
    if (!(r.headers.get('cache-control') ?? '').includes('no-store')) missing.push('crawler response is cacheable')
    return missing.length ? `HTTP ${r.status}; ${missing.join(', ')}; content-type=${r.headers.get('content-type')}; body-start=${body.slice(0, 220).replace(/\\s+/g, ' ')}` : true
  }, { headers: { 'user-agent': 'Googlebot' } })
}


await check('AdSense publisher crawler homepage fallback', '/', (r, body) =>
  r.status === 200 && body.includes('id="seo-fallback"') &&
  body.includes('Free Internet Speed Test') &&
  body.includes('href="https://tezzconnect.online/"'),
  { headers: { 'user-agent': 'Mediapartners-Google' } })
await check('Google AdsBot homepage fallback', '/', (r, body) =>
  r.status === 200 && body.includes('id="seo-fallback"') &&
  body.includes('Free Internet Speed Test') &&
  body.includes('href="https://tezzconnect.online/"'),
  { headers: { 'user-agent': 'AdsBot-Google' } })

const namedAiCrawlerUserAgents = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
]
const aiCrawlerSpaPaths = [
  '/',
  '/internet-doctor',
  '/internet-doctor/',
  '/about',
  '/about/',
  '/contact',
  '/contact/',
  '/tools',
  '/tools/',
  '/global-network',
  '/global-network/',
]
for (const userAgent of namedAiCrawlerUserAgents) {
  for (const path of aiCrawlerSpaPaths) {
    await check(`AI crawler ${userAgent} SPA fallback ${path}`, path, (r, body) =>
      r.status === 200 &&
      body.includes('id="seo-fallback"') &&
      body.includes('<h1') && body.includes('</h1>') &&
      (r.headers.get('cache-control') ?? '').includes('no-store'),
      { headers: { 'user-agent': userAgent } })
  }
  for (const [path, expectedTitle] of [
    ['/privacy-policy/', 'Privacy Policy'],
    ['/terms-of-use/', 'Terms of Use'],
  ]) {
    await check(`AI crawler ${userAgent} legal page ${path}`, path, (r, body) =>
      r.status === 200 &&
      body.includes(`<title>${expectedTitle} | TEZZ CONNECT</title>`) &&
      body.includes(`<h1>${expectedTitle}</h1>`) &&
      body.includes(`href="https://tezzconnect.online${path}"`) &&
      body.includes('TEZZ CONNECT'),
      { headers: { 'user-agent': userAgent } })
  }
}

for (const [name, path] of [
  ['Home browser fallback hidden', '/'],
  ['About browser fallback hidden', '/about'],
  ['Internet Doctor browser fallback hidden', '/internet-doctor'],
  ['Network tools browser fallback hidden', '/tools'],
  ['Global Network browser fallback hidden', '/global-network'],
]) {
  await check(name, path, (r, body) =>
    r.status === 200 && !body.includes('id="seo-fallback"'))
}

await check('API health and version', '/api/v1/health', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 200 && data.ok === true && data.version === 'v1' && r.headers.get('x-api-version') === 'v1' && Boolean(r.headers.get('x-request-id')) && Boolean(r.headers.get('server-timing'))
})
await check('Ping endpoint', '/api/v1/speed/ping', r => r.status === 204 && Boolean(r.headers.get('x-request-id')) && Boolean(r.headers.get('server-timing')))
await check('Ping rejects unsupported method', '/api/v1/speed/ping', r => r.status === 405, { method: 'POST' })
await check('Bounded streamed download and content type', '/api/v1/speed/download?durationMs=1000&maxBytes=1000000', (r, body) =>
  r.status === 200 && body.byteLength > 0 && body.byteLength <= 1_000_000 &&
  r.headers.get('content-type')?.includes('application/octet-stream') &&
  r.headers.get('content-length') === null)
await check('Download maximum-byte guardrail', '/api/v1/speed/download?durationMs=1000&maxBytes=26000000', r => r.status === 400)
await check('Upload accepts exact payload', '/api/v1/speed/upload?bytes=65536', (r, body) =>
  r.status === 200 && JSON.parse(body).ok === true,
  { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(65536) })
await check('Upload rejects size mismatch', '/api/v1/speed/upload?bytes=65536', r => r.status === 400,
  { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(1024) })
await check('Sitemap XML', '/sitemap.xml', (r, body) =>
  r.status === 200 && r.headers.get('content-type')?.includes('application/xml') && body.includes('<urlset') && body.includes('https://tezzconnect.online/') && ['/internet-doctor','/tools','/global-network'].every(path => body.includes(`https://tezzconnect.online${path}`)))

await check('AdSense ads.txt publisher declaration', '/ads.txt', (r, body) =>
  r.status === 200 && r.headers.get('content-type')?.includes('text/plain') &&
  body.split(/\\r?\\n/).some(line => line.trim() === 'google.com, pub-3893813894265886, DIRECT, f08c47fec0942fa0'))
await check('Speed-test measurement methodology page', '/measurement-methodology/', (r, body) =>
  r.status === 200 && r.headers.get('content-type')?.includes('text/html') &&
  body.includes('<h1>How the TEZZ CONNECT internet speed test works</h1>') &&
  body.includes('HTTP response time') && body.includes('What this test cannot measure') &&
  body.includes('href="https://tezzconnect.online/measurement-methodology/"'))
for (const [name, path] of [
  ['Privacy Policy app route', '/privacy-policy/'],
  ['Terms of Use app route', '/terms-of-use/'],
]) {
  await check(name, path, (r, body) =>
    r.status === 200 && r.headers.get('content-type')?.includes('text/html') &&
    body.includes('<div id="root"') && body.includes('/assets/'))
}

// Search crawlers must receive the complete static legal documents, not the
// empty React shell. The no-slash legacy paths canonicalize to the slash URLs.
for (const [name, path, heading, canonical] of [
  ['Privacy Policy crawler document', '/privacy-policy/', '<h1>Privacy Policy</h1>', 'https://tezzconnect.online/privacy-policy/'],
  ['Terms of Use crawler document', '/terms-of-use/', '<h1>Terms of Use</h1>', 'https://tezzconnect.online/terms-of-use/'],
]) {
  await check(name, path, (r, body) =>
    r.status === 200 &&
    r.headers.get('content-type')?.includes('text/html') &&
    body.includes(heading) &&
    body.includes('<link rel="canonical" href="' + canonical + '">') &&
    body.includes('<meta name="robots" content="index,follow">') &&
    (r.headers.get('cache-control') ?? '').includes('no-store') &&
    !body.includes('<div id="root"'),
  { headers: { 'user-agent': 'Googlebot' } })
}
// Verify named AI crawlers receive the same complete static legal documents.
for (const userAgent of [
  'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot',
  'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended',
]) {
  for (const [name, path, heading] of [
    ['Privacy Policy', '/privacy-policy/', '<h1>Privacy Policy</h1>'],
    ['Terms of Use', '/terms-of-use/', '<h1>Terms of Use</h1>'],
  ]) {
    await check(`${userAgent} receives static ${name}`, path, (r, body) =>
      r.status === 200 && body.includes(heading) &&
      body.includes('name="robots" content="index,follow"') &&
      (r.headers.get('cache-control') ?? '').includes('no-store') &&
      !body.includes('<div id="root"'),
    { headers: { 'user-agent': userAgent } })
  }
}

for (const [name, path, destination] of [
  ['Privacy Policy crawler canonical redirect', '/privacy-policy', 'https://tezzconnect.online/privacy-policy/'],
  ['Terms of Use crawler canonical redirect', '/terms-of-use', 'https://tezzconnect.online/terms-of-use/'],
]) {
  await check(name, path, r =>
    r.status === 301 && r.headers.get('location') === destination,
  { headers: { 'user-agent': 'Googlebot' } })
}
for (const [name, path, heading] of [
  ['Cookie Policy', '/cookie-policy/', '<h1>Cookie Policy</h1>'],
  ['Affiliate Disclosure', '/affiliate-disclosure/', '<h1>Affiliate Disclosure</h1>'],
]) {
  await check(name, path, (r, body) =>
    r.status === 200 && r.headers.get('content-type')?.includes('text/html') &&
    body.includes(heading) && body.includes('tezzconnect.contact@gmail.com'))
}


await check('Internet Knowledge Hub index', '/guides/', (r, body) =>
  r.status === 200 && body.includes('<title>Internet Knowledge Hub: Wi-Fi & Speed | TEZZ CONNECT</title>') &&
  body.includes('id="learning-paths"') && body.includes('id="hub-guide-list"') &&
  body.includes('/guides/internet-learning-roadmap/'))

for (const slug of [
  'connection-troubleshooter', 'home-network-planner', 'how-the-internet-works',
  'improve-wifi-speed', 'interactive-network-lab', 'internet-learning-roadmap',
  'internet-speed-explained', 'internet-speed-for-gaming', 'latency-and-jitter',
  'networking-buying-guides', 'networking-glossary', 'upload-speed-explained',
  'what-is-the-internet', 'wifi-security-checkup', 'wifi-signal-simulator',
]) {
  await check(`Guide metadata and breadcrumb: ${slug}`, `/guides/${slug}/`, (r, body) =>
    r.status === 200 && body.includes('<title>') && body.includes('rel="canonical"') &&
    body.includes('"@type":"BreadcrumbList"') && body.includes('https://tezzconnect.online/guides/'))
}

await check('Robots policy', '/robots.txt', (r, body) =>
  r.status === 200 && r.headers.get('content-type')?.includes('text/plain') && body.includes('Sitemap: https://tezzconnect.online/sitemap.xml'))

await check('llms.txt discovery guide', '/llms.txt', (r, body) =>
  r.status === 200 && /text\/(markdown|plain)/i.test(r.headers.get('content-type') ?? '') &&
  body.startsWith('# TEZZ CONNECT') && body.includes('https://tezzconnect.online/'))

for (const path of ['/.well-known/ard.json', '/.well-known/ai-catalog.json']) {
  await check(`ARD manifest ${path}`, path, (r, body) => {
    const data = JSON.parse(body)
    return r.status === 200 && r.headers.get('content-type')?.includes('application/json') &&
      Array.isArray(data.entries)
  })
}

await check('Benchmark summary endpoint', '/api/v1/benchmarks/summary', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 200 && data.ok === true && data.minimumSamples === 30 && Array.isArray(data.regions)
})
await check('Benchmark submission requires explicit consent', '/api/v1/benchmarks/submit', (r, body) => {
  const data = JSON.parse(body)
  return r.status === 400 && data.ok === false
}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: false, protocolVersion: 'v1', downloadMbps: 50, uploadMbps: 20, latencyMs: 30, jitterMs: 2 }) })

if (failures > 0) {
  process.stderr.write(`\nProduction smoke checks failed: ${failures}\n`)
  process.exitCode = 1
} else {
  process.stdout.write('\nAll production smoke checks passed.\n')
}


await check('IP geolocation API response contract and privacy', '/api/v1/geolocation', (r, body) => {
  let data
  try { data = JSON.parse(body) } catch { return 'response is not valid JSON' }
  const location = data.location
  const privacy = data.privacy
  const validCoordinate = value => value === null || (typeof value === 'number' && Number.isFinite(value))
  const coordinatesValid = location?.coordinates === null ||
    (location?.coordinates && validCoordinate(location.coordinates.latitude) &&
      validCoordinate(location.coordinates.longitude) &&
      location.coordinates.latitude >= -90 && location.coordinates.latitude <= 90 &&
      location.coordinates.longitude >= -180 && location.coordinates.longitude <= 180)
  const nullableStrings = ['city', 'region', 'regionCode', 'countryCode', 'continentCode', 'timezone']
  return r.status === 200 &&
    r.headers.get('content-type')?.includes('application/json') &&
    r.headers.get('x-api-version') === 'v1' &&
    (r.headers.get('cache-control') ?? '').includes('no-store') &&
    data.ok === true && typeof data.available === 'boolean' &&
    data.source === 'cloudflare-ip-geolocation' && data.method === 'ip' &&
    data.precision === 'approximate' &&
    nullableStrings.every(key => location && (location[key] === null || typeof location[key] === 'string')) &&
    coordinatesValid &&
    privacy?.ipAddressReturned === false &&
    privacy?.locationStored === false &&
    privacy?.gpsPermissionRequired === false &&
    typeof data.timestamp === 'string' && Number.isFinite(Date.parse(data.timestamp))
})
await check('IP geolocation rejects unsupported methods', '/api/v1/geolocation', (r, body) => {
  let data
  try { data = JSON.parse(body) } catch { return 'error response is not valid JSON' }
  return r.status === 405 && r.headers.get('allow') === 'GET, HEAD' &&
    data.ok === false && data.message === 'Method not allowed'
}, { method: 'POST' })
await check('IP geolocation HEAD response', '/api/v1/geolocation', r =>
  r.status === 200 && r.headers.get('x-api-version') === 'v1' &&
  (r.headers.get('cache-control') ?? '').includes('no-store'), { method: 'HEAD' })
