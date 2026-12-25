import {
  add,
  area,
  bounds,
  clamp,
  covers,
  crossing,
  dist,
  extent,
  fwd,
  interpolate,
  last,
  lengths,
  mean,
  mix,
  nearest,
  planAt,
  project,
  range,
  rounded,
  spline,
  sub,
  up,
  xy,
} from './math.js'
import { build, vertices } from './geometry.js'
import { attach, centerline, gesture, setDeck, support } from './scene.js'
import { check, entity, kinds, pair, stroke } from './schema.js'
import { uniqueEdges } from './writeback.js'

const projected = (parts, view) =>
  bounds(parts.flatMap((part) => vertices(part).map((v) => project(v, view))))
const sideBounds = (e) => projected(build(e), 'side')

// Transport only marks belonging to an edited entity. Prefer semantic gestures,
// then part-local edge coordinates, then a smooth path warp or a bounding box.
export function reshape(s, old, e, before, after, frozen) {
  for (const mark of [...Object.values(s.ink), ...Object.values(s.decisions)]) {
    if (mark.entity_id !== e.id || frozen.has(mark.id)) continue
    const { view, points } = mark
    if (mark.feature_kind === 'gesture' && mark.anchor_id === 'sketch') {
      const a = gesture(old, view),
        b = gesture(e, view)
      if (a.length === points.length && b.length === points.length) {
        mark.points = rounded(
          points.map((p, i) => add(p, sub(b[i], a[i]))),
          1e4
        )
        continue
      }
    }
    const key = mark.anchor_id.split('/')[0]
    const from = before.find((m) => m.key === key),
      to = after.find((m) => m.key === key)
    let moved
    if (from && to && from.vertices.length === to.vertices.length) {
      const edges = uniqueEdges(from)
      const a = vertices(from).map((v) => xy(project(v, view)))
      const delta = vertices(to).map((v, i) => sub(xy(project(v, view)), a[i]))
      moved = points.map((p) => {
        let best = Infinity,
          shift
        for (const [i, j] of edges) {
          const [d, t] = nearest(p, a[i], a[j])
          if (d < best) {
            best = d
            shift = mix(delta[i], delta[j], t)
          }
        }
        return add(p, shift)
      })
    } else if (e.kind === 'path' && old.plan.length === e.plan.length) {
      const a = centerline(old, view),
        delta = centerline(e, view).map((p, i) => sub(p, a[i]))
      moved = points.map((p) => {
        let w = 0,
          shift = [0, 0]
        a.forEach((q, i) => {
          const k = (dist(p, q) + 1) ** -3
          w += k
          shift = add(shift, delta[i], k)
        })
        return add(p, shift, 1 / w)
      })
    } else {
      const [a, b] = projected(before, view),
        [c, d] = projected(after, view)
      moved = points.map((p) =>
        p.map((v, j) => c[j] + ((v - a[j]) * (d[j] - c[j])) / Math.max(b[j] - a[j], 0.001))
      )
    }
    mark.points = rounded(moved, 1e4)
  }
}
function reground(s, e) {
  Object.assign(e, { parent: '', base: 0, offset: [0, 0], station: 0 })
  const parent = support(s, e.plan[0], e.kind === 'arch')
  if (parent) attach(e, parent)
}
const ends = (s, p) => [p[0], last(p)].map((q) => support(s, q)?.id ?? '')
function refreshEnds(s, e) {
  if (!e.ends.length) return
  const ids = ends(s, e.plan)
  if (ids.some((id, i) => id !== e.ends[i])) {
    e.ends = ids
    setDeck(e, s)
  }
}
export function propagate(s, id, before) {
  const affected = new Set([id]),
    terrain = s.entities[id]
  const entities = Object.values(s.entities)
  let move
  if (before && JSON.stringify(before.plan) !== JSON.stringify(terrain.plan)) {
    const a = mean(before.plan),
      b = mean(terrain.plan),
      span = extent(before.plan)
    const scale = extent(terrain.plan).map((v, i) => v / Math.max(span[i], 1e-9))
    move = (p) => p.map((v, i) => (v - a[i]) * scale[i] + b[i])
  }
  for (const e of entities) {
    if (e.kind !== 'path' || !e.ends.includes(id)) continue
    if (!terrain) refreshEnds(s, e)
    else if (move) {
      e.plan = e.plan.map((p, i) => {
        const t = i / (e.plan.length - 1)
        return mix(p, move(p), (e.ends[0] === id ? 1 - t : 0) + (e.ends[1] === id ? t : 0))
      })
      refreshEnds(s, e)
    } else setDeck(e, s)
    affected.add(e.id)
  }
  for (const e of entities)
    if (affected.has(e.parent)) {
      const parent = s.entities[e.parent]
      if (!parent) reground(s, e)
      else {
        if (move && parent.kind === 'cliff') e.plan = e.plan.map(move)
        attach(e, parent, e.station)
      }
    }
}
function height(e, h) {
  const limit =
    e.kind === 'cliff' ? e.base + 0.5 : e.kind === 'arch' ? e.width / 2 + e.thickness + 0.25 : 0.45
  e.height = clamp(h, limit, 16)
}
export function anchor(e, view, foot = false) {
  let [x, z] = mean(e.plan)
  if (e.kind === 'cliff' && view === 'persp') z += 0.8 * (bounds(e.plan)[1][1] - z)
  return project([x, foot ? e.base : e.kind === 'cliff' ? e.height : e.height + e.base, z], view)
}
export function drag(s, { entity_id: id, start, end, handle }, view) {
  const e = s.entities[id],
    before = { ...e }
  check(
    e &&
      pair(start) &&
      pair(end) &&
      (!handle || (handle === 'height' && view !== 'top' && e.kind !== 'path'))
  )
  const dy = start[1] - end[1]
  function delta(h) {
    return sub(planAt(end, view, h), planAt(start, view, h))
  }
  if (handle || (view === 'side' && e.kind !== 'path')) {
    const [, y, d] = anchor(e, view)
    height(
      e,
      e.height +
        (view === 'persp' ? (dy * d) / Math.max(1, 1190 * up[1] - (400 - y + dy) * fwd[1]) : dy / 40)
    )
  } else if (e.kind === 'path') {
    const line = centerline(e, view)
    const index = line.reduce((j, p, i) => (dist(p, start) < dist(line[j], start) ? i : j), 0)
    const weight = (t) => Math.exp(-0.5 * t * t)
    if (view === 'side') {
      e.profile = e.profile.map((h, i) => h + (weight((i - index) / (line.length * 0.18)) * dy) / 40)
      e.height = Math.max(...e.profile)
    } else {
      const shift = delta(e.profile[index])
      e.plan = e.plan.map((p) => add(p, shift, weight(dist(p, e.plan[index]) / 1.65)))
      refreshEnds(s, e)
    }
  } else {
    const shift = delta(e.kind === 'cliff' ? e.height : e.base)
    e.plan = e.plan.map((p) => add(p, shift))
    if (e.kind !== 'cliff') reground(s, e)
  }
  propagate(s, id, before)
}
function detectSide(s, kind, points, id) {
  if (id && s.entities[id]?.kind === kind) return s.entities[id]
  const [x, y] = mean(points)
  let best,
    score = Infinity
  for (const e of Object.values(s.entities)) {
    if (e.kind !== kind) continue
    const [a, b] = sideBounds(e),
      [u, v] = mix(a, b, 0.5),
      dx = Math.abs(x - u),
      d = dx + 0.15 * Math.abs(y - v)
    if (dx <= (b[0] - a[0]) * 0.55 + 28 && d < score) {
      score = d
      best = e
    }
  }
  return best
}
function elevation(s, e, points, id) {
  const span = extent(points)[0],
    ratio = span / Math.max(1, extent(sideBounds(e))[0]),
    h = e.height
  if (e.kind === 'path') {
    if ((last(e.plan)[0] - e.plan[0][0]) * (last(points)[0] - points[0][0]) < 0)
      points = points.slice().reverse()
    const t = lengths(points)
    e.profile = e.plan.map((_, i) => (610 - interpolate(points, t, i / (e.plan.length - 1))[1]) / 40)
    e.height = Math.max(...e.profile)
  } else height(e, (610 - bounds(points)[0][1]) / 40 - (e.kind === 'cliff' ? 0 : e.base))
  if (s.conflict?.entity_id === e.id) s.conflict = null
  if (span > 10 && (Math.abs(ratio - 1) > 0.2 || Math.abs(e.height - h) / Math.max(1, Math.abs(h)) > 0.35))
    s.conflict = { entity_id: e.id, stroke_id: id, ratio: clamp(ratio, 0.4, 2.5), target_span: span }
  propagate(s, e.id)
}
export function reconcile(s) {
  const c = s.conflict,
    e = s.entities[c.entity_id],
    target = c.target_span ?? extent(s.ink[c.stroke_id].points)[0]
  const old = { ...e },
    trial = { ...e },
    arch = e.kind === 'arch',
    x = mean(e.plan)[0]
  if (arch && Math.abs(Math.cos(e.angle)) < 0.001) return false
  function residual(factor) {
    if (arch || e.kind === 'pillar') {
      trial.width = e.width * factor
      if (arch) {
        trial.thickness = Math.min(e.thickness, trial.width * 1.4)
        height(trial, e.height)
      }
    } else trial.plan = e.plan.map(([u, z]) => [x + (u - x) * factor, z])
    return extent(sideBounds(trial))[0] - target
  }
  let lo = 0.03,
    hi = arch ? Math.min(10, 26 / e.width) : 10
  if (lo >= hi || residual(lo) > 0 || residual(hi) < 0) return false
  // Fit the assembled projected mesh including bevels, bases and rotation.
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2,
      d = residual(mid)
    if (Math.abs(d) < 1e-6) break
    if (d > 0) hi = mid
    else lo = mid
  }
  if (Math.abs(extent(sideBounds(trial))[0] - target) > 0.5) return false
  Object.assign(e, trial)
  if (e.kind === 'path') refreshEnds(s, e)
  propagate(s, e.id, old)
  s.conflict = null
  return true
}
function reduce(points) {
  const keep = new Set([0, points.length - 1]),
    stack = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let max = 0.06,
      j
    for (let i = a + 1; i < b; i++) {
      const d = nearest(points[i], points[a], points[b])[0]
      if (d > max) {
        max = d
        j = i
      }
    }
    if (j) {
      keep.add(j)
      stack.push([a, j], [j, b])
    }
  }
  return points.filter((p, i) => keep.has(i))
}
function ellipse(n, x, z, w, h) {
  return range(n, (i) => [x + w * Math.cos((2 * Math.PI * i) / n), z + h * Math.sin((2 * Math.PI * i) / n)])
}
function plateau(plan) {
  let p = reduce(plan)
  if (dist(p[0], last(p)) < 1e-8) p.pop()
  // Trim pen overruns at self intersections, retaining the larger lobe.
  while (p.length >= 3) {
    const hit = crossing(p)
    if (!hit) break
    const [i, j, q] = hit
    const a = [q, ...p.slice(i + 1, j + 1)],
      b = [q, ...p.slice(j + 1), ...p.slice(0, i + 1)]
    p = Math.abs(area(a)) > Math.abs(area(b)) ? a : b
    p = p.filter((v, i) => !i || dist(v, q) > 1e-8)
  }
  if (p.length < 3 || Math.abs(area(p)) < 0.3) {
    const [x, z] = mean(p),
      [w, h] = extent(p)
    return ellipse(30, x, z, Math.max(0.8, w * 0.6), Math.max(0.7, h * 0.6))
  }
  return area(p) < 0 ? p.reverse() : p
}
function create(s, id, kind, points, view) {
  let plan = points.map((p) => planAt(p, view))
  if (view === 'persp')
    for (const e of Object.values(s.entities).sort((a, b) => b.height - a.height)) {
      if (e.kind === 'cliff' && covers(e.plan, planAt(last(points), view, e.height), 0.5)) {
        plan = points.map((p) => planAt(p, view, e.height))
        break
      }
    }
  const [[a], [b]] = bounds(plan),
    w = Math.max(0.8, b - a),
    mid = (a + b) / 2,
    y = bounds(points)[0][1]
  if (view === 'side') {
    const h = Math.max(0.6, (610 - y) / 40)
    if (kind === 'cliff') return entity(id, kind, ellipse(36, mid, 0, w * 0.5, w * 0.32), h, { base: -1.5 })
    if (kind === 'path')
      return entity(
        id,
        kind,
        points.map((_, i) => [a + (Math.max(b - a, 0.3) * i) / (points.length - 1), 0]),
        h,
        { width: 1.3, profile: points.map((p) => (610 - p[1]) / 40) }
      )
    plan = [[mid, 0]]
  }
  if (kind === 'cliff') return entity(id, kind, plateau(plan), 3.3, { base: -1.5 })
  if (kind === 'path') {
    let p = reduce(plan)
    if (last(lengths(p)) < 0.1) p = [plan[0], add(plan[0], [0.5, 0.5])]
    const pts = spline(p, clamp(p.length * 3, 12, 100))
    const e = entity(id, kind, pts, 0.08, { width: 1.3, ends: ends(s, pts) })
    setDeck(e, s)
    return e
  }
  const center = view === 'persp' ? last(plan) : mean(bounds(plan)),
    size = Math.hypot(...extent(plan)),
    arch = kind === 'arch'
  const width =
    view === 'side'
      ? Math.max(0.6, arch ? w - 0.95 : w)
      : arch
        ? clamp(size, 1.8, 5.5)
        : clamp(size, 0.6, 2.2)
  const [dx, dz] = sub(last(plan), plan[0])
  const e = entity(id, kind, [center], arch ? width * 0.95 + 2.7 : 2.9, {
    width,
    angle: Math.atan2(dz, dx),
  })
  reground(s, e)
  if (view === 'side') height(e, Math.max(0.6, (610 - y) / 40) - e.base)
  if (view === 'persp') {
    const base = project([center[0], e.base, center[1]], view)[1]
    height(e, Math.max(e.height * 0.65, (base - y) / 40))
  }
  return e
}
export function draw(s, { tool, points, entity_id }, view, serial) {
  check(kinds.includes(tool) && points.length >= 2 && points.every(pair))
  while (s.ink['ink-' + serial] || s.decisions['ink-' + serial] || s.entities[tool + '-' + serial]) serial++
  const id = 'ink-' + serial
  let e = view === 'side' && detectSide(s, tool, points, entity_id)
  if (e) elevation(s, e, points, id)
  else {
    e = create(s, tool + '-' + serial, tool, points, view)
    s.entities[e.id] = e
  }
  s.ink[id] = stroke(id, view, e.id, 'gesture', id, points)
  return e.id
}
