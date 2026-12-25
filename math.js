// Paper coordinates and horizontal plans use pairs. World and depth use triples.
export const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
export const last = (a) => a[a.length - 1]
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const add = (a, b, t = 1) => a.map((v, i) => v + t * b[i])
export const sub = (a, b) => add(a, b, -1)
export const mix = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t)
export const mean = (p) => p.reduce((a, b) => add(a, b), [0, 0]).map((v) => v / p.length)
export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
export const cross = ([x, y], [u, v]) => x * v - y * u
export const xy = ([x, y]) => [x, y]
export const round = (x, n = 1) => {
  const f = Math.floor(x * n),
    d = x * n - f
  return (d === 0.5 ? f + (f & 1) : Math.round(x * n)) / n
}
export const rounded = (p, n = 1000) => p.map(([x, y]) => [round(x, n), round(y, n)])
export function bounds(points) {
  const a = [Infinity, Infinity],
    b = [-Infinity, -Infinity]
  for (const p of points)
    for (let j = 0; j < 2; j++) {
      a[j] = Math.min(a[j], p[j])
      b[j] = Math.max(b[j], p[j])
    }
  return [a, b]
}
export function extent(points) {
  const [a, b] = bounds(points)
  return sub(b, a)
}
const unit = (v) => v.map((x) => x / Math.hypot(...v))
const eye = [10, 17, 30]
export const fwd = unit(sub([0, 2.65, 0], eye))
const right = unit([-fwd[2], 0, fwd[0]])
export const up = [-right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1]]
export function project([x, y, z], view) {
  if (view === 'top') return [500 + 40 * x, 400 + 40 * z, 50 - y]
  if (view === 'side') return [500 + 40 * x, 610 - 40 * y, 50 - z]
  const v = [x - 10, y - 17, z - 30],
    d = dot(v, fwd)
  return [500 + (1190 * dot(v, right)) / d, 400 - (1190 * dot(v, up)) / d, d]
}
export function planAt([x, y], view, h = 0) {
  if (view !== 'persp') return [(x - 500) / 40, view === 'top' ? (y - 400) / 40 : 0]
  const ray = add(add(fwd, right, (x - 500) / 1190), up, (400 - y) / 1190)
  const p = add(eye, ray, (h - 17) / Math.min(ray[1], -0.08))
  return [p[0], p[2]]
}

export function lengths(p) {
  const t = [0]
  for (let i = 1; i < p.length; i++) t.push(last(t) + dist(p[i - 1], p[i]))
  return t
}
export function interpolate(p, t, s) {
  const x = s * last(t)
  let i = 1
  while (i < t.length - 1 && t[i] <= x) i++
  return mix(p[i - 1], p[i], (x - t[i - 1]) / (t[i] - t[i - 1] || 1))
}
// Natural cubic in arc length. For a closed ring solve for the first second
// derivative as a free variable, then enforce the periodic seam equation.
export function spline(points, count, closed = false) {
  const p = closed ? [...points, points[0]] : points
  const n = p.length - 1,
    t = lengths(p)
  const h = range(n, (i) => t[i + 1] - t[i])
  const slope = range(n, (i) => sub(p[i + 1], p[i]).map((v) => v / h[i]))
  const rhs = (i) => sub(slope[i % n], slope[(i + n - 1) % n]).map((x) => 6 * x)
  const b = [0],
    d = [[0, 0, closed ? 1 : 0]]
  for (let i = 1; i < n; i++) {
    const a = h[i - 1],
      den = 2 * (a + h[i]) - a * b[i - 1]
    b.push(h[i] / den)
    d.push(add([...rhs(i), 0], d[i - 1], -a).map((v) => v / den))
  }
  d.push(d[0])
  for (let i = n - 1; i > 0; i--) d[i] = add(d[i], d[i + 1], -b[i])
  let seam = [0, 0]
  if (closed) {
    const k = add(add([0, 0, 2 * (h[0] + last(h))], d[1], h[0]), d[n - 1], last(h))
    seam = sub(rhs(0), k).map((v) => v / k[2])
  }
  const m = d.map(([x, y, z]) => add([x, y], seam, z))
  let i = 0
  return rounded(
    range(count, (j) => {
      const x = (j * t[n]) / (closed ? count : count - 1)
      while (i < n - 1 && x > t[i + 1]) i++
      const v = (x - t[i]) / h[i],
        u = 1 - v
      return add(
        mix(p[i], p[i + 1], v),
        add(
          m[i].map((k) => k * (u ** 3 - u)),
          m[i + 1],
          v ** 3 - v
        ),
        h[i] ** 2 / 6
      )
    }),
    1e5
  )
}
export function nearest(p, a, b) {
  const ab = sub(b, a)
  const t = clamp(dot(sub(p, a), ab) / Math.max(1e-14, dot(ab, ab)))
  return [dist(p, add(a, ab, t)), t]
}
export function closest(line, p) {
  const t = lengths(line)
  let best = Infinity,
    s = 0
  for (let i = 1; i < line.length; i++) {
    const [d, u] = nearest(p, line[i - 1], line[i])
    if (d < best) {
      best = d
      s = t[i - 1] + u * (t[i] - t[i - 1])
    }
  }
  return [best, s / last(t)]
}
export function covers(poly, [x, y], margin) {
  let inside = false,
    a = last(poly)
  for (const b of poly) {
    if (a[1] > y !== b[1] > y && x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])) inside = !inside
    if (nearest([x, y], a, b)[0] <= margin) return true
    a = b
  }
  return inside
}
export const area = (p) => p.reduce((s, a, i) => s + cross(a, p[(i + 1) % p.length]), 0) / 2
export function crossing(p) {
  const n = p.length
  for (let i = 0; i < n; i++) {
    const a = p[i],
      b = p[(i + 1) % n],
      ab = sub(b, a)
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue
      const c = p[j],
        d = p[(j + 1) % n]
      if (
        Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
        Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
        Math.max(c[1], d[1]) < Math.min(a[1], b[1])
      )
        continue
      const cd = sub(d, c),
        ac = sub(c, a),
        det = cross(ab, cd)
      if (!det) {
        if (!cross(ac, ab)) return [i, j, c]
        continue
      }
      const t = cross(ac, cd) / det,
        u = cross(ac, ab) / det
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return [i, j, add(a, ab, t)]
    }
  }
}
export const simple = (p) =>
  p.length >= 3 && area(p) !== 0 && !crossing(p) && new Set(p.map(String)).size === p.length
