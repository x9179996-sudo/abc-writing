const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');

const rootDir = path.resolve(__dirname, '..');
const screenshotsDir = path.join(rootDir, 'screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.pdf': 'application/pdf'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = cleanUrl === '/' ? 'index.html' : decodeURIComponent(cleanUrl.replace(/^\/+/, ''));
      const fullPath = path.resolve(rootDir, rel);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

(async () => {
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch();
  const consoleMessages = [];
  const consoleErrors = [];

  const hookConsole = (page, tag) => {
    page.on('console', (msg) => {
      const line = `[${tag} console.${msg.type()}] ${msg.text()}`;
      consoleMessages.push(line);
      if (msg.type() === 'error') consoleErrors.push(line);
    });
    page.on('pageerror', (err) => {
      const line = `[${tag} pageerror] ${err.message}`;
      consoleMessages.push(line);
      consoleErrors.push(line);
    });
  };

  try {
    console.log('========================================');
    console.log('ABC 寫字本 v2 — 離線、RWD 與截圖驗證 (verify_v2.js)');
    console.log('========================================\n');
    console.log(`本機伺服器: ${baseUrl}\n`);

    // 1. 離線測試 (Offline + Service Worker)
    console.log('--- 1. Service Worker 與離線測試 ---');
    const swContext = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const swPage = await swContext.newPage();
    hookConsole(swPage, 'offline-test');

    await swPage.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });

    const swInfo = await swPage.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
          setTimeout(resolve, 4000);
        });
      }
      const keys = await caches.keys();
      let cachedCount = 0;
      if (keys.length) {
        const c = await caches.open(keys[0]);
        cachedCount = (await c.keys()).length;
      }
      return {
        scope: reg.scope,
        activeState: reg.active ? reg.active.state : null,
        hasController: !!navigator.serviceWorker.controller,
        cacheKeys: keys,
        cachedCount
      };
    });
    console.log('SW 啟用狀態:', JSON.stringify(swInfo));

    await swContext.setOffline(true);
    console.log('已設定 context.setOffline(true)');

    await swPage.reload({ waitUntil: 'domcontentloaded' });
    await swPage.waitForTimeout(400);

    const offlineCheck = await swPage.evaluate(async () => {
      const homeVisible = !document.getElementById('home').hidden;
      const tileCount = document.querySelectorAll('#wall .tile').length;
      window.__app.openPractice('A');
      const practiceVisible = !document.getElementById('practice').hidden;
      const pairTitle = document.getElementById('pairTitle').textContent;

      const cacheHit = await caches.match('./audio/zh/v_xiexia.mp3');
      const fetchRes = await fetch('./audio/zh/v_xiexia.mp3');
      const buf = await fetchRes.arrayBuffer();

      return {
        homeVisible,
        tileCount,
        practiceVisible,
        pairTitle,
        cacheHitStatus: cacheHit ? cacheHit.status : null,
        fetchStatus: fetchRes.status,
        audioBytes: buf.byteLength
      };
    });
    console.log('離線重新整理與 A 練習頁檢查:', JSON.stringify(offlineCheck));
    if (!offlineCheck.homeVisible || offlineCheck.tileCount !== 26 || !offlineCheck.practiceVisible || offlineCheck.fetchStatus !== 200 || offlineCheck.audioBytes <= 0) {
      throw new Error('離線測試未通過');
    }
    await swContext.close();

    // 2. 手機寬度 390px 無橫向捲軸檢查
    console.log('\n--- 2. 手機寬度 390px 橫向捲軸檢查 ---');
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const phonePage = await phoneContext.newPage();
    hookConsole(phonePage, 'phone-390');

    await phonePage.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    const homeW = await phonePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    console.log(`首頁   (390px): scrollWidth = ${homeW.scrollWidth}px, innerWidth = ${homeW.innerWidth}px (無橫向捲軸: ${homeW.scrollWidth <= homeW.innerWidth})`);

    await phonePage.evaluate(() => window.__app.openPractice('A'));
    await phonePage.waitForTimeout(300);
    const pracW = await phonePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    console.log(`練習頁 (390px): scrollWidth = ${pracW.scrollWidth}px, innerWidth = ${pracW.innerWidth}px (無橫向捲軸: ${pracW.scrollWidth <= pracW.innerWidth})`);

    await phonePage.evaluate(() => window.__app.openTeacher('M'));
    await phonePage.waitForTimeout(300);
    const teachW = await phonePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    console.log(`老師頁 (390px): scrollWidth = ${teachW.scrollWidth}px, innerWidth = ${teachW.innerWidth}px (無橫向捲軸: ${teachW.scrollWidth <= teachW.innerWidth})`);

    if (homeW.scrollWidth > homeW.innerWidth || pracW.scrollWidth > pracW.innerWidth || teachW.scrollWidth > teachW.innerWidth) {
      throw new Error('390px 出現橫向捲軸');
    }
    await phoneContext.close();

    // 3. 截圖 (1200x900)
    console.log('\n--- 3. 產生 v2 驗收截圖 ---');
    const deskContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 });
    const deskPage = await deskContext.newPage();
    hookConsole(deskPage, 'desktop');

    await deskPage.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await deskPage.evaluate(() => document.fonts.ready);
    await deskPage.waitForTimeout(300);

    // v2-home.png
    const homeShot = path.join(screenshotsDir, 'v2-home.png');
    await deskPage.screenshot({ path: homeShot });
    console.log(`已儲存: ${homeShot}`);

    // v2-practice-A.png: A 描一描，寫完第 1 筆，口訣列「斜下」打勾、第二個「斜下」亮起
    const chantState = await deskPage.evaluate(() => {
      window.__app.openPractice('A');
      window.__app.startStage(1);
      const d = window.__app.LET['A'].s[0];
      const pts1 = window.__app.info(d).pts;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      window.__app.board.onStroke(pts1, p);
      return [...document.querySelectorAll('#chant .chip')].map((el) => ({
        text: el.textContent,
        cls: el.className
      }));
    });
    await deskPage.waitForTimeout(500);
    const pracShot = path.join(screenshotsDir, 'v2-practice-A.png');
    await deskPage.screenshot({ path: pracShot });
    console.log(`已儲存: ${pracShot}`);
    console.log('練習頁 A 口訣列狀態:', JSON.stringify(chantState));

    // v2-teacher-M.png: 老師模式 M
    await deskPage.evaluate(() => {
      window.__app.openTeacher('M');
      const tb = window.__app.tb;
      const n = window.__app.LET['M'].s.length;
      tb.clear('anim');
      for (let i = 0; i < n; i++) tb.staticStroke(i, 'demo');
      tb.clear('mark');
      window.__app.T.shown = n;
      document.getElementById('tCount').textContent = `M　${n} / ${n} 筆`;
    });
    await deskPage.waitForTimeout(400);
    const teachShot = path.join(screenshotsDir, 'v2-teacher-M.png');
    await deskPage.screenshot({ path: teachShot });
    console.log(`已儲存: ${teachShot}`);

    await deskContext.close();

    // 4. Console 錯誤輸出
    console.log('\n--- 4. Console 檢查結果 ---');
    console.log(`Console 總訊息數: ${consoleMessages.length}`);
    console.log(`Console 錯誤數:   ${consoleErrors.length}`);
    if (consoleErrors.length > 0) {
      consoleErrors.forEach((e) => console.log('  ERROR:', e));
      throw new Error('發現 Console 錯誤');
    } else {
      console.log('RESULT: NO CONSOLE ERRORS');
    }
  } finally {
    await browser.close();
    server.close();
  }
})();
