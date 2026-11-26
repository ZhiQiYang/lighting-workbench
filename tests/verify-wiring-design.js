// 接線圖定稿驗收。node tests/verify-wiring-design.js app/lighting-layout-v4.23-wiring-design.html
// 也可指定同一份應用的 HTTP URL，供瀏覽器環境診斷。
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const verifyInteractions = require('./wiring-design-interactions');
const {desktopLampGeometry,wheelToDesktopLamp} = require('./verify-review-wiring-drawer');

const PALETTE = [
  '07111e', '0f1d2e', '182b42', '2a4365', 'f8fafc', 'a8c0d8',
  '38bdf8', '041e2e', '0e314b', 'ef4444', 'fca5a5', '3f1419',
  'f43f5e', '3b82f6', 'facc15', '34d399', '64748b', 'fde047',
  '0b1a2b', '3b2a00', // 規格第 5 節，白線與黃線上的流動光點。
];

// 只量畫面真的畫出的文字、外框和 SVG 圖元。透明的點擊區及 SVG 定義沒有自己的顏色。
function inspectStyles({palette,reviewRedesign}) {
  const colors = new Map();
  const sizes = new Set();
  const weights = new Set();
  const radii = new Set();
  function color(value, element, paint) {
    for (const match of value.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)) {
      if (match[4] !== undefined && Number(match[4]) === 0) continue;
      const rgb = match.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join('');
      // D25／D29 的 01 修正稿指定 IC 黑入與 COM 接點使用深底與灰框。
      const icPin = element.localName === 'circle' &&
        element.nextElementSibling?.matches('path[data-wire-role="ic-black"],path[data-wire-role="ic-common"]');
      if (icPin && ((paint === 'fill' && rgb === '1e293b') || (paint === 'stroke' && rgb === '94a3b8'))) continue;
      // 01's desktop controller uses this 2px equipment outline in both diagram modes.
      if (reviewRedesign && rgb==='3b5578' && paint==='stroke' &&
          element.matches('#board #controller[data-desktop-ic] .controller-body > rect:first-child') &&
          parseFloat(getComputedStyle(element).strokeWidth)===2) continue;
      if (!palette.includes(rgb)) colors.set(rgb, element.id || element.localName);
    }
  }
  for (const element of document.body.querySelectorAll('*')) {
    if (element.closest('defs, clipPath, .sr-only, [hidden]') ||
        !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if ((box.width === 0 && box.height === 0) || box.right < 0 || box.bottom < 0 ||
        box.left >= innerWidth || box.top >= innerHeight) continue;
    const style = getComputedStyle(element);
    const svg = element instanceof SVGElement;
    const hasText = [...element.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (hasText && (!svg || element.matches('text,tspan'))) {
      sizes.add(style.fontSize);
      weights.add(style.fontWeight);
      if (!svg) color(style.color, element);
    }
    if (svg) {
      if (box.width > 0 && box.height > 0 && element.matches('rect,circle,ellipse,polygon,polyline,path,text,tspan') && Number(style.fillOpacity) > 0) {
        color(style.fill, element, 'fill');
      }
      if (element.matches('rect,circle,ellipse,polygon,polyline,path,text,tspan,line') &&
          Number(style.strokeOpacity) > 0 && parseFloat(style.strokeWidth) > 0) color(style.stroke, element, 'stroke');
      continue;
    }
    color(style.backgroundColor, element);
    color(style.backgroundImage, element);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(style['border' + side + 'Width']) > 0) color(style['border' + side + 'Color'], element);
    }
    for (const corner of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) {
      const value = style['border' + corner + 'Radius'];
      if (value !== '0px' && !(value === '50%' && Math.abs(box.width - box.height) <= 1)) radii.add(value);
    }
  }
  return { colors: [...colors].map(([rgb, el]) => '#' + rgb + ' (' + el + ')'), sizes: [...sizes], weights: [...weights], radii: [...radii] };
}

function inspectCanvas() {
  const box = selector => {
    const element = document.querySelector(selector);
    if (element?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      const r = element.getBoundingClientRect();
      if (r.width && r.height) return r.toJSON();
    }
    return null;
  };
  return {
    width: innerWidth, height: innerHeight,
    header: box('.studio-header'), canvas: box('#board-shell'),
    docks: [box('[data-tool-rail]'), box('[data-canvas-config]'), box('[data-power-bar]')],
    overflowY: document.documentElement.scrollHeight - innerHeight,
  };
}

function inspectPhone() {
  const shell = document.querySelector('#board-shell');
  const board = document.querySelector('#board');
  const bounds = board.getBoundingClientRect();
  const small = [];
  for (const el of document.querySelectorAll('button, summary, .studio-nav a[href], [role="button"]')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (rect.width + 0.01 < 44 || rect.height + 0.01 < 44) {
      small.push((el.id || el.getAttribute('aria-label') || el.textContent.trim()) +
        ' ' + Math.round(rect.width) + '×' + Math.round(rect.height));
    }
  }
  return {
    width: innerWidth, documentWidth: document.documentElement.scrollWidth, boardLeft: bounds.left,
    boardRight: bounds.right, canvasOverflow: shell.scrollWidth - shell.clientWidth,
    tidy: document.querySelector('#tidy-circuit')?.getAttribute('aria-pressed'),
    small,
  };
}

function inAllowed(values, allowed) {
  assert.ok(values.length > 0, '畫面找不到可量測樣本');
  const unexpected = values.filter(value => !allowed.includes(value));
  assert.equal(unexpected.length, 0, '規格外的值 ' + unexpected.join('、'));
}

async function run(target) {
  if (!target) throw new Error('請提供 HTML 檔案路徑或本機測試 URL');
  const url = /^https?:\/\//.test(target) ? new URL(target) : pathToFileURL(resolve(target));
  const version = /(?:^|\/)lighting-layout-v(\d+)\.(\d+)/.exec(url.pathname);
  const reviewRedesign = !version || Number(version[1])>4 || (Number(version[1])===4 && Number(version[2])>=30);
  const browser = await chromium.launch();
  const results = [];
  const errors = [];
  async function check(id, title, fn) {
    try {
      await fn();
      results.push({ id, title, passed: true });
    } catch (e) {
      results.push({ id, title, passed: false, detail: e.message.replace(/\s+/g, ' ').slice(0, 300) });
    }
  }
  async function openWiring(viewport = { width: 1440, height: 900 }) {
    const context = await browser.newContext({ viewport });
    context.setDefaultTimeout(5000);
    try {
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', dialog => dialog.accept());
      await seedLegacyWorkbench(page);
      await page.goto(url.href);
      const layout = page.frameLocator('iframe#layout-frame');
      await layout.locator('.studio-nav a').filter({ hasText: '接線圖' }).first().click();
      await page.frameLocator('iframe#simulator-frame').locator('#board [data-edit-lamp]').first().waitFor();
      return { page, frame: page.frame({ name: 'simulator-frame' }), context };
    } catch (err) {
      await context.close();
      throw err;
    }
  }
  try {
    const desktop = await openWiring();
    const styles = await desktop.frame.evaluate(inspectStyles, {palette:PALETTE,reviewRedesign});
    await check('S1', '介面、圖面與線路使用定稿色票', () => {
      assert.equal(styles.colors.length, 0, styles.colors.slice(0, 12).join('、'));
    });
    await check('S2', '可見文字使用五種指定字級', () => inAllowed(styles.sizes, ['12px', '14px', '16px', '18px', '22px']));
    await check('S3', '可見文字字重為 400 或 700', () => inAllowed(styles.weights, ['400', '700']));
    await check('S4', '面板和按鈕使用規格圓角', () => inAllowed(styles.radii, ['6px', '12px', '16px', '999px']));
    const canvas = await desktop.frame.evaluate(inspectCanvas);
    await check('L1', '桌面圖面從 56px 頁首下方延伸到視窗底部', () => {
      const { header, canvas: area, width, height } = canvas;
      assert.ok(header && area);
      assert.ok(Math.abs(header.height - 56) <= 1, '頁首高度 ' + header.height);
      assert.ok(Math.abs(area.top - header.bottom) <= 1 && Math.abs(area.bottom - height) <= 1 &&
        area.height >= height - header.height - 1 && area.width >= width - 1,
        '圖面 ' + JSON.stringify(area));
      assert.ok(canvas.overflowY <= 1, '整頁垂直溢出 ' + canvas.overflowY);
    });
    await check('L2', '左工具列、上方設定列和底部段位列都在圖面內且互不重疊', () => {
      const { canvas: area, docks } = canvas;
      assert.ok(area && docks.every(Boolean), '找不到三個可見工具區');
      for (const [i, dock] of docks.entries()) {
        assert.ok(dock.left >= area.left - 1 && dock.top >= area.top - 1 &&
          dock.right <= area.right + 1 && dock.bottom <= area.bottom + 1,
          '第 ' + (i + 1) + ' 個工具區超出圖面');
        for (const other of docks.slice(i + 1)) {
          assert.ok(dock.right <= other.left || other.right <= dock.left ||
            dock.bottom <= other.top || other.bottom <= dock.top, '工具區重疊');
        }
      }
    });
    await check('L3', reviewRedesign ? '24 盞燈實際大小，捲至末排，手動縮小後可回 100%' :
      '24 盞燈預設可讀，圖內可捲到最後一排，全圖可看到首尾', async () => {
      const { page, frame } = desktop;
      await frame.evaluate(() => parent.LightingProjectHost.update(project => {
        project.layout = LayoutModel.resizeLampCount(project.layout, 24).state;
      }));
      const board = frame.locator('#board');
      const first = board.locator('[data-edit-lamp="g1"]');
      const last = board.locator('[data-edit-lamp="g24"]');
      await last.waitFor({ state: 'attached' });
      if(reviewRedesign) {
        const top=await first.evaluate(desktopLampGeometry), end=await last.evaluate(desktopLampGeometry);
        const oneToOne=m=>Math.abs(m.scale-1)<=.01 && Math.abs(m.viewBoxScale-1)<=.01;
        assert.ok(top.complete && top.width>=96 && oneToOne(top),'首盞應在實際大小下清晰且可操作 '+JSON.stringify(top));
        assert.ok(end.below,'24 盞的末燈應在圖面可視區下方');
        const reached=await wheelToDesktopLamp(page,last);
        assert.ok(oneToOne(reached),'捲動後比例不變');
        assert.equal(await frame.evaluate(()=>scrollY),0);
        assert.equal(await page.evaluate(()=>scrollY),0);
        await frame.getByRole('button',{name:'縮小接線圖'}).click();
        const zoomed=await first.evaluate(desktopLampGeometry);
        assert.ok(zoomed.scale<.99 && zoomed.scale>=.69 && Math.abs(zoomed.viewBoxScale-zoomed.scale)<=.01,
          '手動縮小應有實際比例變化 '+JSON.stringify(zoomed));
        const reset=frame.getByRole('button',{name:'實際大小',exact:true});
        await reset.focus();await page.keyboard.press('Enter');
        const restored=await first.evaluate(desktopLampGeometry);
        assert.ok(oneToOne(restored),'實際大小鍵應回到 100% '+JSON.stringify(restored));
        assert.equal(await frame.locator('#circuit-zoom-value').textContent(),'100%');
        return;
      }
      const bounds = await board.boundingBox();
      const top = await first.boundingBox();
      assert.ok(top.width >= 96 && top.y >= bounds.y && top.y + top.height <= bounds.y + bounds.height,
        '第一盞燈的可見尺寸或位置不符 ' + JSON.stringify(top));
      assert.ok((await last.boundingBox()).y >= bounds.y + bounds.height, '長圖預設被縮成全圖');
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 10000);
      await frame.waitForFunction(() => {
        const r = document.querySelector('#board [data-edit-lamp="g24"]').getBoundingClientRect();
        const box = document.querySelector('#board').getBoundingClientRect();
        return r.top >= box.top && r.bottom <= box.bottom;
      }, null, { timeout: 2500 });
      assert.equal(await frame.evaluate(() => window.scrollY), 0);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      await frame.locator('#circuit-fit-view').click();
      assert.ok((await first.boundingBox()).y >= bounds.y);
      const end = await last.boundingBox();
      assert.ok(end.y + end.height <= bounds.y + bounds.height);
    });
    await desktop.context.close();
    const mobile = await openWiring({ width: 390, height: 844 });
    const phone = await mobile.frame.evaluate(inspectPhone);
    await check('M1', '390px 手機預設使用整線且不能切回一般排法', async () => {
      assert.equal(phone.tidy, 'true', '整線未啟用');
      const tidy = mobile.frame.locator('#tidy-circuit');
      if (await tidy.isVisible() && await tidy.isEnabled()) await tidy.click();
      assert.equal(await tidy.getAttribute('aria-pressed'), 'true', '按整線後退出手機排法');
    });
    await check('M2', '390px 手機接線圖符合螢幕寬度，整頁及圖面無橫向捲動', () => {
      assert.ok(phone.documentWidth <= phone.width + 1 && phone.canvasOverflow <= 1 &&
        phone.boardLeft >= -1 && phone.boardRight <= phone.width + 1, JSON.stringify(phone, ['width', 'documentWidth', 'canvasOverflow', 'boardLeft', 'boardRight']));
    });
    await check('M3', '手機上顯示的按鈕至少 44×44px', () => {
      assert.equal(phone.small.length, 0, phone.small.slice(0, 8).join('、'));
    });
    await mobile.context.close();
    await verifyInteractions({ openWiring, check, reviewRedesign });
    await check('E', '接線圖操作無 JavaScript 錯誤', () => assert.equal(errors.length, 0, errors.join('、')));
  } finally {
    await browser.close();
  }
  for (const r of results) {
    console.log((r.passed ? 'PASS ' : 'FAIL ') + r.id + ' ' + r.title + (r.passed ? '' : ' → ' + r.detail));
  }
  const failed = results.filter(r => !r.passed).length;
  console.log(results.length - failed + ' 項通過，' + failed + ' 項未通過');
  process.exitCode = failed ? 1 : 0;
}

run(process.argv[2]).catch(err => {
  console.error('FAIL RUN 接線圖驗收無法完成 → ' + err.message);
  process.exitCode = 1;
});
