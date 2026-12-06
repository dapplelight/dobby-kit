// Made-up app screens as SVG data images, so the demos need no files and show nothing real.
export type MockOptions = { w: number; h: number; dark?: boolean; accent?: string; flat?: boolean }

export function mockShot({ w, h, dark, accent = "#4f6bed", flat }: MockOptions): string {
  const bg = dark ? "#0f1115" : "#f5f6f8"
  const card = dark ? "#181b22" : "#ffffff"
  const line = dark ? "#2a2f3a" : "#e3e6ec"
  const ink = dark ? "#e8eaf0" : "#1d2230"
  const dim = dark ? "#5b6272" : "#b7bcc8"
  const wide = w > h * 1.2
  const side = wide ? Math.round(w * 0.2) : 0
  const pad = Math.round(Math.min(w, h) * 0.05)
  const x0 = side + pad
  const cw = w - x0 - pad
  const parts: string[] = [`<rect width="${w}" height="${h}" fill="${bg}"/>`]
  if (wide) {
    parts.push(`<rect width="${side}" height="${h}" fill="${card}"/><rect x="${side}" width="1" height="${h}" fill="${line}"/>`)
    for (let i = 0; i < 6; i++) {
      const y = pad * 2 + i * pad * 2.2
      parts.push(
        `<rect x="${pad}" y="${y}" width="${side - pad * 2}" height="${pad * 1.2}" rx="${pad * 0.4}" fill="${i === 1 ? accent : line}" opacity="${i === 1 ? 0.9 : 1}"/>`,
      )
    }
  }
  const hh = Math.round(h * 0.09)
  parts.push(`<rect x="${x0}" y="${pad}" width="${cw * 0.35}" height="${hh * 0.5}" rx="${hh * 0.2}" fill="${ink}"/>`)
  parts.push(`<rect x="${x0}" y="${pad + hh * 0.8}" width="${cw * 0.55}" height="${hh * 0.3}" rx="${hh * 0.15}" fill="${dim}"/>`)
  // stat cards
  const cols = wide ? 3 : 2
  const gap = pad * 0.6
  const cwid = (cw - gap * (cols - 1)) / cols
  const top = pad + hh * 1.6
  const chh = Math.round(h * 0.17)
  for (let i = 0; i < cols; i++) {
    const x = x0 + i * (cwid + gap)
    const r = flat ? 0 : pad * 0.5
    parts.push(`<rect x="${x}" y="${top}" width="${cwid}" height="${chh}" rx="${r}" fill="${card}" stroke="${line}"/>`)
    parts.push(`<rect x="${x + pad * 0.6}" y="${top + chh * 0.22}" width="${cwid * 0.4}" height="${chh * 0.14}" rx="3" fill="${dim}"/>`)
    parts.push(`<rect x="${x + pad * 0.6}" y="${top + chh * 0.5}" width="${cwid * 0.55}" height="${chh * 0.28}" rx="4" fill="${i === 0 ? accent : ink}"/>`)
  }
  // chart card
  const cy = top + chh + gap
  const ch = Math.round(h * 0.3)
  parts.push(`<rect x="${x0}" y="${cy}" width="${cw}" height="${ch}" rx="${flat ? 0 : pad * 0.5}" fill="${card}" stroke="${line}"/>`)
  const n = wide ? 14 : 8
  const bw = (cw - pad * 2) / n
  for (let i = 0; i < n; i++) {
    const v = 0.3 + 0.6 * Math.abs(Math.sin(i * 1.3 + 1))
    const bh = (ch - pad * 2) * v
    parts.push(
      `<rect x="${x0 + pad + i * bw + bw * 0.18}" y="${cy + ch - pad - bh}" width="${bw * 0.64}" height="${bh}" rx="${bw * 0.12}" fill="${i === n - 3 ? accent : dark ? "#2d3445" : "#d6dbea"}"/>`,
    )
  }
  // list rows
  const ly = cy + ch + gap
  const rows = Math.max(1, Math.floor((h - ly - pad) / (pad * 1.9)))
  for (let i = 0; i < rows; i++) {
    const y = ly + i * pad * 1.9
    parts.push(`<circle cx="${x0 + pad * 0.5}" cy="${y + pad * 0.6}" r="${pad * 0.4}" fill="${line}"/>`)
    parts.push(`<rect x="${x0 + pad * 1.3}" y="${y + pad * 0.2}" width="${cw * (0.3 + 0.2 * ((i * 7) % 3))}" height="${pad * 0.5}" rx="3" fill="${ink}" opacity="0.8"/>`)
    parts.push(`<rect x="${x0 + cw - pad * 2.5}" y="${y + pad * 0.25}" width="${pad * 2.2}" height="${pad * 0.4}" rx="3" fill="${dim}"/>`)
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
