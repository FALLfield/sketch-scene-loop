import { simple } from './math.js'
export const views = ['top', 'side', 'persp']
export const kinds = ['cliff', 'path', 'arch', 'pillar']
export const dict = () => Object.create(null)
export const empty = () => ({ entities: dict(), ink: dict(), decisions: dict(), conflict: null })
export const entity = (id, kind, plan, height, extra = {}) => ({
  id,
  kind,
  plan,
  height,
  base: 0,
  width: 1,
  thickness: 0.8,
  angle: 0,
  profile: [],
  parent: '',
  station: 0,
  offset: [0, 0],
  ends: [],
  ...extra,
})
export const stroke = (
  id,
  view,
  entity_id,
  feature_kind,
  anchor_id,
  points,
  status = 'human',
  level = 1,
  weight = 2.4,
  interval = []
) => ({
  id,
  view,
  entity_id,
  feature_kind,
  anchor_id,
  points,
  status,
  level,
  weight,
  interval,
  breaks: [],
})
export function curves(s) {
  let start = 0
  return [...s.breaks, s.points.length].map((end) => {
    const p = s.points.slice(start, end)
    start = end
    return p
  })
}
export function check(ok) {
  if (!ok) throw Error('Invalid sketch or operation')
}
const array = Array.isArray
const object = (x) => x !== null && typeof x === 'object' && !array(x)
const id = (x) => typeof x === 'string' && x.trim().length > 0
const number = (x) => Number.isFinite(x) && Math.abs(x) <= 1e6
export const pair = (x) => array(x) && x.length === 2 && x.every(number)
export function validate(scene) {
  const { entities, ink, decisions, conflict: c } = scene
  for (const [key, e] of Object.entries(entities)) {
    check(key === e.id && id(key) && kinds.includes(e.kind))
    check([e.width, e.height, e.base, e.thickness, e.angle, e.station].every(number))
    check(e.width > 0 && e.thickness > 0 && e.station >= 0 && e.station <= 1)
    check(
      array(e.plan) &&
        e.plan.every(pair) &&
        pair(e.offset) &&
        array(e.profile) &&
        array(e.ends) &&
        typeof e.parent === 'string'
    )
    if (e.kind === 'cliff') check(e.height > e.base && simple(e.plan))
    else if (e.kind === 'path') {
      check(e.plan.length >= 2 && e.profile.length === e.plan.length && e.profile.every(number))
      check(e.plan.every((p, i) => !i || String(p) !== String(e.plan[i - 1])))
      check(
        [0, 2].includes(e.ends.length) &&
          e.ends.every((ref) => typeof ref === 'string' && (!ref || entities[ref]?.kind === 'cliff'))
      )
    } else check(e.plan.length === 1 && e.height > 0)
    if (e.kind === 'arch') check(e.height > e.width / 2 + Math.min(0.86 * e.thickness, 0.19 * e.height))
    if (e.kind !== 'path') check(!e.profile.length && !e.ends.length)
    if (e.parent)
      check(['pillar', 'arch'].includes(e.kind) && ['path', 'cliff'].includes(entities[e.parent]?.kind))
  }
  for (const group of [ink, decisions])
    for (const [key, s] of Object.entries(group)) {
      check(key === s.id && [key, s.anchor_id, s.feature_kind].every(id) && !(ink[key] && decisions[key]))
      check(
        views.includes(s.view) && typeof s.entity_id === 'string' && (!s.entity_id || entities[s.entity_id])
      )
      check(
        group === ink ? s.status === 'human' : s.entity_id && ['accepted', 'rejected'].includes(s.status)
      )
      check([1, 2, 3].includes(s.level) && number(s.weight) && s.weight > 0)
      const t = s.interval
      check(array(t) && (!t.length || (pair(t) && t[0] >= 0 && t[0] <= t[1] && t[1] <= 1)))
      check(array(s.points) && s.points.length && s.points.every(pair) && array(s.breaks))
      check(
        s.breaks.every((b, i) => Number.isInteger(b) && b > (s.breaks[i - 1] || 0) && b < s.points.length)
      )
    }
  if (c !== null) {
    check(
      object(c) &&
        id(c.entity_id) &&
        id(c.stroke_id) &&
        entities[c.entity_id] &&
        ink[c.stroke_id]?.entity_id === c.entity_id
    )
    check(
      number(c.ratio) &&
        c.ratio > 0 &&
        (!('target_span' in c) || (number(c.target_span) && c.target_span > 0))
    )
  }
  return scene
}
function path(s) {
  const { points, breaks, ...meta } = s
  return {
    type: 'Path',
    curves: curves(s).map((p) => ({ type: 'Curve', points: p.map(([x, y]) => ({ x, y })) })),
    ...meta,
  }
}
export function sketch(scene, view) {
  const ink = Object.values(scene.ink)
  return {
    type: 'Sketch',
    version: 1,
    width: 1000,
    height: 800,
    paths: ink.filter((s) => s.view === view).map(path),
    entities: Object.values(scene.entities),
    conflict: scene.conflict,
    studio: {
      view,
      other_paths: ink.filter((s) => s.view !== view).map(path),
      decisions: Object.values(scene.decisions).map(path),
    },
  }
}
// JSON.parse checks syntax but silently overwrites earlier keys. Scan the same
// valid token stream with a set per object and decode escaped names before comparing.
function strictJson(text) {
  const doc = JSON.parse(text),
    stack = []
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token === '{') stack.push(new Set())
    else if (token === '}') stack.pop()
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)),
        keys = stack[stack.length - 1]
      check(!keys.has(key))
      keys.add(key)
    } else if (token[0] !== '"' && /[.eE]/.test(token)) check(number(Number(token)))
  }
  return doc
}
function collection(obj, key, alias) {
  check(object(obj) && !(alias && key in obj && alias in obj))
  const result = key in obj ? obj[key] : alias && alias in obj ? obj[alias] : []
  check(array(result))
  return result
}
export function restore(text) {
  const raw = strictJson(text)
  check(object(raw))
  const doc = 'Sketch' in raw ? raw.Sketch : raw
  check(
    object(doc) &&
      (!('type' in doc) || doc.type === 'Sketch') &&
      ['type', 'paths', 'Path', 'entities'].some((k) => k in doc)
  )
  check(!('version' in doc) || doc.version === 1)
  for (const k of ['width', 'height']) if (k in doc) check(number(doc[k]) && doc[k] > 0)
  const scene = empty(),
    studio = 'studio' in doc ? doc.studio : {}
  check(object(studio) && (!('view' in studio) || views.includes(studio.view)))
  scene.conflict = doc.conflict ?? null
  for (const item of collection(doc, 'entities')) {
    const e = entity()
    check(object(item) && Object.keys(item).every((k) => Object.prototype.hasOwnProperty.call(e, k)))
    check(id(item.id) && !scene.entities[item.id])
    scene.entities[item.id] = Object.assign(e, item)
  }
  const paths = collection(doc, 'paths', 'Path').concat(collection(studio, 'other_paths'))
  paths.concat(collection(studio, 'decisions')).forEach((p, i) => {
    check(object(p) && (!('type' in p) || p.type === 'Path'))
    const s = stroke('ink-' + i, 'top', '', 'ink', 'import-' + i, [])
    for (const k of Object.keys(s)) if (k !== 'points' && k !== 'breaks' && k in p) s[k] = p[k]
    const list = 'curves' in p || 'Curve' in p ? collection(p, 'curves', 'Curve') : [p]
    for (const c of list) {
      check(object(c) && (p === c || !('type' in c) || c.type === 'Curve'))
      const pts = collection(c, 'points', 'Point')
      check(pts.length)
      if (s.points.length) s.breaks.push(s.points.length)
      for (const point of pts) s.points.push(object(point) ? [point.x, point.y] : point)
    }
    check(
      id(s.id) && !scene.ink[s.id] && !scene.decisions[s.id] && (i < paths.length || s.status !== 'human')
    )
    const group = s.status === 'human' ? scene.ink : scene.decisions
    group[s.id] = s
  })
  return validate(scene)
}
