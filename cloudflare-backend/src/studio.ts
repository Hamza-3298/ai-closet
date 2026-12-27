// Pure-TypeScript PNG & JPEG studio processor for Cloudflare Workers (no native canvas/sharp required).
// Decodes PNG/JPEG, segments garment foreground from background when opaque,
// computes foreground bounding box & principal axis angle, straightens,
// and composites onto a pure #FFFFFF studio canvas.

import jpeg from "jpeg-js";

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

async function zlibInflate(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(compressed as unknown as BufferSource);
  writer.close();
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  writer.write(raw as unknown as BufferSource);
  writer.close();
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

export function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function downsampleRgba(
  width: number,
  height: number,
  rgba: Uint8Array,
  maxDim = 768
): DecodedPng {
  const longest = Math.max(width, height);
  if (longest <= maxDim) return { width, height, rgba };
  const scale = maxDim / longest;
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / outH));
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / outW));
      const sp = (sy * width + sx) * 4;
      const dp = (y * outW + x) * 4;
      out[dp] = rgba[sp];
      out[dp + 1] = rgba[sp + 1];
      out[dp + 2] = rgba[sp + 2];
      out[dp + 3] = rgba[sp + 3];
    }
  }
  return { width: outW, height: outH, rgba: out };
}

export async function decodeImageToRgba(bytes: Uint8Array): Promise<DecodedPng> {
  if (isPngBytes(bytes)) {
    const decoded = await decodePng(bytes);
    return downsampleRgba(decoded.width, decoded.height, decoded.rgba, 768);
  }
  if (isJpegBytes(bytes)) {
    const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      throw new Error("Failed to decode JPEG image.");
    }
    const rgba =
      decoded.data instanceof Uint8Array ? decoded.data : new Uint8Array(decoded.data);
    return downsampleRgba(decoded.width, decoded.height, rgba, 768);
  }
  throw new Error("Unsupported image format. Upload a PNG or JPEG photo.");
}

export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  if (!isPngBytes(bytes)) {
    throw new Error("Input is not a valid PNG.");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= bytes.length) {
    const length = readU32BE(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === "IHDR") {
      width = readU32BE(bytes, dataStart);
      height = readU32BE(bytes, dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
    } else if (type === "IDAT") {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8) {
    throw new Error(`Unsupported PNG format (${width}x${height}, bitDepth=${bitDepth}).`);
  }

  let channels = 4;
  if (colorType === 6) channels = 4; // RGBA
  else if (colorType === 2) channels = 3; // RGB
  else if (colorType === 4) channels = 2; // Gray + Alpha
  else if (colorType === 0) channels = 1; // Gray
  else {
    throw new Error(`Unsupported PNG colorType=${colorType}.`);
  }

  let totalIdat = 0;
  for (const c of idatChunks) totalIdat += c.length;
  const compressed = new Uint8Array(totalIdat);
  let pos = 0;
  for (const c of idatChunks) {
    compressed.set(c, pos);
    pos += c.length;
  }

  const raw = await zlibInflate(compressed);
  const stride = width * channels;
  const expectedLen = (stride + 1) * height;
  if (raw.length < expectedLen) {
    throw new Error("PNG image data is truncated.");
  }

  const recon = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const left = x >= channels ? recon[rowOut + x - channels] : 0;
      const up = y > 0 ? recon[prevOut + x] : 0;
      const upLeft = y > 0 && x >= channels ? recon[prevOut + x - channels] : 0;

      let outVal = val;
      if (filter === 1) outVal = (val + left) & 0xff;
      else if (filter === 2) outVal = (val + up) & 0xff;
      else if (filter === 3) outVal = (val + ((left + up) >>> 1)) & 0xff;
      else if (filter === 4) outVal = (val + paethPredictor(left, up, upLeft)) & 0xff;

      recon[rowOut + x] = outVal;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const s = i * channels;
    if (channels === 4) {
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s + 1];
      rgba[p + 2] = recon[s + 2];
      rgba[p + 3] = recon[s + 3];
    } else if (channels === 3) {
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s + 1];
      rgba[p + 2] = recon[s + 2];
      rgba[p + 3] = 255;
    } else if (channels === 2) {
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s];
      rgba[p + 2] = recon[s];
      rgba[p + 3] = recon[s + 1];
    } else {
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s];
      rgba[p + 2] = recon[s];
      rgba[p + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

export async function encodePng(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const compressed = await zlibDeflate(raw);
  const ihdrChunk = makeChunk("IHDR", ihdr);
  const idatChunk = makeChunk("IDAT", compressed);
  const iendChunk = makeChunk("IEND", new Uint8Array(0));

  const out = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  out.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  out.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  out.set(idatChunk, pos);
  pos += idatChunk.length;
  out.set(iendChunk, pos);
  return out;
}

export interface StudioProcessResult {
  pngBytes: Uint8Array;
  straightenAngleDeg: number;
  width: number;
  height: number;
}

export function segmentForegroundFromOpaqueRgba(
  width: number,
  height: number,
  rgba: Uint8Array
): Uint8Array {
  const totalPixels = width * height;
  if (totalPixels === 0) return rgba;

  let transparentCount = 0;
  for (let i = 0; i < totalPixels; i++) {
    if (rgba[i * 4 + 3] < 240) transparentCount++;
  }
  // Already has meaningful transparency mask (e.g. from neural cutout)
  if (transparentCount > totalPixels * 0.05) {
    return rgba;
  }

  // Sample border ring (up to 4px deep) to build background color clusters
  const borderSamples: Array<[number, number, number]> = [];
  const ring = Math.max(1, Math.min(4, Math.floor(Math.min(width, height) / 10)));
  const step = Math.max(1, Math.floor(Math.max(width, height) / 128));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (x < ring || x >= width - ring || y < ring || y >= height - ring) {
        const p = (y * width + x) * 4;
        borderSamples.push([rgba[p], rgba[p + 1], rgba[p + 2]]);
      }
    }
  }

  const clusters: Array<[number, number, number]> = [];
  for (const s of borderSamples) {
    let matched = false;
    for (const c of clusters) {
      const dr = s[0] - c[0];
      const dg = s[1] - c[1];
      const db = s[2] - c[2];
      if (dr * dr + dg * dg + db * db <= 32 * 32) {
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push(s);
      if (clusters.length >= 8) break;
    }
  }

  const distSqToCluster = (p: number): number => {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    let best = 1e9;
    for (const c of clusters) {
      const dr = r - c[0];
      const dg = g - c[1];
      const db = b - c[2];
      const d2 = dr * dr + dg * dg + db * db;
      if (d2 < best) best = d2;
    }
    return best;
  };

  // BFS flood-fill from image borders
  const isBg = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;
  const maxBgDistSq = 46 * 46;
  const maxStepDistSq = 30 * 30;

  const trySeed = (idx: number) => {
    if (isBg[idx]) return;
    if (distSqToCluster(idx * 4) <= maxBgDistSq) {
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width;
    const cy = (cur - cx) / width;
    const cp = cur * 4;
    const cr = rgba[cp];
    const cg = rgba[cp + 1];
    const cb = rgba[cp + 2];

    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx + 1 < width ? cur + 1 : -1,
      cy > 0 ? cur - width : -1,
      cy + 1 < height ? cur + width : -1,
    ];
    for (const n of neighbors) {
      if (n < 0 || isBg[n]) continue;
      const np = n * 4;
      const dr = rgba[np] - cr;
      const dg = rgba[np + 1] - cg;
      const db = rgba[np + 2] - cb;
      if (dr * dr + dg * dg + db * db <= maxStepDistSq && distSqToCluster(np) <= maxBgDistSq) {
        isBg[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  const out = new Uint8Array(rgba);
  for (let i = 0; i < totalPixels; i++) {
    if (isBg[i]) {
      out[i * 4 + 3] = 0;
    }
  }

  // Soft 1px edge feathering where foreground touches background
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (isBg[idx]) continue;
      const bgNeighbors =
        isBg[idx - 1] + isBg[idx + 1] + isBg[idx - width] + isBg[idx + width];
      if (bgNeighbors > 0) {
        const d2 = distSqToCluster(idx * 4);
        if (d2 < 65 * 65) {
          out[idx * 4 + 3] = Math.round(255 * Math.min(1, Math.sqrt(d2) / 65));
        }
      }
    }
  }

  return out;
}

export async function processRgbaToWhiteStudio(
  width: number,
  height: number,
  rgba: Uint8Array,
  options: { autoStraighten?: boolean; whiteBg?: boolean; size?: number } = {}
): Promise<StudioProcessResult> {
  const targetSize = Math.min(Math.max(options.size ?? 768, 256), 1024);
  const autoStraighten = options.autoStraighten !== false;
  const whiteBg = options.whiteBg !== false;

  // 1. Find foreground bounding box & weighted centroid
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        sumW += a;
        sumX += x * a;
        sumY += y * a;
      }
    }
  }

  // If image has no foreground, return white canvas
  if (maxX < minX || maxY < minY || sumW === 0) {
    const empty = new Uint8Array(targetSize * targetSize * 4);
    empty.fill(255);
    return {
      pngBytes: await encodePng(targetSize, targetSize, empty),
      straightenAngleDeg: 0,
      width: targetSize,
      height: targetSize,
    };
  }

  const cx = sumX / sumW;
  const cy = sumY / sumW;

  // 2. Estimate tilt angle via second-moment covariance (principal axis relative to vertical)
  let angleDeg = 0;
  if (autoStraighten) {
    let mu20 = 0;
    let mu02 = 0;
    let mu11 = 0;
    const step = Math.max(1, Math.floor(Math.max(width, height) / 256));
    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        const a = rgba[(y * width + x) * 4 + 3];
        if (a > 24) {
          const dx = x - cx;
          const dy = y - cy;
          mu20 += dx * dx * a;
          mu02 += dy * dy * a;
          mu11 += dx * dy * a;
        }
      }
    }
    // Orientation of major axis relative to vertical (y-axis)
    const thetaRad = 0.5 * Math.atan2(2 * mu11, mu02 - mu20);
    const rawDeg = (thetaRad * 180) / Math.PI;
    // Only apply gentle straightening for realistic garment tilts (between 1.5 and 28 degrees)
    if (Math.abs(rawDeg) >= 1.5 && Math.abs(rawDeg) <= 28) {
      angleDeg = Math.round(rawDeg * 10) / 10;
    }
  }

  // 3. Scale & rotate foreground into a pure #FFFFFF square studio canvas with 10% margin
  const fgW = maxX - minX + 1;
  const fgH = maxY - minY + 1;
  const paddingRatio = 0.1;
  const available = targetSize * (1 - paddingRatio * 2);
  const scale = Math.min(available / fgW, available / fgH);

  const outRgba = new Uint8Array(targetSize * targetSize * 4);
  if (whiteBg) {
    outRgba.fill(255);
  }

  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const half = targetSize / 2;

  for (let dy = 0; dy < targetSize; dy++) {
    const ty = (dy - half) / scale;
    for (let dx = 0; dx < targetSize; dx++) {
      const tx = (dx - half) / scale;
      const sx = cx + tx * cosA + ty * sinA;
      const sy = cy - tx * sinA + ty * cosA;

      const ix = Math.round(sx);
      const iy = Math.round(sy);
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) continue;

      const sp = (iy * width + ix) * 4;
      const alpha = rgba[sp + 3] / 255;
      if (alpha <= 0.02) continue;

      const dp = (dy * targetSize + dx) * 4;
      if (whiteBg) {
        outRgba[dp] = Math.round(rgba[sp] * alpha + 255 * (1 - alpha));
        outRgba[dp + 1] = Math.round(rgba[sp + 1] * alpha + 255 * (1 - alpha));
        outRgba[dp + 2] = Math.round(rgba[sp + 2] * alpha + 255 * (1 - alpha));
        outRgba[dp + 3] = 255;
      } else {
        outRgba[dp] = rgba[sp];
        outRgba[dp + 1] = rgba[sp + 1];
        outRgba[dp + 2] = rgba[sp + 2];
        outRgba[dp + 3] = rgba[sp + 3];
      }
    }
  }

  const outPng = await encodePng(targetSize, targetSize, outRgba);
  return {
    pngBytes: outPng,
    straightenAngleDeg: angleDeg,
    width: targetSize,
    height: targetSize,
  };
}

export async function processPngToWhiteStudio(
  pngBytes: Uint8Array,
  options: { autoStraighten?: boolean; whiteBg?: boolean; size?: number } = {}
): Promise<StudioProcessResult> {
  const { width, height, rgba } = await decodePng(pngBytes);
  return processRgbaToWhiteStudio(width, height, rgba, options);
}

export async function refineBytesToWhiteStudio(
  imageBytes: Uint8Array,
  options: { autoStraighten?: boolean; whiteBg?: boolean; size?: number } = {}
): Promise<StudioProcessResult> {
  const decoded = await decodeImageToRgba(imageBytes);
  const segmented = segmentForegroundFromOpaqueRgba(
    decoded.width,
    decoded.height,
    decoded.rgba
  );

  let fgPixels = 0;
  const totalPixels = decoded.width * decoded.height;
  for (let i = 0; i < totalPixels; i++) {
    if (segmented[i * 4 + 3] > 24) fgPixels++;
  }
  if (fgPixels === 0) {
    throw new Error("Could not detect a garment foreground in the image.");
  }

  return processRgbaToWhiteStudio(decoded.width, decoded.height, segmented, options);
}
