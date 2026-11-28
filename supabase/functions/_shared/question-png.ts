const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
export const maxImageBytes = 5 * 1024 * 1024;
const maxScanlineBytes = 32 * 1024 * 1024;
const colors = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }],
  [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }],
  [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
]);
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return crc;
});

export class InvalidImage extends Error {}

function crc32(input: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of input) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function dataChunk(input: Uint8Array) {
  const output = new Uint8Array(input.length + 12);
  const fields = new DataView(output.buffer);
  fields.setUint32(0, input.length);
  output.set([73, 68, 65, 84], 4);
  output.set(input, 8);
  fields.setUint32(8 + input.length, crc32(output.subarray(4, 8 + input.length)));
  return output;
}

export async function boundedBytes(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) throw new InvalidImage("Missing request body");
  const reader = body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new InvalidImage("Body exceeds size limit");
      parts.push(new Uint8Array(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

function parseChunks(input: Uint8Array<ArrayBuffer>) {
  if (input.length > maxImageBytes || input.length < 45 ||
    signature.some((byte, index) => input[index] !== byte)) throw new InvalidImage("Invalid PNG signature");
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const before: Uint8Array<ArrayBuffer>[] = [signature];
  const data: Uint8Array<ArrayBuffer>[] = [];
  let endChunk: Uint8Array<ArrayBuffer> | undefined;
  let width = 0;
  let height = 0;
  let depth = 0;
  let color = 0;
  let palette = 0;
  let transparency = false;
  let afterData = false;
  let chunks = 0;
  for (let offset = 8; offset < input.length;) {
    if (offset + 12 > input.length || ++chunks > 2048) throw new InvalidImage("Invalid PNG block count");
    const size = view.getUint32(offset);
    const end = offset + 12 + size;
    if (end > input.length) throw new InvalidImage("Invalid PNG block length");
    const name = String.fromCharCode(...input.subarray(offset + 4, offset + 8));
    if (!/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(name) ||
      crc32(input.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4)) {
      throw new InvalidImage("Invalid PNG block");
    }
    const chunk = input.subarray(offset, end);
    if (offset === 8) {
      if (name !== "IHDR" || size !== 13) throw new InvalidImage("Missing PNG header");
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      depth = input[offset + 16];
      color = input[offset + 17];
      if (!width || !height || width > 4096 || height > 4096 ||
        !colors.get(color)?.depths.includes(depth) || input.subarray(offset + 18, offset + 21).some((value) => value !== 0)) {
        throw new InvalidImage("Unsupported PNG dimensions or encoding");
      }
      before.push(chunk);
    } else if (name === "IDAT") {
      if (afterData || color === 3 && !palette) throw new InvalidImage("Invalid PNG image data order");
      data.push(input.subarray(offset + 8, end - 4));
    } else {
      if (data.length) afterData = true;
      if (name === "IEND") {
        if (size !== 0 || end !== input.length || !data.length) throw new InvalidImage("Invalid PNG ending");
        endChunk = chunk;
      } else if (name === "PLTE") {
        if (palette || transparency || afterData || color === 0 || color === 4 || size < 3 ||
          size % 3 !== 0 || size > (color === 3 ? 3 * (2 ** depth) : 768)) throw new InvalidImage("Invalid PNG palette");
        palette = size / 3;
        before.push(chunk);
      } else if (name === "tRNS") {
        if (transparency || afterData || !(color === 3 && size > 0 && size <= palette ||
          color === 0 && size === 2 || color === 2 && size === 6)) throw new InvalidImage("Invalid PNG transparency");
        transparency = true;
        before.push(chunk);
      } else if (/^[A-Z]/.test(name) || name === "acTL" || name === "fcTL" || name === "fdAT") {
        throw new InvalidImage("Unsupported PNG block");
      }
    }
    offset = end;
  }
  const rowLength = Math.ceil(width * depth * (colors.get(color)?.channels ?? 0) / 8) + 1;
  if (!endChunk || rowLength * height > maxScanlineBytes) throw new InvalidImage("PNG exceeds pixel budget");
  return { before, data, endChunk, rowLength, width, height };
}

export async function sanitizePng(input: Uint8Array<ArrayBuffer>) {
  const { before, data, endChunk, rowLength, width, height } = parseChunks(input);
  const expectedLength = rowLength * height;
  let read = 0;
  const scanlines = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (read + chunk.length > expectedLength) throw new InvalidImage("Invalid PNG decompressed size");
      for (let index = (rowLength - read % rowLength) % rowLength; index < chunk.length; index += rowLength) {
        if (chunk[index] > 4) throw new InvalidImage("Invalid PNG row filter");
      }
      read += chunk.length;
      controller.enqueue(chunk);
    },
    flush() {
      if (read !== expectedLength) throw new InvalidImage("Missing PNG scanlines");
    },
  });
  const stream = new Blob(data).stream().pipeThrough(new DecompressionStream("deflate"))
    .pipeThrough(scanlines).pipeThrough(new CompressionStream("deflate"));
  const compressed = await boundedBytes(stream, maxImageBytes).catch(() => {
    throw new InvalidImage("Invalid or oversized PNG image data");
  });
  const output = new Blob([...before, dataChunk(compressed), endChunk], { type: "image/png" });
  if (output.size > maxImageBytes) throw new InvalidImage("Normalized PNG exceeds size limit");
  return { bytes: new Uint8Array(await output.arrayBuffer()), width, height };
}
