// Indexed primitives keep each solid watertight. All buffer views and both
// glTF chunks end on 4-byte boundaries, including the normalized RGBA data.
export function glb(geometry) {
  const nodes = [],
    meshes = [],
    accessors = [],
    bufferViews = [],
    chunks = []
  let size = 0
  function accessor(array, type, componentType, extra = {}) {
    const bufferView = bufferViews.length
    bufferViews.push({
      buffer: 0,
      byteOffset: size,
      byteLength: array.byteLength,
      target: type === 'SCALAR' ? 34963 : 34962,
    })
    chunks.push(array)
    size += array.byteLength
    const count = array.length / { SCALAR: 1, VEC3: 3, VEC4: 4 }[type]
    return accessors.push({ bufferView, componentType, count, type, ...extra }) - 1
  }
  for (const [eid, parts] of Object.entries(geometry))
    for (const part of parts) {
      const name = eid + '/' + part.key
      const points = Float32Array.from(part.vertices),
        colors = new Uint8Array((points.length / 3) * 4)
      const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity]
      points.forEach((v, i) => {
        min[i % 3] = Math.min(v, min[i % 3])
        max[i % 3] = Math.max(v, max[i % 3])
      })
      const rgb = parseInt(part.color.slice(1), 16)
      for (let i = 0; i < colors.length; i += 4)
        colors.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i)
      const attributes = {
        POSITION: accessor(points, 'VEC3', 5126, { min, max }),
        COLOR_0: accessor(colors, 'VEC4', 5121, { normalized: true }),
      }
      const indices = accessor(Uint32Array.from(part.faces), 'SCALAR', 5125)
      nodes.push({ name, mesh: meshes.length })
      meshes.push({ name, primitives: [{ attributes, indices }] })
    }
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: size }],
  }
  const json = new TextEncoder().encode(JSON.stringify(doc)),
    padding = new Uint8Array((4 - (json.length % 4)) % 4).fill(32)
  const length = json.length + padding.length
  return new Blob(
    [
      new Uint32Array([0x46546c67, 2, 28 + size + length, length, 0x4e4f534a]),
      json,
      padding,
      new Uint32Array([size, 0x004e4942]),
      ...chunks,
    ],
    { type: 'model/gltf-binary' }
  )
}
