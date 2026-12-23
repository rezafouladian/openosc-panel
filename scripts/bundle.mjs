// After `vite build --mode bundle`: gzip the page for the Wireless Module and enforce its flash budget.
// The firmware embeds dist/bundle/openosc-panel.html.gz and serves it at /panel/ with Content-Encoding: gzip
// (OpenOSC src/esp32c3/main/portal.cpp). LIMIT is the firmware build's PANEL_SIZE_LIMIT (scripts/build_firmware.py,
// 256 KiB since f6b3a3b, bve#607): its build downloads our latest release and refuses a bigger bundle. Builds of
// older firmware tags still stop at 218,000 B.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipAsync } from '@gfx/zopfli';
import { minify } from 'terser';

const LIMIT = 256 * 1024;
const page = 'dist/bundle/openosc-panel.html';

// A terser pass over oxc's minified script finds ~1.5 KB (gzipped) more; terser alone in its place finds nothing.
const html = readFileSync(page, 'utf8');
const [, js] = html.match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/) ?? [];
if (!js) throw new Error('no inlined module script in the page');
const { code } = await minify(js, { module: true, ecma: 2020, compress: { passes: 2 } });
// Zopfli: a plain gzip stream ~3.5% smaller than zlib -9, for build time only (any gzip reader takes it).
const gz = await gzipAsync(Buffer.from(html.replace(js, () => code)), { numiterations: 15 });
writeFileSync(`${page}.gz`, gz);
rmSync(page);
if (gz.length > LIMIT) {
  console.error(`openosc-panel.html.gz is ${gz.length} B, over the module's ${LIMIT} B budget`);
  process.exit(1);
}
console.log(`openosc-panel.html.gz ${gz.length} B (budget ${LIMIT} B)`);
