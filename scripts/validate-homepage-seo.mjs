import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const [html, app, worker, methodology, sitemap] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../worker/index.ts', import.meta.url), 'utf8'),
  readFile(new URL('../public/measurement-methodology/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/sitemap.xml', import.meta.url), 'utf8'),
])

const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? ''
const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? ''
assert.match(title, /^Internet Speed Test/i, 'Homepage title must lead with the primary search intent')
assert.ok(description.length >= 120 && description.length <= 170, `Homepage description length should be 120–170 characters; found ${description.length}`)
assert.ok(description.includes('HTTP latency and response variation'), 'Homepage metadata must describe the actual browser HTTP measurements')
assert.ok(!/\bping\b|connection stability/i.test(description), 'Homepage metadata must not imply ICMP ping or a general stability measurement')
assert.ok(html.includes(`<meta property="og:description" content="${description}" />`), 'Open Graph description must match the homepage description')
assert.ok(html.includes(`<meta name="twitter:description" content="${description}" />`), 'Twitter description must match the homepage description')
assert.ok(html.includes(`"description": "${description}"`), 'WebSite structured-data description must match the homepage description')
assert.match(html, /rel="canonical" href="https:\/\/tezzconnect\.online\/" /)
assert.match(html, /"@type": "FAQPage"/, 'Homepage should expose FAQ structured data')
assert.ok(html.includes('<meta property="og:site_name" content="TEZZ CONNECT" />'), 'Open Graph must use the full TEZZ CONNECT brand name')
assert.ok(html.includes('"@type": "Organization"') && html.includes('"alternateName": "TEZZ CONNECT Internet Performance Platform"'), 'Organization structured data must identify the distinct TEZZ CONNECT platform')
assert.ok(html.includes('"@type": "WebSite"') && html.includes('"alternateName": ["TEZZ CONNECT Internet Speed Test", "tezzconnect.online"]'), 'WebSite structured data must provide distinctive site-name alternatives')
assert.ok(worker.includes('TEZZ CONNECT is an independent internet performance and networking education platform'), 'Crawler About content must clearly identify the platform purpose')
assert.ok(app.includes('TEZZ CONNECT is an independent internet performance and networking education platform'), 'Visible About content must clearly identify the platform purpose')

const questions = [
  "Why is my Wi-Fi speed different from the speed in my ISP plan?",
  "What ping is ideal for gaming or video calls?",
  "What causes high jitter or inconsistent response times?",
  "How can I improve my broadband speed?",
  "How does the Tezz internet speed test work?"
]
for (const question of questions) {
  assert.ok(app.includes(question), `Visible homepage FAQ missing: ${question}`)
  assert.ok(worker.includes(question), `Crawler homepage FAQ missing: ${question}`)
}
assert.match(app, /Wi-Fi Troubleshooting/, 'Homepage must not imply that the browser reads Wi-Fi radio signal strength')
assert.match(app, /language === 'en'/, 'English-only editorial copy must not overwrite other localized homepages')
assert.match(worker, /HTTP request-and-response timing to the TEZZ CONNECT edge/, 'Crawler copy must explain the actual latency method')
assert.match(worker, /Explore the Internet Knowledge Hub/, 'Crawler copy should link to the separate Knowledge Hub')
assert.match(worker, /Visit the Blog/, 'Crawler copy should retain the separate Blog link')
assert.ok(worker.includes('Mediapartners-Google|AdsBot-Google|Google-Display-Ads-Bot'), 'Crawler fallback must include Google advertising review crawlers')
assert.match(methodology, /How the TEZZ CONNECT internet speed test works/, 'A standalone methodology page must explain the test')
assert.match(methodology, /HTTP response time/, 'Methodology must distinguish browser HTTP response time')
assert.match(methodology, /What this test cannot measure/, 'Methodology must clearly state measurement limitations')
assert.ok(app.includes('/measurement-methodology/'), 'Homepage must link to the methodology page')
assert.ok(sitemap.includes('https://tezzconnect.online/measurement-methodology/'), 'Methodology page must be discoverable in the sitemap')



// The crawler fallback must describe the same homepage proposition as the visible React hero.
// Lighthouse/PageSpeed user agents are browser audits and must not enter the crawler branch.
const homepageTitle = html.split('<title>')[1]?.split('</title>')[0] ?? ''
const homepageDescription = html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? ''
assert.ok(worker.includes(`title: "${homepageTitle}",`), 'Worker crawler title must match the visible homepage title')
assert.ok(worker.includes(`description: "${homepageDescription}",`), 'Worker crawler description must match the initial homepage description')
assert.ok(worker.includes('<h1>Internet <em>Speed Test</em> – Check Download, Upload &amp; Latency</h1>'), 'Crawler homepage H1 must match the visible React homepage H1')
assert.ok(worker.includes('TEZZ CONNECT is an online internet speed test that measures download speed, upload speed, HTTP latency and response variation.'), 'Crawler hero description must match the visible homepage hero')
assert.doesNotMatch(worker.match(/const isCrawler = \/([^;]+)\//)?.[1] ?? '', /HeadlessChrome|Lighthouse|PageSpeed/i, 'Browser audit user agents must not be classified as search crawlers')

console.log('English homepage SEO, crawler/browser parity and measurement-accuracy checks passed.')
