import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const source = new URL('../assets/brand/', import.meta.url);
const output = new URL('../public/', import.meta.url);
await mkdir(output, { recursive: true });
const icon = await readFile(new URL('icon.svg', source));

await copyFile(new URL('icon.svg', source), new URL('favicon.svg', output));
await Promise.all([
  ...[
    ['favicon-32.png', 32],
    ['apple-touch-icon.png', 180],
    ['icon-192.png', 192],
    ['icon-512.png', 512],
  ].map(async ([name, size]) => {
    const image = sharp(icon).resize(size, size);
    if (name === 'apple-touch-icon.png') image.flatten({ background: '#293d35' });
    const png = await image.png().toBuffer();
    await writeFile(new URL(name, output), png);
  }),
  sharp(icon).resize(512, 512).flatten({ background: '#293d35' }).png().toBuffer()
    .then(png => writeFile(new URL('icon-maskable-512.png', output), png)),
  readFile(new URL('social-card.svg', source))
    .then(svg => sharp(svg).png().toBuffer())
    .then(png => writeFile(new URL('social-card.png', output), png)),
]);

const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map(size => sharp(icon).resize(size, size).png().toBuffer()));
const directory = Buffer.alloc(6 + images.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(images.length, 4);
let offset = directory.length;
images.forEach((image, i) => {
  const entry = 6 + i * 16;
  directory[entry] = sizes[i];
  directory[entry + 1] = sizes[i];
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(image.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
await writeFile(new URL('favicon.ico', output), Buffer.concat([directory, ...images]));
console.log('Generated favicon, touch/manifest icons, and 1200 x 630 social card in public/.');
