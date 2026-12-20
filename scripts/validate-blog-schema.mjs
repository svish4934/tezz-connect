import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const blogRoot = resolve('public/blog')
const requiredPages = [
  { path: 'index.html', url: 'https://tezzconnect.online/blog/', types: ['CollectionPage', 'Blog', 'BreadcrumbList'] },
  { path: 'about/index.html', url: 'https://tezzconnect.online/blog/about/', types: ['AboutPage', 'BreadcrumbList'] },
  { path: 'editorial-policy/index.html', url: 'https://tezzconnect.online/blog/editorial-policy/', types: ['WebPage', 'BreadcrumbList'] },
  { path: 'disclaimer/index.html', url: 'https://tezzconnect.online/blog/disclaimer/', types: ['WebPage', 'BreadcrumbList'] },
]

async function collectHtml(directory, files = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) await collectHtml(file, files)
    else if (entry.isFile() && entry.name.endsWith('.html')) files.push(file)
  }
  return files
}

function getJsonLd(html, file) {
  const blocks = []
  const pattern = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  for (const match of html.matchAll(pattern)) {
    try {
      blocks.push(JSON.parse(match[1]))
    } catch (error) {
      throw new Error('Invalid JSON-LD in ' + file + ': ' + error.message)
    }
  }
  return blocks
}

function flatten(value, output = []) {
  if (!value || typeof value !== 'object') return output
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, output)
    return output
  }
  output.push(value)
  for (const child of Object.values(value)) flatten(child, output)
  return output
}

function visibleText(value) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeFaqText(value) {
  return visibleText(value)
    .replace(/^\s*\d+[.)]\s*/, '')
    .toLocaleLowerCase('en')
    .replace(/[“”]/g, '"')
    .replace(/[’]/g, "'")
    .replace(/[?.!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function getVisibleFaqPairs(html) {
  const detailsPairs = [...html.matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi)]
    .map((match) => ({
      question: visibleText(match[1]),
      answer: visibleText(match[2].match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? ''),
    }))
    .filter((pair) => pair.question && pair.answer)
  if (detailsPairs.length) return detailsPairs

  const faqSection = html.match(/<section\b[^>]*>\s*<h[23]\b[^>]*>[^<]*(?:frequently asked questions|\bFAQs?\b|quick answers)[^<]*<\/h[23]>([\s\S]*?)<\/section>/i)?.[1]
  if (!faqSection) return []
  const headingPairs = [...faqSection.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>\s*<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => ({ question: visibleText(match[1]), answer: visibleText(match[2]) }))
    .filter((pair) => pair.question && pair.answer)
  if (headingPairs.length) return headingPairs

  // Some Blog articles render compact FAQs as a bold question followed by
  // its answer in the same paragraph (for example, the "Quick answers" section).
  return [...faqSection.matchAll(/<p\b[^>]*>\s*<strong\b[^>]*>([\s\S]*?)<\/strong>\s*([\s\S]*?)<\/p>/gi)]
    .map((match) => ({ question: visibleText(match[1]), answer: visibleText(match[2]) }))
    .filter((pair) => pair.question && pair.answer)

}

const allFiles = await collectHtml(blogRoot)
let totalBlocks = 0
for (const file of allFiles) {
  const html = await readFile(file, 'utf8')
  totalBlocks += getJsonLd(html, file).length
}

const errors = []
for (const page of requiredPages) {
  const file = join(blogRoot, page.path)
  const html = await readFile(file, 'utf8')
  const canonical = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1]
  if (canonical !== page.url) {
    errors.push(file + ': canonical mismatch (expected ' + page.url + ', found ' + (canonical ?? 'none') + ')')
  }

  const entities = flatten(getJsonLd(html, file))
  const types = new Set(entities.flatMap((entity) =>
    Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']].filter(Boolean)
  ))
  for (const type of page.types) {
    if (!types.has(type)) errors.push(file + ': missing required Schema.org type ' + type)
  }

  const pageEntity = entities.find((entity) =>
    (Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']]).some((type) =>
      ['CollectionPage', 'AboutPage', 'WebPage'].includes(type)
    ) && entity.url === page.url
  )
  if (!pageEntity) errors.push(file + ': no page entity matches its canonical URL')
  if (!entities.some((entity) => entity['@type'] === 'ListItem' && entity.item === page.url)) {
    errors.push(file + ': breadcrumb does not end at the canonical page URL')
  }
  if (!entities.some((entity) => entity['@id'] === 'https://tezzconnect.online/#organization')) {
    errors.push(file + ': missing reference to the canonical TEZZ CONNECT Organization entity')
  }
  if (page.path !== 'index.html' && !JSON.stringify(getJsonLd(html, file)).includes('"@id":"https://tezzconnect.online/blog/#blog"')) {
    errors.push(file + ': missing isPartOf reference to the Blog entity')
  }
}


const sitemap = await readFile(join(blogRoot, 'sitemap.xml'), 'utf8')
const sitemapUrls = [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((match) => match[1].trim())
const nonArticlePaths = new Set([
  '/blog/',
  '/blog/about/',
  '/blog/editorial-policy/',
  '/blog/disclaimer/',
  '/blog/author/suraj-vishwakarma/',
])
let articlePagesChecked = 0

for (const url of sitemapUrls) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    errors.push('Invalid URL in Blog sitemap during article schema validation: ' + url)
    continue
  }
  if (parsed.origin !== 'https://tezzconnect.online' || !parsed.pathname.startsWith('/blog/')) continue
  if (nonArticlePaths.has(parsed.pathname) || parsed.pathname.startsWith('/blog/category/')) continue

  const relative = decodeURIComponent(parsed.pathname).replace(/^\/+/, '')
  const file = join(resolve('public'), relative, 'index.html')
  let html
  try {
    html = await readFile(file, 'utf8')
  } catch {
    errors.push('Blog sitemap article has no readable HTML file: ' + url)
    continue
  }

  articlePagesChecked += 1
  const canonical = html.match(/<link\b(?=[^>]*\brel=["']canonical["'])(?=[^>]*\bhref=["']([^"']+)["'])[^>]*>/i)?.[1]
  const entities = flatten(getJsonLd(html, file))
  const faqPage = entities.find((entity) => entity['@type'] === 'FAQPage')
  const visibleFaqPairs = getVisibleFaqPairs(html)
  if (visibleFaqPairs.length && !faqPage) {
    errors.push(file + ': visible FAQ section is missing FAQPage structured data')
  }
  if (faqPage && !visibleFaqPairs.length) {
    errors.push(file + ': FAQPage structured data exists without a visible FAQ section')
  }
  if (faqPage && visibleFaqPairs.length) {
    const schemaFaqPairs = Array.isArray(faqPage.mainEntity) ? faqPage.mainEntity : []
    const schemaQuestions = new Set(schemaFaqPairs.map((item) => normalizeFaqText(item?.name ?? '')))
    const visibleQuestions = new Set(visibleFaqPairs.map((item) => normalizeFaqText(item.question)))
    if (schemaFaqPairs.length !== visibleFaqPairs.length) {
      errors.push(file + ': FAQPage entry count does not match the visible FAQ section')
    }
    if (schemaQuestions.size !== schemaFaqPairs.length) {
      errors.push(file + ': FAQPage contains duplicate question entries')
    }
    if (visibleQuestions.size !== visibleFaqPairs.length) {
      errors.push(file + ': visible FAQ section contains duplicate questions')
    }
    for (const pair of visibleFaqPairs) {
      const schemaItem = schemaFaqPairs.find((item) =>
        normalizeFaqText(item?.name ?? '') === normalizeFaqText(pair.question)
      )
      if (!schemaItem) {
        errors.push(file + ': visible FAQ question is missing from FAQPage structured data: ' + pair.question)
      } else if (normalizeFaqText(schemaItem.acceptedAnswer?.text ?? '') !== normalizeFaqText(pair.answer)) {
        errors.push(file + ': FAQPage answer does not match the visible answer for: ' + pair.question)
      }
    }
    for (const item of schemaFaqPairs) {
      if (!visibleQuestions.has(normalizeFaqText(item?.name ?? ''))) {
        errors.push(file + ': FAQPage contains a question not shown in the visible FAQ section: ' + (item?.name ?? '(unnamed)'))
      }
    }
    if (schemaQuestions.size !== visibleQuestions.size) {
      errors.push(file + ': FAQPage question count does not match the visible FAQ section')
    }
  }
  const posting = entities.find((entity) => {
    const types = Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']]
    return types.includes('BlogPosting')
  })

  if (!posting) {
    errors.push(file + ': missing BlogPosting structured data')
    continue
  }
  if (typeof posting.headline !== 'string' || !posting.headline.trim()) {
    errors.push(file + ': BlogPosting headline is missing')
  }

  const descriptionTag = html.match(/<meta\\b(?=[^>]*\\bname=["']description["'])[^>]*>/i)?.[0]
  const metaDescription = descriptionTag?.match(/\\bcontent=["']([^"']*)["']/i)?.[1]
  if (typeof posting.description !== 'string' || !posting.description.trim()) {
    errors.push(file + ': BlogPosting description is missing')
  } else if (metaDescription && normalizeFaqText(posting.description) !== normalizeFaqText(metaDescription)) {
    errors.push(file + ': BlogPosting description does not match the page meta description')
  }
  if (posting.image !== undefined) {
    const imageValues = Array.isArray(posting.image) ? posting.image : [posting.image]
    const hasValidImage = imageValues.some((image) => {
      const imageUrl = typeof image === 'string' ? image : image?.url
      if (typeof imageUrl !== 'string' || !imageUrl.trim()) return false
      try {
        const parsedImage = new URL(imageUrl, 'https://tezzconnect.online')
        return parsedImage.protocol === 'https:'
      } catch {
        return false
      }
    })
    if (!hasValidImage) errors.push(file + ': BlogPosting image must contain a valid HTTPS image URL when provided')
  }

  const authorValues = Array.isArray(posting.author) ? posting.author : [posting.author]
  if (!authorValues.some((author) => author && typeof author.name === 'string' && author.name.trim())) {
    errors.push(file + ': BlogPosting author name is missing')
  }

  const pageIds = [
    posting.url,
    typeof posting.mainEntityOfPage === 'string' ? posting.mainEntityOfPage : posting.mainEntityOfPage?.['@id'],
  ].filter(Boolean)
  if (!canonical || canonical !== url || !pageIds.includes(url)) {
    errors.push(file + ': BlogPosting URL/mainEntityOfPage must match the page canonical and sitemap URL')
  }
  for (const field of ['datePublished', 'dateModified']) {
    if (posting[field] !== undefined && (typeof posting[field] !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(posting[field]) || Number.isNaN(Date.parse(posting[field])))) {
      errors.push(file + ': BlogPosting ' + field + ' must be a valid ISO date when provided')
    }
  }
}

if (errors.length) {
  console.error('Blog structured-data validation failed:')
  for (const error of errors) console.error(' - ' + error)
  process.exit(1)
}

console.log('Blog structured-data validation passed: ' + allFiles.length + ' HTML files scanned, ' + totalBlocks + ' JSON-LD blocks parsed, ' + requiredPages.length + ' publication pages checked, and ' + articlePagesChecked + ' sitemap articles checked.')
