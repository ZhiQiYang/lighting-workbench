// B2: the whole-house overview, branch detail and removal sheet at their intended sizes.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate, overview} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function installHouse() {
  const P = LightingProject;
  let project = P.fromLayout(LayoutModel.demoState());
  const room = project.activeRoomId;
  project = P.addRoom(project, '臥室');
  const bedroom = project.activeRoomId;
  project = P.replaceLayout(project, LayoutModel.demoState(), project.layout);
  project = P.assignRoomBranch(project, room, 'd3');
  project.panel = PanelModel.add(project.panel, 'rcd');
  LightingProjectHost.replace(project);
  return {room, bedroom, breakers: project.panel.devices
    .filter(d => ['main','rcd','branch'].includes(d.kind)).map(d => d.id)};
}

async function box(node, name) {
  assert.equal(await node.count(), 1, '找不到唯一的' + name);
  const rect = await node.boundingBox();
  assert.ok(rect && rect.width > 0 && rect.height > 0, name + '沒有顯示');
  return rect;
}

function size(rect, width, height, name) {
  assert.ok(Math.abs(rect.width - width) <= 1 && Math.abs(rect.height - height) <= 1,
    name + '實際為 ' + rect.width + '×' + rect.height + '，目標 ' + width + '×' + height);
}

async function checkArt(art, id) {
  const result = await art.evaluate((node, id) => {
    const svg = node.matches('svg') ? node : node.querySelector('svg');
    const part = document.querySelector('#panel-board [data-part="' + id + '"]');
    const face = part?.querySelector('[data-component-face]');
    if (!svg || !face) return '缺少元件圖或盤面原圖';
    const type = face.getAttribute('data-component-face');
    const faceSelector = '[data-component-face="' + CSS.escape(type) + '"]';
    const sources = [svg];
    for (const use of svg.querySelectorAll('use')) {
      const href = use.href.baseVal;
      if (href.startsWith('#')) sources.push(document.getElementById(href.slice(1)));
    }
    const faces = sources.filter(Boolean).flatMap(source =>
      source.matches(faceSelector) ? [source] : [...source.querySelectorAll(faceSelector)]);
    const paths = element => new Set([...element.querySelectorAll('path[d]')].map(p => p.getAttribute('d')));
    const expected = paths(face);
    if (!expected.size || !faces.some(candidate => {
      const actual = paths(candidate);
      return [...expected].every(path => actual.has(path));
    })) return '卡片沒有重用盤面上 ' + type + ' 的元件輪廓';
    const viewport = svg.viewBox.baseVal;
    const board = document.querySelector('#panel-board').viewBox.baseVal;
    return viewport.width > 0 && viewport.height > 0 && viewport.width < board.width && viewport.height < board.height
      ? '' : '卡片顯示整面配電盤或缺少元件裁切';
  }, id);
  assert.equal(result, '', id + '：' + result);
}

async function exercise(page, mobile, check) {
  const activate = node => mobile ? node.tap() : node.click();
  await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
  const {room, bedroom, breakers} = await page.evaluate(installHouse);
  const panel = await navigate(page, 'panel', activate);
  const board = panel.locator('#panel-board');
  await board.locator('[data-part="d3"]').first().waitFor({state:'attached'});
  const drawer = panel.locator('#panel-drawer');
  const card = id => panel.locator('[data-device-card="' + id + '"]');
  const branchSelector = '[data-select-part="d3"]:visible';

  if (mobile) {
    await check('390px 直向總覽無橫向捲動，盤面收為 132×160 縮圖', async () => {
      const metrics = await panel.locator('html').evaluate(el =>
        [el.clientWidth, el.scrollWidth, navigator.maxTouchPoints]);
      assert.equal(metrics[0], 390);
      assert.ok(metrics[1] <= 390 && metrics[2] > 0, '總覽寬度/捲動寬度/觸控點數 ' + metrics);
      const boardSize = await board.boundingBox();
      const thumb = panel.locator('[data-panel-thumbnail]:visible');
      assert.equal(await thumb.count(), 1, '應有縮圖，當前盤面 ' + (boardSize ? boardSize.width + '×' + boardSize.height : '隱藏'));
      const thumbnail = await box(thumb, '盤面縮圖');
      size(thumbnail, 132, 160, '盤面縮圖');
      assert.ok(!boardSize || boardSize.width <= 133 && boardSize.height <= 161, '總覽仍顯示大盤面');
      assert.ok(await thumb.evaluate(el => el.matches('img') ? el.complete && el.naturalWidth > 0 : !!(el.matches('svg') || el.querySelector('svg,img'))), '縮圖必須確實呈現盤面');
      return '捲動寬 ' + metrics[1] + 'px，縮圖 ' + thumbnail.width + '×' + thumbnail.height;
    });
    await check('每個開關的卡頭至少 96px，內含 56×80 的同款元件裁切圖', async () => {
      const heights = [];
      for (const id of breakers) {
        const head = card(id).locator('button[data-select-part="' + id + '"]');
        const bounds = await box(head, id + ' 的卡頭');
        assert.ok(bounds.height >= 96, id + ' 卡頭僅 ' + bounds.height + 'px 高');
        const art = head.locator('[data-device-art]');
        size(await box(art, id + ' 的元件圖'), 56, 80, id + ' 元件圖');
        await checkArt(art, id);
        heights.push(id + ' ' + bounds.height + 'px');
      }
      return heights.join('、');
    });
  } else {
    await overview(page, activate);
    await check('桌面全屋總覽使用盤面右側 380px 抽屜', async () => {
      const panelBox = await box(drawer, '總覽抽屜');
      const boardBox = await box(panel.locator('#panel-board-wrap'), '桌面盤面區');
      assert.ok(Math.abs(panelBox.width - 380) <= 1, '抽屜實際寬 ' + panelBox.width + 'px');
      assert.ok(boardBox.x + boardBox.width <= panelBox.x + 1, '抽屜與盤面重疊');
      const rows = drawer.locator('[data-branch-overview="d3"] [data-room-load]');
      assert.equal(await rows.count(), 1);
      assert.match(await rows.innerText(), /房間 1.*WS-5003.*6\s*盞/s);
      return '抽屜 ' + panelBox.width + 'px';
    });
  }

  const openDetail = async () => {
    // Pass-one builds have a separate overview drawer. Reach the same removal
    // dialog there so its measurements are reported even if the card test fails.
    const header = card('d3').locator('button' + branchSelector);
    if (mobile && await header.isVisible()) await activate(header);
    else {
      await overview(page, activate);
      await activate(drawer.locator(branchSelector).first());
    }
    await drawer.locator('[data-branch-lamps="d3"]').waitFor();
  };
  await openDetail();
  await check(mobile ? '觸控房間照明卡頭，在同卡內展開 IC 明細' : '桌面分路 IC 明細仍在同一個 380px 抽屜', async () => {
    const section = mobile ? card('d3') : drawer;
    const detail = section.locator('[data-branch-lamps="d3"]');
    const detailBox = await box(detail, '房間照明卡內的 IC 明細');
    if (mobile) {
      const head = await box(section.locator('button' + branchSelector), '分路卡頭');
      const shell = await box(section, '分路卡');
      assert.ok(detailBox.y >= head.y + head.height - 1, '展開明細應排在卡頭之下');
      assert.ok(detailBox.y + detailBox.height <= shell.y + shell.height + 1, '明細超出選取卡片');
    } else {
      const bounds = await box(drawer, '分路抽屜');
      assert.ok(Math.abs(bounds.width - 380) <= 1, '分路抽屜實際寬 ' + bounds.width + 'px');
    }
    const row = detail.locator('[data-room-load="' + room + '"]');
    assert.match(await row.innerText(), /房間 1.*WS-5003.*6\s*盞/s);
  });

  await page.evaluate(bedroom => LightingProjectHost.update(project =>
    LightingProject.assignRoomBranch(project, bedroom, 'd3')), bedroom);
  if (!await drawer.locator('[data-branch-lamps="d3"]').isVisible()) await openDetail();
  await drawer.locator('[data-branch-lamps="d3"] [data-room-load="' + bedroom + '"]').waitFor();
  const remove = drawer.locator('#panel-delete');
  const folded = remove.locator('xpath=ancestor::details[not(@open)]/summary');
  while (await folded.count()) await activate(folded.first());
  await activate(remove);
  await check('移除前同時看見兩房各六盞、十二盞後果與兩個至少 44px 的操作鈕', async () => {
    const confirm = panel.locator('#panel-confirm[open]');
    const rows = confirm.locator('[data-affected-room]');
    assert.equal(await rows.count(), 2);
    for (const [id,name] of [[room,'房間 1'],[bedroom,'臥室']]) {
      const row = confirm.locator('[data-affected-room="' + id + '"]');
      assert.match(await row.innerText(), new RegExp(name + '.*WS-5003.*6\\s*盞', 's'));
    }
    const apply = confirm.locator('#panel-confirm-apply');
    assert.match(await apply.innerText(), /12\s*盞.*未指派/);
    const viewport = page.viewportSize();
    for (const node of [rows.nth(0), rows.nth(1), apply, confirm.locator('#panel-confirm-cancel')]) {
      const bounds = await box(node, '移除確認內容');
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1 &&
        bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1, '確認內容被裁切或捲出畫面');
    }
    const sizes = [];
    for (const id of ['apply','cancel']) {
      const bounds = await box(confirm.locator('#panel-confirm-' + id), '確認框按鈕');
      assert.ok(bounds.width >= 44 && bounds.height >= 44, id + ' 按鈕實際 ' + bounds.width + '×' + bounds.height);
      sizes.push((id === 'apply' ? '移除 ' : '取消 ') + bounds.width + '×' + bounds.height);
    }
    return sizes.join('、');
  });
  await check('確認移除後列出兩房未指派的 IC，收據可復原同一分路的十二盞', async () => {
    await activate(panel.locator('#panel-confirm-apply'));
    const result = mobile ? panel.locator('#panel-mobile-list') : drawer;
    const unassigned = result.locator('.panel-unassigned:visible');
    const receipt = panel.locator('[data-history-notice]:visible');
    assert.match(await receipt.innerText(), /12\s*盞.*未指派/);
    const summary = await unassigned.innerText();
    assert.ok(summary.includes('房間 1') && summary.includes('臥室'), summary);
    assert.equal(await board.locator('[data-part="d3"]').count(), 0);
    await activate(receipt.locator('[data-history-action="undo"]'));
    const assigned = await page.evaluate(() => LightingProjectHost.get().rooms.map(r => r.branchId));
    assert.deepEqual(assigned, ['d3','d3']);
  });
}

async function run(file) {
  const browser = await chromium.launch();
  const checks = [];
  try {
    for (const mobile of [true,false]) {
      const prefix = '8.3L ' + (mobile ? '手機' : '桌面');
      const context = await browser.newContext({
        viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
        isMobile:mobile, hasTouch:mobile, deviceScaleFactor:1
      });
      const check = async (name, fn) => {
        try { const measurements = await fn(); checks.push(true); console.log('PASS', prefix, name, measurements || ''); }
        catch (err) { checks.push(false); console.log('FAIL', prefix, name, '→', err.message); }
      };
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await exercise(page, mobile, check);
      } catch (err) { checks.push(false); console.log('FAIL', prefix, '操作流程 →', err.message); }
      finally { await context.close(); }
    }
  } finally { await browser.close(); }
  return reportChecks(checks);
}

if (require.main === module) run(process.argv[2]).then(code => {process.exitCode = code;})
  .catch(err => {console.error(err); process.exitCode = 1;});
