// Analytics -> PDF. Lazy-loaded (dynamic import from the button): jspdf and html2canvas-pro never touch the initial bundle.
// Every [data-pdf] section of the live page is captured on its own (light theme, no animations, fixed 800 px layout width so
// that the text lands at >= 7.5 pt on A4) and placed on A4 pages; tall sections are cut at row / block boundaries.

export interface PdfMeta {
  title: string
  /** label/value lines of the cover header */
  lines: [string, string][]
  site: string
  filename: string
}

const LAYOUT_W = 740          // css px the clone is laid out at (single-column grids, desktop tables): 708 px column -> 186 mm = 0.74 pt per px, so 11.5 px mono = 8.6 pt
const MM = { w: 210, h: 297, left: 12, right: 12, top: 14, bottom: 16, gap: 3 }
const MAX_CANVAS_PX = 14000   // stay far below browser canvas limits

interface Shot { canvas: HTMLCanvasElement; cssW: number; cssH: number; scale: number; breaks: number[] }

const PRINT_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
.no-print,[data-slot="sheet-overlay"]{display:none!important}
html,body{background:#fff!important}
[data-pdf]{opacity:1!important}`

const SVG_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity",
  "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline", "display", "visibility"]

/** html2canvas draws an <svg> as a detached image: page CSS and var() colours are lost, so the computed values are inlined first. */
function freezeSvg(doc: Document, root: HTMLElement) {
  for (const svg of Array.from(root.querySelectorAll<SVGSVGElement>("svg"))) {
    if (svg.closest("button, [role=button]")) continue
    const els = [svg, ...Array.from(svg.querySelectorAll<SVGElement>("*"))]
    for (const el of els) {
      const cs = doc.defaultView!.getComputedStyle(el)
      for (const p of SVG_PROPS) { const v = cs.getPropertyValue(p); if (v) el.style.setProperty(p, v) }
      // the line-draw entrance animation leaves a dash pattern behind: the finished line must be solid
      if (el.classList.contains("recharts-line-curve") || el.classList.contains("recharts-area-curve")) { el.style.setProperty("stroke-dasharray", "none"); el.style.setProperty("stroke-dashoffset", "0"); el.removeAttribute("pathLength") }
    }
    // charts keep their live pixel size: scale them to the clone's column instead
    const w = Number(svg.getAttribute("width")) || svg.getBoundingClientRect().width
    const h = Number(svg.getAttribute("height")) || svg.getBoundingClientRect().height
    const wrap = svg.closest<HTMLElement>(".recharts-wrapper")
    if (svg.classList.contains("recharts-surface") && w && h && wrap?.parentElement) {
      const box = svg.closest<HTMLElement>("[data-slot=chart]") ?? wrap.parentElement
      const col = Math.floor(box.getBoundingClientRect().width) || w
      const hh = Math.round((h * col) / w)
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`)
      svg.setAttribute("preserveAspectRatio", "xMinYMin meet")
      svg.style.width = col + "px"
      svg.style.height = hh + "px"
      wrap.style.width = col + "px"
      wrap.style.height = hh + "px"
      for (const c of [wrap.parentElement, box]) if (c) { c.style.height = hh + "px"; c.style.aspectRatio = "auto" }
    }
  }
}

/** y offsets (css px from the section top) where a page may end: block and row bottoms that no row / paragraph / chart straddles */
function breakPoints(doc: Document, sec: HTMLElement): number[] {
  const top = sec.getBoundingClientRect().top
  const bottoms = new Set<number>()
  for (const c of Array.from(sec.children)) { if (!/^H[1-6]$/.test(c.tagName)) bottoms.add(Math.round(c.getBoundingClientRect().bottom - top)) }
  for (const tr of Array.from(sec.querySelectorAll("tbody tr"))) bottoms.add(Math.round(tr.getBoundingClientRect().bottom - top))
  const atoms = Array.from(sec.querySelectorAll("tbody tr, p, svg.recharts-surface, .heat, .fstep, [data-slot=card] > [data-slot=card-header]"))
    .map((e) => { const r = e.getBoundingClientRect(); return [r.top - top, r.bottom - top] as const })
  void doc
  return [...bottoms].filter((y) => y > 90 && !atoms.some(([a, b]) => a < y - 1.5 && b > y + 1.5)).sort((a, b) => a - b)
}

async function capture(html2canvas: typeof import("html2canvas-pro").default, sec: HTMLElement, idx: number): Promise<Shot | null> {
  const r = sec.getBoundingClientRect()
  if (r.height < 4) return null
  sec.dataset.pdfI = String(idx)
  let breaks: number[] = []
  let cssW = 0, cssH = 0
  const canvas = await html2canvas(sec, {
    backgroundColor: "#ffffff",
    windowWidth: LAYOUT_W,
    scale: 1.4,
    logging: false,
    useCORS: false,
    onclone: (doc) => {
      doc.documentElement.classList.remove("dark")
      doc.documentElement.style.colorScheme = "light"
      const st = doc.createElement("style")
      st.textContent = PRINT_CSS
      doc.head.appendChild(st)
      const el = doc.querySelector<HTMLElement>(`[data-pdf-i="${idx}"]`)
      if (!el) return
      el.style.width = "auto"
      freezeSvg(doc, el)
      const b = el.getBoundingClientRect()
      cssW = b.width; cssH = b.height
      breaks = breakPoints(doc, el)
    },
  })
  delete sec.dataset.pdfI
  const scale = canvas.width / (cssW || canvas.width / 2)
  return { canvas, cssW: cssW || canvas.width / scale, cssH: cssH || canvas.height / scale, scale, breaks }
}

export async function buildAnalyticsPdf(sections: HTMLElement[], meta: PdfMeta): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")])
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true })
  const cw = MM.w - MM.left - MM.right
  const pageBottom = MM.h - MM.bottom

  // cover header: native text, always light
  let y = MM.top
  pdf.setTextColor(20, 24, 31)
  pdf.setFont("helvetica", "bold").setFontSize(18)
  pdf.text(meta.title, MM.left, y + 6)
  y += 12
  pdf.setDrawColor(200, 205, 214).setLineWidth(0.3).line(MM.left, y, MM.w - MM.right, y)
  y += 5
  pdf.setFontSize(9.5)
  for (const [k, v] of meta.lines) {
    pdf.setFont("helvetica", "bold").setTextColor(90, 98, 112).text(k, MM.left, y)
    pdf.setFont("helvetica", "normal").setTextColor(20, 24, 31)
    const wrapped = pdf.splitTextToSize(v, cw - 38) as string[]
    pdf.text(wrapped, MM.left + 38, y)
    y += 4.8 * wrapped.length
  }
  y += 1
  pdf.setDrawColor(200, 205, 214).line(MM.left, y, MM.w - MM.right, y)
  y += 5

  const place = (shot: Shot, from: number, to: number) => {
    const mm = cw / shot.cssW
    const sy = Math.round(from * shot.scale), sh = Math.max(1, Math.round((to - from) * shot.scale))
    const part = document.createElement("canvas")
    part.width = shot.canvas.width; part.height = sh
    const g = part.getContext("2d")!
    g.fillStyle = "#fff"; g.fillRect(0, 0, part.width, sh)
    g.drawImage(shot.canvas, 0, sy, shot.canvas.width, sh, 0, 0, part.width, sh)
    pdf.addImage(part.toDataURL("image/jpeg", 0.68), "JPEG", MM.left, y, cw, (to - from) * mm, undefined, "FAST")
    y += (to - from) * mm + MM.gap
    part.width = part.height = 0
  }
  const newPage = () => { pdf.addPage(); y = MM.top }

  for (let i = 0; i < sections.length; i++) {
    let shot = await capture(html2canvas, sections[i], i)
    if (!shot) continue
    if (shot.canvas.height > MAX_CANVAS_PX) {   // an extreme section: redo at a lower scale
      const k = MAX_CANVAS_PX / shot.canvas.height
      const c2 = document.createElement("canvas")
      c2.width = Math.round(shot.canvas.width * k); c2.height = MAX_CANVAS_PX
      c2.getContext("2d")!.drawImage(shot.canvas, 0, 0, c2.width, c2.height)
      shot = { ...shot, canvas: c2, scale: shot.scale * k }
    }
    const mm = cw / shot.cssW
    const total = shot.cssH * mm
    const pageH = pageBottom - MM.top
    if (total <= pageBottom - y) { place(shot, 0, shot.cssH); continue }
    if (total <= pageH) { newPage(); place(shot, 0, shot.cssH); continue }
    // taller than a page: continue on the next page, cut at the last safe boundary that fits
    let off = 0
    if (pageBottom - y < 35) newPage()
    while (off < shot.cssH - 0.5) {
      const room = (pageBottom - y) / mm
      if (shot.cssH - off <= room) { place(shot, off, shot.cssH); break }
      const limit = off + room
      let cut = [...shot.breaks].reverse().find((b) => b <= limit && b > off + 25 / mm)
      if (cut == null) {
        if (y > MM.top + 1) { newPage(); continue }   // nothing fits here: try again on a fresh page
        cut = limit                                   // a single unbreakable block taller than a page: hard cut
      }
      place(shot, off, cut)
      off = cut
      if (off < shot.cssH - 0.5) newPage()
    }
    shot.canvas.width = shot.canvas.height = 0
  }

  const n = pdf.getNumberOfPages()
  for (let p = 1; p <= n; p++) {
    pdf.setPage(p)
    pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(110, 117, 130)
    pdf.text(`page ${p} / ${n} · ${meta.site}`, MM.w / 2, MM.h - 8, { align: "center" })
  }
  pdf.setProperties({ title: meta.title, subject: meta.lines.map(([k, v]) => k + ": " + v).join("; "), creator: "USDT Freeze Alert" })
  return pdf.output("blob")
}
