import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const blogRoot = resolve('public/blog')
const requiredPages = [
  {
    path: 'index.html',
    url: 'https://tezzconnect.online/blog/',
    types: ['CollectionPage', 'Blog', 'BreadcrumbList'],
  },
  {
    path: 'about/index.html',
    url: 'https://tezzconnect.online/blog/about/',
    types: ['AboutPage', 'BreadcrumbList'],
  },
  {
    path: 'editorial-policy/index.html',
    url: 'https://tezzconnect.online/blog/editorial-policy/',
    types: ['WebPage', 'BreadcrumbList'],
  },
  {
    path: 'disclaimer/index.html',
    url: 'https://tezzconnect.online/blog/disclaimer/',
    types: ['WebPage', 'BreadcrumbList'],
  },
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
  const pattern = /<script\\b[^>]*type=["']application\\/ld\\+json["'][^>]*>([\\s\\S]*?)<\\/script>/gi
  for (const match of html.matchAll(pattern)) {
    try {
      blocks.push(JSON.parse(match[1]))
    } catch (error) {
      throw new Error(`Invalid JSON-LD in ${file}: ${error.message}`)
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
  const canonical = html.match(/<link\\s+rel=["']canonical["']\\s+href=["']([^"']+)["']/i)?.[1]
  if (canonical !== page.url) {
    errors.push(`${file}: canonical mismatch (expected ${page.url}, found ${canonical ?? 'none'})`)
  }

  const entities = flatten(getJsonLd(html, file))
  const types = new Set(entities.flatMap((entity) =>
    Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']].filter(Boolean)
  ))
  for (const type of page.types) {
    if (!types.has(type)) errors.push(`${file}: missing required Schema.org type ${type}`)
  }

  const pageEntity = entities.find((entity) =>
    (Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']]).some((type) =>
      ['CollectionPage', 'AboutPage', 'WebPage'].includes(type)
    ) && entity.url === page.url
  )
  if (!pageEntity) errors.push(`${file}: no page entity matches its canonical URL`)
  if (!entities.some((entity) => entity['@type'] === 'ListItem' && entity.item === page.url)) {
    errors.push(`${file}: breadcrumb does not end at the canonical page URL`)
  }
  if (!entities.some((entity) => entity['@id'] === 'https://tezzconnect.online/#organization')) {
    errors.push(`${file}: missing reference to the canonical TEZZ CONNECT Organization entity`)
  }
  if (page.path !== 'index.html' && !entities.some((entity) =>
    entity['@type'] === 'Blog' && entity['@id'] === 'https://tezzconnect.online/blog/#blog'
  )) {
    // Subpages link to the Blog entity by @id; they do not duplicate its definition.
    const raw = JSON.stringify(getJsonLd(html, file))
    if (!raw.includes('"@id":"https://tezzconnect.online/blog/#blog"')) {
      errors.push(`${file}: missing isPartOf reference to the Blog entity`)
    }
  }
}

if (errors.length) {
  console.error('Blog structured-data validation failed:')
  for (const error of errors) console.error(' - ' + error)
  process.exit(1)
}

console.log(`Blog structured-data validation passed: ${allFiles.length} HTML files scanned, ${totalBlocks} JSON-LD blocks parsed, and ${requiredPages.length} publication pages checked.`)
