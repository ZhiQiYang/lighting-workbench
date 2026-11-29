// 介面修正的驗收腳本。用法：
//   npm i -D playwright && npx playwright install chromium
//   node verify-ui.js 路徑/輸出的單一檔案.html
// 每一項對應 UI-FIXES.md 的編號。全部 PASS 才算完成；有 FAIL 時結束碼為 1。
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate} = require('./verify-review-unassigned');
const { chromium } = require('playwright');
const path = require('path');
const {pathToFileURL} = require('node:url');

const baseline = (minHit) => {
  const parse = c => { const m = c && c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[,\s\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05); };
  const bgOf = el => { const st = []; let n = el; while (n && n.nodeType === 1) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { st.push(c); if (c.a >= 1) break; } n = n.parentElement; } let b = { r: 10, g: 15, b: 21, a: 1 }; for (let i = st.length - 1; i >= 0; i--) b = over(st[i], b); return b; };
  const vis = el => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; } return !el.closest('dialog:not([open]),[hidden],details:not([open]) > :not(summary)'); };
  const fails = [], small = [], weights = new Set(), sizes = new Set();
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') || !vis(el)) continue; const s = getComputedStyle(el);
    if (Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) {
      const fs = parseFloat(s.fontSize), fw = +s.fontWeight || 400; weights.add(fw); if (fs > 0) sizes.add(Math.round(fs));
      const fg0 = parse(s.color), bg = bgOf(el);
      if (fg0 && fs > 0) { const fg = over({ ...fg0, a: fg0.a * (+s.opacity || 1) }, bg), need = (fs >= 24 || (fs >= 18.66 && fw >= 700)) ? 3 : 4.5, r = ratio(fg, bg);
        if (r < need && !el.closest('[disabled],[aria-disabled=true]')) fails.push(el.textContent.trim().slice(0, 12) + ' ' + r.toFixed(2)); }
    }
    if (minHit && el.matches('button,a[href],input,select,textarea,summary,[role=button],[role=tab]') && !el.closest('[disabled]')) { const r = el.getBoundingClientRect(); if (Math.min(r.width, r.height) < minHit) small.push((el.textContent.trim() || el.id || el.tagName).slice(0, 10) + ' ' + Math.round(r.width) + '×' + Math.round(r.height)); }
  }
  return { fails, small, weights: [...weights].sort(), sizes: [...sizes].sort((a, b) => a - b), overflowX: document.documentElement.scrollWidth - innerWidth };
};
// 抽屜讓位後，房間在視窗中的投影大小可變；實際房間外框與燈位要保留。
const modelGeometry = () => {
  const { room, placement, lamps } = parent.LightingProjectHost.get().layout;
  return JSON.stringify({ room, placement, lamps: lamps.map(({ id, x, y }) => [id, x, y]) });
};
const rectOf = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
const powerBar = () => {
  const bar=document.querySelector('[data-power-bar]'),sw=document.querySelector('[data-power-switch]');
  if(!bar || !sw)return null;
  const b=bar.getBoundingClientRect(),s=sw.getBoundingClientRect();
  let fixed=false;
  for(let n=bar;n&&n.nodeType===1;n=n.parentElement)if(getComputedStyle(n).position==='fixed')fixed=true;
  const rocker=sw.querySelector('.switch-rocker'),pseudo=getComputedStyle(sw,'::before');
  let rw=0,rh=0;
  if(rocker && rocker.checkVisibility({opacityProperty:true,visibilityProperty:true})){
    const r=rocker.getBoundingClientRect();rw=r.width;rh=r.height;
  }else if(pseudo.content!=='none' && pseudo.content!=='normal' && pseudo.display!=='none' && pseudo.visibility==='visible' && Number(pseudo.opacity)>0){
    rw=parseFloat(pseudo.width);rh=parseFloat(pseudo.height);
    if(pseudo.boxSizing!=='border-box'){
      rw+=parseFloat(pseudo.paddingLeft)+parseFloat(pseudo.paddingRight)+parseFloat(pseudo.borderLeftWidth)+parseFloat(pseudo.borderRightWidth);
      rh+=parseFloat(pseudo.paddingTop)+parseFloat(pseudo.paddingBottom)+parseFloat(pseudo.borderTopWidth)+parseFloat(pseudo.borderBottomWidth);
    }
  }
  return {fixed,barH:Math.round(b.height),swW:Math.round(s.width),swH:Math.round(s.height),rockerW:rw,rockerH:rh};
};
const fixedOffenders = () => Array.from(document.body.querySelectorAll('*')).filter(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().height > 40 && !e.closest('dialog,.studio-nav,[aria-live],[role=status],[role=alert]')).map(e => (e.id ? '#' + e.id : '.' + String(e.className).split(' ')[0]) + ' ' + Math.round(e.getBoundingClientRect().height) + 'px');
const pinDiameter = lampId => { let m = 0; document.querySelectorAll('#plan [data-port^="lamp:' + lampId + ':"]').forEach(g => g.querySelectorAll('circle').forEach(c => { if (c.hasAttribute('data-port-hit') || c.hasAttribute('data-picker-port-hit')) return; const s = getComputedStyle(c); for (let n = c; n && n.nodeType === 1 && n.id !== 'plan'; n = n.parentElement) { const t = getComputedStyle(n); if (t.display === 'none' || t.visibility === 'hidden' || +t.opacity === 0) return; } const fo = s.fill === 'none' ? 0 : +s.fillOpacity, so = s.stroke === 'none' ? 0 : +s.strokeOpacity; if (!fo && !so) return; m = Math.max(m, c.getBoundingClientRect().width + (so ? parseFloat(s.strokeWidth) : 0)); })); return Math.round(m * 10) / 10; };
const accentTools = () => { const mk = v => { const d = document.createElement('i'); d.style.color = 'var(' + v + ')'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }; const edge = [mk('--accent'), mk('--accent-line')], tint = mk('--accent-tint'), ink = [mk('--accent'), mk('--accent-text'), mk('--accent-on')];
  return Array.from(document.querySelectorAll('.direct-mode-tools button')).filter(b => { if (!b.offsetParent) return false; const s = getComputedStyle(b); return edge.includes(s.borderTopColor) || s.backgroundColor === tint || ink.includes(s.color) || edge.some(c => s.boxShadow.includes(c)); }).map(b => b.id || b.textContent.trim()); };
const near = (a, b, t = 1) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= t);

(async () => {
  const src = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('用法：node verify-ui.js <html 檔>'); process.exit(2); }
  const version = /^lighting-layout-v(\d+)\.(\d+)/.exec(path.basename(src));
  const wiringRedesign = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 23);
  const declutter = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 25);
  const reviewRedesign = !version || Number(version[1]) > 4 || (Number(version[1]) === 4 && Number(version[2]) >= 30);
  const R = []; const check = (id, name, pass, detail) => R.push({ id, name, pass: !!pass, detail: detail === undefined ? '' : (typeof detail === 'string' ? detail : JSON.stringify(detail)) });
  const browser = await chromium.launch(); const errors = [];
  const open = async (vp, mobile) => { const ctx = await browser.newContext({ viewport: vp, hasTouch: mobile, isMobile: mobile }); await ctx.route('**/*', r => { const u = r.request().url(); if (/^(file|blob|data|about):/.test(u)) r.continue(); else r.abort(); });
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(String(e).slice(0, 160))); page.on('dialog', d => d.accept());
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(src).href,{waitUntil:'domcontentloaded'});
    const plan=page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g2"]');
    await plan.waitFor();
    await plan.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    return page; };
  const go = async (page, frame, label, name) => {
    await frame.locator('.studio-nav a', {hasText:label}).first().click();
    const ready = name==='simulator-frame'?'#board [data-edit-lamp]':'#space-scene [data-space-wall]';
    await page.frameLocator('#'+name).locator(ready).first().waitFor();
    return page.frame({name});
  };
  const safe = async (id, name, fn) => { try { await fn(); } catch (e) { check(id, name, false, '腳本無法完成這一步：' + String(e).split('\n')[0].slice(0, 140)); } };

  // ───────── 桌面 1440 × 900 ─────────
  let page = await open({ width: 1440, height: 900 }, false); let L = page.frame({ name: 'layout-frame' });
  const bars = {};
  await safe('0', '基準：布局頁', async () => { const b = await L.evaluate(baseline, 0); check('0a', '布局頁 文字對比不足 = 0', b.fails.length === 0, b.fails.slice(0, 5)); check('0b', '布局頁 字重只有 400／700', b.weights.every(w => w === 400 || w === 700), b.weights); check('15a', '布局頁 字級不超過 7 種', b.sizes.length <= 7, b.sizes); });
  await safe('1', '布局頁 開關列', async () => { bars.layout = await L.evaluate(powerBar); check('1a', '布局頁有 [data-power-bar] 與 [data-power-switch]', bars.layout, bars.layout); });
  await safe('2', '沒有蓋在內容上的固定元素', async () => { const f = await L.evaluate(fixedOffenders); check('2', '布局頁沒有固定在視窗上、會蓋住內容的元素', f.length === 0, f); });
  await safe('3', '圖面大小不變', async () => {
    const idle = await L.evaluate(rectOf, '#plan [data-room]');
    const beforeGeometry = declutter ? await L.evaluate(modelGeometry) : null;
    await L.locator('#plan [data-item="lamp:g2"]').click(); await page.waitForTimeout(600); const sel = await L.evaluate(rectOf, '#plan [data-room]');
    const afterGeometry = declutter ? await L.evaluate(modelGeometry) : null;
    const pinSel = await L.evaluate(pinDiameter, 'g2');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await L.locator('#plan-lamps').click(); await page.waitForTimeout(600); const quick = await L.evaluate(rectOf, '#plan [data-room]'); const toolsOn = await L.evaluate(accentTools);
    await L.locator('#plan-lamps').click().catch(() => {}); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await L.locator('#configuration > summary').click(); await page.waitForTimeout(600); const conf = await L.evaluate(rectOf, '#plan [data-room]'); await L.locator('#configuration > summary').click(); await page.waitForTimeout(300);
    if (declutter) {
      const undistorted = idle && sel && sel[2] > 0 && sel[3] > 0 &&
        Math.abs(sel[2] - idle[2] / idle[3] * sel[3]) <= 2;
      const roomSizeUnchanged = idle && sel && idle[2] === sel[2] && idle[3] === sel[3];
      check('3a', '選燈後房間與燈位實際座標維持相同，畫面外框大小不變、只可位移',
        beforeGeometry === afterGeometry && undistorted && roomSizeUnchanged, { 選取前外框: idle, 選取後外框: sel });
    } else check('3a', '選一盞燈後，房間外框的位置與大小不變', near(idle, sel), { 原本: idle, 選取後: sel });
    check('3b', '進入「整燈快接」後，房間外框不變', near(idle, quick), { 原本: idle, 快接: quick });
    check('3c', '打開「現場設定」後，房間外框不變', near(idle, conf), { 原本: idle, 設定打開: conf });
    check('4b', '選取的燈：接腳恢復原本大小（直徑 ≥ 14px）', pinSel >= 14, pinSel + 'px');
    check('5b', '啟用「整燈快接」時，只有它一顆是青色', toolsOn.length === 1 && toolsOn[0] === 'plan-lamps', toolsOn);
  });
  await safe('4', '接腳平常不搶眼', async () => { await page.mouse.move(5, 5); const d = await L.evaluate(pinDiameter, 'g5'); check('4a', '沒選取、沒拉線時，燈的接腳直徑 ≤ 10px（或不顯示）', d <= 10, d + 'px'); });
  await safe('5', '工具列', async () => { const t = await L.evaluate(accentTools); check('5a', '沒有工具啟用時，工具列沒有青色（字、外框或底色）的按鈕', t.length === 0, t); });
  await safe('13', '共接點', async () => { const t = await L.evaluate(() => document.querySelector('#add-junction')?.textContent || ''); check('13', '「共接點」按鈕的文字裡沒有加號', !/[＋+]/.test(t), t); });
  const brands = [];
  await safe('14', '名稱', async () => { brands.push(await L.evaluate(() => document.querySelector('.studio-brand')?.textContent.trim())); });

  await safe('S', '接線圖', async () => {
    L = await go(page, L, '接線圖', 'simulator-frame');
    const b = await L.evaluate(baseline, 0); check('0c', '接線圖 文字對比不足 = 0', b.fails.length === 0, b.fails.slice(0, 5)); check('15b', '接線圖 字級不超過 7 種', b.sizes.length <= 7, b.sizes);
    bars.wiring = await L.evaluate(powerBar); check('1b', '接線圖有 [data-power-bar] 與 [data-power-switch]', bars.wiring, bars.wiring);
    brands.push(await L.evaluate(() => document.querySelector('.studio-brand')?.textContent.trim()));
    const lampPositions = () => L.evaluate(useDiagramCoordinates => {
      const board = document.querySelector('#board');
      const toDiagram = useDiagramCoordinates ? board.getScreenCTM().inverse() : null;
      return Array.from(board.querySelectorAll('[data-edit-lamp]'), lamp => {
        const rect = lamp.getBoundingClientRect();
        const screen = new DOMPoint(rect.left, rect.top);
        const position = toDiagram ? screen.matrixTransform(toDiagram) : screen;
        return { id: lamp.dataset.editLamp, x: position.x, y: position.y };
      });
    }, wiringRedesign);
    const before = await lampPositions();
    await L.locator('#board [data-edit-lamp]').first().click();
    await page.waitForTimeout(600);
    const after = await lampPositions();
    const byId = new Map(after.map(lamp => [lamp.id, lamp]));
    const sameLamps = before.length === after.length && byId.size === before.length &&
      before.every(lamp => byId.has(lamp.id));
    const moved = before.slice(1).filter(lamp => {
      const other = byId.get(lamp.id);
      return !other || Math.abs(lamp.x - other.x) > 1 || Math.abs(lamp.y - other.y) > 1;
    });
    check('7', wiringRedesign ? '點一盞燈後，其他燈在接線圖中的位置不變' : '點一盞燈後，其他燈的位置不變',
      before.length > 1 && sameLamps && moved.length === 0,
      { 選取前: before.length, 選取後: after.length, 位置改變或消失: moved.map(lamp => lamp.id) });
    await page.keyboard.press('Escape');
    if (wiringRedesign) await L.locator('#open-comparison').click();
    const warn = await L.evaluate(wiringRedesign => { const mk = v => { const d = document.createElement('i'); d.style.color = 'var(' + v + ')'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }; const w = [mk('--warn-text'), mk('--warn-line')];
      const els = Array.from(document.querySelectorAll(wiringRedesign ? '#comparison *' : 'body *')).filter(e => !e.closest('svg') && e.children.length === 0 && e.textContent.trim() === '未接線' && e.offsetParent); return { n: els.length, bad: els.filter(e => { const s = getComputedStyle(e); return w.includes(s.color) || w.includes(s.borderTopColor); }).length }; }, wiringRedesign);
    check('8', '結果表的「未接線」不用警告色', warn.n > 0 && warn.bad === 0, warn);
    if (wiringRedesign) await page.keyboard.press('Escape');
  });
  await safe('P', '房間建模', async () => {
    L = await go(page, L, '房間建模', 'space-frame');
    const b = await L.evaluate(baseline, 0); check('0d', '房間建模 文字對比不足 = 0', b.fails.length === 0, b.fails.slice(0, 5)); check('15c', '房間建模 字級不超過 7 種', b.sizes.length <= 7, b.sizes);
    bars.space = await L.evaluate(powerBar); check('1c', '房間建模有 [data-power-bar] 與 [data-power-switch]', bars.space, bars.space);
    brands.push(await L.evaluate(() => document.querySelector('.studio-brand')?.textContent.trim()));
    if (declutter) await L.locator('#space-room-inspect').click();
    const gap = await L.evaluate(() => { const tab = document.getElementById('space-openings-tab'), panel = ['space-room-panel', 'space-openings-panel'].map(id => document.getElementById(id)).find(e => e && e.offsetParent !== null); return tab && panel ? Math.round(panel.getBoundingClientRect().y - tab.getBoundingClientRect().bottom) : null; });
    check('9', '「房間｜門窗」分頁列緊貼它切換的內容（距離 ≤ 24px）', gap !== null && gap <= 24, gap + 'px');
    const glyph = await L.evaluate(() => ['space-undo', 'space-redo', 'space-rotate-left', 'space-rotate-right'].map(id => (document.getElementById(id)?.textContent || '').trim()));
    check('10', '復原、重做、旋轉都不用 ↶ ↷ 字元', glyph.every(t => !/[↶↷]/.test(t)), glyph);
  });
  const v = Object.values(bars);
  check('1d', '三頁的開關列都不是固定定位', v.length === 3 && v.every(b => b && !b.fixed), bars);
  if (reviewRedesign) {
    const {layout,wiring,space}=bars,viewport=page.viewportSize();
    const referenceSize=viewport.width===1440 && viewport.height===900;
    const near=(value,expected,tolerance=1)=>Math.abs(value-expected)<=tolerance;
    check('1e','布局與建模開關列同高，1440 桌面接線圖符合 01 的 73px 段位列',
      layout && space && wiring && near(layout.barH,space.barH,2) && (!referenceSize || near(wiring.barH,73)),bars);
    check('1f','布局與建模保留直向開關，1440 桌面接線可點 110×46 鍵且內有 20×28 搖板',
      layout && space && wiring && near(layout.swW,space.swW,2) && near(layout.swH,space.swH,2) &&
      layout.swH>layout.swW && space.swH>space.swW && (!referenceSize ||
      (near(wiring.swW,110) && near(wiring.swH,46) && near(wiring.rockerW,20) && near(wiring.rockerH,28))),bars);
    await safe('1g','三頁的開關實際操作同一份房間電源',async()=>{
      const initial=await page.evaluate(()=>LightingProjectHost.get().layout.powerOn);
      let expected=initial;
      for(const view of ['space','layout','simulator','layout']) {
        const pane=await navigate(page,view,button=>button.click());
        const button=pane.locator('[data-power-switch]');
        const stateAttr=await button.getAttribute('role')==='switch'?'aria-checked':'aria-pressed';
        if(await button.getAttribute(stateAttr)!==String(expected))throw Error(view+' 未同步前頁電源狀態');
        await button.click();
        expected=!expected;
        await page.waitForFunction(({view,stateAttr,expected})=>{
          const control=document.getElementById(view+'-frame').contentDocument.querySelector('[data-power-switch]');
          return LightingProjectHost.get().layout.powerOn===expected && control.getAttribute(stateAttr)===String(expected);
        },{view,stateAttr,expected},{timeout:3000});
      }
      check('1g','三頁的真實開關同步房間電源，最後回復初始狀態',expected===initial);
    });
  } else {
    check('1e', '三頁的開關列一樣高（差 ≤ 2px）', v.length === 3 && v.every(b => b && Math.abs(b.barH - v[0].barH) <= 2), v.map(b => b && b.barH));
    check('1f', '三頁的開關一樣大、都是直的', v.length === 3 && v.every(b => b && Math.abs(b.swW - v[0].swW) <= 2 && Math.abs(b.swH - v[0].swH) <= 2 && b.swH > b.swW), v.map(b => b && b.swW + '×' + b.swH));
  }
  check('14', '三頁頁首的名稱都是「天花布局工作台」', brands.length === 3 && brands.every(t => t === '天花布局工作台'), brands);
  await page.context().close();

  // ───────── 手機 390 × 844 ─────────
  page = await open({ width: 390, height: 844 }, true); L = page.frame({ name: 'layout-frame' });
  await safe('12', '手機', async () => {
    const b = await L.evaluate(baseline, 44); check('0e', '手機 布局頁沒有水平溢出', b.overflowX <= 0, b.overflowX + 'px'); check('12c', '手機 布局頁沒有小於 44px 的按鈕', b.small.length === 0, b.small.slice(0, 6));
    const plan = await L.evaluate(rectOf, '#plan'); check('12a', '手機 圖面高度至少佔畫面一半（≥ 422px）', plan && plan[3] >= 422, plan && plan[3] + 'px');
    await L.locator('#plan [data-item="lamp:g2"]').tap();
    await L.locator('[data-direct-action="item-details"]:visible').first().waitFor();
    const tall = await L.evaluate(() => Array.from(document.querySelectorAll('button')).filter(e => e.offsetParent && /＋N|名稱與位置/.test(e.textContent)).map(e => e.textContent.trim() + ' ' + Math.round(e.getBoundingClientRect().height) + 'px').filter(t => parseInt(t.split(' ').pop()) > 48));
    check('12b', '手機 選取列的按鈕文字不換行（高度 ≤ 48px）', tall.length === 0, tall);
  });
  await page.context().close(); await browser.close();
  check('0f', '沒有 JavaScript 錯誤', errors.length === 0, errors.slice(0, 3));

  R.sort((a, b) => parseFloat(a.id) - parseFloat(b.id) || a.id.localeCompare(b.id));
  for (const r of R) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.id.padEnd(4) + r.name + (r.detail && (!r.pass || r.id < '1') ? '  →  ' + r.detail : ''));
  const failed = R.filter(r => !r.pass).length; console.log('\n' + (R.length - failed) + ' 項通過，' + failed + ' 項未通過'); process.exit(failed ? 1 : 0);
})();
