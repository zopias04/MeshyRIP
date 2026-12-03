import { OBJExporter, zipSync } from "./vendor/preview-engine.js";

const imageExtensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/ktx2": "ktx2",
};
const text = new TextEncoder();

export async function collectTextures(parser) {
  const textures = new Map();
  await Promise.all((parser.json.images || []).map(async (image, index) => {
    let buffer;
    let mimeType = image.mimeType;
    if (image.bufferView !== undefined) {
      buffer = await parser.getDependency("bufferView", image.bufferView);
    } else if (image.uri?.startsWith("data:image/")) {
      const response = await fetch(image.uri);
      buffer = await response.arrayBuffer();
      mimeType ??= response.headers.get("content-type")?.split(";")[0];
    }
    if (!buffer?.byteLength) return;

    const extension = imageExtensions[mimeType] || "bin";
    const stem = (image.name || "texture").replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 60) || "texture";
    textures.set(index, { path: `textures/${index + 1}-${stem}.${extension}`, bytes: new Uint8Array(buffer) });
  }));
  return textures;
}

function texturePath(parser, textures, texture) {
  const index = parser.associations.get(texture)?.textures;
  const definition = parser.json.textures?.[index];
  const source = definition?.extensions?.KHR_texture_basisu?.source
    ?? definition?.extensions?.EXT_texture_webp?.source
    ?? definition?.extensions?.EXT_texture_avif?.source
    ?? definition?.source;
  return textures.get(source)?.path;
}

export function exportTexturedObj({ scene, parser }, textures, baseName) {
  const materials = new Set();
  scene.traverse((object) => {
    if (!object.isMesh || !object.material) return;
    for (const material of [object.material].flat()) materials.add(material);
  });
  const lines = [...materials].flatMap((material, index) => {
    material.name = `material_${index + 1}`;
    const color = material.color?.clone().convertLinearToSRGB().toArray() || [1, 1, 1];
    const baseColor = texturePath(parser, textures, material.map);
    const normal = texturePath(parser, textures, material.normalMap);
    const emissive = texturePath(parser, textures, material.emissiveMap);
    const materialLines = [
      `newmtl ${material.name}`,
      `Kd ${color.join(" ")}`,
      `d ${material.opacity ?? 1}`,
    ];
    if (baseColor) materialLines.push(`map_Kd ${baseColor}`);
    if (normal) materialLines.push(`norm ${normal}`);
    if (emissive) materialLines.push(`map_Ke ${emissive}`);
    return [...materialLines, ""];
  });
  scene.updateMatrixWorld(true);
  const obj = new OBJExporter().parse(scene);
  return {
    [`${baseName}.obj`]: text.encode(`mtllib ${baseName}.mtl\n${obj}`),
    [`${baseName}.mtl`]: text.encode(lines.join("\n")),
  };
}

export function zipModel(files, textures) {
  const entries = { ...files, "textures/": new Uint8Array(0) };
  for (const { path, bytes } of textures.values()) entries[path] = bytes;
  return zipSync(entries, { level: 0 });
}
