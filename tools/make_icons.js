const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const rootDir = path.resolve(__dirname, '..');
  const iconsDir = path.join(rootDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });

  const makeSvg = (rounded) => {
    const bg = rounded
      ? '<rect x="16" y="16" width="480" height="480" rx="108" fill="#FFFFFF"/>'
      : '<rect x="0" y="0" width="512" height="512" fill="#FFFFFF"/>';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
      ${bg}
      <text x="256" y="276" text-anchor="middle" dominant-baseline="central"
        font-family="Fredoka, 'Arial Rounded MT Bold', 'Nunito', 'Noto Sans TC', sans-serif"
        font-size="270" font-weight="700" letter-spacing="-6">
        <tspan fill="#1E2B37">A</tspan><tspan fill="#11806F">a</tspan>
      </text>
    </svg>`;
  };

  const browser = await chromium.launch();
  const page = await browser.newPage();

  const targets = [
    { name: 'icon-192.png', size: 192, rounded: true, omitBg: true },
    { name: 'icon-512.png', size: 512, rounded: true, omitBg: true },
    { name: 'apple-touch-icon.png', size: 180, rounded: false, omitBg: false }
  ];

  for (const t of targets) {
    await page.setViewportSize({ width: t.size, height: t.size });
    await page.setContent(`<!doctype html><html><head>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@700&display=swap">
      <style>html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;}</style>
      </head><body>${makeSvg(t.rounded)}</body></html>`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: path.join(iconsDir, t.name),
      omitBackground: t.omitBg
    });
    console.log(`Generated icons/${t.name} (${t.size}x${t.size})`);
  }

  await browser.close();
})();
