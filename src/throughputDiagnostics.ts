export type ThroughputPatternVerdict =
  | 'insufficient_data'
  | 'stalled'
  | 'stable'
  | 'wifi_interference'
  | 'isp_shaping'
  | 'flat_ceiling'

export type ThroughputPatternResult = {
  verdict: ThroughputPatternVerdict
  label: string
  message: string
  confidence?: number
  metrics?: {
    sampleCount: number
    meanMbps: number
    medianMbps: number
    stdDevMbps: number
    coefficientOfVariation: number
    sharpDips: number
    recoverySpikes: number
    rhythmicDips: boolean
    burstRatio: number
  }
}

export type ThroughputPatternOptions = {
  warmupRatio?: number
  wifiCvThreshold?: number
  shapingCvThreshold?: number
  dropThresholdRatio?: number
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Classifies browser-observed throughput patterns. This is a heuristic, not
 * proof of Wi-Fi interference or ISP traffic shaping. Samples should represent
 * interval throughput (not cumulative bytes / elapsed-time averages).
 */
export function analyzeThroughputPattern(
  samples: number[],
  options: ThroughputPatternOptions = {},
): ThroughputPatternResult {
  const warmupRatio = Number.isFinite(options.warmupRatio) ? Math.min(0.5, Math.max(0, options.warmupRatio!)) : 0.2
  const wifiCvThreshold = Number.isFinite(options.wifiCvThreshold) && options.wifiCvThreshold! > 0 ? options.wifiCvThreshold! : 0.22
  const shapingCvThreshold = Number.isFinite(options.shapingCvThreshold) && options.shapingCvThreshold! >= 0 ? options.shapingCvThreshold! : 0.08
  const dropThresholdRatio = Number.isFinite(options.dropThresholdRatio) && options.dropThresholdRatio! > 0 && options.dropThresholdRatio! < 1 ? options.dropThresholdRatio! : 0.65

  if (!Array.isArray(samples)) {
    return { verdict: 'insufficient_data', label: 'Not enough data', message: 'Throughput samples are unavailable. Run a new speed test.' }
  }

  const clean = samples.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0)
  if (clean.length < 8) {
    return { verdict: 'insufficient_data', label: 'Not enough data', message: 'At least 8 valid interval-throughput samples are required.' }
  }

  const startIndex = Math.floor(clean.length * warmupRatio)
  const warmupSamples = clean.slice(0, startIndex)
  const steadySamples = clean.slice(startIndex)
  if (steadySamples.length < 6) {
    return { verdict: 'insufficient_data', label: 'Not enough steady-state data', message: 'Too few valid samples remain after excluding the initial warm-up.' }
  }

  const count = steadySamples.length
  const mean = steadySamples.reduce((sum, value) => sum + value, 0) / count
  if (mean <= 0) {
    return { verdict: 'stalled', label: 'Throughput stalled', message: 'No measurable throughput was recorded after the warm-up period.', confidence: 0.9 }
  }

  const variance = steadySamples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count
  const stdDev = Math.sqrt(variance)
  const cv = stdDev / mean
  const centre = median(steadySamples)
  if (centre <= 0) {
    return { verdict: 'stalled', label: 'Throughput stalled', message: 'The median steady-state throughput is zero.', confidence: 0.85 }
  }

  const dipIndexes: number[] = []
  steadySamples.forEach((value, index) => {
    if (value < centre * dropThresholdRatio) dipIndexes.push(index)
  })
  let recoverySpikes = 0
  for (const index of dipIndexes) {
    const recovered = steadySamples.slice(index + 1, index + 3).some(value => value >= centre * 1.1 && value >= steadySamples[index] * 1.35)
    if (recovered) recoverySpikes += 1
  }

  const dipGaps = dipIndexes.slice(1).map((index, position) => index - dipIndexes[position])
  const averageGap = dipGaps.length ? dipGaps.reduce((sum, gap) => sum + gap, 0) / dipGaps.length : 0
  const gapVariance = dipGaps.length ? dipGaps.reduce((sum, gap) => sum + (gap - averageGap) ** 2, 0) / dipGaps.length : 0
  const rhythmicDips = dipGaps.length >= 2 && averageGap > 0 && Math.sqrt(gapVariance) / averageGap <= 0.35

  const warmupPeak = warmupSamples.length ? Math.max(...warmupSamples) : centre
  const burstRatio = warmupPeak / centre
  const metrics = {
    sampleCount: count,
    meanMbps: Number(mean.toFixed(2)),
    medianMbps: Number(centre.toFixed(2)),
    stdDevMbps: Number(stdDev.toFixed(2)),
    coefficientOfVariation: Number(cv.toFixed(3)),
    sharpDips: dipIndexes.length,
    recoverySpikes,
    rhythmicDips,
    burstRatio: Number(burstRatio.toFixed(2)),
  }

  if (cv >= wifiCvThreshold || dipIndexes.length >= 2) {
    const volatilityScore = Math.min(1, Math.max(0, (cv - wifiCvThreshold) / Math.max(wifiCvThreshold, 0.01)))
    const dipScore = Math.min(1, dipIndexes.length / Math.max(3, count * 0.2))
    const evidence = Math.max(volatilityScore, dipScore, recoverySpikes > 0 ? 0.65 : 0, rhythmicDips ? 0.75 : 0)
    const confidence = Math.min(0.92, 0.55 + evidence * 0.35)
    return {
      verdict: 'wifi_interference',
      label: 'Unstable throughput pattern',
      message: `Observed ${dipIndexes.length} sharp dip(s), ${recoverySpikes} recovery spike(s), and ${(cv * 100).toFixed(1)}% throughput variation. Local Wi-Fi interference is one possible cause; competing traffic, device load and the test path can produce similar patterns.`,
      confidence: Number(confidence.toFixed(2)),
      metrics,
    }
  }

  if (cv <= shapingCvThreshold && burstRatio >= 1.25) {
    return {
      verdict: 'isp_shaping',
      label: 'Possible rate-limit / token-bucket pattern',
      message: `The warm-up peak was ${warmupPeak.toFixed(1)} Mbps and the later median was ${centre.toFixed(1)} Mbps, with ${(cv * 100).toFixed(1)}% variation. This resembles a burst followed by a steady ceiling, but does not prove ISP shaping; server limits, plan caps or router QoS can look similar.`,
      confidence: Number(Math.min(0.82, 0.58 + Math.min(1, (burstRatio - 1.25) / 0.75) * 0.2).toFixed(2)),
      metrics,
    }
  }

  if (cv <= shapingCvThreshold) {
    return {
      verdict: 'flat_ceiling',
      label: 'Very consistent throughput ceiling',
      message: `Throughput stayed unusually flat at a median of ${centre.toFixed(1)} Mbps (${(cv * 100).toFixed(1)}% variation). A plan limit, router QoS, server capacity or traffic policy may explain this; the pattern alone cannot identify which.`,
      confidence: 0.52,
      metrics,
    }
  }

  return {
    verdict: 'stable',
    label: 'No strong anomaly detected',
    message: `Throughput varied by ${(cv * 100).toFixed(1)}% after warm-up, without enough sharp dips or a clear burst-and-ceiling pattern to flag. This does not guarantee that the connection is interference-free.`,
    confidence: 0.62,
    metrics,
  }
}


/**
 * Records transfer-rate deltas between progress events. The injected clock
 * keeps this helper deterministic in tests; production uses performance.now().
 */
export function createIntervalThroughputRecorder(
  target: number[],
  now: () => number = () => performance.now(),
): (totalBytes: number) => void {
  let previousBytes = 0
  let previousAt = 0
  let intervalCount = 0
  return (totalBytes: number) => {
    const currentAt = now()
    if (!Number.isFinite(totalBytes) || totalBytes < 0) return
    if (previousAt > 0 && currentAt > previousAt && totalBytes > previousBytes) {
      const elapsedSeconds = (currentAt - previousAt) / 1000
      const intervalMbps = ((totalBytes - previousBytes) * 8) / elapsedSeconds / 1_000_000
      intervalCount += 1
      // Ignore the first measured interval of each transfer: request startup,
      // buffering and initial scheduling can distort this interval.
      if (intervalCount > 1 && Number.isFinite(intervalMbps) && intervalMbps >= 0) {
        target.push(Number(intervalMbps.toFixed(2)))
        if (target.length > 180) target.shift()
      }
    }
    previousBytes = totalBytes
    previousAt = currentAt
  }
}


/** Analyse each independent transfer separately so warm-up samples and burst
 * evidence never leak across transfer boundaries. Verdicts are combined by
 * strongest repeated signal; metrics are averaged across usable runs.
 */
export function analyzeThroughputRuns(runs: number[][], options: ThroughputPatternOptions = {}): ThroughputPatternResult {
  const results = (Array.isArray(runs) ? runs : [])
    .map(run => analyzeThroughputPattern(run, options))
    .filter(result => result.verdict !== 'insufficient_data')
  if (results.length === 0) {
    return { verdict: 'insufficient_data', label: 'Not enough data', message: 'Each transfer needs enough interval samples for a separate assessment.' }
  }
  const counts = new Map<ThroughputPatternVerdict, number>()
  for (const result of results) counts.set(result.verdict, (counts.get(result.verdict) ?? 0) + 1)
  const priority: ThroughputPatternVerdict[] = ['stalled', 'wifi_interference', 'isp_shaping', 'flat_ceiling', 'stable']
  // Use the most frequent run-level result; severity priority breaks ties only.
  // A single noisy transfer must not override two consistent transfer runs.
  const verdict = [...counts.entries()].sort((a, b) =>
    b[1] - a[1] || priority.indexOf(a[0]) - priority.indexOf(b[0]),
  )[0]?.[0] ?? results[0].verdict
  const matching = results.filter(result => result.verdict === verdict)
  const chosen = matching.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0]
  const metricResults = results.filter(result => result.metrics)
  const average = (key: keyof NonNullable<ThroughputPatternResult['metrics']>) => {
    const values = metricResults.map(result => result.metrics?.[key]).filter((value): value is number => typeof value === 'number')
    return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)) : 0
  }
  const confidence = matching.reduce((sum, result) => sum + (result.confidence ?? 0), 0) / matching.length
  return {
    ...chosen,
    message: results.length > 1 ? `${matching.length} of ${results.length} usable transfer runs showed this pattern. ${chosen.message}` : chosen.message,
    confidence: Number(confidence.toFixed(2)),
    metrics: metricResults.length ? {
      sampleCount: metricResults.reduce((sum, result) => sum + (result.metrics?.sampleCount ?? 0), 0),
      meanMbps: average('meanMbps'),
      medianMbps: average('medianMbps'),
      stdDevMbps: average('stdDevMbps'),
      coefficientOfVariation: average('coefficientOfVariation'),
      sharpDips: metricResults.reduce((sum, result) => sum + (result.metrics?.sharpDips ?? 0), 0),
      recoverySpikes: metricResults.reduce((sum, result) => sum + (result.metrics?.recoverySpikes ?? 0), 0),
      rhythmicDips: metricResults.some(result => result.metrics?.rhythmicDips),
      burstRatio: average('burstRatio'),
    } : undefined,
  }
}
