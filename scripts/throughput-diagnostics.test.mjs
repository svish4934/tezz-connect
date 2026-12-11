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
assert.equal(analyzeThroughputPattern([10, 11, 10, 11, 9, 10, 11, 10, 9, 10, 11, 10]).verdict, 'stable')
assert.equal(analyzeThroughputPattern([10, 10, 10, 2, 10, 10, 2, 10, 10, 2, 10, 10]).verdict, 'wifi_interference')
assert.equal(analyzeThroughputPattern([40, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]).verdict, 'isp_shaping')
assert.equal(analyzeThroughputPattern([20, 20, 20, 20, 20, 20, 20, 20, 20, 20]).verdict, 'flat_ceiling')
assert.equal(analyzeThroughputPattern([10, Number.NaN, 11, Infinity, 9, 10, 11, 10, 9, 10, 11, 10]).verdict, 'stable')
const original = [10, 11, 10, 11, 9, 10, 11, 10, 9, 10, 11, 10]
analyzeThroughputPattern(original)
assert.deepEqual(original, [10, 11, 10, 11, 9, 10, 11, 10, 9, 10, 11, 10])
const result = analyzeThroughputPattern([10, 10, 2, 10, 10, 2, 10, 10, 2, 10, 10, 10])
assert.ok(result.confidence >= 0 && result.confidence <= 1)
assert.ok(result.metrics?.sampleCount >= 6)
process.stdout.write('PASS  throughput diagnostics validation, classification, confidence and immutability\n')
