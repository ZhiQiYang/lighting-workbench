// 階段 3。用同一份預設專案在 1440×900 量測各頁的常駐文字與介面色彩。
// v4.24 的基線用本檔相同的 inspect 函式取得。元件與圖面的實物配色依 D15 單獨處理。
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const views = [
  { id: 'layout', label: '燈具布局', before: [26, 15], ready: '#plan [data-item="lamp:g2"]',
    drawer: '[data-side-panel]', close: '#layout-drawer-close' },
  { id: 'space', label: '房間建模', before: [29, 13], ready: '#space-scene [data-space-wall]',
    drawer: '[data-side-panel]', close: '#space-inspector-close' },
  { id: 'panel', label: '配電盤', before: [9, 16], ready: '#panel-board [data-part="d1"]',
    drawer: '.panel-inspection', close: '#panel-drawer-close' },
];
const palette = new Set(['07111e', '0f1d2e', '182b42', '2a4365', 'f8fafc', 'a8c0d8',
  '38bdf8', '041e2e', '0e314b', 'ef4444', 'fca5a5', '3f1419', '64748b',
  'f43f5e', '3b82f6', 'facc15', '34d399', 'fde047']);

function inspect() {
  // 以裁切後的可見範圍計數。抽屜、捲動區和收合的 details 都不可留下隱形樣本。
  function visible(el) {
    if (el.closest('svg,canvas,.panel-thumb,.sr-only,[inert]') ||
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    let left = Math.max(0, r.left), right = Math.min(innerWidth, r.right);
    let top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom);
    for (let p = el.parentElement; p && right - left >= 2 && bottom - top >= 2; p = p.parentElement) {
      const css = getComputedStyle(p), box = p.getBoundingClientRect();
      if (['auto', 'scroll', 'hidden', 'clip'].includes(css.overflowX)) {
        left = Math.max(left, box.left); right = Math.min(right, box.right);
      }
      if (['auto', 'scroll', 'hidden', 'clip'].includes(css.overflowY)) {
        top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
      }
    }
    return right - left >= 2 && bottom - top >= 2;
  }
  const colors = new Set(), sizes = new Set(), labels = [];
  function add(paint) {
    const channels = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(paint);
    if (!channels) { colors.add(paint); return; }
    if (channels[4] === '0') return;
    colors.add(channels.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join(''));
  }
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const css = getComputedStyle(el);
    const ownText = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent.trim()).join(' ').trim();
    if (ownText && parseFloat(css.fontSize) > 0) {
      add(css.color);
      sizes.add(css.fontSize);
      if (!el.closest('button,a,summary,[role=button]')) labels.push(ownText);
    }
    add(css.backgroundColor);
    for (const edge of ['Top', 'Left', 'Right', 'Bottom']) {
      if (parseFloat(css['border' + edge + 'Width']) && !['none', 'hidden'].includes(css['border' + edge + 'Style'])) add(css['border' + edge + 'Color']);
    }
  }
  return { colors: [...colors], sizes: [...sizes], labels };
}

async function exerciseTools(id, frame) {
  if (id === 'layout') {
    await frame.locator('#configuration > summary').click();
    assert.ok(await frame.locator('#configuration').evaluate(el => el.open));
    await frame.locator('#configuration > summary').click();
    await frame.locator('#plan-lamps').click();
    await frame.locator('#paint-tools [data-paint-source="blue"]').waitFor();
  } else if (id === 'space') {
    await frame.locator('#space-room-inspect').click();
    await frame.locator('#space-openings-tab').click();
    await frame.locator('#space-openings-panel').waitFor();
    await frame.locator('#space-room-tab').click();
    await frame.locator('#space-room-panel').waitFor();
  } else {
    await frame.locator('#panel-library-menu > summary').click();
    await frame.locator('#panel-add-breaker').waitFor();
    await frame.locator('#panel-library-menu > summary').click();
    await frame.locator('#panel-config').click();
    await frame.locator('#panel-outlet-side').waitFor();
  }
}

async function run(target) {
  if (!target) throw Error('請指定 HTML 路徑');
  const browser = await chromium.launch();
  let passed = 0, failed = 0;
  async function check(id, title, fn) {
    try { await fn(); console.log('PASS ' + id + ' ' + title); passed++; }
    catch (e) { console.log('FAIL ' + id + ' ' + title + ' → ' + e.message.replace(/\s+/g, ' ').slice(0, 350)); failed++; }
  }
  try {
    for (const view of views) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-TW' });
      try {
        const page = await ctx.newPage();
        page.setDefaultTimeout(2800);
        await page.goto(pathToFileURL(resolve(target)).href);
        const layout = page.frameLocator('#layout-frame');
        await layout.locator('#plan [data-item="lamp:g1"]').waitFor();
        if (view.id !== 'layout') await layout.locator('.studio-nav a').filter({ hasText: view.label }).click();
        const frame = page.frame({ name: view.id + '-frame' });
        await frame.locator(view.ready).first().waitFor({ state: 'attached' });
        await frame.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const ui = await frame.evaluate(inspect);
        const id = view.id + '-', prefix = view.label + ' ';
        await check(id + '1', prefix + '預設常駐標籤與色彩都較 v4.24 少', () => {
          const measured = ui.labels.length + ' 個標籤、' + ui.colors.length + ' 種色彩';
          assert.ok(ui.labels.length > 0 && ui.labels.length < view.before[0] && ui.colors.length > 0 && ui.colors.length < view.before[1],
            '實測 ' + measured + '，基線 ' + view.before.join(' / '));
          console.log('   ' + view.label + ' ' + measured + '，v4.24 為 ' + view.before.join(' / '));
        });
        await check(id + '2', prefix + '可見介面使用定稿色票與指定字級', () => {
          const extraColors = ui.colors.filter(c => !palette.has(c));
          const extraSizes = ui.sizes.filter(s => !['12px','14px','16px','18px','22px'].includes(s));
          assert.ok(ui.sizes.length && !extraColors.length && !extraSizes.length,
            '色票外 ' + extraColors.join('、') + '；字級外 ' + extraSizes.join('、'));
        });
        await check(id + '3', prefix + '預設收合，選圖上物件可檢視，關閉後回到圖面', async () => {
          const drawer = frame.locator(view.drawer);
          assert.equal(await drawer.isVisible(), false, '未選物件時右欄已顯示');
          let object = frame.locator(view.ready).first();
          if (view.id === 'space') object = frame.locator('#space-scene [data-space-wall][role=button]').first();
          if (view.id === 'layout') await object.click();
          else { await object.focus(); await object.press('Enter'); }
          await drawer.waitFor();
          const content = await drawer.innerText();
          const expected = {layout:/燈具\s*2/, space:/牆|房間/, panel:/總開關|分路|斷路器/};
          assert.match(content, expected[view.id]);
          await frame.locator(view.close).click();
          await drawer.waitFor({ state: 'hidden' });
        });
        await check(id + '4', prefix + '既有設定與編輯工具可以操作', () => exerciseTools(view.id, frame));
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  console.log(passed + ' 項通過，' + failed + ' 項未通過');
  process.exitCode = failed ? 1 : 0;
}
run(process.argv[2]).catch(error => { console.error('FAIL RUN ' + error.message); process.exitCode = 1; });
