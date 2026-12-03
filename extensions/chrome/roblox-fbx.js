const triangleLimit = 20000;
const indexLimit = triangleLimit * 3;

function copyTriangles(source, start, end) {
  const geometry = new source.constructor();
  const sourceVertices = [];
  const localIndices = [];
  const indexByVertex = new Map();

  for (let i = start; i < end; i += 1) {
    const vertex = source.index ? source.index.getX(i) : i;
    if (!indexByVertex.has(vertex)) {
      indexByVertex.set(vertex, sourceVertices.length);
      sourceVertices.push(vertex);
    }
    localIndices.push(indexByVertex.get(vertex));
  }

  geometry.setIndex(localIndices);
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const { array, itemSize, normalized } = attribute;
    const copy = new array.constructor(sourceVertices.length * itemSize);
    const stride = attribute.isInterleavedBufferAttribute ? attribute.data.stride : itemSize;
    const attributeOffset = attribute.isInterleavedBufferAttribute ? attribute.offset : 0;
    for (let i = 0; i < sourceVertices.length; i += 1) {
      const offset = sourceVertices[i] * stride + attributeOffset;
      copy.set(array.subarray(offset, offset + itemSize), i * itemSize);
    }
    const packed = attribute.isInterleavedBufferAttribute
      ? new attribute.constructor(new attribute.data.constructor(copy, itemSize), itemSize, 0, normalized)
      : new attribute.constructor(copy, itemSize, normalized);
    geometry.setAttribute(name, packed);
  }

  for (const group of source.groups) {
    const first = Math.max(start, group.start);
    const last = Math.min(end, group.start + group.count);
    if (first < last) geometry.addGroup(first - start, last - first, group.materialIndex);
  }
  return geometry;
}

export function splitRobloxFbxMeshes(scene) {
  const oversized = [];
  const names = new Set();
  scene.traverse((object) => {
    names.add(object.name);
    if (!object.isMesh) return;
    const { geometry } = object;
    const count = geometry.index?.count ?? geometry.getAttribute("position")?.count ?? 0;
    if (count > indexLimit) oversized.push({ mesh: object, count });
  });

  let extraParts = 0;
  let skipped = 0;
  const replacedGeometry = new Set();
  for (const { mesh, count } of oversized) {
    const source = mesh.geometry;
    if (mesh.isSkinnedMesh || mesh.isInstancedMesh
        || Object.values(source.morphAttributes).some((targets) => targets.length)
        || source.drawRange.start !== 0 || source.drawRange.count < count
        || count % 3 !== 0) {
      skipped += 1;
      continue;
    }

    replacedGeometry.add(source);
    mesh.geometry = copyTriangles(source, 0, indexLimit);
    for (let start = indexLimit; start < count; start += indexLimit) {
      const geometry = copyTriangles(source, start, Math.min(start + indexLimit, count));
      const part = new mesh.constructor(geometry, mesh.material);
      const base = mesh.name || "Mesh";
      let suffix = start / indexLimit + 1;
      do {
        part.name = `${base}_part_${suffix}`;
        suffix += 1;
      } while (names.has(part.name));
      names.add(part.name);
      mesh.add(part);
      extraParts += 1;
    }
  }

  if (replacedGeometry.size) {
    scene.traverse((object) => replacedGeometry.delete(object.geometry));
    for (const geometry of replacedGeometry) geometry.dispose();
  }
  return { extraParts, skipped };
}
