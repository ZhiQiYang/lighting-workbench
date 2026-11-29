const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const local = /^(?:file|data|blob|about):/;

async function trackRequests(context) {
  const external = new Set();
  context.on('request', request => {
    if (!local.test(request.url())) external.add(request.url());
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (local.test(url)) return route.continue();
    external.add(url);
    return route.abort();
  });
  context.on('page', page => page.on('websocket', socket => external.add(socket.url())));
  await context.routeWebSocket(/.*/, socket => {
    external.add(socket.url());
    return socket.close();
  });
  return external;
}

async function check(file) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}, serviceWorkers: 'block'});
    const external = await trackRequests(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.goto(pathToFileURL(resolve(file)).href, {waitUntil: 'load'});
    const demo = page.locator('dialog[open] [data-start-project="demo"]');
    await demo.click();
    for (const view of ['layout', 'simulator', 'space', 'panel']) {
      const frame = await navigate(page, view, element => element.click());
      await frame.locator('body').evaluate(body => new Promise(done => {
        const win = body.ownerDocument.defaultView;
        win.requestAnimationFrame(() => win.requestAnimationFrame(done));
      }));
    }
    assert.deepEqual(failures, [], '離線測試路徑須能操作');
    assert.deepEqual([...external], [], '正式單檔四頁發出外部請求');
    console.log('PASS OFF1 正式單檔可操作四頁，沒有外部請求');

    const http = ['https:', '//example.invalid/offline-gate'].join('');
    const ws = ['wss:', '//example.invalid/offline-gate'].join('');
    await page.evaluate(({http, ws}) => Promise.all([
      fetch(http).catch(() => {}),
      new Promise(done => {
        const socket = new WebSocket(ws);
        socket.addEventListener('close', done, {once: true});
      }),
    ]), {http, ws});
    assert.deepEqual([...external].sort(), [http, ws].sort(), '閘門須攔住動態 HTTP 與 WebSocket');
    console.log('PASS OFF2 離線閘門可攔截動態 HTTP 與 WebSocket');
  } finally {
    await browser.close();
  }
}

check(process.argv[2]).then(() => {
  process.exitCode = reportChecks([true, true]);
}).catch(error => {
  console.error('FAIL OFF', error.stack);
  process.exitCode = reportChecks([false]);
});
