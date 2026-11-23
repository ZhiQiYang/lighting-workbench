// 接線圖兩個功能的驗收腳本。用法：node verify-wiring.js 路徑/輸出的單一檔案.html [截圖資料夾]
// 編號對應 WIRING-FEATURES.md。它會塞兩組測試接線進瀏覽器的儲存區，不會動到你的專案檔。
const { chromium } = require('playwright');
const path = require('path');

// 測試一：故意亂接。火線側一盞跳一盞，N 線在六盞燈之間來回串。
const MESSY = [['box:control', 'ic:red'], ['box:neutral', 'ic:neutral'], ['ic:blue', 'lamp:g1:a'], ['lamp:g1:a', 'lamp:g4:a'], ['ic:yellow', 'lamp:g5:a'], ['lamp:g5:a', 'lamp:g2:a'], ['ic:white', 'lamp:g6:a'], ['lamp:g6:a', 'lamp:g3:a'],
  ['box:neutral', 'lamp:g3:b'], ['lamp:g3:b', 'lamp:g1:b'], ['lamp:g1:b', 'lamp:g5:b'], ['lamp:g5:b', 'lamp:g2:b'], ['lamp:g2:b', 'lamp:g6:b'], ['lamp:g6:b', 'lamp:g4:b']];
// 測試二：只接了火線側，六盞燈的 N 都還沒接；其中燈具 6 的 B 端被接到別的地方（黃線），不該被動到。
const NO_NEUTRAL = [['box:control', 'ic:red'], ['box:neutral', 'ic:neutral'], ['ic:blue', 'lamp:g1:a'], ['ic:blue', 'lamp:g4:a'], ['ic:yellow', 'lamp:g2:a'], ['ic:yellow', 'lamp:g5:a'], ['ic:white', 'lamp:g3:a'], ['ic:white', 'lamp:g6:a'], ['ic:yellow', 'lamp:g6:b']];

const nets = wires => { const p = {}; const f = x => (p[x] === undefined ? (p[x] = x) : p[x] === x ? x : (p[x] = f(p[x]))); wires.forEach(w => { p[f(w.from)] = f(w.to); }); return f; };
const onN = (wires, port) => { const f = nets(wires); return f(port) === f('box:neutral'); };

(async () => {
  const src = path.resolve(process.argv[2] || ''); const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
  if (!process.argv[2]) { console.error('用法：node verify-wiring.js <html 檔> [截圖資料夾]'); process.exit(2); }
  const R = []; const check = (id, name, pass, detail) => R.push({ id, name, pass: !!pass, detail: detail === undefined ? '' : (typeof detail === 'string' ? detail : JSON.stringify(detail)) });
  const browser = await chromium.launch(); const errors = [];
  const start = async (pairs) => { const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.route('**/*', r => { const u = r.request().url(); if (/^(file|blob|data|about):/.test(u)) r.continue(); else r.abort(); });
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(String(e).slice(0, 160))); page.on('dialog', d => d.accept()); await page.goto('file://' + src); await page.waitForTimeout(3000);
    let L = page.frame({ name: 'layout-frame' }); await L.locator('#plan-lamps').click(); await L.locator('#paint-tools [data-paint-source="blue"]').click(); await L.locator('#plan [data-item="lamp:g1"]').click(); await page.waitForTimeout(400);
    await L.evaluate(pairs => { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); if (!v || !v.includes('"wires"')) continue; const st = JSON.parse(v); st.layout.wires = pairs.map((p, i) => ({ id: 'w' + (i + 1), from: p[0], to: p[1], bends: [], color: null, routeOrigin: 'manual' })); st.layout.junctions = []; st.layout.nextWireId = pairs.length + 1; st.revision = (st.revision || 0) + 1; st.updatedAt = new Date().toISOString(); localStorage.setItem(k, JSON.stringify(st)); } }, pairs);
    await page.reload(); await page.waitForTimeout(3000); L = page.frame({ name: 'layout-frame' }); await L.locator('.studio-nav a', { hasText: '接線圖' }).first().click(); await page.waitForTimeout(3500); return { page, L: page.frame({ name: 'simulator-frame' }) }; };
  const stored = L => L.evaluate(() => { for (let i = 0; i < localStorage.length; i++) { const v = localStorage.getItem(localStorage.key(i)); if (v && v.includes('"wires"')) { const l = JSON.parse(v).layout; return { wires: l.wires.map(w => ({ from: w.from, to: w.to })), junctions: (l.junctions || []).length }; } } return null; });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
  const safe = async (id, name, fn) => { try { await fn(); } catch (e) { check(id, name, false, '腳本無法完成這一步：' + String(e).split('\n')[0].slice(0, 150)); } };

  // ── T：整線 ──
  await safe('T0', '整線', async () => {
    const { page, L } = await start(MESSY); const before = await stored(L); await shot(page, 'T-1-before');
    const btn = L.locator('#tidy-circuit'); await btn.click(); await page.waitForTimeout(900); await shot(page, 'T-2-tidy');
    const after = await stored(L);
    const d = await L.evaluate(() => { const b = document.querySelector('#board'); const box = e => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; };
      const taps = Array.from(b.querySelectorAll('[data-net-tap]')), trunks = Array.from(b.querySelectorAll('[data-net-trunk]'));
      const per = {}; taps.forEach(t => { const k = t.getAttribute('data-net-tap'); per[k] = (per[k] || 0) + 1; });
      return { pressed: document.querySelector('#tidy-circuit').getAttribute('aria-pressed'), taps: taps.length, perPort: per, bentTaps: taps.filter(t => { const r = box(t); return Math.min(r.w, r.h) > 8; }).length, trunks: trunks.length, bentTrunks: trunks.filter(t => { const r = box(t); return Math.min(r.w, r.h) > 8; }).length, legacy: b.querySelectorAll('[data-wire-id]:not([data-net-tap]):not([data-net-trunk])').length }; });
    const ports = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'].flatMap(g => ['lamp:' + g + ':a', 'lamp:' + g + ':b']);
    check('T1', '「整線」是切換檢視的按鈕（aria-pressed 變成 true）', d.pressed === 'true', d.pressed);
    check('T2', '整線不改接線資料（線的數量和兩端都一樣）', JSON.stringify(before.wires) === JSON.stringify(after.wires), { 原本: before.wires.length, 之後: after.wires.length });
    check('T3', '每個有接線的燈具端點，剛好只有一條分支線 [data-net-tap]（測試接線是 12 個端點）', d.taps === 12 && ports.every(p => d.perPort[p] === 1), { 分支線: d.taps, 各端點: d.perPort });
    check('T4', '分支線都是直的（一條水平線或一條垂直線，沒有轉折）', d.taps > 0 && d.bentTaps === 0, d.bentTaps + ' 條有轉折');
    check('T5', '每一組相連的端點共用一條主幹 [data-net-trunk]，主幹也是直的（測試接線至少 4 條：藍、黃、白、N）', d.trunks >= 4 && d.bentTrunks === 0, { 主幹: d.trunks, 有轉折: d.bentTrunks });
    await btn.click(); await page.waitForTimeout(700); const back = await L.evaluate(() => ({ pressed: document.querySelector('#tidy-circuit').getAttribute('aria-pressed'), taps: document.querySelectorAll('#board [data-net-tap]').length }));
    check('T6', '再按一次回到原本照實際接法畫的樣子', back.pressed === 'false' && back.taps === 0, back);
    await page.context().close();
  });

  // ── N：補接 N ──
  for (const mode of ['direct', 'junction']) {
    const K = mode === 'direct' ? 'N' : 'J', label = mode === 'direct' ? '各自接回 N' : '經共接點接回 N';
    await safe(K + '0', '補接 N：' + label, async () => {
      const { page, L } = await start(NO_NEUTRAL); const before = await stored(L);
      await L.locator('#fill-neutral').click(); await page.waitForTimeout(600); await shot(page, K + '-1-choose');
      const preview = await L.evaluate(() => { const e = document.querySelector('[data-neutral-preview]'); return e && e.offsetParent !== null ? e.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) : null; });
      check(K + '1', '按「補接 N」後先出現預覽 [data-neutral-preview]，說明會接幾盞、哪一盞不會動', preview && /5/.test(preview) && /燈具 6/.test(preview), preview);
      await L.locator('[data-neutral-mode="' + mode + '"]').click(); await page.waitForTimeout(300); await L.locator('[data-neutral-apply]').click(); await page.waitForTimeout(1200); await shot(page, K + '-2-applied');
      const after = await stored(L); const lamps = ['g1', 'g2', 'g3', 'g4', 'g5'];
      check(K + '2', label + '：燈具 1 到 5 的 B 端都接到 N', lamps.every(g => onN(after.wires, 'lamp:' + g + ':b')), lamps.filter(g => !onN(after.wires, 'lamp:' + g + ':b')).map(g => g + ' 沒接到'));
      check(K + '3', label + '：原本的線一條都沒少，燈具 6（B 端已接黃線）沒有被動到', before.wires.every(w => after.wires.some(x => x.from === w.from && x.to === w.to)) && !onN(after.wires.filter(w => !(w.from === 'box:neutral' && w.to === 'ic:neutral')), 'lamp:g6:b'), { 原本: before.wires.length, 之後: after.wires.length });
      if (mode === 'direct') check('N4', '各自接回 N：剛好多 5 條線，沒有新增共接點', after.wires.length === before.wires.length + 5 && after.junctions === 0, { 多了: after.wires.length - before.wires.length, 共接點: after.junctions });
      else check('J4', '經共接點接回 N：至少新增 1 個共接點，而且共接點接到 N', after.junctions >= 1 && after.wires.some(w => /^junction:/.test(w.from + '|' + w.to) || /junction/.test(w.from) || /junction/.test(w.to)), { 共接點: after.junctions, 線: after.wires.length });
      await L.locator('.studio-header #undo, #undo').first().click(); await page.waitForTimeout(900); const undone = await stored(L);
      check(K + '5', label + '：按一次復原就完全回到原狀', JSON.stringify(undone) === JSON.stringify(before), { 線: undone.wires.length, 共接點: undone.junctions });
      await page.context().close();
    });
  }
  await browser.close(); check('E', '沒有 JavaScript 錯誤', errors.length === 0, errors.slice(0, 3));
  for (const r of R) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.id.padEnd(4) + r.name + (r.detail && !r.pass ? '  →  ' + r.detail : ''));
  const failed = R.filter(r => !r.pass).length; console.log('\n' + (R.length - failed) + ' 項通過，' + failed + ' 項未通過'); process.exit(failed ? 1 : 0);
})();
