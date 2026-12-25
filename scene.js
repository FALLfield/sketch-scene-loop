import {
  add,
  bounds,
  clamp,
  closest,
  covers,
  interpolate,
  last,
  lengths,
  mean,
  mix,
  project,
  range,
  rounded,
  spline,
  sub,
  xy,
} from './math.js'
import { empty, entity, stroke, views } from './schema.js'

export function attach(e, parent, station) {
  e.parent = parent.id
  if (parent.kind === 'path') {
    const t = lengths(parent.plan)
    const at = (s) => interpolate(parent.plan, t, clamp(s))
    const s = station ?? closest(parent.plan, e.plan[0])[1]
    e.station = s
    e.plan = [at(s)]
    e.angle = -Math.atan2(...sub(at(s + 0.01), at(s - 0.01)))
    e.base = interpolate(
      parent.profile.map((y) => [y]),
      t,
      s
    )[0]
  } else {
    e.offset = sub(e.plan[0], parent.plan[0])
    e.base = parent.height
  }
}
export function support(scene, p, preferPath = false) {
  let best
  for (const e of Object.values(scene.entities)) {
    if (preferPath && e.kind === 'path' && closest(e.plan, p)[0] < e.width * 0.7) return e
    if (e.kind === 'cliff' && (!best || e.height > best.height) && covers(e.plan, p, 0.18)) best = e
  }
  return best
}
export function setDeck(path, scene) {
  const ends = path.ends.map((id) => scene.entities[id])
  const [y0, y1] = ends.map((e) => (e?.height ?? 0) + 0.085)
  const t = lengths(path.plan),
    high = y0 > y1 ? 0 : 1
  const s = t.map((x) => x / last(t))
  let a = 0,
    b = 1
  if (y0 !== y1 && ends[high]) {
    const outside = s.filter((_, i) => !covers(ends[high].plan, path.plan[i], 0.22 * path.width))
    if (outside.length) {
      if (high) b = Math.max(0.08, last(outside))
      else a = Math.min(0.92, outside[0])
    }
  }
  path.profile = s.map((x) => y0 + (y1 - y0) * clamp((x - a) / (b - a)))
  path.height = Math.max(...path.profile)
}
export function centerline(e, view) {
  return e.plan.map(([x, z], i) => xy(project([x, e.profile[i], z], view)))
}
export function gesture(e, view) {
  const [x, z] = mean(e.plan)
  const at = (u, y, v) => xy(project([u, y, v], view))
  if (e.kind === 'pillar') {
    const foot = at(x, e.base, z),
      head = at(x, e.base + e.height, z)
    if (view === 'top')
      return [
        [-0.35, -0.24],
        [-0.08, -0.46],
        [0.38, -0.32],
        [0.43, 0.08],
        [0.21, 0.42],
        [-0.34, 0.34],
        [-0.48, -0.12],
        [-0.26, -0.4],
        [0.1, -0.45],
      ].map((p) => add(foot, p, e.width * 40))
    const lean = [-3, -1, -1.5, 1, 0.4, 3, 4]
    return [-0.04, 0.09, 0.35, 0.54, 0.83, 1, 0.96].map((t, i) =>
      add(mix(foot, head, t), [lean[i] * Math.cos(e.angle + 0.4), 0])
    )
  }
  if (e.kind === 'arch') {
    const ring =
      view === 'top'
        ? range(7, (i) => [i / 3 - 1, 0])
        : [
            [-1.03, -0.02],
            [-0.98, 0.23],
            [-1, 0.62],
            [-0.92, 0.8],
            [-0.6, 0.95],
            [-0.12, 1.02],
            [0.42, 0.97],
            [0.88, 0.84],
            [1.03, 0.67],
            [0.96, 0.36],
            [1.04, -0.03],
          ]
    return ring.map(([u, v], i) => {
      const d = (u * (e.width + 0.84 * e.thickness)) / 2
      const p = at(x + d * Math.cos(e.angle), e.base + v * e.height, z + d * Math.sin(e.angle))
      if (view === 'top') p[1] += [-2, 1, 2, 0, 1, -2, -1][i]
      return p
    })
  }
  if (e.kind === 'path')
    return centerline(e, view).map((p, i) => {
      const t = i / (e.plan.length - 1)
      return add(p, [3 * Math.sin(9 * t), 4 * Math.sin(7 * t)])
    })
  if (view === 'side') {
    const [[a], [b]] = bounds(e.plan)
    return [
      [-0.04, 0.03],
      [-0.03, 0.44],
      [0.01, 0.73],
      [0, 1],
      [0.15, 1.02],
      [0.28, 0.98],
      [0.36, 1],
      [0.59, 0.99],
      [0.77, 1.015],
      [1, 0.99],
      [1.01, 0.8],
      [1, 0.54],
      [1.06, 0.21],
      [1.04, 0.02],
    ].map(([u, v]) => at(a + u * (b - a), e.base + v * (e.height - e.base), z))
  }
  const bends = [
    [-6, 2],
    [-4, -6],
    [6, 4],
    [2, -5],
    [7, -4],
    [-2, 6],
    [-7, 2],
    [3, 6],
    [6, -1],
  ]
  return range(Math.ceil((e.plan.length + 4) / 2), (i) => {
    const [u, v] = e.plan[(i * 2) % e.plan.length]
    return add(at(u, e.height, v), bends[i % bends.length])
  })
}
export function starter() {
  const scene = empty(),
    es = scene.entities
  es.mesa = entity(
    'mesa',
    'cliff',
    spline(
      [
        [-9.6, -3.3],
        [-8, -5.7],
        [-6.7, -6.2],
        [-4.9, -7.2],
        [-2.9, -6.8],
        [-1.3, -6.9],
        [0.65, -5.4],
        [1.3, -3.55],
        [0.85, -2.1],
        [1.05, -0.8],
        [-0.3, 0.76],
        [-2.45, 1],
        [-4.75, 2.15],
        [-6.85, 1.65],
        [-8.8, 0.5],
      ],
      48,
      true
    ),
    5.1,
    { base: -1.65 }
  )
  es.shelf = entity(
    'shelf',
    'cliff',
    spline(
      [
        [-1, 4.85],
        [0.2, 3.5],
        [2.5, 2.3],
        [4, 1.3],
        [4.8, -0.7],
        [6.7, -1.75],
        [8.6, -0.2],
        [9.55, 1.25],
        [9.2, 3.9],
        [8, 6.15],
        [6.5, 7.2],
        [4, 7.6],
        [2.5, 7],
        [0.6, 6.8],
      ],
      44,
      true
    ),
    1.4,
    { base: -1.65 }
  )
  for (const [id, pts, ends, n] of [
    [
      'ascent',
      [
        [-7.6, -5.7],
        [-6.5, -4.35],
        [-4.15, -3.5],
        [-2.65, -2.15],
        [-1.76, -0.85],
        [-0.65, -0.05],
      ],
      ['mesa', 'mesa'],
      30,
    ],
    [
      'bridge',
      [
        [-0.65, -0.05],
        [0.72, 0.58],
        [2.2, 1.78],
        [3.46, 2.88],
      ],
      ['mesa', 'shelf'],
      16,
    ],
    [
      'approach',
      [
        [3.46, 2.88],
        [4.5, 3.65],
        [6.25, 4.05],
        [7.5, 3.25],
        [7.65, 1.8],
        [6.62, 0.05],
        [6.73, -1.5],
      ],
      ['shelf', 'shelf'],
      32,
    ],
  ]) {
    es[id] = entity(id, 'path', spline(pts, n), 0, { width: 1.34, ends })
    setDeck(es[id], scene)
  }
  es.gate = entity('gate', 'arch', [[-3, -2.5]], 5.7, { width: 2.85, thickness: 1.05 })
  attach(es.gate, es.ascent, 0.61)
  const pillars = [
    [-7.7, -1.45, 3.1, 1.02],
    [-5.8, 0.4, 1.65, 0.89],
    [-0.74, -5.63, 2.3, 0.84],
    [2.05, 5.1, 2.8, 0.95],
    [5.4, 5.85, 1.36, 0.86],
    [5.67, 1.08, 2.1, 0.81],
  ]
  pillars.forEach(([x, z, h, width], i) => {
    const id = 'ruin' + i
    es[id] = entity(id, 'pillar', [[x, z]], h, { width, angle: i * 0.64 })
    attach(es[id], i < 3 ? es.mesa : es.shelf)
  })
  for (const view of views)
    for (const e of Object.values(es)) {
      const id = 'pen/' + view + '/' + e.id
      scene.ink[id] = stroke(
        id,
        view,
        e.id,
        'gesture',
        'sketch',
        rounded(gesture(e, view)),
        'human',
        1,
        ['arch', 'pillar'].includes(e.kind) ? 3.25 : 2.85
      )
    }
  return scene
}
