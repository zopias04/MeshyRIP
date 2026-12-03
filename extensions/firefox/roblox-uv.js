import { alignGlb, readGlb, writeGlb } from "./glb.js";
import { disposeModel, loadModel } from "./preview.js";

const extension = "KHR_texture_transform";

function textureBindings(properties) {
  const bindings = [];
  for (const [name, value] of Object.entries(properties)) {
    if (!value || typeof value !== "object" || Array.isArray(value) || name === "extras") continue;
    if (name.endsWith("Texture") && Number.isInteger(value.index)) bindings.push(value);
    else bindings.push(...textureBindings(value));
  }
  return bindings;
}

function uvMapping(binding) {
  const transform = binding.extensions?.[extension];
  return [
    transform?.texCoord ?? binding.texCoord ?? 0,
    ...(transform?.offset ?? [0, 0]),
    ...(transform?.scale ?? [1, 1]),
    transform?.rotation ?? 0,
  ];
}

function planMaterial(material) {
  if (!material) return null;
  const bindings = textureBindings(material);
  if (!bindings.some((binding) => binding.extensions?.[extension])) return null;
  const mapping = uvMapping(bindings[0]);
  if (mapping.some((value) => !Number.isFinite(value))) {
    throw new Error("Roblox UV fix found an invalid texture transform.");
  }
  const key = JSON.stringify(mapping);
  if (bindings.some((binding) => JSON.stringify(uvMapping(binding)) !== key)) {
    throw new Error("Roblox UV fix requires one shared UV transform per material. Turn it off to export this model as-is.");
  }
  return { bindings, mapping, key };
}

function bakeCoordinates(accessor, [, offsetU, offsetV, scaleU, scaleV, rotation]) {
  if (!accessor || accessor.itemSize !== 2) throw new Error("Roblox UV fix could not read the model's UV coordinates.");
  const coordinates = new Uint8Array(accessor.count * 8);
  const view = new DataView(coordinates.buffer);
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  for (let vertex = 0; vertex < accessor.count; vertex += 1) {
    const u = accessor.getX(vertex) * scaleU;
    const v = accessor.getY(vertex) * scaleV;
    view.setFloat32(vertex * 8, offsetU + u * cosine - v * sine, true);
    view.setFloat32(vertex * 8 + 4, offsetV + u * sine + v * cosine, true);
  }
  return coordinates;
}

export async function bakeRobloxUvs(glb) {
  const { json, bin, extraChunks } = readGlb(glb);
  if (!json.extensionsUsed?.includes(extension) && !json.extensionsRequired?.includes(extension)) return glb;

  const materials = new Map();
  const primitives = [];
  for (const mesh of json.meshes || []) {
    for (const primitive of mesh.primitives) {
      if (!materials.has(primitive.material)) {
        materials.set(primitive.material, planMaterial(json.materials?.[primitive.material]));
      }
      const plan = materials.get(primitive.material);
      if (plan) primitives.push({ primitive, plan });
    }
  }
  if (!primitives.length) return glb;
  if (json.animations?.some(({ channels }) => channels.some(({ target }) => (
    target.extensions?.KHR_animation_pointer?.pointer?.includes(`/extensions/${extension}/`)
  )))) throw new Error("Roblox UV fix requires static texture transforms.");
  if (!json.buffers?.[0] || json.buffers[0].uri) {
    throw new Error("Roblox UV fix requires a GLB with an embedded mesh buffer.");
  }

  const { parser, scene } = await loadModel(glb);
  const appended = [];
  const bakedAccessors = new Map();
  let length = bin.length;
  try {
    for (const { primitive, plan } of primitives) {
      const source = primitive.attributes[`TEXCOORD_${plan.mapping[0]}`];
      if (!Number.isInteger(source)) throw new Error("Roblox UV fix could not find the referenced UV set.");
      const key = `${source}:${plan.key}`;
      if (!bakedAccessors.has(key)) {
        const accessor = await parser.getDependency("accessor", source);
        const bytes = bakeCoordinates(accessor, plan.mapping);
        const offset = alignGlb(length);
        const bufferView = json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: 34962 }) - 1;
        const index = json.accessors.push({ bufferView, componentType: 5126, count: accessor.count, type: "VEC2" }) - 1;
        appended.push({ bytes, offset });
        bakedAccessors.set(key, index);
        length = offset + bytes.length;
      }
      for (const name of Object.keys(primitive.attributes)) {
        if (/^TEXCOORD_\d+$/.test(name)) delete primitive.attributes[name];
      }
      primitive.attributes.TEXCOORD_0 = bakedAccessors.get(key);
    }
  } finally {
    disposeModel(scene);
  }

  for (const plan of materials.values()) {
    if (!plan) continue;
    for (const binding of plan.bindings) {
      delete binding.texCoord;
      if (!binding.extensions) continue;
      delete binding.extensions[extension];
      if (!Object.keys(binding.extensions).length) delete binding.extensions;
    }
  }
  const stillUsed = json.materials.some((material) => (
    textureBindings(material).some((binding) => binding.extensions?.[extension])
  ));
  if (!stillUsed) {
    for (const key of ["extensionsUsed", "extensionsRequired"]) {
      if (!json[key]) continue;
      json[key] = json[key].filter((value) => value !== extension);
      if (!json[key].length) delete json[key];
    }
  }

  const output = new Uint8Array(length);
  output.set(bin);
  for (const { bytes, offset } of appended) output.set(bytes, offset);
  json.buffers[0].byteLength = output.length;
  return writeGlb(json, output, extraChunks);
}
