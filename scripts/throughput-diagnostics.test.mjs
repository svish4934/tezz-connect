import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const source = await readFile(new URL('../src/throughputDiagnostics.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText
const tempDir = await mkdtemp(join(tmpdir(), 'tezz-throughput-test-'))
const modulePath = join(tempDir, 'throughputDiagnostics.mjs')
await writeFile(modulePath, compiled)
let analyzeThroughputPattern
try {
  ;({ analyzeThroughputPattern } = await import(pathToFileURL(modulePath).href))
} finally {
  await rm(tempDir, { recursive: true, force: true })
}

assert.equal(analyzeThroughputPattern([1, 2, 3]).verdict, 'insufficient_data')
assert.equal(analyzeThroughputPattern([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).verdict, 'stalled')
assert.equal(analyzeThroughputPattern([8, 12, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12]).verdict, 'stable')
assert.equal(analyzeThroughputPattern([10, 10, 10, 2, 10, 10, 2, 10, 10, 2, 10, 10]).verdict, 'wifi_interference')
assert.equal(analyzeThroughputPattern([40, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]).verdict, 'isp_shaping')
assert.equal(analyzeThroughputPattern([20, 20, 20, 20, 20, 20, 20, 20, 20, 20]).verdict, 'flat_ceiling')
assert.equal(analyzeThroughputPattern([8, Number.NaN, 12, Infinity, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12]).verdict, 'stable')
const original = [8, 12, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12]
analyzeThroughputPattern(original)
assert.deepEqual(original, [8, 12, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12])
const result = analyzeThroughputPattern([10, 10, 2, 10, 10, 2, 10, 10, 2, 10, 10, 10])
assert.ok(result.confidence >= 0 && result.confidence <= 1)
assert.ok(result.metrics?.sampleCount >= 6)
assert.equal(analyzeThroughputPattern(null).verdict, 'insufficient_data')
assert.equal(analyzeThroughputPattern([1, 2, 3, Number.NaN, -1, Infinity, 4, 5, 6]).verdict, 'insufficient_data')
assert.equal(analyzeThroughputPattern([10, 10, 10, 10, 10, 10, 10, 10], { warmupRatio: 0.5 }).verdict, 'insufficient_data')
const warmupOnlySpike = analyzeThroughputPattern([100, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10])
assert.equal(warmupOnlySpike.verdict, 'flat_ceiling')
assert.ok(warmupOnlySpike.metrics.burstRatio > 1)
const zeroWarmup = analyzeThroughputPattern([8, 12, 9, 12, 8, 12, 9, 12], { warmupRatio: 0 })
assert.equal(zeroWarmup.metrics.sampleCount, 8)
assert.equal(analyzeThroughputPattern([10, 10, 10, 10, 10, 10, 10, 10], { wifiCvThreshold: -1 }).verdict, 'flat_ceiling')

process.stdout.write('PASS  throughput diagnostics validation, classification, edge cases, confidence and immutability\n')
