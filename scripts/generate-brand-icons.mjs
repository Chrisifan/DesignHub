import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(join(root, 'public/formelier-logo-dark.svg'));
const output = join(root, 'build/icons');
await mkdir(output, { recursive: true });
const png = (size) => sharp(source, { density: 144 }).resize(size, size).png().toBuffer();
await writeFile(join(output, 'formelier.png'), await png(512));
await copyFile(join(output, 'formelier.png'), join(root, 'public/formelier-icon.png'));

// PNG-backed ICO entries preserve the vector mark at each Windows icon size.
const sizes = [16, 24, 32, 48, 64, 128, 256];
const entries = await Promise.all(sizes.map(png));
const header = Buffer.alloc(6 + entries.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(entries.length, 4);
let offset = header.length;
entries.forEach((entry, index) => {
  const position = 6 + index * 16;
  header[position] = sizes[index] === 256 ? 0 : sizes[index];
  header[position + 1] = header[position];
  header.writeUInt16LE(1, position + 4);
  header.writeUInt16LE(32, position + 6);
  header.writeUInt32LE(entry.length, position + 8);
  header.writeUInt32LE(offset, position + 12);
  offset += entry.length;
});
await writeFile(join(output, 'formelier.ico'), Buffer.concat([header, ...entries]));

if (process.platform === 'darwin') {
  const temporary = await mkdtemp(join(tmpdir(), 'formelier-icons-'));
  try {
    const iconset = join(temporary, 'formelier.iconset');
    await mkdir(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      await writeFile(join(iconset, `icon_${size}x${size}.png`), await png(size));
      await writeFile(join(iconset, `icon_${size}x${size}@2x.png`), await png(size * 2));
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', join(output, 'formelier.icns')]);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
