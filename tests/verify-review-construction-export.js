const assert = require('node:assert/strict');
const {mkdtemp, unlink, rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seed, open} = require('./verify-review-number-ui');
const {navigate, manager} = require('./verify-review-unassigned');
const {editRoomName} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');

function house(target) {
  const {LightingProject: P, LayoutModel: L} = loadProjectModels(target);
  let project = P.fromLayout(L.demoState());
  const living = project.activeRoomId;
  project = P.renameRoom(project, living, '客廳 & <閱讀區>');
  project = P.assignRoomBranch(project, living, 'd2');
  project = P.addRoom(project, '臥室');
  let room = L.setLampCount(L.defaultState(), 2);
  for (const lamp of room.lamps) lamp.name = '主燈';
  for (const [from,to] of [['box:control','ic:red'], ['box:neutral','ic:neutral'], ['ic:blue','lamp:g1:a'],
    ['lamp:g1:a','lamp:g2:a'], ['box:neutral','lamp:g1:b'], ['lamp:g1:b','lamp:g2:b']]) room = L.connect(room, from, to);
  project = P.replaceLayout(project, room);
  project = P.assignRoomBranch(project, project.activeRoomId, 'd3');
  return structuredClone(P.toStoredProject({...P.switchRoom(project, living), nColor:'black'}));
}

async function download(page, frame, selector, activate, path) {
  const menu = frame.locator('[data-workbench-file]');
  if (!await menu.evaluate(node => node.open)) await activate(menu.locator(':scope > summary'));
  const button = menu.locator(selector);
  assert.equal(await button.count(), 1, '檔案選單缺少 ' + selector);
  const [file] = await Promise.all([
    page.waitForEvent('download', {timeout:12000}).catch(async error => {
      const errors = await page.pageErrors();
      throw new Error(error.message + (errors.length ? '\n' + errors.at(-1).stack : ''));
    }), activate(button)
  ]);
  assert.match(file.suggestedFilename(), /\.html$/i);
  await file.saveAs(path);
  if (await menu.evaluate(node => node.open)) await activate(menu.locator(':scope > summary'));
}

function measureHomeFrame() {
  function check() {
    const room = document.querySelector('[data-construction-viewer][data-view="home"] [data-go-room]');
    if (room) {
      const box = room.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (box.width > 0 && box.height > 0 && hit && room.contains(hit)) {
        window.constructionHomePaintMs = performance.now();
        return;
      }
    }
    if (performance.now() < 6000) requestAnimationFrame(check);
  }
  requestAnimationFrame(check);
}

async function inspectInstaller(context, path, project, activate) {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const url = pathToFileURL(path).href;
  const requests = [], errors = [];
  page.on('request', request => { if (request.url() !== url && /^(https?|file):/.test(request.url())) requests.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Open the saved file on another date. The banner must retain the download time.
    await page.clock.setFixedTime(new Date('2040-05-12T15:25:00Z'));
    await page.addInitScript(measureHomeFrame);
    await page.goto(url, {waitUntil:'commit'});
    await page.waitForFunction(() => Number.isFinite(window.constructionHomePaintMs), null, {timeout:6500});
    const elapsed = await page.evaluate(() => window.constructionHomePaintMs);
    assert.ok(elapsed <= 2000, '施工圖第一個可點房間顯示耗時 ' + elapsed + ' ms');
    const viewer = page.locator('[data-construction-viewer][data-standalone]');
    assert.match(await viewer.innerText(), /這是給師傅的施工圖/);
    const stamp = await page.evaluate(() => {
      const {downloadedAt} = JSON.parse(document.getElementById('construction-data').textContent);
      return new Intl.DateTimeFormat('zh-TW', {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(downloadedAt));
    });
    assert.ok((await viewer.innerText()).includes(stamp));
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    assert.equal(await page.locator('script[src], link[rel=stylesheet], iframe, [data-project-module], #project-initial-state, [data-open-rooms], [data-workbench-file], [contenteditable=true]').count(), 0);
    assert.ok(!await viewer.getByRole('button', {name:/工作台|編輯/}).count());
    assert.ok(!await viewer.getByRole('link', {name:/工作台|編輯/}).count());
    assert.deepEqual(await page.evaluate(() => [typeof window.LightingProjectHost, typeof window.LightingProject, typeof window.LightingProjectDownload]), ['undefined','undefined','undefined']);
    const roomButtons = viewer.locator('[data-go-room]');
    const names = await roomButtons.allInnerTexts();
    assert.equal(names.length, project.rooms.length);
    for (const room of project.rooms) assert.ok(names.some(text => text.includes(room.name)));
    assert.ok(await viewer.locator('[data-go-branch]').count() >= 2);
    await activate(viewer.locator('[data-go-room="'+project.activeRoomId+'"]'));
    const lamp = viewer.locator('[data-plan-lamp]').first();
    assert.equal(await viewer.locator('[data-plan-lamp]').count(), project.layout.lamps.length);
    await activate(lamp);
    await viewer.getByRole('button', {name:/只看這盞/}).waitFor();
    assert.ok(await viewer.locator('[data-neutral-wire="black"]').count() > 0);
    await page.goBack();
    await viewer.getByRole('button', {name:/只看這盞/}).waitFor({state:'hidden'});
    await page.goBack();
    await roomButtons.first().waitFor();
    await page.goBack();
    await viewer.getByText(/再按一次.*返回/).first().waitFor();
    assert.equal(page.url(), url);
    await activate(viewer.locator('[data-go-branch="d3"]'));
    await viewer.locator('[data-plan-lamp]').first().waitFor();
    assert.match(await viewer.innerText(), /臥室/);
    assert.equal(await viewer.locator('[data-plan-lamp]').count(), 2);
    assert.deepEqual(requests, [], '師傅檔要求其他檔案');
    assert.deepEqual(errors, [], '師傅檔發生執行錯誤');
    return Math.round(elapsed);
  } finally { await page.close(); }
}

async function inspectWorkbench(context, path, project, activate) {
  const page = await context.newPage();
  try {
    await page.goto(pathToFileURL(path).href, {waitUntil:'domcontentloaded'});
    assert.equal(await page.locator('iframe:visible').first().getAttribute('id'), 'layout-frame', '開檔應先到燈具布局');
    await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
    const state = await page.evaluate(() => LightingProjectHost.get());
    assert.equal(state.nColor, project.nColor);
    assert.equal(state.activeRoomId, project.activeRoomId);
    assert.deepEqual(state.rooms.map(r => [r.id,r.name,r.branchId]), project.rooms.map(r => [r.id,r.name,r.branchId]));
    assert.deepEqual(state.layout.wires, project.layout.wires);
    const dialog = await manager(page, activate);
    await (await editRoomName(dialog, activate)).fill('已離線改名');
    await activate(dialog.locator('#room-rename'));
    await page.waitForFunction(() => LightingProjectHost.get().rooms.some(room => room.name === '已離線改名'));
    assert.equal(await page.evaluate(() => navigator.onLine), false);
  } finally { await page.close(); }
}

async function run(target) {
  const result = [], files = [];
  const dir = await mkdtemp(join(tmpdir(), 'construction-delivery-'));
  const browser = await chromium.launch();
  const project = house(target);
  try {
    for (const mobile of [true,false]) {
      const options = contextOptions(mobile);
      const source = await browser.newContext({...options, acceptDownloads:true});
      const activate = node => mobile ? node.tap() : node.click();
      try {
        await seed(source, project);
        const page = await source.newPage();
        await open(page, target);
        for (const view of ['layout','simulator','space','panel']) {
          const label = (mobile ? '手機' : '桌面') + ' ' + view;
          const frame = await navigate(page, view, activate);
          for (const [kind, button] of [['施工圖','[data-download-construction]'], ['工作台','[data-file-primary]']]) {
            const file = join(dir, [mobile,view,kind].join('-') + '.html');
            const offline = await browser.newContext({...options,offline:true});
            files.push(file);
            try {
              await download(page, frame, button, activate, file);
              const ms = kind === '施工圖' ? await inspectInstaller(offline, file, project, activate) : await inspectWorkbench(offline, file, project, activate);
              result.push(true);
              console.log('PASS 8.15e', label, kind, ms ? `離線首頁 ${ms} ms` : '離線開布局並改名');
            } catch (error) {
              result.push(false);console.error('FAIL 8.15e', label, kind, error.message);
            } finally { await offline.close(); }
          }
        }
      } finally { await source.close(); }
    }
  } finally {
    await browser.close();
    for (const file of files) await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dir);
  }
  return reportChecks(result);
}

if (require.main === module) run(resolve(process.argv[2])).then(code => { process.exitCode=code; }).catch(error => { console.error(error); process.exitCode=1; });
