// tools/make-placeholder-shots.mjs — writes 3 temporary valid PNGs (1440x900,
// solid dark navy) into screenshots/ so main.ts can run before the real
// screenshots exist. Dev only; the real screenshots replace them this phase.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1440, H = 900;
const table = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  table[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
}
const row = Buffer.alloc(1 + W * 3);
for (let x = 0; x < W; x++) { row[1 + x * 3] = 13; row[2 + x * 3] = 20; row[3 + x * 3] = 32; }
const raw = Buffer.concat(Array.from({ length: H }, () => row));
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
]);
for (const name of ['1-board.png', '2-detail.png', '3-filtered.png']) {
  writeFileSync(join(process.cwd(), 'screenshots', name), png);
  console.log('wrote screenshots/' + name + ' (' + png.length + ' bytes, placeholder)');
}
