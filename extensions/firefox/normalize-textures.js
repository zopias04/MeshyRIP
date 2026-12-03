import { alignGlb, readGlb, writeGlb } from "./glb.js";

const webpExtension = "EXT_texture_webp";
const webpDataUrl = /^data:image\/webp[;,]/i;
const webpMagic = [82, 73, 70, 70];
const webpTag = [87, 69, 66, 80];

function isWebp(bytes) {
  return bytes?.length >= 12
    && webpMagic.every((value, index) => bytes[index] === value)
    && webpTag.every((value, index) => bytes[index + 8] === value);
}

async function toPng(bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/webp" }), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot initialize the image converter.");
    context.drawImage(image, 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
  } finally {
    image.close();
  }
}

function toDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function normalizeTextures(glb) {
  const { json, bin, extraChunks } = readGlb(glb);
  if (!json.images?.length) return glb;

  const textures = json.textures || [];
  const webpSources = new Set(textures.map((texture) => texture.extensions?.[webpExtension]?.source));
  const converted = new Set();
  const replacements = new Map();
  let binLength = bin.length;

  for (const [index, image] of json.images.entries()) {
    const definition = json.bufferViews?.[image.bufferView];
    const start = definition?.byteOffset || 0;
    const bytes = definition?.buffer === 0 ? bin.subarray(start, start + definition.byteLength) : undefined;
    const dataUrl = image.uri?.startsWith("data:");
    const declaredWebp = image.mimeType === "image/webp" || webpSources.has(index) || webpDataUrl.test(image.uri || "");
    if (!isWebp(bytes) && !declaredWebp) continue;

    if (bytes?.length) {
      let replacement = replacements.get(image.bufferView);
      if (!replacement) {
        const png = new Uint8Array(await (await toPng(bytes)).arrayBuffer());
        replacement = { start, length: bytes.length, bytes: png, offset: alignGlb(binLength) };
        replacements.set(image.bufferView, replacement);
        binLength = replacement.offset + png.length;
      }
    } else if (dataUrl) {
      const original = await (await fetch(image.uri)).arrayBuffer();
      image.uri = await toDataUrl(await toPng(original));
    } else {
      continue;
    }

    image.mimeType = "image/png";
    if (image.name) image.name = image.name.replace(/\.webp$/i, ".png");
    converted.add(index);
  }

  if (!converted.size) return glb;

  for (const texture of textures) {
    const webpSource = texture.extensions?.[webpExtension]?.source;
    if (!converted.has(webpSource)) continue;
    texture.source = webpSource;
    delete texture.extensions[webpExtension];
    if (!Object.keys(texture.extensions).length) delete texture.extensions;
  }
  if (!textures.some((texture) => texture.extensions?.[webpExtension])) {
    for (const key of ["extensionsUsed", "extensionsRequired"]) {
      if (json[key]) json[key] = json[key].filter((extension) => extension !== webpExtension);
      if (!json[key]?.length) delete json[key];
    }
  }

  let outputBin = bin;
  if (replacements.size) {
    const retainedViews = json.bufferViews.flatMap((view, index) => {
      const meshopt = view.extensions?.EXT_meshopt_compression;
      return [replacements.has(index) ? null : view, meshopt].filter((entry) => entry?.buffer === 0);
    });
    outputBin = new Uint8Array(binLength);
    outputBin.set(bin);
    for (const [index, replacement] of replacements) {
      const end = replacement.start + replacement.length;
      const overlapsRetainedView = retainedViews.some(({ byteOffset = 0, byteLength }) => (
        byteOffset < end && byteOffset + byteLength > replacement.start
      ));
      if (!overlapsRetainedView) outputBin.fill(0, replacement.start, end);
      outputBin.set(replacement.bytes, replacement.offset);
      Object.assign(json.bufferViews[index], { byteOffset: replacement.offset, byteLength: replacement.bytes.length });
    }
    json.buffers[0].byteLength = outputBin.length;
  }

  return writeGlb(json, outputBin, extraChunks);
}
