// Geometry is measured after the SVG is laid out so CSS font overrides, Chinese glyphs
// and viewBox scaling are included. Both fixtures use the application's normal import.
async function importWiringFixture(page, frame, connections, powered = false) {
  const project = await page.locator('#project-initial-state').evaluate(node => JSON.parse(node.textContent));
  project.layout.wires = connections.map(([from, to], index) => ({
    id: 'w' + (index + 1), from, to, bends: [], color: null, routeOrigin: 'manual'
  }));
  project.layout.nextWireId = connections.length + 1;
  project.layout.powerOn = powered;
  await frame.locator('#import-file').setInputFiles({
    name: powered ? '供電端子.json' : '未接回線.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project))
  });
  await frame.locator('[data-import-action="confirm"]').click();
  await frame.locator('[data-import-action="confirm"]').waitFor({ state: 'hidden' });
}

function measureController() {
  const controller = document.querySelector('#controller');
  const board = document.querySelector('#board').getBoundingClientRect();
  const body = controller.querySelector('.controller-body rect').getBoundingClientRect();
  const rect = node => node.getBoundingClientRect();
  const centerX = box => (box.left + box.right) / 2;
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const inside = (a, b, pad = 0) => a.left >= b.left + pad && a.right <= b.right - pad
    && a.top >= b.top + pad && a.bottom <= b.bottom - pad;
  const all = [...controller.querySelectorAll('text')];
  const byText = value => all.find(node => node.textContent === value);
  const sources = ['white', 'blue', 'yellow'];
  const names = ['W 白', 'B 藍', 'Y 黃'];
  const com = all.filter(node => node.hasAttribute('data-controller-com-label') || /黑色共用端|^COM/.test(node.textContent));
  const problems = [];
  if (!com.some(node => /COM/.test(node.textContent)) || !com.some(node => /黑色共用端/.test(node.textContent))) problems.push('缺共用端說明');
  const ports = [...controller.querySelectorAll('.port circle:not(.hit-area):first-of-type, .port circle.hit-area + circle')].map(rect);
  function touchesRing(box, ring) {
    const x = centerX(ring), y = (ring.top + ring.bottom) / 2;
    const dx = x - Math.max(box.left, Math.min(box.right, x));
    const dy = y - Math.max(box.top, Math.min(box.bottom, y));
    return dx*dx + dy*dy < (ring.width / 2 + 1)**2;
  }
  const neutral = controller.querySelector('.port[data-source="neutral"]');
  const railX = centerX(rect(neutral));
  for (const node of com) {
    const box = rect(node);
    if (!inside(box, body, 2) || !inside(box, board) || box.right >= railX - 2 ||
      ports.some(port => overlap(box, port)) || all.some(other => other !== node && overlap(box, rect(other)))) {
      problems.push('共用端文字碰到框、接點、母線或其他文字：' + node.textContent);
    }
  }
  for (const node of all.filter(el => /紅線 L′ 接點|輸入見布局/.test(el.textContent))) {
    const box = rect(node);
    if (!inside(box, board) || box.right >= railX - 2 || ports.some(p => touchesRing(box, p))) {
      problems.push('輸入說明碰到接點或中性線：' + node.textContent);
    }
  }
  const expected = {live: /110/, neutral: /0\s*V/, unknown: /未定/, backfeed: /注意/, fault: /注意/, 'possible-live': /注意/};
  const readings = [];
  for (const [i, source] of sources.entries()) {
    const port = controller.querySelector('.port[data-source="' + source + '"]');
    const name = controller.querySelector('[data-output-label="' + source + '"]') || byText(names[i]);
    const value = controller.querySelector('[data-output-state="' + source + '"]') || port.previousElementSibling;
    if (!name || !value || !expected[port.dataset.potential]?.test(value.textContent)) {
      problems.push('缺輸出名稱或電位 ' + source); continue;
    }
    for (const node of [name, value]) {
      const box = rect(node);
      if (Math.abs(centerX(box) - centerX(rect(port))) > 1 || !inside(box, board) ||
        ports.some(p => overlap(box, p)) || all.some(other => other !== node && overlap(box, rect(other)))) {
        problems.push(source + ' 未對準端子、已被遮擋或碰到鄰字：' + node.textContent);
      }
    }
    readings.push({source, value:value.textContent, potential:port.dataset.potential, box:rect(value)});
  }
  for (let i = 1; i < readings.length; i++) {
    if (readings[i].box.left - readings[i-1].box.right < 3) problems.push('相鄰電位間距不足：' + readings[i].source);
  }
  return {problems, potentials:readings.map(v => v.potential)};
}

async function checkMobileWiring({page, frame, check, width, evidence}) {
  const prefix = '1.5m' + width;
  const issue = frame.locator('#wiring-issues-list');
  const summary = frame.locator('#circuit-diagnostics > summary');
  const pairs = [['ic:white', 'lamp:g1:a']];
  await importWiringFixture(page, frame, pairs);
  await frame.getByText('1 組需檢查', {exact:true}).first().waitFor({state:'attached'});
  await frame.locator('#controller').scrollIntoViewIfNeeded();
  const unpowered = await frame.evaluate(measureController);
  check(prefix + 'a', width + 'px 共用端及未定輸出可逐一辨讀', unpowered.problems.length === 0 && unpowered.potentials.every(p => p === 'unknown'), unpowered);
  const flow = () => frame.evaluate(() => {
    const rect = e => e.getBoundingClientRect();
    const board = rect(document.querySelector('#board'));
    const diagnostics = document.querySelector('#circuit-diagnostics');
    const summary = diagnostics.querySelector('summary');
    const controls = [document.querySelector('#wiring-issues-button'), document.querySelector('#wiring-issues-list'), summary];
    // WebKit can report layout bounds for unpainted children of a closed details.
    const visible = controls.filter(node => node === summary || diagnostics.open || !diagnostics.contains(node))
      .map(rect).filter(r => r.height && r.width);
    return {clear: visible.every(r => r.bottom <= board.top + 1), singleCount: diagnostics.querySelector('summary').textContent.includes('1 組需檢查'),
      fits: document.documentElement.scrollWidth <= innerWidth && board.right <= innerWidth + 1};
  });
  const closed = await flow();
  check(prefix + 'b', width + 'px 診斷提示在圖外且圖面完整', closed.clear && closed.singleCount && closed.fits, closed);
  if (evidence) await evidence('closed', page, frame);
  await summary.click();
  if (await issue.isVisible()) {
    const expanded = await flow();
    check(prefix + 'c', width + 'px 診斷清單展開後不蓋到接線', expanded.clear, expanded);
    if (evidence) await evidence('open', page, frame);
    await issue.locator('[data-issue-locate="g1"]').click();
    const selected = frame.locator('#board [data-edit-lamp="g1"]');
    await selected.waitFor({state:'visible'});
    const located = await selected.evaluate(el => el === document.activeElement && el.getAttribute('aria-pressed') === 'true');
    check(prefix + 'd', width + 'px 定位選取並聚焦燈具', located && !await issue.isVisible());
  } else {
    check(prefix + 'c', width + 'px 診斷檢視應直接列出可定位的燈具', false);
    await summary.click();
  }
  await importWiringFixture(page, frame, [['box:control','ic:red'], ['box:neutral','ic:neutral'], ...pairs], true);
  const powered = await frame.evaluate(measureController);
  check(prefix + 'e', width + 'px 供電後端子電位與輸出對應且仍可讀',
    powered.problems.length === 0 && powered.potentials.includes('live'), powered);
  if (evidence) await evidence('powered', page, frame);
  const tidy = frame.locator('#tidy-circuit');
  await tidy.click();
  await frame.waitForFunction(() => document.querySelector('#tidy-circuit').getAttribute('aria-pressed') === 'true');
  const organized = await frame.evaluate(measureController);
  check(prefix + 'f', width + 'px 整線後三個端子仍可辨讀', organized.problems.length === 0, organized);
  if (width === 390) {
    await page.setViewportSize({width:932, height:430});
    await frame.waitForFunction(() => innerWidth === 932 && document.querySelector('#circuit-diagnostics').open);
    const landscape = await frame.evaluate(() => {
      const list = document.querySelector('#wiring-issues-list');
      const a = list.getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect();
      return document.querySelectorAll('#wiring-issues-list').length === 1 && a.height > 0 &&
        (a.right <= b.left+1 || a.left >= b.right-1 || a.bottom <= b.top+1 || a.top >= b.bottom-1);
    });
    check(prefix + 'g', '橫向手機診斷清單在圖面外', landscape);
    if (evidence) await evidence('landscape', page, frame);
    await page.setViewportSize({width:390, height:844});
    await frame.waitForFunction(() => innerWidth === 390 && !document.querySelector('#circuit-diagnostics').open);
    check(prefix + 'h', '回到直向後仍只有一份診斷清單', await frame.locator('#circuit-diagnostics #wiring-issues-list').count() === 1
      && await frame.locator('#wiring-issues-list').count() === 1);
  }
}

module.exports = {importWiringFixture, measureController, checkMobileWiring};
