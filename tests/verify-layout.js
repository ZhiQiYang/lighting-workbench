// 版面重排的驗收腳本。用法：
//   node verify-layout.js 路徑/輸出的單一檔案.html            （三頁都檢查）
//   node verify-layout.js 路徑/輸出的單一檔案.html A          （只看燈具布局；B＝接線圖，C＝房間建模）
// 編號對應 LAYOUT-REWORK.md。最後會再跑一次同資料夾的 verify-ui.js，確認上一輪的 32 項沒有被弄壞。
const {seedLegacyWorkbench} = require('./existing-workbench');
const { chromium } = require('playwright');
const path = require('path');
const { spawnSync } = require('child_process');
const { suiteFailure } = require('./suite-result');

const PAGES = [
  { key: 'A', name: '燈具布局', frame: 'layout-frame', nav: null, view: '#plan-viewport', history: ['#undo', '#redo'], rail: ['#geometry-open', '#plan-lamps', '#move-lamps', '#start-wire', '#plan-goals', '#open-materials'] },
  { key: 'B', name: '接線圖', frame: 'simulator-frame', nav: '接線圖', view: '#board-shell', history: ['#undo', '#redo'], rail: ['#add-junction'] },
  { key: 'C', name: '房間建模', frame: 'space-frame', nav: '房間建模', view: '#space-viewport', history: ['#space-undo', '#space-redo'], rail: null, floats: ['#space-rotate-left', '#space-rotate-right', '#space-pan-mode', '#space-reset-view'] },
];

// 在頁面裡量版面。回傳各區塊的位置和幾個事實。
const measure = (cfg) => {
  const q = s => document.querySelector(s);
  const shown = e => { if (!e) return false; const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false; } return true; };
  const rect = e => { if (!shown(e)) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const mk = v => { const d = document.createElement('i'); d.style.color = 'var(' + v + ')'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
  const rail = q('[data-tool-rail]'), side = q('[data-side-panel]'), conf = q('[data-canvas-config]'), leg = q('[data-legend-toggle]');
  const solid = mk('--accent-solid');
  const filled = Array.from(document.querySelectorAll('button,a[href],[role=button]')).filter(e => shown(e) && !e.closest('dialog') && !e.disabled && getComputedStyle(e).backgroundColor === solid);
  return {
    vw: innerWidth, vh: innerHeight, scrollY: document.documentElement.scrollHeight - innerHeight, overflowX: document.documentElement.scrollWidth - innerWidth,
    header: rect(q('.studio-header')), view: rect(q(cfg.view)), rail: rect(rail), side: rect(side), bar: rect(q('[data-power-bar]')), config: rect(conf), legend: rect(leg),
    legendExpanded: leg ? leg.getAttribute('aria-expanded') : null,
    historyInHeader: cfg.history.map(s => { const e = q(s); return !!(e && shown(e) && e.closest('.studio-header')); }),
    railMissing: (cfg.rail || []).filter(s => { const e = q(s); return !(e && shown(e) && rail && rail.contains(e)); }),
    railSmall: rail ? Array.from(rail.querySelectorAll('button,a[href],summary')).filter(shown).map(e => { const r = e.getBoundingClientRect(); return { t: (e.id || e.textContent.trim()).slice(0, 14), w: Math.round(r.width), h: Math.round(r.height) }; }).filter(o => o.w < 44 || o.h < 44).map(o => o.t + ' ' + o.w + '×' + o.h) : [],
    railCount: rail ? Array.from(rail.querySelectorAll('button,a[href],summary')).filter(shown).length : 0,
    primary: filled.map(e => (e.id || e.textContent.trim()).slice(0, 12)),
    sheetFilled: filled.includes(q('[data-open-construction]')),
    spaceModes: Array.from(document.querySelectorAll('#space-view-modes button')).map(e => ({
      mode:e.dataset.spaceMode, label:e.innerText.trim(), pressed:e.getAttribute('aria-pressed'), filled:filled.includes(e)
    })),
    zoom: rect(q('.zoom-tools')), room: rect(q('#plan [data-room]')),
    wiringDrawing: rect(q('#board')), wiringCamera: rect(q('.circuit-camera-controls')),
    floats: (cfg.floats || []).map(s => { const e = q(s), v = q(cfg.view); if (!e || !shown(e) || !v) return s + ' 不見了'; const r = e.getBoundingClientRect(), b = v.getBoundingClientRect(); if (r.left < b.left - 2 || r.right > b.right + 2 || r.top < b.top - 2 || r.bottom > b.bottom + 2) return s + ' 不在圖面裡'; return r.width < 44 || r.height < 44 ? s + ' ' + Math.round(r.width) + '×' + Math.round(r.height) : ''; }).filter(Boolean),
    wallChips: side ? Array.from(side.querySelectorAll('[data-wall-chip]')).filter(shown).length : 0,
    linkCard: (() => { const e = q('[data-layout-link]'); return side && e && side.contains(e) && shown(e) ? Math.round(side.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom) : null; })(),
  };
};
const drawerFits = m => m.side && m.header && m.view && m.side.w >= 320 && m.side.w <= 400 &&
  m.side.y - m.header.b <= 28 && m.vh - m.side.b <= 28 && m.side.x >= m.view.r - 2;
const inside = (a, b, t = 2) => a && b && a.x >= b.x - t && a.y >= b.y - t && a.r <= b.r + t && a.b <= b.b + t;
const hit = (a, b) => a && b && a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
const same = (a, b) => a && b && ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - b[k]) <= 1);

(async () => {
  const src = path.resolve(process.argv[2] || ''); const only = (process.argv[3] || '').toUpperCase();
  if (!process.argv[2]) { console.error('用法：node verify-layout.js <html 檔> [A|B|C]'); process.exit(2); }
  const version = /^lighting-layout-v(\d+)\.(\d+)/.exec(path.basename(src));
  const wiringRedesign = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 23);
  const declutter = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 25);
  const reviewRedesign = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 30);
  const R = []; const check = (id, name, pass, detail) => R.push({ id, name, pass: !!pass, detail: detail === undefined ? '' : (typeof detail === 'string' ? detail : JSON.stringify(detail)) });
  const browser = await chromium.launch(); const errors = [];
  const open = async (vp) => { const ctx = await browser.newContext({ viewport: vp }); await ctx.route('**/*', r => { const u = r.request().url(); if (/^(file|blob|data|about):/.test(u)) r.continue(); else r.abort(); });
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(String(e).slice(0, 160))); page.on('dialog', d => d.accept());
    await seedLegacyWorkbench(page);
    await page.goto('file://' + src); await page.waitForTimeout(3000); return page; };
  const frameFor = async (page, cfg) => { if (cfg.nav) { const any = page.frames().find(f => /-frame$/.test(f.name()) && f.url() !== 'about:blank') || page.frame({ name: 'layout-frame' }); await page.frame({ name: 'layout-frame' }).locator('.studio-nav a', { hasText: cfg.nav }).first().click().catch(async () => { for (const f of page.frames()) { try { await f.locator('.studio-nav a', { hasText: cfg.nav }).first().click({ timeout: 1500 }); break; } catch (e) {} } }); await page.waitForTimeout(3500); } return page.frame({ name: cfg.frame }); };
  const safe = async (id, name, fn) => { try { await fn(); } catch (e) { check(id, name, false, '腳本無法完成這一步：' + String(e).split('\n')[0].slice(0, 140)); } };
  const pages = PAGES.filter(p => !only || p.key === only);

  for (const cfg of pages) {
    const K = cfg.key, N = cfg.name + ' ';
    // ── 1440 × 900 ──
    await safe(K + '0', N + '1440×900', async () => {
      const page = await open({ width: 1440, height: 900 }); const L = await frameFor(page, cfg); const m = await L.evaluate(measure, cfg);
      check(K + '1', N + '頁首只有一列（≤ 64px），復原和重做在頁首', m.header && m.header.h <= 64 && m.historyInHeader.every(Boolean), { 頁首高: m.header && m.header.h, 復原重做在頁首: m.historyInHeader });
      if (cfg.rail) {
        if (K === 'B' && wiringRedesign) {
          check('B2a', N + '工具列垂直置中浮在圖面左側', inside(m.rail, m.view) &&
            m.rail.w <= 76 && m.rail.h > m.rail.w && m.rail.x - m.view.x <= 24 &&
            Math.abs(m.rail.y + m.rail.h / 2 - (m.view.y + m.view.h / 2)) <= 2, m.rail);
        } else check(K + '2a', N + '左邊有直的工具列 [data-tool-rail]（寬 ≤ 76px、高 ≥ 畫面一半、貼左）', m.rail && m.rail.w <= 76 && m.rail.h >= m.vh * .5 && m.rail.x <= 24 && m.view && m.rail.r <= m.view.x + 2, m.rail);
        check(K + '2b', N + '工具列裡有這一頁的工具', m.rail && m.railMissing.length === 0 && m.railCount >= 2, m.railMissing.length ? '不在工具列裡：' + m.railMissing.join('、') : m.railCount + ' 顆');
        check(K + '2c', N + '工具列的按鈕至少 44×44px', m.rail && m.railSmall.length === 0, m.railSmall.slice(0, 6));
      } else {
        check(K + '2a', N + '這一頁沒有左邊工具列，圖面從左邊開始（距左緣 ≤ 24px）', !m.rail && m.view && m.view.x <= 24, { 工具列: m.rail, 圖面左緣: m.view && m.view.x });
        check(K + '2b', N + '旋轉、平移、重設視角浮在圖面裡，每顆至少 44×44px', m.floats.length === 0, m.floats);
      }
      check(K + '3a', N + '圖面緊接在頁首下面（中間不超過 28px）', m.view && m.header && m.view.y - m.header.b <= 28, m.view && m.header && (m.view.y - m.header.b) + 'px');
      check(K + '3b', N + '圖面高度 ≥ 畫面的 74%（1440×900 下 ≥ 666px）', m.view && m.view.h >= m.vh * .74, m.view && m.view.h + 'px');
      if (K === 'B' && wiringRedesign) {
        check('B4', N + '預設收起右側抽屜，圖面使用整個視窗寬度',
          !m.side && m.view && Math.abs(m.view.w - m.vw) <= 1, { 右欄: m.side, 圖面: m.view });
      } else if (!declutter || K === 'B') check(K + '4', N + '右欄 [data-side-panel]：寬 320–400、從頁首下面一路到底、在圖面右邊', m.side && m.side.w >= 320 && m.side.w <= 400 && m.header && m.side.y - m.header.b <= 28 && m.vh - m.side.b <= 28 && m.view && m.side.x >= m.view.r - 2, m.side);
      if (K === 'B' && reviewRedesign) {
        // 01 lines up the legend, segment dock and camera along the same bottom edge.
        const bottom = [m.legend, m.bar, m.wiringCamera];
        const regions = [...bottom, m.rail, m.wiringDrawing];
        const clear = regions.every(region => inside(region, m.view)) &&
          regions.every((region, i) => regions.slice(i + 1).every(other => !hit(region, other)));
        check('B5', N + '圖例、73px 段位列、縮放鍵同列且完整可見，與左工具及接線繪圖區互不遮擋',
          clear && m.scrollY <= 1 && m.view.b <= m.vh &&
          bottom.every(region => Math.abs(m.view.b - region.b - 14) <= 1) &&
          m.legend.r + 12 <= m.bar.x && m.bar.r + 12 <= m.wiringCamera.x &&
          Math.abs(m.legend.x - m.view.x - 16) <= 1 && Math.abs(m.view.r - m.wiringCamera.r - 16) <= 1 &&
          Math.abs(m.bar.x - m.view.x - 319) <= 2 && Math.abs(m.bar.w - 669) <= 2 && Math.abs(m.bar.h - 73) <= 1,
          { 圖例: m.legend, 段位列: m.bar, 縮放: m.wiringCamera, 左工具: m.rail, 接線繪圖: m.wiringDrawing, 工作區: m.view });
      } else if (K === 'B' && wiringRedesign) {
        check('B5', N + '開關列居中浮在圖面底部，高 ≤ 88px、不用捲就看得到',
          inside(m.bar, m.view) && m.bar.h <= 88 && m.view.b - m.bar.b <= 20 &&
          Math.abs(m.bar.x + m.bar.w / 2 - (m.view.x + m.view.w / 2)) <= 2, m.bar);
      } else check(K + '5', N + '開關列在圖面正下方、和圖面同寬、高 ≤ 88px、不用捲就看得到', m.bar && m.view && m.bar.h <= 88 && m.bar.b <= m.vh && m.bar.y >= m.view.b - 2 && Math.abs(m.bar.x - m.view.x) <= 6 && Math.abs(m.bar.r - m.view.r) <= 6, m.bar);
      check(K + '6a', N + '整頁不捲動', m.scrollY <= 1, m.scrollY + 'px');
      check(K + '7', N + '設定浮在圖面左上角 [data-canvas-config]', m.config && m.view && inside(m.config, m.view) && m.config.x - m.view.x <= 40 && m.config.y - m.view.y <= 40, m.config);
      check(K + '8', N + '圖例收成一顆按鈕 [data-legend-toggle]，預設收起，在圖面裡', m.legend && m.view && inside(m.legend, m.view) && m.legendExpanded === 'false', { 位置: m.legend, 展開: m.legendExpanded });
      if (K === 'C' && reviewRedesign) {
        const states = [];
        const views = ['3d','plan','elevation'];
        const labels = ['3D','平面','牆面正視'];
        for (const mode of [...views,'3d']) {
          if (states.length) await L.locator('#space-view-modes button[data-space-mode="'+mode+'"]').click();
          await L.locator('#space-scene .space-svg[data-space-mode="'+mode+'"]').waitFor();
          const group=L.locator('#space-view-modes');
          await group.evaluate(async element => {
            await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
            await Promise.allSettled(element.getAnimations({subtree:true}).map(animation => animation.finished));
          });
          const {primary,sheetFilled,spaceModes} = await L.evaluate(measure,cfg);
          const correct = primary.length === 2 && sheetFilled && spaceModes.length === 3 &&
            spaceModes.every((button,i) => button.mode === views[i] && button.label === labels[i] &&
              button.filled === (button.mode === mode) && button.pressed === String(button.mode === mode));
          states.push({mode,primary,spaceModes,correct});
        }
        check('C9', '房間建模 施工圖是唯一實心主要動作，三種視圖只有目前顯示的選項為實心', states.every(s => s.correct), states);
      } else check(K + '9', N + '實心的主要按鈕最多一顆', m.primary.length <= 1, m.primary);

      if (K === 'A') {
        const floats = [m.config, m.zoom, m.legend].filter(Boolean);
        check('A12', '燈具布局 「全圖」時，房間外框不被浮動控制蓋住', m.room && floats.length >= 2 && !floats.some(f => hit(f, m.room)), { 房間: m.room, 被蓋住: floats.filter(f => hit(f, m.room)).length });
        await L.locator('#plan [data-item="lamp:g2"]').click(); await page.waitForTimeout(600);
        const a = await L.evaluate(() => { const side = document.querySelector('[data-side-panel]'), ins = document.querySelector('[data-inspector]'); const ok = !!(ins && side && side.contains(ins) && ins.offsetParent !== null && ins.getBoundingClientRect().height > 40); return { ok, quick: ok && Array.from(ins.querySelectorAll('button')).some(b => /藍/.test(b.textContent)) }; });
        const m2 = await L.evaluate(measure, cfg);
        if (reviewRedesign) {
          const inspector = L.locator('[data-inspector]');
          const edit = inspector.getByRole('button', {name:'改接線',exact:true});
          const canEdit = await edit.isVisible();
          let draftActions = false;
          if (canEdit) {
            await edit.click();
            const cancel = inspector.getByRole('button',{name:'取消',exact:true});
            draftActions = await inspector.getByRole('button',{name:'藍',exact:true}).isVisible()
              && await inspector.getByRole('button',{name:'完成',exact:true}).isVisible() && await cancel.isVisible();
            if (await cancel.isVisible()) await cancel.click();
          }
          check('A10','燈具布局 選燈在右欄查看，按改接線後才可選藍並確認或取消',a.ok && !a.quick && canEdit && draftActions,{...a,canEdit,draftActions});
        } else {
          check('A10','燈具布局 選一盞燈後，它的操作出現在右欄 [data-inspector]（含快接按鈕）',a.ok && a.quick,a);
        }
        if (declutter) {
          check('A4', N + '預設收合右欄，選燈後在圖面右側展開 320–400px 的工具欄',
            !m.side && m.view && m.vw - m.view.r <= 28 && drawerFits(m2), { 預設: m.side, 選取: m2.side });
          const roomSizeUnchanged = m.room && m2.room && m.room.w === m2.room.w && m.room.h === m2.room.h;
          check('A11a', '燈具布局 選燈後圖面讓位，房間外框只可位移、大小不變且完整可見',
            roomSizeUnchanged && m2.side && m2.view && !hit(m2.side, m2.view) && m2.view.w < m.view.w && inside(m2.room, m2.view),
            { 選取前房間: m.room, 選取後房間: m2.room, 圖面: m2.view, 右欄: m2.side });
        } else check('A11a', '燈具布局 選一盞燈後，圖面和房間外框不變', same(m.view, m2.view) && same(m.room, m2.room), { 圖面: [m.view, m2.view], 房間: [m.room, m2.room] });
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        await L.locator('#plan-lamps').click(); await page.waitForTimeout(600);
        const p = await L.evaluate(() => { const e = document.querySelector('#paint-tools'); if (!e || e.offsetParent === null) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom) }; });
        const m3 = await L.evaluate(measure, cfg);
        check('A11b', '燈具布局 「整燈快接」的線色選項浮在圖面裡，圖面和房間外框不變', p && inside(p, m3.view) && same(m.view, m3.view) && same(m.room, m3.room), { 選項: p, 圖面: m3.view });
      }
      if (K === 'B') {
        const b1 = await L.evaluate(() => { const c = document.querySelector('#comparison'), side = document.querySelector('[data-side-panel]'); return !!(c && side && side.contains(c)); });
        await L.locator('#open-comparison').click(); await page.waitForTimeout(700);
        const b2 = await L.evaluate(() => { const c = document.querySelector('#comparison'); const r = c && c.getBoundingClientRect(); return { visible: !!(c && c.offsetParent !== null && r.height > 40 && r.top < innerHeight && r.bottom > 0), pageScroll: Math.round(scrollY) }; });
        if (wiringRedesign) {
          const dialog = L.getByRole('dialog').filter({ has: L.locator('#comparison') });
          const geometry = await dialog.boundingBox();
          const centered = geometry && Math.abs(geometry.x + geometry.width / 2 - m.vw / 2) <= 2 &&
            Math.abs(geometry.y + geometry.height / 2 - m.vh / 2) <= 2;
          check('B10', '接線圖 按「三段結果」會開啟置中對話框，表格可見且頁面不捲動',
            centered && b2.visible && b2.pageScroll === 0, { 對話框: geometry, ...b2 });
        } else check('B10', '接線圖 「三段結果」在右欄裡，按開關列的按鈕就看得到，頁面不捲動', b1 && b2.visible && b2.pageScroll === 0, { 在右欄: b1, ...b2 });
      }
      if (K === 'C') {
        const c1 = await L.evaluate(() => { const conf = document.querySelector('[data-canvas-config]'); const names = ['3D', '平面', '牆面正視']; const found = names.map(t => Array.from(document.querySelectorAll('button')).find(b => b.offsetParent !== null && b.textContent.trim() === t)); return { found: found.map(Boolean), inConfig: found.every(b => b && conf && conf.contains(b)) }; });
        check('C10', '房間建模 「3D｜平面｜牆面正視」在圖面左上角的浮動設定裡', c1.inConfig, c1);
        // D11：先開啟房間檢視，再用既有尺寸與內容門檻量測抽屜內的工具。
        if (declutter) await L.locator('#space-room-inspect').click();
        const inspected = declutter ? await L.evaluate(measure, cfg) : m;
        if (declutter) check('C4', N + '預設收合右欄，選取房間後在圖面右側展開 320–400px 的工具欄',
          !m.side && m.view && m.vw - m.view.r <= 28 && drawerFits(inspected), { 預設: m.side, 選取: inspected.side });
        check('C11', '房間建模 右欄用一排按鈕選牆面 [data-wall-chip]（每面牆一顆）', inspected.wallChips >= 4, inspected.wallChips + ' 顆');
        check('C12', '房間建模 「燈具布局連動」卡片 [data-layout-link] 釘在右欄最下面（距底 ≤ 24px）', inspected.linkCard !== null && inspected.linkCard <= 24, inspected.linkCard === null ? '找不到' : inspected.linkCard + 'px');
      }
      await page.context().close();
    });
    // ── 1366 × 768：小筆電 ──
    await safe(K + '6', N + '1366×768', async () => {
      const page = await open({ width: 1366, height: 768 }); const L = await frameFor(page, cfg); const m = await L.evaluate(measure, cfg);
      check(K + '3c', N + '小筆電 1366×768：圖面高度 ≥ 畫面的 70%（≥ 538px）', m.view && m.view.h >= m.vh * .7, m.view && m.view.h + 'px');
      check(K + '6b', N + '小筆電 1366×768：整頁不捲動，開關列看得到', m.scrollY <= 1 && m.bar && m.bar.b <= m.vh, { 捲動: m.scrollY, 開關列底: m.bar && m.bar.b });
      await page.context().close();
    });
    // ── 1000 × 800：窄的時候退回上下排，不能左右溢出 ──
    await safe(K + 'N', N + '1000×800', async () => {
      const page = await open({ width: 1000, height: 800 }); const L = await frameFor(page, cfg); const m = await L.evaluate(measure, cfg);
      check(K + 'N', N + '寬度 1000px 時沒有左右溢出', m.overflowX <= 0, m.overflowX + 'px');
      await page.context().close();
    });
  }
  await browser.close();
  check('E', '沒有 JavaScript 錯誤', errors.length === 0, errors.slice(0, 3));

  const key = id => id.replace(/\d+.*/, '') + String(parseInt(id.replace(/^\D+/, '')) || 0).padStart(3, '0') + id;
  R.sort((a, b) => key(a.id).localeCompare(key(b.id)));
  for (const r of R) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.id.padEnd(5) + r.name + (r.detail && !r.pass ? '  →  ' + r.detail : ''));
  const failed = R.filter(r => !r.pass).length; console.log('\n版面：' + (R.length - failed) + ' 項通過，' + failed + ' 項未通過');

  console.log('\n── 上一輪的 32 項（verify-ui.js）──');
  const old = spawnSync(process.execPath, [path.join(__dirname, 'verify-ui.js'), src], { encoding: 'utf8' });
  const lines = (old.stdout || '').trim().split('\n'); const bad = lines.filter(l => l.startsWith('FAIL'));
  console.log(bad.length ? bad.join('\n') : '（沒有 FAIL）'); console.log(lines[lines.length - 1] || '（verify-ui.js 沒有輸出）' + (old.stderr || '').slice(0, 200));
  const legacyFailure = suiteFailure(old);
  if (legacyFailure) console.error('verify-ui.js：' + legacyFailure);
  process.exit(failed || legacyFailure ? 1 : 0);
})();
