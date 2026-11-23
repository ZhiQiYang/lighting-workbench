// 階段 1「接線圖套用定稿設計」驗收。
// 用法：node tests/verify-wiring-design.js app/lighting-layout-vX.XX.html
const { chromium } = require('playwright');
const path = require('path');

const PALETTE = new Set([
  '#07111e', '#0f1d2e', '#182b42', '#2a4365', '#f8fafc', '#a8c0d8',
  '#38bdf8', '#041e2e', '#0e314b', '#ef4444', '#fca5a5', '#3f1419',
  '#f43f5e', '#3b82f6', '#facc15', '#34d399', '#64748b', '#fde047',
  'transparent'
]);

(async () => {
  const src = path.resolve(process.argv[2] || '');
  if (!process.argv[2]) { console.error('用法：node verify-wiring-design.js <html 檔>'); process.exit(2); }
  const results = [];
  const check = (id, name, pass, detail = '') => results.push({ id, name, pass: !!pass, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  const errors = [];
  const browser = await chromium.launch();
  const open = async viewport => {
    const context = await browser.newContext({ viewport, isMobile: viewport.width <= 430, hasTouch: viewport.width <= 430 });
    await context.route('**/*', route => /^(file|blob|data|about):/.test(route.request().url()) ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error).slice(0, 160)));
    await page.goto('file://' + src); await page.waitForTimeout(2500);
    let frame = page.frame({ name: 'layout-frame' });
    await frame.locator('.studio-nav a', { hasText: '接線圖' }).first().click(); await page.waitForTimeout(2500);
    return { page, frame: page.frame({ name: 'simulator-frame' }), context };
  };
  const safe = async (id, name, fn) => { try { await fn(); } catch (error) { check(id, name, false, '腳本無法完成：' + String(error).split('\n')[0].slice(0, 160)); } };

  await safe('D1', '桌面定稿規則', async () => {
    const { frame, context } = await open({ width: 1440, height: 900 });
    const m = await frame.evaluate(palette => {
      const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity !== 0; };
      const hex = value => { const match = String(value).match(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/); return match ? '#' + match.slice(1).map(n => (+n).toString(16).padStart(2, '0')).join('') : value.toLowerCase(); };
      const colors = new Set(), sizes = new Set(), weights = new Set();
      for (const e of document.body.querySelectorAll('*')) if (visible(e)) {
        const s = getComputedStyle(e);
        [s.color, s.backgroundColor, s.borderTopColor].forEach(c => { if (c && c !== 'rgba(0, 0, 0, 0)') colors.add(hex(c)); });
        if (Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) { sizes.add(Math.round(parseFloat(s.fontSize))); weights.add(+s.fontWeight); }
      }
      const rect = selector => { const e = document.querySelector(selector); if (!e || !visible(e)) return null; const r = e.getBoundingClientRect(); return { l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height }; };
      const overlap = (a,b) => a && b && Math.min(a.r,b.r) > Math.max(a.l,b.l) && Math.min(a.b,b.b) > Math.max(a.t,b.t);
      const canvas = rect('[data-wiring-canvas]'), header = rect('.studio-header'), left = rect('[data-floating-left]'), top = rect('[data-floating-top]'), bottom = rect('[data-floating-bottom]');
      return { badColors:[...colors].filter(c => !palette.includes(c)), sizes:[...sizes], weights:[...weights], canvas, header, floats:[left,top,bottom], overlap:overlap(left,top)||overlap(left,bottom)||overlap(top,bottom),
        voltageBadges:document.querySelectorAll('[data-voltage-badge]').length, segmentTiles:document.querySelectorAll('[data-segment-result-tile]').length,
        issueCount:+(document.querySelector('[data-issue-count]')?.textContent.match(/\d+/)?.[0] || 0), issueCards:document.querySelectorAll('[data-wiring-issue]').length,
        issueButtonVisible:visible(document.querySelector('[data-issue-list-button]') || document.createElement('i')),
        drawerVisible:visible(document.querySelector('[data-fixture-drawer]') || document.createElement('i')) };
    }, [...PALETTE]);
    check('1.2a', '接線圖可見介面與圖面只使用規格色票', m.badColors.length === 0, m.badColors.slice(0, 12));
    check('1.2b', '字級只用 12、14、16、18、22px', m.sizes.length > 0 && m.sizes.every(n => [12,14,16,18,22].includes(n)), m.sizes);
    check('1.2c', '字重只用 400、700', m.weights.length > 0 && m.weights.every(n => n === 400 || n === 700), m.weights);
    check('1.3a', '圖面高度至少為視窗高度減頁首', m.canvas && m.header && m.canvas.h >= 900 - m.header.h - 1, m);
    check('1.3b', '左、上、底三個浮動區存在且互不重疊', m.floats.every(Boolean) && !m.overlap, m.floats);
    check('1.5a', '一般檢視沒有常駐電壓徽章與每段結果方塊', m.voltageBadges === 0 && m.segmentTiles === 0, m);
    check('1.5b', '問題數量等於問題燈數，沒有問題時入口隱藏', m.issueCount === m.issueCards && (m.issueCount > 0 || !m.issueButtonVisible), m);
    check('1.6a', '沒有選取燈具時右側抽屜不可見', !m.drawerVisible, m.drawerVisible);

    const lamp = frame.locator('#board [data-edit-lamp], [data-wiring-fixture]').first();
    await lamp.click(); await frame.waitForTimeout(400);
    const selected = await frame.evaluate(() => { const d=document.querySelector('[data-fixture-drawer]'), l=document.querySelector('#board [data-edit-lamp].is-selected, [data-wiring-fixture][aria-selected=true]'); const dr=d?.getBoundingClientRect(), lr=l?.getBoundingClientRect(); return { drawer:!!(d&&d.offsetParent), lamp:!!l, fullyVisible:!!(lr&&lr.left>=0&&lr.right<=innerWidth-(dr?.width||0)&&lr.top>=0&&lr.bottom<=innerHeight), fields:['[data-fixture-status]','[data-output-choice]','[data-terminal-details]','[data-segment-states]','[data-fixture-settings]'].every(s=>d?.querySelector(s)) }; });
    check('1.6b', '點燈後抽屜滑出、內容完整且燈仍在可見圖面', selected.drawer && selected.lamp && selected.fullyVisible && selected.fields, selected);
    await context.close();
  });

  await safe('D2', '電線狀態、問題定位、整線與鍵盤', async () => {
    const { page, frame, context } = await open({ width: 1440, height: 900 });
    const wire = await frame.evaluate(() => ({
      missingBFlows: document.querySelectorAll('[data-missing-b] .flow-stream, [data-missing-b-flow]').length,
      idleOpacity: Array.from(document.querySelectorAll('[data-wire-state="idle"]')).every(e => Math.abs(+getComputedStyle(e).opacity - .28) < .02),
      stateKinds: new Set(Array.from(document.querySelectorAll('[data-wire-state]')).map(e=>e.getAttribute('data-wire-state'))).size
    }));
    check('1.4a', '缺 B 端燈具的 A 端線沒有流動光點', wire.missingBFlows === 0, wire);
    check('1.4b', '電線有 current／voltage／idle 三態，idle 透明度為 0.28', wire.stateKinds === 3 && wire.idleOpacity, wire);
    // 建立一個客觀的缺 B 端案例，避免驗收依賴預設專案剛好已有故障。
    const returnTerminal = frame.locator('#board [data-group="g3"][data-terminal="b"]').first();
    if (await returnTerminal.count()) {
      await returnTerminal.click({ button: 'right', force: true });
      const remove = frame.getByRole('button', { name: /拔除.*B 端|拔除此支線/ }).first();
      if (await remove.count()) { await remove.click(); await frame.waitForTimeout(300); }
    }
    const issue = frame.locator('[data-issue-list-button]');
    if (await issue.count() && await issue.isVisible()) { await issue.click(); const locate=frame.locator('[data-issue-locate]').first(); await locate.click(); await frame.waitForTimeout(250); check('1.5c','問題清單的定位會選取對應燈具', await frame.locator('#board [data-edit-lamp].is-selected, [data-wiring-fixture][aria-selected=true]').count() === 1); }
    else check('1.5c', '問題清單的定位會選取對應燈具', false, '測試資料沒有可操作的問題入口');
    await page.keyboard.press('Escape');
    await frame.locator('#tidy-circuit').click(); await frame.waitForTimeout(400);
    const tidy = await frame.evaluate(() => ({ bridges:document.querySelectorAll('#board [data-wire-bridge]').length, taps:document.querySelectorAll('#board [data-net-tap]').length, trunks:document.querySelectorAll('#board [data-net-trunk]').length, order:document.querySelector('[data-trunk-order]')?.getAttribute('data-trunk-order') }));
    check('1.7', '整線主幹由右到左白、藍、黃且沒有跨線拱橋', tidy.taps>0 && tidy.trunks>=3 && tidy.bridges===0 && tidy.order==='white,blue,yellow', tidy);
    const keyboard = await frame.evaluate(() => Array.from(document.querySelectorAll('button,[data-edit-lamp],[data-wall-switch]')).filter(e=>e.offsetParent).every(e=>e.tabIndex>=0));
    check('1.9a', '燈、牆壁開關與所有可見按鈕都能用 Tab 聚焦', keyboard);
    await page.keyboard.press('Escape');
    check('1.9b', 'Esc 可關閉抽屜與對話框', await frame.locator('[data-fixture-drawer]:visible, dialog[open], [role=dialog]:visible').count()===0);
    await context.close();
  });

  await safe('M', '手機 390×844', async () => {
    const { frame, context } = await open({ width: 390, height: 844 });
    const m = await frame.evaluate(() => { const small=[]; for(const e of document.querySelectorAll('button,a[href],[role=button],[data-edit-lamp]')) if(e.offsetParent){const r=e.getBoundingClientRect();if(r.width<44||r.height<44)small.push((e.id||e.textContent.trim()).slice(0,20));} return { overflow:document.documentElement.scrollWidth-innerWidth, tidy:document.querySelector('#tidy-circuit')?.getAttribute('aria-pressed'), board:document.querySelector('#board')?.getBoundingClientRect().width, small }; });
    check('1.8a', '手機沒有橫向捲動且接線圖不超過螢幕', m.overflow<=0 && m.board<=390, m);
    check('1.8b', '手機一律啟用整線排法', m.tidy==='true', m.tidy);
    check('1.8c', '手機所有操作目標至少 44×44px', m.small.length===0, m.small.slice(0,10));
    await context.close();
  });

  await browser.close();
  check('E', '沒有 JavaScript 錯誤', errors.length === 0, errors.slice(0, 3));
  for (const r of results) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.id.padEnd(5) + r.name + (!r.pass && r.detail ? '  →  ' + r.detail : ''));
  const failed = results.filter(r => !r.pass).length;
  console.log('\n' + (results.length - failed) + ' 項通過，' + failed + ' 項未通過');
  process.exit(failed ? 1 : 0);
})();
