import { useEffect, useRef, useState } from 'react'

type NetworkInformationLike = { effectiveType?: string; downlink?: number; addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void }
type NavigatorWithConnection = Navigator & { connection?: NetworkInformationLike; mozConnection?: NetworkInformationLike; webkitConnection?: NetworkInformationLike }

const nodes = Array.from({ length: 24 }, (_, index) => ({
  lat: -62 + ((index * 37) % 124),
  lon: -170 + ((index * 71) % 340),
  region: ['NORTH AMERICA', 'SOUTH AMERICA', 'EUROPE', 'AFRICA', 'ASIA PACIFIC', 'INDIAN OCEAN'][index % 6],
}))

const styles = `
.tezz-universe{--u-bg:#070b18;--u-line:rgba(143,177,255,.16);color:#f4f7ff;position:relative;isolation:isolate;overflow:hidden;border-radius:22px;background:radial-gradient(ellipse at 50% 38%,#17294b 0%,#0b1328 42%,#070b18 78%);padding:clamp(18px,3vw,38px);min-height:calc(100vh - 150px)}
.tezz-universe:before{content:"";position:absolute;inset:0;z-index:-1;opacity:.3;background-image:linear-gradient(rgba(113,156,230,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(113,156,230,.05) 1px,transparent 1px);background-size:44px 44px;mask-image:linear-gradient(transparent,#000 18%,#000 82%,transparent)}
.tezz-universe *{box-sizing:border-box}.tu-intro{text-align:center;position:relative;z-index:1}.tu-kicker{font:10px ui-monospace,monospace;letter-spacing:2.5px;color:#63e6ff}.tu-intro h1{font-size:clamp(30px,5vw,60px);line-height:1.03;letter-spacing:-.05em;margin:13px 0 10px;color:#f4f7ff}.tu-intro h1 em{font-style:normal;color:#72ddff}.tu-intro p{max-width:660px;margin:0 auto;color:#9ba9c5;font-size:14px;line-height:1.7}
.tu-stage{height:clamp(390px,48vw,570px);position:relative;max-width:1080px;margin:0 auto}.tu-stage canvas{width:100%;height:100%;display:block;touch-action:pan-y}.tu-label{position:absolute;z-index:1;color:#8ea2c7;font:9px ui-monospace,monospace;letter-spacing:1.3px;pointer-events:none}.tu-label b{display:block;color:#d8e9ff;font-size:10px;margin-top:5px}.tu-a{top:9%;left:1%}.tu-b{top:20%;right:1%;text-align:right}.tu-c{bottom:13%;left:2%}.tu-d{bottom:10%;right:2%;text-align:right}.tu-hint{position:absolute;bottom:2%;left:50%;transform:translateX(-50%);font:9px ui-monospace,monospace;color:#7385a7;letter-spacing:1.2px;white-space:nowrap;pointer-events:none}
.tu-metrics{display:grid;grid-template-columns:1.1fr 1fr 1fr;gap:11px;position:relative;z-index:1}.tu-card{border:1px solid var(--u-line);border-radius:15px;background:linear-gradient(145deg,rgba(19,31,58,.88),rgba(9,15,31,.92));padding:15px 17px;min-width:0;box-shadow:0 14px 45px #0003}.tu-card-head{display:flex;justify-content:space-between;gap:8px;color:#8d9fbe;font:9px ui-monospace,monospace;letter-spacing:1.1px}.tu-live{color:#69e7b1!important}.tu-metric{font-size:clamp(26px,3vw,36px);font-weight:750;letter-spacing:-1.5px;margin:10px 0 2px;font-variant-numeric:tabular-nums}.tu-metric small{font-size:12px;color:#8d9fbe;letter-spacing:0}.tu-sub{font-size:10px;color:#8090ae;line-height:1.55}.tu-actions{display:flex;flex-wrap:wrap;gap:9px;margin:15px 0 0}.tu-btn{border:1px solid #65dfff55;color:#e8f8ff;background:linear-gradient(110deg,#15344b,#172342);border-radius:9px;padding:10px 14px;font-size:11px;font-weight:700;cursor:pointer}.tu-btn.secondary{background:#101a30;border-color:#34415d;color:#aebbd3}.tu-btn:disabled{opacity:.6;cursor:wait}.tu-btn:focus-visible{outline:2px solid #f6d477;outline-offset:3px}.tu-note{margin-top:15px;color:#71819f;font-size:10px;line-height:1.65}.tu-note strong{color:#a8bad8;font-weight:600}
@media(max-width:700px){.tezz-universe{padding:18px 13px;border-radius:14px;min-height:unset}.tu-stage{height:380px}.tu-metrics{grid-template-columns:1fr 1fr}.tu-card:first-child{grid-column:1/-1}.tu-label{font-size:8px}.tu-b{top:12%}.tu-hint{font-size:8px}.tu-card{padding:13px}.tu-metric{font-size:29px}}
@media(max-width:390px){.tu-stage{height:340px}.tu-d{bottom:8%}}
`

type EdgeObservation = { colo: string; country: string; region: string; asn: number | null; organization: string; fetchedAt: string }
type Props = { edgeInfo: EdgeObservation | null; edgeLoading: boolean; edgeError: string; onRefreshEdge: () => void }

export default function TezzLiveUniverse({ edgeInfo, edgeLoading, edgeError, onRefreshEdge }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [paused, setPaused] = useState(false)
  const [resetCounter, setResetCounter] = useState(0)
  const [selected, setSelected] = useState(0)
  const [responseMs, setResponseMs] = useState<number | null>(null)
  const [measureState, setMeasureState] = useState<'ready' | 'measuring' | 'observed' | 'unavailable'>('ready')
  const [networkType, setNetworkType] = useState('—')
  const [networkCaption, setNetworkCaption] = useState('Browser-reported estimate, when supported.')
  const [notice, setNotice] = useState('')
  const rotationRef = useRef(0)
  const tiltRef = useRef(-.12)
  const selectedRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    let width = 0, height = 0, dpr = 1, frame = 0, previous = 0, rotation = rotationRef.current
    let drag: { x: number; y: number; rotation: number; tilt: number } | null = null
    const stars = Array.from({ length: 150 }, (_, index) => ({ x: (index * 97.31) % 1, y: (index * 53.17) % 1, r: .35 + (index % 4) * .2, a: .18 + (index % 7) * .065 }))
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      width = rect.width; height = rect.height; dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr)
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const project = (lat: number, lon: number) => {
      const radius = Math.min(width * .285, height * .43, 230)
      const latitude = lat * Math.PI / 180, longitude = lon * Math.PI / 180 + rotation
      const x = Math.cos(latitude) * Math.sin(longitude), y = Math.sin(latitude), z = Math.cos(latitude) * Math.cos(longitude)
      const yy = y * Math.cos(tiltRef.current) - z * Math.sin(tiltRef.current)
      const zz = y * Math.sin(tiltRef.current) + z * Math.cos(tiltRef.current)
      return { x: width / 2 + x * radius, y: height * .49 - yy * radius, z: zz, radius }
    }
    const draw = (time: number) => {
      const elapsed = previous ? Math.min(time - previous, 32) : 16
      previous = time
      if (!paused) rotation += elapsed * .00022
      rotationRef.current = rotation
      context.clearRect(0, 0, width, height)
      stars.forEach(star => {
        context.beginPath(); context.arc(star.x * width, star.y * height, star.r, 0, Math.PI * 2)
        context.fillStyle = '#b8d8ff'; context.globalAlpha = star.a * (.7 + .3 * Math.sin(time * .0008 + star.x * 9)); context.fill()
      })
      context.globalAlpha = 1
      const radius = Math.min(width * .285, height * .43, 230), cx = width / 2, cy = height * .49
      const halo = context.createRadialGradient(cx, cy, radius * .65, cx, cy, radius * 1.6)
      halo.addColorStop(0, '#39b9ff18'); halo.addColorStop(.55, '#527aff08'); halo.addColorStop(1, '#337bff00')
      context.fillStyle = halo; context.beginPath(); context.arc(cx, cy, radius * 1.6, 0, Math.PI * 2); context.fill()
      const sphere = context.createRadialGradient(cx - radius * .32, cy - radius * .42, radius * .04, cx, cy, radius * 1.12)
      sphere.addColorStop(0, '#1b5679'); sphere.addColorStop(.48, '#123451'); sphere.addColorStop(.82, '#0b2039'); sphere.addColorStop(1, '#071326')
      context.fillStyle = sphere; context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.fill()
      context.save(); context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.clip()
      for (let lat = -60; lat <= 60; lat += 20) {
        context.beginPath(); let started = false
        for (let lon = -180; lon <= 180; lon += 3) { const point = project(lat, lon); if (!started) { context.moveTo(point.x, point.y); started = true } else context.lineTo(point.x, point.y) }
        context.strokeStyle = '#6dc9ee'; context.globalAlpha = .13; context.lineWidth = .7; context.stroke()
      }
      for (let lon = -180; lon < 180; lon += 25) {
        context.beginPath(); let started = false
        for (let lat = -88; lat <= 88; lat += 3) { const point = project(lat, lon); if (!started) { context.moveTo(point.x, point.y); started = true } else context.lineTo(point.x, point.y) }
        context.strokeStyle = '#6dc9ee'; context.globalAlpha = .12; context.lineWidth = .7; context.stroke()
      }
      context.globalAlpha = 1
      context.restore()
      const visible = nodes.map((node, index) => ({ ...project(node.lat, node.lon), index, node })).filter(point => point.z > -.18)
      visible.forEach((point, index) => {
        const next = visible[(index + 5) % visible.length]
        if (next && point.index % 3 === 0) {
          context.beginPath(); context.moveTo(point.x, point.y); context.quadraticCurveTo((point.x + next.x) / 2, (point.y + next.y) / 2 - 22, next.x, next.y)
          context.strokeStyle = '#64dfff'; context.globalAlpha = .25; context.lineWidth = .8; context.stroke(); context.globalAlpha = 1
        }
      })
      visible.forEach(point => {
        const pulse = .5 + .5 * Math.sin(time * .002 + point.index)
        context.beginPath(); context.arc(point.x, point.y, point.index === selectedRef.current ? 4 : 1.7 + pulse * 1.2, 0, Math.PI * 2)
        context.fillStyle = point.index === selectedRef.current ? '#ffe19a' : point.index % 4 === 0 ? '#ff927e' : '#78e7ff'
        context.shadowColor = context.fillStyle; context.shadowBlur = point.index === selectedRef.current ? 18 : 8; context.globalAlpha = .5 + point.z * .5; context.fill()
        context.shadowBlur = 0; context.globalAlpha = 1
      })
      context.save(); context.translate(cx, cy); context.rotate(-.22); context.beginPath(); context.ellipse(0, 0, radius * 1.38, radius * .34, 0, 0, Math.PI * 2)
      context.strokeStyle = '#5bcfff'; context.globalAlpha = .17; context.lineWidth = 1; context.stroke(); context.restore(); context.globalAlpha = 1
      if (!paused) frame = window.requestAnimationFrame(draw)
    }
    const pointerDown = (event: PointerEvent) => { drag = { x: event.clientX, y: event.clientY, rotation, tilt: tiltRef.current }; canvas.setPointerCapture(event.pointerId) }
    const pointerMove = (event: PointerEvent) => {
      if (!drag) return
      rotation = drag.rotation + (event.clientX - drag.x) / Math.max(150, width) * 2.1
      tiltRef.current = Math.max(-.7, Math.min(.7, drag.tilt + (event.clientY - drag.y) / Math.max(200, height) * .8))
    }
    const pointerUp = (event: PointerEvent) => {
      if (!drag) return
      const moved = Math.hypot(event.clientX - drag.x, event.clientY - drag.y)
      if (moved < 7) {
        const rect = canvas.getBoundingClientRect(); let nearest = -1, distance = 22
        nodes.forEach((node, index) => { const point = project(node.lat, node.lon), next = Math.hypot(event.clientX - rect.left - point.x, event.clientY - rect.top - point.y); if (point.z > -.1 && next < distance) { nearest = index; distance = next } })
        if (nearest >= 0) { selectedRef.current = nearest; setSelected(nearest) }
      }
      drag = null
    }
    resize(); window.addEventListener('resize', resize)
    canvas.addEventListener('pointerdown', pointerDown); canvas.addEventListener('pointermove', pointerMove); canvas.addEventListener('pointerup', pointerUp); canvas.addEventListener('pointercancel', pointerUp)
    frame = window.requestAnimationFrame(draw)
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('resize', resize); canvas.removeEventListener('pointerdown', pointerDown); canvas.removeEventListener('pointermove', pointerMove); canvas.removeEventListener('pointerup', pointerUp); canvas.removeEventListener('pointercancel', pointerUp) }
  }, [paused, resetCounter])

  useEffect(() => {
    const connection = (navigator as NavigatorWithConnection).connection || (navigator as NavigatorWithConnection).mozConnection || (navigator as NavigatorWithConnection).webkitConnection
    if (!connection) { setNetworkType('N/A'); setNetworkCaption('This browser does not expose the Network Information API.'); return }
    const update = () => { setNetworkType(connection.effectiveType || 'Available'); setNetworkCaption((connection.downlink ? connection.downlink + ' Mbps · ' : '') + 'Browser-reported estimate, not a speed-test result.') }
    update(); connection.addEventListener?.('change', update)
    return () => connection.removeEventListener?.('change', update)
  }, [])

  async function measureConnection() {
    setMeasureState('measuring'); setNotice('')
    try {
      const samples: number[] = []
      for (let index = 0; index < 3; index++) {
        const started = performance.now()
        const response = await fetch('/cdn-cgi/trace?tezz_universe=' + Date.now() + '-' + index, { cache: 'no-store', credentials: 'same-origin' })
        if (!response.ok) throw new Error('Edge trace unavailable')
        await response.text(); samples.push(performance.now() - started)
      }
      samples.sort((a, b) => a - b); setResponseMs(Math.round(samples[1])); setMeasureState('observed')
    } catch { setMeasureState('unavailable'); setNotice('The same-origin edge timing endpoint could not be measured in this preview.') }
  }

  return <section className="tezz-universe" aria-labelledby="tu-title">
    <style>{styles}</style>
    <header className="tu-intro"><span className="tu-kicker">TEZZ FUTURE LAB · LIVE EXPERIMENT</span><h1 id="tu-title">Enter the <em>Digital Universe.</em></h1><p>Explore an interactive model of a connected planet while your browser measures its real response to the TEZZ edge.</p></header>
    <div className="tu-stage">
      <canvas ref={canvasRef} aria-label="Interactive animated globe. Drag to rotate and select a visible node." />
      <span className="tu-label tu-a">PLANETARY MODEL<b>01 / EARTH</b></span><span className="tu-label tu-b">NETWORK PATHWAYS<b>ILLUSTRATIVE</b></span>
      <span className="tu-label tu-c">LIVE OBSERVATION<b>{measureState === 'observed' ? 'EDGE RESPONSE ' + responseMs + ' MS' : measureState === 'measuring' ? 'REQUEST IN PROGRESS' : 'WAITING FOR SAMPLE'}</b></span>
      <span className="tu-label tu-d">SELECTED NODE<b>{nodes[selected].region}</b></span><span className="tu-hint">DRAG TO ROTATE · TAP A NODE TO EXPLORE</span>
    </div>
    <div className="tu-metrics">
      <article className="tu-card"><div className="tu-card-head"><span>EDGE RESPONSE TIME</span><span className="tu-live">{measureState.toUpperCase()}</span></div><div className="tu-metric">{responseMs === null ? '—' : responseMs}<small> ms</small></div><div className="tu-sub">{measureState === 'observed' ? 'Median of three same-origin Cloudflare trace request timings.' : 'On-demand browser request/response timing; not ICMP ping.'}</div></article>
      <article className="tu-card"><div className="tu-card-head"><span>BROWSER NETWORK HINT</span><span>DEVICE API</span></div><div className="tu-metric">{networkType}</div><div className="tu-sub">{networkCaption}</div></article>
      <article className="tu-card"><div className="tu-card-head"><span>REAL TEZZ EDGE</span><span>{edgeLoading ? "REFRESHING" : edgeInfo ? "OBSERVED" : "NOT LOADED"}</span></div><div className="tu-metric">{edgeInfo?.colo || "—"}<small> colo</small></div><div className="tu-sub">{edgeInfo ? [edgeInfo.country, edgeInfo.region, edgeInfo.organization, edgeInfo.asn ? "AS" + edgeInfo.asn : ""].filter(Boolean).join(" · ") : edgeError || "Cloudflare edge metadata has not been retrieved."}</div><button className="tu-btn secondary" type="button" onClick={onRefreshEdge} disabled={edgeLoading}>↻ REFRESH EDGE</button></article>
    </div>
    <div className="tu-actions"><button className="tu-btn" type="button" disabled={measureState === 'measuring'} onClick={measureConnection}>{measureState === 'measuring' ? '◌ MEASURING…' : '↻ MEASURE LIVE CONNECTION'}</button><button className="tu-btn secondary" type="button" onClick={() => setPaused(value => !value)}>{paused ? '▶ RESUME MOTION' : 'Ⅱ PAUSE MOTION'}</button><button className="tu-btn secondary" type="button" onClick={() => { rotationRef.current = 0; tiltRef.current = -.12; selectedRef.current = 0; setSelected(0); setResetCounter(value => value + 1) }}>↺ RESET VIEW</button></div>
    {notice && <p role="status" className="tu-note">{notice}</p>}
    <p className="tu-note"><strong>TEZZ FUTURE LAB · PROTOTYPE</strong> Planet, nodes and pathways are illustrative simulations. Only edge response timing and browser network hints are observed live. No third-party analytics, location access or persistent tracking.</p>
  </section>
}
