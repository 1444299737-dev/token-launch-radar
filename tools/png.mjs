import { constants, crc32, createDeflate, inflateSync } from 'node:zlib';

const low = 300_000;
const high = 350_000;

function pngChunks(png) {
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Expected Chrome PNG');
  const chunks = [];
  for (let index = 8; index < png.length;) {
    const size = png.readUInt32BE(index);
    const end = index + size + 12;
    const name = png.toString('ascii', index + 4, index + 8);
    if (end > png.length) throw new Error('Incomplete Chrome PNG');
    if (crc32(png.subarray(index + 4, end - 4)) !== png.readUInt32BE(end - 4)) {
      throw new Error('Invalid PNG checksum in ' + name);
    }
    chunks.push({ name, bytes: png.subarray(index, end), payload: png.subarray(index + 8, end - 4) });
    index = end;
  }
  if (chunks[0]?.name !== 'IHDR' || chunks.at(-1)?.name !== 'IEND') throw new Error('Incomplete PNG');
  return chunks;
}

function imageChunk(compressed) {
  const chunk = Buffer.alloc(compressed.length + 12);
  chunk.writeUInt32BE(compressed.length);
  chunk.write('IDAT', 4);
  compressed.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function compressScanlines(pixels, rawPrefix) {
  return new Promise((resolveBytes, reject) => {
    const stream = createDeflate({ level: rawPrefix ? 0 : 9 });
    const slices = [];
    stream.on('data', (chunk) => slices.push(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolveBytes(Buffer.concat(slices)));
    if (!rawPrefix) stream.end(pixels);
    else {
      stream.write(pixels.subarray(0, rawPrefix));
      stream.params(9, constants.Z_DEFAULT_STRATEGY, () => stream.end(pixels.subarray(rawPrefix)));
    }
  });
}

// Recompress the same scanlines, varying the uncompressed prefix to hit the byte
// budget without changing pixels or adding metadata.
export async function tunePng(png) {
  if (png.length >= low && png.length <= high) return png;
  const chunks = pngChunks(png);
  const imageIndex = chunks.findIndex(({ name }) => name === 'IDAT');
  const pixels = inflateSync(Buffer.concat(chunks.filter(({ name }) => name === 'IDAT').map(({ payload }) => payload)));
  const head = [png.subarray(0, 8), ...chunks.slice(0, imageIndex).map(({ bytes }) => bytes)];
  const tail = chunks.slice(imageIndex).filter(({ name }) => name !== 'IDAT').map(({ bytes }) => bytes);
  let first = 0;
  let last = pixels.length - 1;
  while (first <= last) {
    const prefix = Math.floor((first + last) / 2);
    const compressed = await compressScanlines(pixels, prefix);
    const packed = Buffer.concat([...head, imageChunk(compressed), ...tail]);
    if (packed.length >= low && packed.length <= high) return packed;
    if (packed.length < low) first = prefix + 1;
    else last = prefix - 1;
  }
  throw new Error('Could not fit the lossless PNG into the screenshot byte budget');
}

export function inspectPng(png) {
  const chunks = pngChunks(png);
  const header = chunks[0].payload;
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const channels = { 2: 3, 6: 4 }[header[9]];
  if (header[8] !== 8 || !channels || header[12] !== 0) throw new Error('Expected a standard Chrome RGB or RGBA PNG');
  const pixels = inflateSync(Buffer.concat(chunks.filter(({ name }) => name === 'IDAT').map(({ payload }) => payload)));
  const stride = width * channels + 1;
  if (pixels.length !== stride * height) throw new Error('Incomplete PNG image data');
  for (let index = 0; index < pixels.length; index += stride) {
    if (pixels[index] > 4) throw new Error('Invalid PNG scanline filter');
  }
  return { width, height };
}
