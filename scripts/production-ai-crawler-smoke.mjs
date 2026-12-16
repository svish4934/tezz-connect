const baseUrl = (process.env.TEZZ_BASE_URL || 'https://tezzconnect.online').replace(/\/$/, '')
const userAgents = [
  'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot',
  'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended',
]
const spaRoutes = [
  '/', '/internet-doctor', '/internet-doctor/', '/about', '/about/',
  '/contact', '/contact/', '/tools', '/tools/',
  '/global-network', '/global-network/',
]
const legalRoutes = ['/privacy-policy/', '/terms-of-use/']
let passed = 0
let failed = 0

async function check(userAgent, path, legal = false) {
  try {
    const response = await fetch(new URL(path, baseUrl), {
      headers: { 'user-agent': userAgent },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    })
    const body = await response.text()
    const checks = [
      response.status === 200,
      (response.headers.get('content-type') || '').includes('text/html'),
      legal
        ? /<title>[^<]+<\/title>/i.test(body) && /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body)
        : body.includes('id="seo-fallback"') && /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body),
      (response.headers.get('cache-control') || '').includes('no-store'),
    ]
    if (checks.every(Boolean)) {
      passed++
      console.log('PASS ' + userAgent + ' ' + path)
    } else {
      failed++
      console.log('FAIL ' + userAgent + ' ' + path +
        ' status=' + response.status +
        ' content-type=' + response.headers.get('content-type') +
        ' cache-control=' + response.headers.get('cache-control') +
        ' fallback=' + body.includes('id="seo-fallback"') +
        ' title=' + /<title>[^<]+<\/title>/i.test(body) +
        ' h1=' + /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body))
    }
  } catch (error) {
    failed++
    console.log('FAIL ' + userAgent + ' ' + path + ' ' + String(error))
  }
}

for (const userAgent of userAgents) {
  for (const path of spaRoutes) await check(userAgent, path)
  for (const path of legalRoutes) await check(userAgent, path, true)
}

async function checkBaseline(userAgent, path, legal = false) {
  try {
    const response = await fetch(new URL(path, baseUrl), {
      headers: { 'user-agent': userAgent },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    })
    const body = await response.text()
    const contentOk = legal
      ? /<title>[^<]+<\/title>/i.test(body) && /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body)
      : body.includes('id="seo-fallback"') && /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body)
    if (response.status === 200 && (response.headers.get('content-type') || '').includes('text/html') && contentOk) {
      passed++
      console.log('PASS baseline ' + userAgent + ' ' + path)
    } else {
      failed++
      console.log('FAIL baseline ' + userAgent + ' ' + path +
        ' status=' + response.status + ' content-type=' + response.headers.get('content-type') +
        ' fallback=' + body.includes('id="seo-fallback"') +
        ' title=' + /<title>[^<]+<\/title>/i.test(body) +
        ' h1=' + /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(body))
    }
  } catch (error) {
    failed++
    console.log('FAIL baseline ' + userAgent + ' ' + path + ' ' + String(error))
  }
}

for (const path of ['/', '/internet-doctor', '/about', '/contact', '/tools', '/global-network']) {
  await checkBaseline('Googlebot', path)
}
for (const path of legalRoutes) await checkBaseline('Googlebot', path, true)

for (const asset of ['robots.txt', 'llms.txt', 'llms-full.txt']) {
  try {
    const response = await fetch(new URL('/' + asset, baseUrl), { signal: AbortSignal.timeout(12000) })
    const body = await response.text()
    const expected = asset === 'robots.txt'
      ? ['OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended'].every(agent => body.includes(agent))
      : asset === 'llms.txt'
        ? body.includes('TEZZ CONNECT') && body.includes('https://tezzconnect.online/')
        : body.includes('## Knowledge Hub guides') && body.includes('## Blog articles')
    if (response.status === 200 && expected) {
      passed++
      console.log('PASS discovery asset /' + asset)
    } else {
      failed++
      console.log('FAIL discovery asset /' + asset + ' status=' + response.status)
    }
  } catch (error) {
    failed++
    console.log('FAIL discovery asset /' + asset + ' ' + String(error))
  }
}

console.log('PRODUCTION AI CRAWLER AUDIT: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total')
if (failed) process.exitCode = 1
