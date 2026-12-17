import { readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

const root = resolve('public/blog')
const htmlFiles = []

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) await collect(file)
    else if (entry.isFile() && entry.name.endsWith('.html')) htmlFiles.push(file)
  }
}

function targetExists(pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return false
  }
  const relative = decoded.replace(/^\/+/, '')
  const candidates = decoded.endsWith('/')
    ? [resolve('public', relative, 'index.html')]
    : [
        resolve('public', relative),
        resolve('public', relative, 'index.html'),
        resolve('public', relative + '.html'),
      ]
  return candidates.some((candidate) =>
    candidate.startsWith(resolve('public') + sep) && existsSync(candidate)
  )
}

function pageFile(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '')
  const candidates = pathname.endsWith('/')
    ? [resolve('public', relative, 'index.html')]
    : [resolve('public', relative), resolve('public', relative, 'index.html'), resolve('public', relative + '.html')]
  return candidates.find((candidate) =>
    candidate.startsWith(resolve('public') + sep) && existsSync(candidate) &&
    candidate.endsWith('.html')
  )
}

await collect(root)
const errors = []
let checkedLinks = 0

for (const file of htmlFiles) {
  const html = await readFile(file, 'utf8')
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const href = match[1]
    if (!href.startsWith('/blog/')) continue
    let pathname
    try {
      pathname = new URL(href, 'https://tezzconnect.online').pathname
    } catch {
      errors.push(`Invalid Blog URL in ${file}: ${href}`)
      continue
    }
    checkedLinks += 1
    if (!targetExists(pathname)) {
      const line = html.slice(0, match.index).split('\n').length
      errors.push(`${file}:${line} links to missing Blog resource: ${href}`)
    }
  }
}

const sitemapPath = join(root, 'sitemap.xml')
const sitemap = await readFile(sitemapPath, 'utf8')
const sitemapUrls = [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((match) => match[1].trim())
const seenUrls = new Set()
const seenTitles = new Map()
if (sitemapUrls.length === 0) errors.push('Blog sitemap contains no URL entries')
for (const url of sitemapUrls) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    errors.push(`Invalid URL in Blog sitemap: ${url}`)
    continue
  }
  if (parsed.origin !== 'https://tezzconnect.online' || !parsed.pathname.startsWith('/blog/')) {
    errors.push(`Blog sitemap URL has unexpected host or path: ${url}`)
    continue
  }
  if (seenUrls.has(url)) errors.push(`Duplicate URL in Blog sitemap: ${url}`)
  seenUrls.add(url)
  const file = pageFile(parsed.pathname)
  if (!file) {
    errors.push(`Blog sitemap URL has no local HTML page: ${url}`)
    continue
  }
  const html = await readFile(file, 'utf8')
  const canonicals = [...html.matchAll(/<link\b(?=[^>]*\brel=["']canonical["'])(?=[^>]*\bhref=["']([^"']+)["'])[^>]*>/gi)]
  if (canonicals.length !== 1) errors.push(`Expected exactly one canonical link: ${file} (found ${canonicals.length})`)
  else if (canonicals[0][1] !== url) errors.push(`Canonical does not match sitemap URL in ${file}: ${canonicals[0][1]}`)
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() ?? ''
  if (!title) errors.push(`Missing page title: ${file}`)
  else {
    const titleKey = title.replace(/\s+/g, ' ').toLowerCase()
    if (seenTitles.has(titleKey)) errors.push(`Duplicate page title in sitemap: ${file} duplicates ${seenTitles.get(titleKey)} (${title})`)
    else seenTitles.set(titleKey, file)
  }
  const h1Count = (html.match(/<h1\b/gi) ?? []).length
  if (h1Count !== 1) errors.push(`Expected exactly one H1 in sitemap page: ${file} (found ${h1Count})`)
  if (/<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*\bnoindex\b)[^>]*>/i.test(html)) {
    errors.push(`Sitemap page is marked noindex: ${file}`)
  }
}

const categorySlugs = [
  'broadband-isp-insights',
  'internet-in-everyday-life',
  'internet-problems-fixes',
  'internet-speed-performance',
  'internet-technology-updates',
]
for (const slug of categorySlugs) {
  const file = join(root, 'category', slug, 'index.html')
  const html = await readFile(file, 'utf8')
  const description = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1] ?? ''
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? ''
  const h1Count = (html.match(/<h1\b/gi) ?? []).length
  const articleHeading = html.indexOf('<h2>Articles in this category</h2>')
  const firstCardHeading = html.indexOf('<h3>')
  if (!title || title.length > 60) errors.push(`Category title missing or too long: ${slug}`)
  if (description.length < 70 || description.length > 160) errors.push(`Category description length must be 70–160 characters: ${slug} (${description.length})`)
  if (h1Count !== 1) errors.push(`Expected one H1 on category page: ${slug}`)
  if (articleHeading < 0 || firstCardHeading < articleHeading) errors.push(`Category article cards need an H2 section heading before H3 card titles: ${slug}`)
}
const speedCategory = await readFile(join(root, 'category', 'internet-speed-performance', 'index.html'), 'utf8')
for (const href of ['/guides/internet-speed-explained/', '/guides/latency-and-jitter/', '/guides/speed-test-methodology/']) {
  if (!speedCategory.includes(`href="${href}"`)) errors.push(`Speed category is missing related guide link: ${href}`)
}
if (errors.length) {
  console.error('Blog internal-link, sitemap and SEO validation failed:')
  for (const error of errors) console.error(' - ' + error)
  process.exit(1)
}

console.log(`Blog validation passed: ${htmlFiles.length} HTML files, ${checkedLinks} local Blog links, and ${sitemapUrls.length} sitemap pages checked for canonical, title, H1 and indexability.`)
