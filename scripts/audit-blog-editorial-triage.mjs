import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const blogRoot = resolve('public/blog')
const outputRoot = resolve('reports')
const sitemapPath = join(blogRoot, 'sitemap.xml')
const errors = []
const warnings = []
const articles = []
const duplicateParagraphs = new Map()

function decodeEntities(value) {
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
}
function stripTags(value) {
  return decodeEntities(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}
function attr(tag, name) {
  const match = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'))
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
}
function getMainBody(html) {
  const styledArticle = html.match(/<article\\b[^>]*class=["'][^"']*tb-article-body[^"']*["'][^>]*>([\\s\\S]*?)<\\/article>/i)
  if (styledArticle) return styledArticle[1]
  // Some older and technical articles use a plain <article> without the Blog theme class.
  const plainArticle = html.match(/<article\\b[^>]*>([\\s\\S]*?)<\\/article>/i)
  if (plainArticle) return plainArticle[1]
  return (html.match(/<main\\b[^>]*>([\\s\\S]*?)<\\/main>/i) ?? [null, ''])[1]
}
function normaliseParagraph(value) {
  return stripTags(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
function jsonLd(html) {
  const values = []
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[2])
      const visit = node => {
        if (Array.isArray(node)) node.forEach(visit)
        else if (node && typeof node === 'object') {
          values.push(node)
          if (node['@graph']) visit(node['@graph'])
        }
      }
      visit(parsed)
    } catch { /* Existing schema validator reports malformed JSON-LD. */ }
  }
  return values
}
function hasType(node, type) {
  const types = Array.isArray(node?.['@type']) ? node['@type'] : [node?.['@type']]
  return types.includes(type)
}

const sitemap = await readFile(sitemapPath, 'utf8')
const sitemapUrls = [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map(match => match[1].trim())
const excludedPaths = new Set([
  '/blog/', '/blog/about/', '/blog/editorial-policy/', '/blog/disclaimer/',
  '/blog/author/suraj-vishwakarma/',
])
const articleUrls = [...new Set(sitemapUrls)].filter(value => {
  let parsed
  try { parsed = new URL(value) } catch {
    errors.push('Invalid URL in Blog sitemap: ' + value)
    return false
  }
  return parsed.origin === 'https://tezzconnect.online' &&
    parsed.pathname.startsWith('/blog/') &&
    !excludedPaths.has(parsed.pathname) &&
    !parsed.pathname.startsWith('/blog/category/') &&
    !parsed.pathname.startsWith('/blog/author/')
})

for (const url of articleUrls) {
  const slug = new URL(url).pathname.split('/').filter(Boolean).at(-1)
  const file = join(blogRoot, slug, 'index.html')
  let html
  try { html = await readFile(file, 'utf8') } catch {
    errors.push('Sitemap article has no readable local HTML file: ' + url)
    continue
  }

  const body = getMainBody(html)
  const visibleText = stripTags(body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '))
  const wordCount = visibleText ? visibleText.split(/\s+/).length : 0
  const h2Count = [...body.matchAll(/<h2\b/gi)].length
  const h3Count = [...body.matchAll(/<h3\b/gi)].length
  const paragraphs = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(match => normaliseParagraph(match[1]))
    .filter(value => value.split(' ').length >= 35)
  const uniqueParagraphs = new Set(paragraphs)
  const images = [...body.matchAll(/<img\b[^>]*>/gi)].map(match => match[0])
  const missingImageAlt = images.filter(tag => !attr(tag, 'alt')).length
  const externalLinks = [...body.matchAll(/<a\b[^>]*>/gi)]
    .map(match => attr(match[0], 'href'))
    .filter(href => /^https?:\/\//i.test(href))
  const externalDomains = [...new Set(externalLinks.map(href => {
    try { return new URL(href).hostname.toLowerCase().replace(/^www\./, '') } catch { return null }
  }).filter(Boolean))]
  const internalArticleLinks = [...body.matchAll(/<a\b[^>]*>/gi)]
    .map(match => attr(match[0], 'href'))
    .filter(href => href.startsWith('/blog/') && !href.startsWith('/blog/category/') && !href.startsWith('/blog/author/'))
  const schema = jsonLd(html)
  const posting = schema.find(node => hasType(node, 'BlogPosting') || hasType(node, 'Article'))
  const title = stripTags((html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) ?? [null, ''])[1])
  const description = attr((html.match(/<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/i) ?? [''])[0], 'content')
  const canonical = attr((html.match(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/i) ?? [''])[0], 'href')
  const datePublished = posting?.datePublished ?? null
  const dateModified = posting?.dateModified ?? null
  const authorPresent = Boolean(posting?.author) && /Suraj Vishwakarma/i.test(html)
  const faqSchema = schema.some(node => hasType(node, 'FAQPage'))
  const paragraphUniqueness = paragraphs.length ? uniqueParagraphs.size / paragraphs.length : 1

  for (const paragraph of uniqueParagraphs) {
    const list = duplicateParagraphs.get(paragraph) ?? []
    list.push(slug)
    duplicateParagraphs.set(paragraph, list)
  }

  const pageWarnings = []
  if (wordCount < 600) pageWarnings.push('Short main-body text: review manually; not an AdSense pass/fail threshold')
  if (h2Count < 3) pageWarnings.push('Fewer than three H2 sections: check topic coverage and task completion')
  if (externalLinks.length === 0) pageWarnings.push('No external references found in article body')
  if (externalLinks.length > 0 && externalDomains.length === 1) pageWarnings.push('External references use only one domain')
  if (images.length > 0 && missingImageAlt > 0) pageWarnings.push('One or more article images have no alt text')
  if (!datePublished) pageWarnings.push('No datePublished in BlogPosting schema; do not invent a date')
  if (!posting) pageWarnings.push('No BlogPosting/Article entity found')
  if (!authorPresent) pageWarnings.push('Author attribution not clearly confirmed in body and schema')
  if (!internalArticleLinks.length) pageWarnings.push('No contextual internal Blog links found in article body')
  if (paragraphUniqueness < 0.85) pageWarnings.push('Repeated long paragraphs within this article; inspect for duplication')

  articles.push({
    slug, url, title, description, canonical, wordCount, h2Count, h3Count,
    paragraphCount: paragraphs.length, uniqueLongParagraphCount: uniqueParagraphs.size,
    paragraphUniqueness: Number(paragraphUniqueness.toFixed(3)),
    externalLinkCount: externalLinks.length, externalDomainCount: externalDomains.length,
    externalDomains, contextualInternalBlogLinks: internalArticleLinks.length,
    imageCount: images.length, missingImageAlt, datePublished, dateModified,
    authorPresent, hasBlogPostingSchema: Boolean(posting), hasFaqSchema: faqSchema,
    warnings: pageWarnings
  })
  for (const warning of pageWarnings) warnings.push(slug + ': ' + warning)
}

const duplicateClusters = [...duplicateParagraphs.entries()]
  .filter(([, slugs]) => new Set(slugs).size > 1)
  .map(([paragraph, slugs]) => ({
    paragraphPreview: paragraph.slice(0, 220),
    wordCount: paragraph.split(' ').length,
    articleSlugs: [...new Set(slugs)]
  }))
  .filter(item => item.articleSlugs.length > 1)
  .sort((a, b) => b.articleSlugs.length - a.articleSlugs.length)

const report = {
  generatedAt: new Date().toISOString(),
  auditType: 'Editorial triage signals; not an automated content-quality or AdSense approval score',
  source: 'public/blog/sitemap.xml and each corresponding article HTML file',
  articleCount: articles.length,
  errors,
  warningCount: warnings.length,
  summary: {
    under600Words: articles.filter(item => item.wordCount < 600).length,
    under1000Words: articles.filter(item => item.wordCount < 1000).length,
    fewerThanThreeH2: articles.filter(item => item.h2Count < 3).length,
    noExternalReferences: articles.filter(item => item.externalLinkCount === 0).length,
    onlyOneExternalDomain: articles.filter(item => item.externalLinkCount > 0 && item.externalDomainCount === 1).length,
    noContextualInternalLinks: articles.filter(item => item.contextualInternalBlogLinks === 0).length,
    missingImageAlt: articles.filter(item => item.missingImageAlt > 0).length,
    missingPublicationDate: articles.filter(item => !item.datePublished).length,
    missingAuthorAttribution: articles.filter(item => !item.authorPresent).length,
    duplicateParagraphClustersAcrossArticles: duplicateClusters.length
  },
  duplicateParagraphClusters: duplicateClusters,
  articles
}

await mkdir(outputRoot, { recursive: true })
await writeFile(join(outputRoot, 'blog-editorial-triage.json'), JSON.stringify(report, null, 2) + '\n')
const markdown = [
  '# Blog Editorial Triage',
  '',
  'This is an automated triage report, not an editorial quality score or an AdSense approval prediction.',
  '',
  '## Summary',
  '',
  '| Signal | Pages |',
  '|---|---:|',
  ...Object.entries(report.summary).map(([key, value]) => '| ' + key + ' | ' + value + ' |'),
  '',
  '## Per-article signals',
  '',
  '| Article | Words | H2 | External domains | Internal links | Warnings |',
  '|---|---:|---:|---:|---:|---|',
  ...articles.map(item => '| ' + item.slug + ' | ' + item.wordCount + ' | ' + item.h2Count + ' | ' + item.externalDomainCount + ' | ' + item.contextualInternalBlogLinks + ' | ' + (item.warnings.join('; ') || 'None detected') + ' |'),
  '',
  '## Cross-article repeated paragraph candidates',
  '',
  ...duplicateClusters.map(item => '- ' + item.articleSlugs.join(', ') + ': ' + item.paragraphPreview),
  '',
  '## Interpretation',
  '',
  '- Short length, missing dates, low source counts and limited headings are review prompts, not automatic evidence of low value.',
  '- External-link count does not measure source authority, correctness or whether a citation supports the adjacent claim.',
  '- Similar paragraph text may be legitimate shared wording; every candidate requires human inspection in context.',
  '- An editor must judge originality, accuracy, completeness, usefulness, user intent and actual task completion.',
  '',
  '## Structural errors',
  '',
  ...(errors.length ? errors.map(item => '- ' + item) : ['None detected.'])
].join('\n')
await writeFile(join(outputRoot, 'blog-editorial-triage.md'), markdown + '\n')

console.log('Blog editorial triage: ' + articles.length + ' sitemap articles inspected.')
console.log(JSON.stringify(report.summary, null, 2))
console.log('Warnings are review prompts only; they do not fail the build.')
if (errors.length) {
  for (const error of errors) console.error('ERROR: ' + error)
  process.exit(1)
}
