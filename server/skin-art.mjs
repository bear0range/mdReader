const maxBytes = 1024 * 1024;
const invalid = () => {
  throw Object.assign(new Error('封面文件不完整或与声明的图片类型不符'), { status: 415 });
};
function staticOnly() {
  throw Object.assign(new Error('请使用静态封面，并通过 motion 设置皮肤动效'), { status: 415 });
}
function dimensions(width, height) {
  if (!width || !height) invalid();
  if (width > 4096 || height > 4096)
    throw Object.assign(new Error('封面宽和高最多各为 4096 像素'), { status: 413 });
}

function checkPng(bytes) {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) invalid();
  let hasPixels = false;
  for (let pos = 8; pos + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(pos);
    const tag = bytes.toString('latin1', pos + 4, pos + 8);
    const end = pos + 12 + size;
    if (end > bytes.length) invalid();
    if (pos === 8) {
      if (size !== 13 || tag !== 'IHDR') invalid();
      dimensions(bytes.readUInt32BE(pos + 8), bytes.readUInt32BE(pos + 12));
    }
    if (tag === 'acTL') staticOnly();
    if (tag === 'IDAT' && size) hasPixels = true;
    if (tag === 'IEND' && !size && hasPixels && end === bytes.length) return;
    pos = end;
  }
  invalid();
}

function checkJpeg(bytes) {
  if (
    bytes.length < 6 ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    invalid();
  let hasFrame = false;
  for (let pos = 2; pos + 3 < bytes.length; ) {
    if (bytes[pos++] !== 0xff) invalid();
    while (bytes[pos] === 0xff) pos++;
    const tag = bytes[pos++];
    if (pos + 2 > bytes.length) invalid();
    const length = bytes.readUInt16BE(pos);
    if (length < 2 || pos + length > bytes.length) invalid();
    if (tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag)) {
      if (length < 8) invalid();
      dimensions(bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3));
      hasFrame = true;
    }
    if (tag === 0xda && hasFrame) return;
    pos += length;
  }
  invalid();
}

function checkWebp(bytes) {
  if (
    bytes.length < 20 ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 12) !== 'WEBP'
  )
    invalid();
  let hasPixels = false;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const tag = bytes.toString('latin1', pos, pos + 4);
    const size = bytes.readUInt32LE(pos + 4);
    const start = pos + 8;
    pos = start + size + (size % 2);
    if (pos > bytes.length) invalid();
    if (tag === 'ANMF' || tag === 'ANIM') staticOnly();
    if (tag === 'VP8X') {
      if (size !== 10) invalid();
      if (bytes[start] & 2) staticOnly();
      dimensions(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1);
    }
    if (tag === 'VP8 ') {
      if (size < 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a) invalid();
      dimensions(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff);
      hasPixels = true;
    }
    if (tag === 'VP8L') {
      if (size < 5 || bytes[start] !== 0x2f) invalid();
      const packed = bytes.readUInt32LE(start + 1);
      dimensions((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1);
      hasPixels = true;
    }
  }
  if (pos !== bytes.length || !hasPixels) invalid();
}

export function validateSkinArt(art) {
  if (typeof art !== 'string') invalid();
  const prefix = /^data:image\/(png|jpeg|webp);base64,/.exec(art);
  if (!prefix) invalid();
  const payload = art.slice(prefix[0].length);
  if (payload.length > 4 * Math.ceil(maxBytes / 3))
    throw Object.assign(new Error('皮肤封面超过 1 MiB'), { status: 413 });
  const bytes = Buffer.from(payload, 'base64');
  if (bytes.length > maxBytes)
    throw Object.assign(new Error('皮肤封面超过 1 MiB'), { status: 413 });
  if (!bytes.length || bytes.toString('base64') !== payload) invalid();
  const check = { png: checkPng, jpeg: checkJpeg, webp: checkWebp };
  check[prefix[1]](bytes);
}
