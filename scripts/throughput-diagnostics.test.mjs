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
let analyzeThroughputRuns
let createIntervalThroughputRecorder
let normalizeTestHistory
try {
  ;({ analyzeThroughputPattern, analyzeThroughputRuns, createIntervalThroughputRecorder } = await import(pathToFileURL(modulePath).href))
} finally {
  await rm(tempDir, { recursive: true, force: true })
}

assert.equal(analyzeThroughputPattern([1, 2, 3]).verdict, 'insufficient_data')

let clock = 1000
const intervalSamples = []
const recordInterval = createIntervalThroughputRecorder(intervalSamples, () => clock)
recordInterval(0)
clock = 2000
recordInterval(1_000_000)
clock = 2500
recordInterval(2_500_000)
assert.deepEqual(intervalSamples, [24])
clock = 3000
recordInterval(2_500_000)
assert.deepEqual(intervalSamples, [24])
// A new transfer has its own warm-up interval even when appending to the same result.
let secondTransferClock = 4000
const recordSecondTransfer = createIntervalThroughputRecorder(intervalSamples, () => secondTransferClock)
recordSecondTransfer(0)
secondTransferClock = 5000
recordSecondTransfer(1_000_000)
secondTransferClock = 6000
recordSecondTransfer(2_000_000)
assert.deepEqual(intervalSamples, [24, 8])
const boundedSamples = []
let boundedClock = 1000
const recordBounded = createIntervalThroughputRecorder(boundedSamples, () => boundedClock)
recordBounded(0)
for (let i = 1; i <= 185; i++) {
  boundedClock += 1000
  recordBounded(i * 1_000_000)
}
assert.equal(boundedSamples.length, 180)
assert.equal(boundedSamples[0], 8)
assert.equal(boundedSamples.at(-1), 8)


const historySource = await readFile(new URL('../src/testHistory.ts', import.meta.url), 'utf8')
const historyCompiled = ts.transpileModule(historySource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText
const historyDir = await mkdtemp(join(tmpdir(), 'tezz-history-test-'))
const historyPath = join(historyDir, 'testHistory.mjs')
await writeFile(historyPath, historyCompiled)
try {
  ;({ normalizeTestHistory } = await import(pathToFileURL(historyPath).href))
} finally {
  await rm(historyDir, { recursive: true, force: true })
}
const legacyHistory = [{ download: 50, upload: 10, ping: 20, jitter: 2, date: '2026-12-11' }]
const legacyNormalized = normalizeTestHistory(legacyHistory)
assert.equal(legacyNormalized.length, 1)
assert.equal(legacyNormalized[0].downloadPatternSamplesMbps, undefined)
assert.deepEqual(legacyNormalized[0].trace, [])
const dirtyHistory = [{
  download: 50, upload: 10, ping: 20, jitter: 2, date: '2026-12-11',
  downloadPatternSamplesMbps: [1, -2, Number.NaN, Infinity, 'bad', ...Array.from({ length: 185 }, (_, i) => i + 2)],
  uploadPatternSamplesMbps: [3, -1, Number.NaN, 4],
  trace: [1, Number.NaN, Infinity, 'bad', ...Array.from({ length: 40 }, (_, i) => i + 2)],
}]
const normalizedDirty = normalizeTestHistory(dirtyHistory)[0]
assert.equal(normalizedDirty.downloadPatternSamplesMbps.length, 180)
assert.equal(normalizedDirty.uploadPatternSamplesMbps.length, 2)
assert.equal(normalizedDirty.trace.length, 36)
assert.ok(normalizedDirty.downloadPatternSamplesMbps.every(value => Number.isFinite(value) && value >= 0))
assert.deepEqual(dirtyHistory[0].uploadPatternSamplesMbps, [3, -1, Number.NaN, 4])
assert.deepEqual(normalizeTestHistory(null), [])
assert.deepEqual(normalizeTestHistory([{}, { download: Infinity }]), [])
assert.equal(normalizeTestHistory(Array.from({ length: 55 }, (_, i) => ({ download: i, upload: 1, ping: 1, jitter: 1, date: String(i) }))).length, 50)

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
assert.equal(warmupOnlySpike.verdict, 'isp_shaping')
assert.ok(warmupOnlySpike.metrics.burstRatio > 1)
const zeroWarmup = analyzeThroughputPattern([8, 12, 9, 12, 8, 12, 9, 12], { warmupRatio: 0 })
assert.equal(zeroWarmup.metrics.sampleCount, 8)
assert.equal(analyzeThroughputPattern([10, 10, 10, 10, 10, 10, 10, 10], { wifiCvThreshold: -1 }).verdict, 'flat_ceiling')

const independentRuns = analyzeThroughputRuns([
  [100, 10, 10, 10, 10, 10, 10, 10, 10, 10],
  [30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
])
assert.equal(independentRuns.verdict, 'isp_shaping')
assert.match(independentRuns.message, /1 of 2 usable transfer runs/)
const repeatedStableRuns = analyzeThroughputRuns([
  [10, 10, 2, 10, 10, 2, 10, 10, 2, 10, 10, 10],
  [8, 12, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12],
  [8, 12, 9, 12, 8, 12, 9, 12, 8, 12, 9, 12],
])
assert.equal(repeatedStableRuns.verdict, 'stable')
assert.match(repeatedStableRuns.message, /2 of 3 usable transfer runs/)
assert.equal(analyzeThroughputRuns([[1, 2], [3, 4]]).verdict, 'insufficient_data')

process.stdout.write('PASS  throughput diagnostics validation, classification, edge cases, confidence and immutability\n')
