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


// Diagnostic assertions for browser-based audits. Keep the checks explicit so a
// failure identifies the exact missing app-shell marker instead of only HTTP 200.
for (const [name, userAgent] of [
  ['Lighthouse browser app shell', 'Mozilla/5.0 Chrome-Lighthouse'],
  ['PageSpeed browser app shell', 'Mozilla/5.0 PageSpeed'],
  ['Headless Chrome browser app shell', 'Mozilla/5.0 HeadlessChrome'],
]) {
  await check(name, '/', (r, body) => {
    const missing = []
    if (r.status !== 200) missing.push(`status=${r.status}`)
    if (typeof body !== 'string') missing.push('body is not text')
    else {
      if (!body.includes('<div id="root"')) missing.push('React root marker missing')
      if (!body.includes('/assets/')) missing.push('asset reference missing')
      if (body.includes('id="seo-fallback"')) missing.push('SEO fallback unexpectedly present')
    }
    return missing.length
      ? `${missing.join(', ')}; content-type=${r.headers.get('content-type')}; cache-control=${r.headers.get('cache-control')}; body-start=${String(body).slice(0, 500).replace(/\\s+/g, ' ')}`
      : true
  }, { headers: { 'user-agent': userAgent } })
}
