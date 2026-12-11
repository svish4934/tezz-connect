import fs from 'node:fs'
import assert from 'node:assert/strict'

const worker = fs.readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8')
const smoke = fs.readFileSync(new URL('./production-smoke.mjs', import.meta.url), 'utf8')

assert.ok(worker.includes('Content-Security-Policy-Report-Only'), 'CSP must remain Report-Only')
assert.ok(worker.includes('report-uri /api/csp-report'), 'CSP reports must target the same-origin collector')
assert.ok(worker.includes('if ((headers.get("Content-Type") ?? "").toLowerCase().includes("text/html"))'), 'CSP header must be limited to HTML responses')
assert.ok(!worker.includes('headers.set("Content-Security-Policy",'), 'No enforcing CSP may be added by this rollout')
assert.ok(worker.includes('request.method !== "POST"'), 'Collector must reject methods other than POST')
assert.ok(worker.includes('16_384'), 'Collector must enforce a small request-body limit')
assert.ok(worker.includes('env.API_RATE_LIMITER.limit({ key: clientIp })'), 'Collector must reuse the existing edge rate limiter')
assert.ok(worker.includes('request.headers.get("CF-Connecting-IP")'), 'Rate limiting must use the edge client address')
assert.ok(worker.includes('safeOrigin(body.documentURL ?? body["document-uri"])'), 'Logged document data must be reduced to its origin')
assert.ok(worker.includes('safeOrigin(body.blockedURL ?? body["blocked-uri"])'), 'Logged blocked-resource data must be reduced to its origin or a safe keyword')
assert.ok(!worker.includes('console.log(JSON.stringify(parsed)'), 'Raw CSP report payloads must not be logged')
assert.ok(smoke.includes('CSP Report-Only policy is present without enforcement'), 'Production smoke must verify the report-only header')
assert.ok(smoke.includes('CSP report endpoint accepts and safely acknowledges a report'), 'Production smoke must exercise the report collector')

console.log('CSP Report-Only source checks passed.')
