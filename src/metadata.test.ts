import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const publicUrl = 'https://ventriloquists.ai/lightlab/';
const html = await readFile(new URL('index.html', root), 'utf8');

function meta(name: string): string {
  const tags = html.match(/<meta\b[^>]*>/g) ?? [];
  const tag = tags.find(tag => tag.includes(`name="${name}"`) || tag.includes(`property="${name}"`));
  if (!tag) throw new Error(`Missing metadata: ${name}`);
  return tag.match(/content="([^"]*)"/)?.[1] ?? '';
}

describe('branding and sharing metadata', () => {
  it('uses the deployed subpath for canonical and social links, with accessible descriptions', () => {
    expect(html).toContain(`<link rel="canonical" href="${publicUrl}"`);
    expect(meta('og:url')).toBe(publicUrl);
    expect(meta('og:image')).toBe(`${publicUrl}social-card.png`);
    expect(meta('twitter:image')).toBe(meta('og:image'));
    expect(meta('twitter:card')).toBe('summary_large_image');
    expect(meta('description').length).toBeGreaterThan(80);
    expect(meta('og:image:alt').length).toBeGreaterThan(40);
    expect(meta('twitter:image:alt')).toBe(meta('og:image:alt'));
    const structured = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    expect(structured['@type']).toBe('WebApplication');
    expect(structured.url).toBe(publicUrl);
    expect(structured.image).toBe(meta('og:image'));
  });

  it('keeps the manifest, app identity and icons portable under a nested path', async () => {
    const manifest = JSON.parse(await readFile(new URL('public/site.webmanifest', root), 'utf8'));
    expect(new URL(manifest.start_url, `${publicUrl}site.webmanifest`).href).toBe(publicUrl);
    expect(manifest.id).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('./')).toBe(true);
      expect(new URL(icon.src, `${publicUrl}site.webmanifest`).pathname).toMatch(/^\/lightlab\//);
      const metadata = await sharp(await readFile(new URL(`public/${icon.src}`, root))).metadata();
      expect(`${metadata.width}x${metadata.height}`).toBe(icon.sizes);
    }
    for (const file of ['favicon.ico', 'favicon-32.png', 'favicon.svg', 'apple-touch-icon.png', 'site.webmanifest']) {
      expect(html).toContain(`href="%BASE_URL%${file}"`);
      expect((await readFile(new URL(`public/${file}`, root))).length).toBeGreaterThan(0);
    }
  });

  it('ships correctly sized PNG assets and opaque touch/maskable icons', async () => {
    for (const [file, width, height] of [
      ['social-card.png', 1200, 630],
      ['favicon-32.png', 32, 32],
      ['apple-touch-icon.png', 180, 180],
      ['icon-maskable-512.png', 512, 512],
    ] as const) {
      const bytes = await readFile(new URL(`public/${file}`, root));
      const metadata = await sharp(bytes).metadata();
      expect(metadata.format).toBe('png');
      expect(metadata.width).toBe(width);
      expect(metadata.height).toBe(height);
      if (file === 'social-card.png') {
        expect(meta('og:image:width')).toBe(String(width));
        expect(meta('og:image:height')).toBe(String(height));
        expect(bytes.length).toBeLessThan(1_000_000);
      }
      if (file === 'apple-touch-icon.png' || file === 'icon-maskable-512.png') expect(metadata.hasAlpha).toBe(false);
    }
  });

  it('includes valid 16, 32 and 48 pixel PNG entries in the ICO fallback', async () => {
    const ico = await readFile(new URL('public/favicon.ico', root));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(3);
    for (const [i, size] of [16, 32, 48].entries()) {
      const entry = 6 + i * 16;
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      expect(offset + length).toBeLessThanOrEqual(ico.length);
      const metadata = await sharp(ico.subarray(offset, offset + length)).metadata();
      expect(metadata.width).toBe(size);
      expect(metadata.height).toBe(size);
    }
  });
});
