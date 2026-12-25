import { ShapeUtils, Vector2 } from './vendor/three.js'
import { add, area, mean, mix, range, simple, sub } from './math.js'

const { sin, cos, PI } = Math
const limestone = ['#d1c3aa', '#c1b298', '#d9cbb3', '#b9a98f', '#ccbea8']
function part(key, [points, faces], color, level = 1, feature = 'silhouette') {
  return { key, vertices: points.flat(), faces, color, level, feature }
}
export function vertices({ vertices: v }) {
  return range(v.length / 3, (i) => v.slice(i * 3, i * 3 + 3))
}
function place(points, [x, y, z], angle = 0) {
  const c = cos(angle),
    s = sin(angle)
  return points.map(([u, v, w]) => [x + c * u - s * w, y + v, z + s * u + c * w])
}
const layer = (plan, y) => plan.map(([x, z]) => [x, y, z])
const scaled = (p, s, center = [0, 0]) => p.map((a) => mix(center, a, s))
// Ear clipping handles concave rims. Flip only internal diagonals whose
// opposite point lies inside the circumcircle, retaining every boundary edge.
function triangulate(loop) {
  const p = loop.map(([x, , z]) => new Vector2(x, z))
  const triangles = ShapeUtils.triangulateShape(p, [])
  const n = p.length
  const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  for (let pass = 0; pass < n; pass++) {
    let changed = false
    const edges = new Map()
    for (const tri of triangles) {
      for (let i = 0; i < 3; i++) {
        const a = tri[i],
          b = tri[(i + 1) % 3],
          c = tri[(i + 2) % 3]
        const other = edges.get(b * n + a)
        if (!other) {
          edges.set(a * n + b, tri)
          continue
        }
        if (!other.includes(a) || !other.includes(b)) continue
        const d = other.find((v) => v !== a && v !== b)
        const A = p[a],
          B = p[b],
          C = p[c],
          D = p[d]
        if (orient(C, D, B) <= 0 || orient(D, C, A) <= 0) continue
        const det =
          A.distanceToSquared(D) * orient(D, B, C) +
          B.distanceToSquared(D) * orient(D, C, A) +
          C.distanceToSquared(D) * orient(D, A, B)
        if (det <= 1e-12) continue
        tri.splice(0, 3, c, d, b)
        other.splice(0, 3, d, c, a)
        changed = true
        break
      }
    }
    if (!changed) break
  }
  return triangles
}
function rings(loops, cap) {
  const n = loops[0].length,
    faces = []
  for (let k = 0; k < loops.length - 1; k++)
    for (let i = 0; i < n; i++) {
      const a = k * n + i,
        b = k * n + ((i + 1) % n)
      faces.push(a, a + n, b, b, a + n, b + n)
    }
  for (const k of [0, loops.length - 1]) {
    const triangles = cap || triangulate(loops[k])
    if (triangles.length !== n - 2) throw Error('Invalid end cap')
    for (const [a, b, c] of triangles) {
      const j = k * n
      if (k) faces.push(j + c, j + b, j + a)
      else faces.push(a, b, c)
    }
  }
  return [loops.flat(), faces]
}
function stone(w, d, y, h, bevel = 0.04, n = 0) {
  const x = w / 2,
    z = d / 2,
    b = Math.min(bevel * 1.7, w * 0.15, d * 0.15)
  const ring = n
    ? range(n, (i) => [x * cos(((2 * i + 1) * PI) / n), z * sin(((2 * i + 1) * PI) / n)])
    : [
        [-x + b, -z],
        [x - b, -z],
        [x, -z + b],
        [x, z - b],
        [x - b, z],
        [-x + b, z],
        [-x, z - b],
        [-x, -z + b],
      ]
  const lip = Math.min(h * 0.21, bevel),
    cap = scaled(ring, 0.94)
  // Fixed diagonals resolve the cocircular ties of regular masonry courses.
  const faces =
    n === 10
      ? [
          [0, 8, 9],
          [8, 6, 7],
          [6, 4, 5],
          [4, 2, 3],
          [2, 0, 1],
          [0, 6, 8],
          [6, 2, 4],
          [2, 6, 0],
        ]
      : w === d
        ? [
            [0, 6, 7],
            [6, 4, 5],
            [4, 2, 3],
            [2, 0, 1],
            [0, 4, 6],
            [4, 0, 2],
          ]
        : w < d
          ? [
              [3, 4, 6],
              [6, 4, 5],
              [7, 0, 2],
              [2, 0, 1],
              [6, 7, 3],
              [2, 3, 7],
            ]
          : [
              [0, 6, 7],
              [0, 4, 5],
              [4, 2, 3],
              [4, 0, 1],
              [5, 6, 0],
              [1, 2, 4],
            ]
  return rings([layer(cap, y), layer(ring, y + lip), layer(ring, y + h - lip), layer(cap, y + h)], faces)
}
// PCG64 state for NumPy default_rng(55), reset per cliff so local edits
// cannot change another ledge's shape or chip locations.
function cliffRandom() {
  let state = 261518700661368443602053088205002166952n
  return (a, b) => {
    state = BigInt.asUintN(
      128,
      state * 47026247687942121848144207491837523525n + 34071122550715517884140988759125521119n
    )
    const x = BigInt.asUintN(64, state ^ (state >> 64n)),
      r = state >> 122n
    const v = BigInt.asUintN(64, (x >> r) | (x << (64n - r)))
    return a + ((b - a) * Number(v >> 11n)) / 2 ** 53
  }
}
function rock(center, r) {
  const a = 0.5257311121191336 * r,
    b = 0.85065080835204 * r
  const p = [
    [-a, b, 0],
    [a, b, 0],
    [-a, -b, 0],
    [a, -b, 0],
    [0, -a, b],
    [0, a, b],
    [0, -a, -b],
    [0, a, -b],
    [b, 0, -a],
    [b, 0, a],
    [-b, 0, -a],
    [-b, 0, a],
  ]
  return [
    p.map(([x, y, z]) => add(center, [1.6 * x, 0.78 * y, z])),
    [
      0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3,
      9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
    ],
  ]
}
function cliff(e) {
  const rng = cliffRandom(),
    plan = area(e.plan) > 0 ? e.plan : e.plan.slice().reverse()
  const mid = mean(plan),
    h = e.height - e.base,
    count = h > 4.2 ? 3 : 2,
    parts = []
  let a = plan
  for (let k = 0; k < count; k++) {
    const base = scaled(plan, 1.065 + 0.055 * k, mid)
    let b = base.map((pt) => pt.map((v) => v + rng(-0.16, 0.16)))
    if (!simple(b) || area(b) < 0) b = base
    const top = e.height - (h * k) / count,
      bottom = e.height - (h * (k + 1)) / count
    const mesh = rings([
      layer(scaled(b, 0.97, mid), bottom),
      layer(b, bottom + (h / count) * 0.21),
      layer(scaled(a, 1.025, mid), top - (h / count) * 0.14),
      layer(a, top - (k ? 0 : 0.06)),
    ])
    parts.push(part('tier' + k, mesh, ['#a59780', '#938774', '#807667'][k], k ? 2 : 1, 'stratum'))
    a = b
  }
  parts.push(
    part(
      'turf',
      rings([layer(scaled(plan, 1.018, mid), e.height - 0.21), layer(plan, e.height)]),
      '#9da480',
      2,
      'rim'
    )
  )
  if (['mesa', 'shelf'].includes(e.id))
    for (let i = 0; i < plan.length; i += 4)
      for (let j = 0; j < 2 && i + j < plan.length; j++) {
        const [x, z] = mix(mid, plan[i + j], rng(0.84, 0.96))
        parts.push(
          part(
            'rock' + (i + j),
            rock([x, e.height, z], rng(0.11, 0.3)),
            j ? '#b9ac8e' : '#807963',
            3,
            'rubble'
          )
        )
      }
  return parts
}
function road(e) {
  const { plan, profile, width } = e
  const tangent = plan.map((p, i) => sub(plan[i + 1] || p, plan[i - 1] || p))
  const normals = tangent.map(([x, z], i) => {
    const s = width / 2 / Math.max(!i || i === plan.length - 1 ? 0.0001 : 0.0002, Math.hypot(x, z))
    return [z * s, -x * s]
  })
  function strip(lo, hi, bottom, top) {
    const points = [],
      faces = []
    plan.forEach((p, i) => {
      for (const [side, h] of [
        [lo, bottom],
        [lo, top],
        [hi, top],
        [hi, bottom],
      ]) {
        const [x, z] = add(p, normals[i], side)
        points.push([x, profile[i] + h, z])
      }
      if (i)
        for (let j = 0; j < 4; j++) {
          const a = 4 * (i - 1) + j,
            b = 4 * (i - 1) + ((j + 1) % 4)
          faces.push(a, a + 4, b, b, a + 4, b + 4)
        }
    })
    const k = points.length - 4
    faces.push(0, 1, 2, 0, 2, 3, k, k + 2, k + 1, k, k + 3, k + 2)
    return [points, faces]
  }
  const parts = [part('deck', strip(-1, 1, -0.24, 0), '#ddbf90')]
  if (Math.max(...profile) - Math.min(...profile) > 0.3) {
    for (const i of [-1, 1])
      parts.push(part('curb' + i, strip(i - 0.095, i + 0.095, -0.34, 0.1), '#957458', 2, 'curb'))
    const box = range(8, (i) => [
      (i & 4 ? 1 : -1) * width * 0.45,
      i & 2 ? 0.04 : -0.04,
      i & 1 ? 0.14 : -0.14,
    ])
    const faces = [
      1, 3, 0, 4, 1, 0, 0, 3, 2, 2, 4, 0, 1, 7, 3, 5, 1, 4, 5, 7, 1, 3, 7, 2, 6, 4, 2, 2, 7, 6, 6, 5, 4, 7,
      5, 6,
    ]
    plan.forEach(([x, z], i) => {
      const points = place(box, [x, profile[i], z], -Math.atan2(...tangent[i]))
      parts.push(part('tread' + i, [points, faces], '#cba475', 3, 'tread'))
    })
  }
  return parts
}
function arch(e, put) {
  const r = e.width / 2,
    d = e.thickness,
    w = Math.min(d * 0.86, e.height * 0.19),
    spring = e.height - r - w
  for (const sign of [-1, 1]) {
    const x = sign * (r + w / 2)
    const pier = [
      [0, 0.11, 1.42],
      [0.11, 0.07, 1.22],
      [0.18, 0.7, 1],
      [0.88, 0.05, 1.15],
      [0.93, 0.07, 1.37],
    ]
    pier.forEach(([y, h, s], i) =>
      put(
        'pier' + sign + '.' + i,
        stone(w * s, d * s, spring * y, spring * h),
        limestone[i],
        i === 0 || i === 2 ? 1 : 2,
        'pier',
        x
      )
    )
    for (let j = 1; j < 4; j++)
      put(
        'joint' + sign + '.' + j,
        stone(w * 1.035, d * 1.035, spring * (0.18 + j * 0.175), 0.045, 0.009),
        '#a2927d',
        3,
        'joint',
        x
      )
  }
  for (let j = 0; j < 13; j++) {
    const key = j === 6,
      outer = r + w + (key ? 0.15 : 0),
      half = (d * (key ? 1.28 : 1.04)) / 2,
      a = (j * PI) / 13 + 0.002,
      b = ((j + 1) * PI) / 13 - 0.002
    const ring = [
      [r, a],
      [outer, a],
      [outer, b],
      [r, b],
    ].map(([R, t]) => [R * cos(t), R * sin(t) + spring])
    const [points, faces] = rings([layer(ring, -half), layer(ring, half)])
    put(
      'voussoir' + j,
      [points.map(([x, y, z]) => [x, z, y]), faces.reverse()],
      key ? '#cf9764' : limestone[j % 5],
      2,
      'vault'
    )
  }
}
function pillar(e, put) {
  const courses = [
    [0, 0.1, 1.25, 0],
    [0.1, 0.07, 1.04, 0],
    [0.17, 0.09, 0.94, 10],
    [0.26, 0.62, 0.79, 10],
    [0.88, 0.05, 0.9, 10],
    [0.93, 0.07, 1.08, 0],
  ]
  courses.slice(0, e.height < 2 ? 4 : 6).forEach(([y, h, s, n], i) => {
    const mesh = stone(e.width * s, e.width * s, y * e.height, h * e.height, 0.035, n)
    if (i === 3 && e.height < 2)
      for (const p of mesh[0]) p[1] += Math.max(0, p[1] - e.height * 0.3) * p[0] * 0.48
    put('block' + i, mesh, limestone[i % 5], [0, 3, 5].includes(i) ? 1 : 3, 'masonry')
  })
}
export function build(e) {
  if (e.kind === 'cliff') return cliff(e)
  if (e.kind === 'path') return road(e)
  const parts = [],
    [x, z] = e.plan[0]
  function put(key, [p, f], color, level, feature, dx = 0) {
    const points = place(
      p.map(([u, v, w]) => [u + dx, v, w]),
      [x, e.base, z],
      e.angle
    )
    parts.push(part(key, [points, f], color, level, feature))
  }
  if (e.kind === 'arch') arch(e, put)
  else pillar(e, put)
  return parts
}
