export type TestResult = {
  download: number
  upload: number
  ping: number
  jitter: number
  date: string
  downloadSamplesMbps?: number[]
  uploadSamplesMbps?: number[]
  downloadPatternSamplesMbps?: number[]
  uploadPatternSamplesMbps?: number[]
  downloadPatternRunsMbps?: number[][]
  uploadPatternRunsMbps?: number[][]
  trace?: number[]
  probeFailures?: number
  probeCount?: number
  loadLatency?: {
    downloadP95: number | null
    uploadP95: number | null
    downloadSamples: number
    uploadSamples: number
    downloadFailures: number
    uploadFailures: number
  }
}

/** Validate and normalize browser-local speed-test history without mutating input. */
export function normalizeTestHistory(value: unknown): TestResult[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is TestResult =>
    item !== null && typeof item === 'object' &&
    typeof item.download === 'number' && Number.isFinite(item.download) &&
    typeof item.upload === 'number' && Number.isFinite(item.upload) &&
    typeof item.ping === 'number' && Number.isFinite(item.ping) &&
    typeof item.jitter === 'number' && Number.isFinite(item.jitter) &&
    typeof item.date === 'string'
  ).map(item => ({
    ...item,
    // Older saved results have no interval arrays; preserve them and mark diagnostics unavailable.
    downloadPatternSamplesMbps: Array.isArray(item.downloadPatternSamplesMbps)
      ? item.downloadPatternSamplesMbps.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-180)
      : undefined,
    uploadPatternSamplesMbps: Array.isArray(item.uploadPatternSamplesMbps)
      ? item.uploadPatternSamplesMbps.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-180)
      : undefined,
    downloadPatternRunsMbps: Array.isArray(item.downloadPatternRunsMbps) ? item.downloadPatternRunsMbps.filter(Array.isArray).slice(0, 3).map((run: unknown[]) => run.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-60)) : undefined,\n    uploadPatternRunsMbps: Array.isArray(item.uploadPatternRunsMbps) ? item.uploadPatternRunsMbps.filter(Array.isArray).slice(0, 3).map((run: unknown[]) => run.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-60)) : undefined,\n    downloadPatternRunsMbps: Array.isArray(item.downloadPatternRunsMbps) ? item.downloadPatternRunsMbps.filter(Array.isArray).slice(0, 3).map((run: unknown[]) => run.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-60)) : undefined,
    uploadPatternRunsMbps: Array.isArray(item.uploadPatternRunsMbps) ? item.uploadPatternRunsMbps.filter(Array.isArray).slice(0, 3).map((run: unknown[]) => run.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample) && sample >= 0).slice(-60)) : undefined,
    trace: Array.isArray(item.trace)
      ? item.trace.filter((sample: unknown): sample is number => typeof sample === 'number' && Number.isFinite(sample)).slice(-36)
      : [],
  })).slice(0, 50)
}
