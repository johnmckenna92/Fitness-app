import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT_MOBILE = path.resolve('d:/fitness-project/fitness-app/assets/images');
const ROOT_WEB = path.resolve('d:/fitness-project/fitness-app-website/public');
const ROOT_WEB_BRAND = path.join(ROOT_WEB, 'brand');

fs.mkdirSync(ROOT_MOBILE, { recursive: true });
fs.mkdirSync(ROOT_WEB, { recursive: true });
fs.mkdirSync(ROOT_WEB_BRAND, { recursive: true });

const ARC_1 = 'M 59.43 12.16 A 39 39 0 0 1 87.49 60.75';
const ARC_2 = 'M 78.05 77.09 A 39 39 0 0 1 21.95 77.09';
const ARC_3 = 'M 12.51 60.75 A 39 39 0 0 1 40.57 12.16';
const BOWL =
  'M 27.5 41 H 72.5 C 73.9 41 75 42.1 74.9 43.5 C 74.0 53.8 68.2 61.5 60.5 64.4 L 60.0 65.8 C 59.7 66.5 59.0 67.0 58.2 67.0 H 41.8 C 41.0 67.0 40.3 66.5 40.0 65.8 L 39.5 64.4 C 31.8 61.5 26.0 53.8 25.1 43.5 C 25.0 42.1 26.1 41 27.5 41 Z';

function buildMarkInner({ primaryInk, arc2Color = '#059669', arc3Color = '#10B981' }) {
  return `
    <path d="${ARC_1}" fill="none" stroke="${primaryInk}" stroke-width="9.5" stroke-linecap="round" />
    <path d="${ARC_2}" fill="none" stroke="${arc2Color}" stroke-width="9.5" stroke-linecap="round" />
    <path d="${ARC_3}" fill="none" stroke="${arc3Color}" stroke-width="9.5" stroke-linecap="round" />
    <path d="${BOWL}" fill="${primaryInk}" />
  `;
}

function buildCanvasSvg({ canvasSize, markSize, bgHex = null, bgRadius = 0, primaryInk, arc2Color, arc3Color }) {
  const offset = (canvasSize - markSize) / 2;
  const scale = markSize / 100;
  const bg = bgHex
    ? `<rect x="0" y="0" width="${canvasSize}" height="${canvasSize}" ${bgRadius > 0 ? `rx="${bgRadius}" ry="${bgRadius}"` : ''} fill="${bgHex}" />`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasSize}" height="${canvasSize}" viewBox="0 0 ${canvasSize} ${canvasSize}">
  ${bg}
  <g transform="translate(${offset}, ${offset}) scale(${scale})">
    ${buildMarkInner({ primaryInk, arc2Color, arc3Color })}
  </g>
</svg>`;
}

async function renderSvgToPng(svg, outPath) {
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(outPath);
  const meta = await sharp(outPath).metadata();
  console.log(`Generated ${path.relative('d:/fitness-project', outPath)} (${meta.width}x${meta.height})`);
}

async function main() {
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 1024, markSize: 640, bgHex: '#09090B', primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_MOBILE, 'icon.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 1024, markSize: 560, bgHex: null, primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_MOBILE, 'android-icon-foreground.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 1024, markSize: 560, bgHex: null, primaryInk: '#FFFFFF', arc2Color: '#FFFFFF', arc3Color: '#FFFFFF' }),
    path.join(ROOT_MOBILE, 'android-icon-monochrome.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 1024, markSize: 480, bgHex: null, primaryInk: '#09090B', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_MOBILE, 'splash-icon-light.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 1024, markSize: 480, bgHex: null, primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_MOBILE, 'splash-icon-dark.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 96, markSize: 72, bgHex: null, primaryInk: '#FFFFFF', arc2Color: '#FFFFFF', arc3Color: '#FFFFFF' }),
    path.join(ROOT_MOBILE, 'notification-icon.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 48, markSize: 34, bgHex: '#09090B', bgRadius: 10, primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_MOBILE, 'favicon.png')
  );
  const faviconSvg = buildCanvasSvg({
    canvasSize: 32,
    markSize: 22,
    bgHex: '#09090B',
    bgRadius: 7,
    primaryInk: '#FFFFFF',
    arc2Color: '#059669',
    arc3Color: '#10B981',
  });
  fs.writeFileSync(path.join(ROOT_WEB, 'favicon.svg'), faviconSvg, 'utf8');
  console.log('Generated fitness-app-website/public/favicon.svg (32x32)');

  await renderSvgToPng(faviconSvg, path.join(ROOT_WEB, 'favicon-32x32.png'));

  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 180, markSize: 124, bgHex: '#09090B', primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_WEB, 'apple-touch-icon.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 192, markSize: 132, bgHex: '#09090B', primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_WEB, 'icon-192.png')
  );
  await renderSvgToPng(
    buildCanvasSvg({ canvasSize: 512, markSize: 352, bgHex: '#09090B', primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' }),
    path.join(ROOT_WEB, 'icon-512.png')
  );

  const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect x="0" y="0" width="1200" height="630" fill="#09090B" />
  <rect x="32" y="32" width="1136" height="566" rx="24" fill="#09090B" stroke="#262626" stroke-width="2" />
  <rect x="96" y="492" width="160" height="6" rx="3" fill="#10B981" />
  <g transform="translate(96, 152) scale(1.68)">
    ${buildMarkInner({ primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' })}
  </g>
  <text x="304" y="256" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="74" font-weight="800" letter-spacing="-2" fill="#FFFFFF">MacroStack</text>
  <text x="304" y="322" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="32" font-weight="500" fill="#A3A3A3">UK Macro Tracking &amp; Coach Portal</text>
  <text x="96" y="544" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="22" font-weight="600" letter-spacing="1" fill="#10B981">macrostack.co.uk</text>
</svg>`;
  await renderSvgToPng(ogSvg, path.join(ROOT_WEB, 'og-image.png'));

  const emailLogoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="72" viewBox="0 0 320 72">
  <g transform="translate(4, 6) scale(0.60)">
    ${buildMarkInner({ primaryInk: '#FFFFFF', arc2Color: '#059669', arc3Color: '#10B981' })}
  </g>
  <text x="78" y="47" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="34" font-weight="800" letter-spacing="-1" fill="#FFFFFF">MacroStack</text>
</svg>`;
  await renderSvgToPng(emailLogoSvg, path.join(ROOT_WEB_BRAND, 'macrostack-email-logo.png'));

  const manifest = {
    name: 'MacroStack',
    short_name: 'MacroStack',
    description: 'UK Macro Tracking & Coach Portal',
    start_url: '/',
    display: 'standalone',
    background_color: '#09090B',
    theme_color: '#09090B',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
  fs.writeFileSync(path.join(ROOT_WEB, 'site.webmanifest'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('Generated fitness-app-website/public/site.webmanifest');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
