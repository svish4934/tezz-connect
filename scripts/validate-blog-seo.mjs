import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = 'public/blog'
const strict = process.argv.includes('--strict')
const errors = []
const warnings = []
const report = { generatedAt: new Date().toISOString(), articleCount: 0, checks: {}, articles: [] }

function attribute(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"))
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
}
function clean(value) {
  return value.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
}
function tags(html, tagName) {
  return [...html.matchAll(new RegExp('<' + tagName + '\\b[^>]*>', 'gi'))].map(match => match[0])
}
function jsonLdObjects(value, output = []) {
  if (Array.isArray(value)) value.forEach(item => jsonLdObjects(item, output))
  else if (value && typeof value === 'object') {
    output.push(value)
    if (value['@graph']) jsonLdObjects(value['@graph'], output)
  }
  return output
}
function hasType(node, expected) {
  const types = Array.isArray(node?.['@type']) ? node['@type'] : [node?.['@type']]
  return types.includes(expected)
}
function canonicalOf(html) {
  return tags(html, 'link').filter(tag =>
    attribute(tag, 'rel').toLowerCase().split(/\\s+/).includes('canonical')
  ).map(tag => attribute(tag, 'href'))
}
function metaContent(html, name) {
  return tags(html, 'meta').filter(tag => attribute(tag, 'name').toLowerCase() === name.toLowerCase())
    .map(tag => attribute(tag, 'content'))
}

const sitemap = await readFile(join(root, 'sitemap.xml'), 'utf8')
const sitemapUrls = [...sitemap.matchAll(/<loc>\s*(https:\/\/tezzconnect\.online\/blog\/[^<]+)\s*<\/loc>/gi)]
  .map(match => match[1].trim())
const articleUrls = sitemapUrls.filter(url => {
  const parts = new URL(url).pathname.split('/').filter(Boolean)
  return parts.length === 2 && !['about', 'editorial-policy', 'disclaimer'].includes(parts[1])
})
const duplicateSitemapUrls = [...new Set(sitemapUrls.filter((url, index) => sitemapUrls.indexOf(url) !== index))]
if (duplicateSitemapUrls.length) errors.push('Duplicate Blog sitemap URLs: ' + duplicateSitemapUrls.join(', '))

const titleMap = new Map()
const descriptionMap = new Map()
const directoryEntries = await readdir(root, { withFileTypes: true })
const articleDirectories = new Set(directoryEntries.filter(entry =>
  entry.isDirectory() && !['category', 'author', 'images', 'assets', 'about', 'editorial-policy', 'disclaimer'].includes(entry.name)
).map(entry => entry.name))
const sitemapSlugs = new Set(articleUrls.map(url => new URL(url).pathname.split('/').filter(Boolean).at(-1)))
for (const slug of articleDirectories) {
  if (!sitemapSlugs.has(slug)) warnings.push('Article directory is not listed in Blog sitemap: ' + slug)
}

for (const url of articleUrls) {
  const slug = new URL(url).pathname.split('/').filter(Boolean).at(-1)
  const file = join(root, slug, 'index.html')
  let html
  try { html = await readFile(file, 'utf8') } catch {
    errors.push('Sitemap article has no local HTML file: ' + url)
    continue
  }

  const titleMatches = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)]
  const title = titleMatches.length === 1 ? clean(titleMatches[0][1]) : ''
  const descriptionTags = metaContent(html, 'description')
  const description = descriptionTags.length === 1 ? descriptionTags[0] : ''
  const canonicals = canonicalOf(html)
  const canonical = canonicals.length === 1 ? canonicals[0] : ''
  const ldScripts = [...html.matchAll(/<script\b[^>]*type\s*=\s*(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi)]
  const schemaNodes = []
  const invalidSchemaBlocks = []
  for (let i = 0; i < ldScripts.length; i++) {
    try { schemaNodes.push(...jsonLdObjects(JSON.parse(ldScripts[i][2]))) }
    catch { invalidSchemaBlocks.push(i + 1) }
  }
  const blogPosts = schemaNodes.filter(node => hasType(node, 'BlogPosting') || hasType(node, 'Article'))
  const schemaProblems = []
  if (ldScripts.length === 0) schemaProblems.push('No JSON-LD found')
  if (invalidSchemaBlocks.length) schemaProblems.push('Invalid JSON-LD block(s): ' + invalidSchemaBlocks.join(', '))
  if (blogPosts.length === 0) schemaProblems.push('Missing BlogPosting/Article schema')
  for (const [index, node] of blogPosts.entries()) {
    if (!node.headline) schemaProblems.push('BlogPosting ' + (index + 1) + ': missing headline')
    if (!node.author) schemaProblems.push('BlogPosting ' + (index + 1) + ': missing author')
    if (!node.datePublished) warnings.push('BlogPosting datePublished missing (recommended enhancement; publication date not present in source): ' + slug)
    if (!node.mainEntityOfPage && !node.url) schemaProblems.push('BlogPosting ' + (index + 1) + ': missing mainEntityOfPage/url')
    if (!node.image) warnings.push('BlogPosting image missing: ' + slug)
  }

  if (!title) errors.push('Missing or multiple title tags: ' + slug)
  else {
    const key = title.toLocaleLowerCase()
    titleMap.set(key, [...(titleMap.get(key) ?? []), slug])
    if (title.length < 30 || title.length > 60) warnings.push('Title length ' + title.length + ' (recommended 30–60): ' + slug + ' — ' + title)
  }
  if (descriptionTags.length !== 1 || !description) errors.push('Missing, empty or multiple meta descriptions: ' + slug)
  else {
    const key = description.toLocaleLowerCase().replace(/\s+/g, ' ')
    descriptionMap.set(key, [...(descriptionMap.get(key) ?? []), slug])
    if (description.length < 70 || description.length > 160) warnings.push('Meta description length ' + description.length + ' (recommended 70–160): ' + slug)
  }
  if (canonicals.length !== 1 || canonical !== url) {
    errors.push('Canonical mismatch or duplicate canonical tags: ' + slug + ' — found ' + (canonicals.join(', ') || 'none') + '; expected ' + url)
  }
  for (const problem of schemaProblems) errors.push('Structured data: ' + slug + ' — ' + problem)

  report.articles.push({
    slug, url, title, titleLength: title.length, description, descriptionLength: description.length,
    canonical, canonicalCount: canonicals.length, jsonLdBlockCount: ldScripts.length,
    blogPostingCount: blogPosts.length, schemaProblems
  })
}

for (const [title, slugs] of titleMap) {
  if (slugs.length > 1) errors.push('Duplicate title: ' + slugs.join(', ') + ' — ' + title)
}
for (const [description, slugs] of descriptionMap) {
  if (slugs.length > 1) errors.push('Duplicate meta description: ' + slugs.join(', ') + ' — ' + description)
}

report.articleCount = report.articles.length
const warningBreakdown = {
  missingDatePublished: warnings.filter(item => item.startsWith('BlogPosting datePublished missing')).length,
  missingBlogPostingImage: warnings.filter(item => item.startsWith('BlogPosting image missing')).length,
  titleLength: warnings.filter(item => item.startsWith('Title length ')).length,
  metaDescriptionLength: warnings.filter(item => item.startsWith('Meta description length ')).length,
  articleDirectoriesNotInSitemap: warnings.filter(item => item.startsWith('Article directory is not listed in Blog sitemap: ')).length,
  other: warnings.filter(item =>
    !item.startsWith('BlogPosting datePublished missing') &&
    !item.startsWith('BlogPosting image missing') &&
    !item.startsWith('Title length ') &&
    !item.startsWith('Meta description length ') &&
    !item.startsWith('Article directory is not listed in Blog sitemap: ')
  ).length
}

report.checks = {
  sitemapArticleUrls: articleUrls.length,
  duplicateSitemapUrls: duplicateSitemapUrls.length,
  missingOrMultipleTitles: errors.filter(item => item.includes('title tags')).length,
  duplicateTitles: errors.filter(item => item.startsWith('Duplicate title:')).length,
  missingOrMultipleDescriptions: errors.filter(item => item.includes('meta descriptions')).length,
  duplicateDescriptions: errors.filter(item => item.startsWith('Duplicate meta description:')).length,
  canonicalIssues: errors.filter(item => item.startsWith('Canonical mismatch')).length,
  structuredDataIssues: errors.filter(item => item.startsWith('Structured data:')).length,
  warningBreakdown,
  warnings: warnings.length,
  errors: errors.length
}

await mkdir('reports', { recursive: true })
await writeFile('reports/blog-seo-audit.json', JSON.stringify({ ...report, errors, warnings }, null, 2) + '\n')

console.log('Blog SEO audit: ' + report.articleCount + ' sitemap articles checked.')
console.log(JSON.stringify(report.checks, null, 2))
for (const item of errors) console.error('ERROR: ' + item)
for (const item of warnings) console.warn('WARNING: ' + item)
console.log('Full machine-readable report: reports/blog-seo-audit.json')
if (strict && errors.length) process.exit(1)
