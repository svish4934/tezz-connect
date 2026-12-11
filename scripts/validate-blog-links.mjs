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

if (errors.length) {
  console.error('Blog internal-link validation failed:')
  for (const error of errors) console.error(' - ' + error)
  process.exit(1)
}

console.log(`Blog internal-link validation passed: ${htmlFiles.length} HTML files and ${checkedLinks} local Blog links checked.`)
