const magic = 0x46546c67;
const jsonType = 0x4e4f534a;
const binType = 0x004e4942;

export function readGlb(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint32(0, true) !== magic || view.getUint32(4, true) !== 2
    || view.getUint32(8, true) !== view.byteLength) {
    throw new Error("The decoder did not return a valid GLB.");
  }

  let json;
  let bin = new Uint8Array();
  const extraChunks = [];

  for (let offset = 12; offset < view.byteLength;) {
    if (offset + 8 > view.byteLength) throw new Error("GLB chunk header is incomplete.");
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    offset += 8;
    if (length % 4 !== 0 || offset + length > view.byteLength) throw new Error("GLB has an invalid chunk length.");
    const bytes = new Uint8Array(buffer, offset, length);

    if (type === jsonType) json = JSON.parse(new TextDecoder().decode(bytes));
    else if (type === binType) bin = bytes;
    else extraChunks.push({ type, bytes });
    offset += length;
  }

  if (!json) throw new Error("GLB is missing its JSON chunk.");
  return { json, bin, extraChunks };
}

export function alignGlb(length) {
  return Math.ceil(length / 4) * 4;
}

export function writeGlb(json, bin, extraChunks) {
  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const chunks = [
    { type: jsonType, bytes: encoded, padding: 32 },
    ...extraChunks,
  ];
  if (bin.length) chunks.splice(1, 0, { type: binType, bytes: bin });
  const length = chunks.reduce((total, chunk) => total + 8 + alignGlb(chunk.bytes.length), 12);
  const buffer = new ArrayBuffer(length);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, length, true);

  let offset = 12;
  for (const chunk of chunks) {
    const size = alignGlb(chunk.bytes.length);
    view.setUint32(offset, size, true);
    view.setUint32(offset + 4, chunk.type, true);
    offset += 8;
    bytes.set(chunk.bytes, offset);
    if (chunk.padding) bytes.fill(chunk.padding, offset + chunk.bytes.length, offset + size);
    offset += size;
  }
  return buffer;
}
