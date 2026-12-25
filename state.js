import { build, vertices } from './geometry.js'
import { project, xy } from './math.js'
import { anchor, drag, draw, propagate, reconcile, reshape } from './edit.js'
import { starter } from './scene.js'
import { check, dict, empty, restore, sketch, validate, views } from './schema.js'
import { render } from './writeback.js'

// Each command replaces arrays instead of editing them in place. History keeps
// document snapshots only. Derived geometry is shared with the current revision.
function fork(scene) {
  const result = empty()
  for (const key of ['entities', 'ink', 'decisions']) {
    for (const [id, value] of Object.entries(scene[key])) result[key][id] = { ...value }
  }
  if (scene.conflict) result.conflict = { ...scene.conflict }
  return result
}
function dependents(s, ids) {
  const set = new Set(ids)
  for (let n = -1; n !== set.size;) {
    n = set.size
    for (const e of Object.values(s.entities))
      if (set.has(e.parent) || e.ends.some((id) => set.has(id))) set.add(e.id)
  }
  return set
}
function remove(s, ids) {
  const writable = dependents(s, ids)
  for (const id of ids) {
    check(s.entities[id])
    delete s.entities[id]
    if (s.conflict?.entity_id === id) s.conflict = null
  }
  for (const marks of [s.ink, s.decisions])
    for (const mark of Object.values(marks)) {
      if (ids.has(mark.entity_id)) delete marks[mark.id]
    }
  for (const id of [...ids].sort()) propagate(s, id)
  return writable
}
function decide(s, request, view, proposals) {
  const { op, layer } = request,
    erase = op === 'erase'
  const ids = new Set((erase && request.stroke_ids) || [request.stroke_id])
  const inkLayer = layer ?? (s.ink[ids.values().next().value] ? 'ink' : 'blue')
  const touched = new Set()
  for (const id of ids) {
    if (erase) check(inkLayer === (s.ink[id] ? 'ink' : 'blue'))
    if (erase && s.ink[id]) {
      const mark = s.ink[id]
      check(mark.view === view)
      delete s.ink[id]
      if (s.conflict?.stroke_id === id) s.conflict = null
      if (mark.entity_id) touched.add(mark.entity_id)
    } else if (erase && s.decisions[id]) {
      check(s.decisions[id].view === view)
      s.decisions[id].status = 'rejected'
    } else {
      const mark = proposals.find((p) => p.id === id && p.status === 'proposed')
      check(mark)
      s.decisions[id] = { ...mark, status: op === 'accept' ? 'accepted' : 'rejected' }
    }
  }
  for (const mark of Object.values(s.ink)) if (mark.view === view) touched.delete(mark.entity_id)
  return remove(s, touched)
}
function sync(s, old, previous, writable, frozen) {
  const dirty = new Set(),
    meshes = dict()
  for (const id of new Set([...Object.keys(old.entities), ...Object.keys(s.entities)])) {
    const a = old.entities[id],
      b = s.entities[id]
    if (JSON.stringify(a) !== JSON.stringify(b)) dirty.add(id)
  }
  for (const e of Object.values(s.entities)) {
    const id = e.id
    if (!dirty.has(id)) {
      meshes[id] = previous[id]
      continue
    }
    meshes[id] = build(e)
    for (const part of meshes[id])
      for (const p of vertices(part)) {
        check(p.every(Number.isFinite) && project(p, 'persp')[2] >= 0.1)
      }
    if (writable && previous[id]) reshape(s, old.entities[id], e, previous[id], meshes[id], frozen)
  }
  const allowed = writable || dirty
  for (const id of dirty) check(allowed.has(id))
  const closure = dirty.size ? Object.keys(s.entities).filter((id) => !allowed.has(id)) : []
  return {
    meshes,
    dirty_ids: [...dirty].sort(),
    writable_ids: [...allowed].sort(),
    recheck_closure_ids: closure.sort(),
  }
}
function lines(doc, { view, mode }) {
  const key = view + ':' + mode
  if (!doc.cache.has(key)) doc.cache.set(key, render(doc.scene, doc.meshes, view, mode))
  return doc.cache.get(key)
}
// A decision can change neighbouring contours without a geometry write.
// Undo may change a sheet other than the one currently on screen.
function inkChanges(old, doc) {
  const sheets = new Set(),
    affected = new Set()
  for (const key of ['ink', 'decisions']) {
    const a = old.scene[key],
      b = doc.scene[key]
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[id]) === JSON.stringify(b[id])) continue
      for (const mark of [a[id], b[id]])
        if (mark) {
          sheets.add(mark.view)
          if (mark.entity_id) affected.add(mark.entity_id)
        }
    }
  }
  for (const view of sheets) {
    const context = { view, mode: 'progressive' }
    const before = new Map(lines(old, context).map((s) => [s.id, s]))
    for (const s of lines(doc, context)) {
      const prev = before.get(s.id)
      if (s.entity_id && (!prev || prev.points.length !== s.points.length)) affected.add(s.entity_id)
      before.delete(s.id)
    }
    for (const s of before.values()) if (s.entity_id) affected.add(s.entity_id)
  }
  return [...affected].filter((id) => !doc.writable_ids.includes(id)).sort()
}
function read(doc, context, includeMeshes) {
  const { view, level, mode } = context
  check(
    views.includes(view) && [1, 2, 3].includes(level) && ['off', 'raw_dump', 'progressive'].includes(mode)
  )
  const {
    scene: { entities, conflict },
    rev,
    dirty_ids,
    writable_ids,
    recheck_closure_ids,
    undo,
    redo,
  } = doc
  const handles = dict(),
    foot_y = dict()
  for (const e of Object.values(entities))
    if (view !== 'top' && e.kind !== 'path') {
      handles[e.id] = xy(anchor(e, view))
      foot_y[e.id] = anchor(e, view, true)[1]
    }
  const strokes = lines(doc, context).filter((s) => s.status !== 'proposed' || s.level <= level)
  return {
    view,
    mode,
    level,
    entities,
    conflict,
    rev,
    dirty_ids,
    writable_ids,
    recheck_closure_ids,
    undo,
    redo,
    handles,
    foot_y,
    strokes,
    meshes: includeMeshes ? doc.meshes : null,
  }
}
export class Store {
  constructor() {
    const scene = validate(starter())
    this.current = {
      scene,
      ...sync(scene, empty(), dict()),
      cache: new Map(),
      rev: 0,
      undo: false,
      redo: false,
    }
    this.past = []
    this.future = []
    this.serial = 1
  }
  sketch(view) {
    return sketch(this.current.scene, view)
  }
  read(context, meshes = true) {
    return read(this.current, context, meshes)
  }
  apply(request, context, preview = false) {
    const { view } = context,
      { op } = request,
      old = this.current,
      prev = old.scene
    const undo = op === 'undo',
      redo = op === 'redo'
    const frozen = new Set()
    let s, writable
    if (undo || redo) {
      const stack = undo ? this.past : this.future
      check(stack.length)
      s = stack[stack.length - 1]
    } else if (op === 'clear') s = empty()
    else if (op === 'example') s = starter()
    else if (op === 'import') s = restore(request.sketch_text)
    else {
      s = fork(prev)
      let id = request.entity_id
      if (op === 'delete') writable = remove(s, new Set([id]))
      else if (['erase', 'accept', 'reject'].includes(op)) {
        writable = decide(s, request, view, lines(old, { view, mode: 'progressive' }))
      } else {
        if (op === 'draw') {
          id = draw(s, request, view, this.serial)
          for (const key of Object.keys(s.ink)) if (!prev.ink[key]) frozen.add(key)
        } else if (op === 'drag') drag(s, request, view)
        else if (op === 'reconcile') {
          id = s.conflict.entity_id
          frozen.add(s.conflict.stroke_id)
          if (!reconcile(s)) s.conflict.unresolved = true
        } else throw Error('Unknown edit')
        writable = dependents(s, [id])
      }
    }
    validate(s)
    const diff = sync(s, prev, old.meshes, writable, frozen)
    // A reversed or clamped drag can have travelled far on paper yet end
    // on the original document. Keep the revision and both history stacks.
    if (op === 'drag' && !diff.dirty_ids.length && JSON.stringify(s) === JSON.stringify(prev)) {
      return read({ ...old, ...diff }, context, false)
    }
    const doc = {
      scene: validate(s),
      ...diff,
      rev: old.rev + 1,
      cache: new Map(),
      undo: !undo || this.past.length > 1,
      redo: undo || (redo && this.future.length > 1),
    }
    if (!diff.dirty_ids.length && !preview) doc.recheck_closure_ids = inkChanges(old, doc)
    const result = read(doc, context, !!diff.dirty_ids.length)
    // Never publish partially rendered imports or mutate the committed preview base.
    if (!preview) {
      if (undo) {
        this.future.push(prev)
        this.past.pop()
      } else {
        this.past.push(prev)
        if (redo) this.future.pop()
        else this.future.length = 0
      }
      this.current = doc
      for (const group of [s.entities, s.ink, s.decisions])
        for (const key of Object.keys(group)) {
          const suffix = Number(key.split('-').pop())
          if (Number.isSafeInteger(suffix) && suffix < Number.MAX_SAFE_INTEGER - 1)
            this.serial = Math.max(this.serial, suffix + 1)
        }
    }
    return result
  }
}
