import { vertices } from './geometry.js'
import { bounds, clamp, dist, last, mix, project, round, rounded, sub } from './math.js'
import { curves, stroke } from './schema.js'

// One immutable topology per mesh. A chain ends at a branch or a closed loop.
const topology = new WeakMap()
function edges(part) {
  if (topology.has(part)) return topology.get(part)
  const points = vertices(part),
    map = new Map(),
    f = part.faces
  for (let k = 0; k < f.length; k += 3) {
    const a = points[f[k]],
      b = points[f[k + 1]],
      c = points[f[k + 2]]
    const [x, y, z] = sub(b, a),
      [u, v, w] = sub(c, a)
    const normal = [y * w - z * v, z * u - x * w, x * v - y * u]
    for (let j = 0; j < 3; j++) {
      const s = f[k + j],
        t = f[k + ((j + 1) % 3)],
        i = Math.min(s, t),
        l = Math.max(s, t),
        key = l * points.length + i
      const edge = map.get(key)
      if (edge) {
        edge.right = k / 3
        const n = edge.normal
        edge.sharp =
          n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] <
          Math.cos(0.53) * Math.hypot(...n) * Math.hypot(...normal)
      } else map.set(key, { i, j: l, left: k / 3, normal })
    }
  }
  const result = [...map.values()].sort((a, b) => a.j - b.j || a.i - b.i)
  topology.set(part, result)
  return result
}
export function uniqueEdges(part) {
  return edges(part).map(({ i, j }) => [i, j])
}

function* chains(edges) {
  const graph = []
  for (const { i, j } of edges) {
    if (!graph[i]) graph[i] = new Set()
    if (!graph[j]) graph[j] = new Set()
    graph[i].add(j)
    graph[j].add(i)
  }
  const stops = graph.map((g) => g.size !== 2)
  for (const first of [true, false])
    for (let i = 0; i < graph.length; i++) {
      if (stops[i] !== first) continue
      while (graph[i].size) {
        const run = [i]
        let a = i
        while (graph[a].size) {
          const b = Math.min(...graph[a])
          run.push(b)
          graph[a].delete(b)
          graph[b].delete(a)
          if (stops[b] || b === i) break
          a = b
        }
        yield run
      }
    }
}

// Rasterize at integer paper coordinates. Only allocate the projected rectangle
// per entity, so small props do not each need a full 1001 × 801 buffer.
function depthTile(points) {
  const [[x, y], [u, v]] = bounds(points)
  const left = clamp(Math.ceil(x), 0, 1000),
    top = clamp(Math.ceil(y), 0, 800)
  const width = clamp(Math.floor(u), left, 1000) - left + 1,
    height = clamp(Math.floor(v), top, 800) - top + 1
  return { left, top, width, height, data: new Float32Array(width * height).fill(Infinity) }
}
function raster(tile, a, b, c, persp) {
  const [x, y, z] = a,
    dx = b[0] - x,
    dy = b[1] - y,
    ex = c[0] - x,
    ey = c[1] - y,
    det = dx * ey - ex * dy
  if (det >= -1e-7) return false
  const x0 = Math.max(0, Math.ceil(Math.min(x, b[0], c[0]))),
    x1 = Math.min(1000, Math.floor(Math.max(x, b[0], c[0])))
  const y0 = Math.max(0, Math.ceil(Math.min(y, b[1], c[1]))),
    y1 = Math.min(800, Math.floor(Math.max(y, b[1], c[1])))
  for (let j = y0; j <= y1; j++) {
    let index = (j - tile.top) * tile.width + x0 - tile.left
    for (let i = x0; i <= x1; i++, index++) {
      const u = ((i - x) * ey - (j - y) * ex) / det,
        v = ((j - y) * dx - (i - x) * dy) / det
      if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue
      const d = persp
        ? 1 / Math.max(1e-10, (1 - u - v) / z + u / b[2] + v / c[2])
        : (1 - u - v) * z + u * b[2] + v * c[2]
      if (d < tile.data[index]) tile.data[index] = d
    }
  }
  return true
}
function combine(depth, { data, left, top, width, height }) {
  for (let y = 0; y < height; y++) {
    let j = (top + y) * 1001 + left
    for (let x = y * width; x < (y + 1) * width; x++, j++) if (data[x] < depth[j]) depth[j] = data[x]
  }
}
function length(points, a = 0, b = points.length) {
  let n = 0
  for (let i = a + 1; i < b; i++) n += dist(points[i - 1], points[i])
  return n
}
function sample(points, step, persp = false) {
  const result = []
  let dx, dy
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      l = dist(a, b),
      count = Math.ceil(l / step)
    if (!count) continue
    dx = (b[0] - a[0]) / l
    dy = (b[1] - a[1]) / l
    for (let j = 0; j < count; j++) {
      const t = j / count,
        p = mix(a, b, t)
      if (persp) p[2] = 1 / ((1 - t) / a[2] + t / b[2])
      result.push([p[0], p[1], p[2], dx, dy])
    }
  }
  if (result.length) {
    const [x, y, z] = last(points)
    result.push([x, y, z, dx, dy])
  }
  return result
}

const cache = new WeakMap()
function projected(parts, view) {
  if (!cache.has(parts)) cache.set(parts, {})
  const views = cache.get(parts)
  if (views[view]) return views[view]
  const points = parts.map((part) => vertices(part).map((v) => project(v, view)))
  const tile = depthTile(points.flat()),
    lines = [],
    persp = view === 'persp'
  parts.forEach((part, index) => {
    const p = points[index],
      f = part.faces,
      front = new Uint8Array(f.length / 3)
    for (let k = 0; k < f.length; k += 3)
      front[k / 3] = raster(tile, p[f[k]], p[f[k + 1]], p[f[k + 2]], persp)
    const contour = [],
      crease = []
    for (const edge of edges(part)) {
      const a = front[edge.left],
        b = front[edge.right]
      if (a !== b) contour.push(edge)
      else if (a && edge.sharp) crease.push(edge)
    }
    for (const [group, feature, level] of [
      [contour, part.feature, part.level],
      [crease, 'crease', 3],
    ]) {
      for (const run of chains(group)) {
        const path = run.map((i) => p[i])
        if (length(path) < 5) continue
        const anchor = part.key + '/' + feature + '/' + run[0] + '-' + run[1]
        lines.push({ anchor, feature, level, points: sample(path, 1.7, persp) })
      }
    }
  })
  return (views[view] = { tile, lines, points })
}

// Match v2's five-nearest rendering rule. The independent verification metric
// checks every neighbour in the disk, even at dense crossings.
function protection(locks) {
  const cols = 203,
    heads = new Int32Array(cols * 163).fill(-1),
    samples = [],
    links = []
  for (const mark of locks)
    for (const curve of curves(mark))
      for (const p of sample(curve, 1.8)) {
        if (p[0] < -5 || p[0] > 1005 || p[1] < -5 || p[1] > 805) continue
        const k = (Math.floor(p[1] / 5) + 1) * cols + Math.floor(p[0] / 5) + 1
        links.push(heads[k])
        heads[k] = samples.length
        samples.push(p)
      }
  const next = Int32Array.from(links),
    d = new Float64Array(5),
    match = new Uint8Array(5)
  return ([x, y, , dx, dy]) => {
    if (!samples.length) return false
    const cell = Math.floor(y / 5) * cols + Math.floor(x / 5)
    d.fill(25)
    match.fill(0)
    for (let j = cell; j <= cell + 2 * cols; j += cols)
      for (let k = j; k <= j + 2; k++)
        for (let n = heads[k]; n >= 0; n = next[n]) {
          const p = samples[n],
            r = (p[0] - x) ** 2 + (p[1] - y) ** 2
          if (r >= d[4]) continue
          let i = 4
          while (i && r < d[i - 1]) {
            d[i] = d[i - 1]
            match[i] = match[i - 1]
            i--
          }
          d[i] = r
          match[i] = Math.abs(dx * p[3] + dy * p[4]) > 0.86
        }
    return match.includes(1)
  }
}
function visibility({ points }, tile, depth) {
  const visible = new Uint8Array(points.length),
    occluded = new Uint8Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      u = Math.floor(p[0]),
      v = Math.floor(p[1]),
      x = clamp(u, 0, 999),
      y = clamp(v, 0, 799),
      j = y * 1001 + x
    const z = Math.max(depth[j], depth[j + 1], depth[j + 1001], depth[j + 1002])
    if (u >= 0 && u <= 1000 && v >= 0 && v <= 800 && p[2] <= z + 0.035) visible[i] = 1
    else {
      const a = x - tile.left,
        b = y - tile.top
      const own =
        a < 0 || b < 0 || a >= tile.width || b >= tile.height ? Infinity : tile.data[b * tile.width + a]
      occluded[i] = depth[j] + 0.035 < own
    }
  }
  return { visible, occluded, blocked: new Uint8Array(points.length) }
}
// Fill one-sample cracks only on the same surface and outside blocked intervals.
function* runs(mask, blocked, occluded) {
  let a = -1
  for (let i = 0; i <= mask.length; i++) {
    if (mask[i] || (!blocked?.[i] && !occluded[i] && mask[i - 1] && mask[i + 1])) {
      if (a < 0) a = i
    } else if (a >= 0) {
      yield [a, i]
      a = -1
    }
  }
}
function decide(mark, { visible, occluded, blocked }, accepted) {
  const span = visible.length - 1
  let [a, b] = mark.interval.map((t) => round(t * span))
  if (!mark.interval.length) {
    const suffix = last(mark.id.split(':'))
    if (!/^\d+$/.test(suffix)) return
    a = Math.min(span, Number(suffix))
    b = Math.min(span, a + mark.points.length - 1)
  }
  blocked.fill(1, a, b + 1)
  if (mark.status !== 'accepted') return
  const ix = mark.points.map((_, i) => round(a + ((b - a) * i) / Math.max(1, mark.points.length - 1)))
  const mask = ix.map((i) => visible[i]),
    pieces = []
  for (const [u, v] of runs(
    mask,
    null,
    ix.map((i) => occluded[i])
  )) {
    if (u === 0 && v === mask.length) {
      accepted.push(mark)
      return
    }
    if (v - u >= 2) pieces.push(mark.points.slice(u, v))
  }
  if (pieces.length) {
    let count = 0
    accepted.push({
      ...mark,
      points: pieces.flat(),
      breaks: pieces.slice(0, -1).map((p) => (count += p.length)),
    })
  }
}
function disclose(line, { visible, blocked, occluded }, shield, eid, view, result) {
  const { points, anchor } = line
  for (let i = 0; i < points.length; i++)
    if (visible[i] && (blocked[i] || shield(points[i]))) visible[i] = 0
  for (const [a, b] of runs(visible, blocked, occluded)) {
    if (b - a < 3 || length(points, a, b) < 6) continue
    const clipped = occluded[a - 1] || occluded[b],
      level = Math.max(line.level, clipped ? 2 : 1)
    const id = [view, eid, anchor, a].join(':'),
      span = points.length - 1
    result.push(
      stroke(
        id,
        view,
        eid,
        clipped ? 'occlusion' : line.feature,
        anchor,
        rounded(points.slice(a, b)),
        'proposed',
        level,
        [0, 1.9, 1.5, 1.08][level],
        [a / span, (b - 1) / span]
      )
    )
  }
}
export function render(scene, geometry, view, mode) {
  const ink = Object.values(scene.ink).filter((s) => s.view === view)
  if (mode === 'off' || !Object.keys(geometry).length) return ink
  const result = [],
    groups = []
  for (const [eid, parts] of Object.entries(geometry)) {
    const projection = projected(parts, view)
    if (mode === 'raw_dump') {
      parts.forEach((part, k) => {
        const p = projection.points[k]
        for (const { i, j } of edges(part)) {
          const anchor = part.key + '/edge/' + i + '-' + j
          result.push(
            stroke(
              'raw:' + view + ':' + eid + ':' + anchor,
              view,
              eid,
              'raw',
              anchor,
              rounded([p[i], p[j]]),
              'raw',
              1,
              0.88
            )
          )
        }
      })
    } else groups.push({ eid, ...projection })
  }
  if (groups.length) {
    const depth = new Float32Array(1001 * 801).fill(Infinity)
    for (const { tile } of groups) combine(depth, tile)
    const decisions = Object.values(scene.decisions).filter((s) => s.view === view)
    for (const group of groups) {
      const { eid, tile, lines } = group
      group.masks = new Map(lines.map((l) => [l.anchor, visibility(l, tile, depth)]))
      for (const mark of decisions)
        if (mark.entity_id === eid && group.masks.has(mark.anchor_id))
          decide(mark, group.masks.get(mark.anchor_id), result)
    }
    const shield = protection(ink.concat(result))
    for (const { eid, lines, masks } of groups)
      for (const line of lines) disclose(line, masks.get(line.anchor), shield, eid, view, result)
  }
  return result.concat(ink)
}
