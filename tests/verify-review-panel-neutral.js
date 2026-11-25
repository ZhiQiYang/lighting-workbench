// D29 checks the actual editable panel, its phone thumbnail and its static drawing.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {createFixture} = require('./verify-review-rcd-ui');
const {reportChecks} = require('./suite-result');

async function exercise(page, file, mobile, check, shots) {
  const fixture = createFixture(file, {neutral:'unwired', referenceHouse:true});
  const wires = fixture.project.panel.wires;
  const incoming = wires.find(w => [w.from,w.to].includes('supply:N')).id;
  const returning = wires.find(w => [w.from,w.to].includes('load:N')).id;
  const earth = wires.find(w => [w.from,w.to].includes('supply:PE')).id;
  const url = pathToFileURL(resolve(file));
  url.searchParams.set('view','panel');
  await seedLegacyWorkbench(page);
  await page.goto(url.href, {waitUntil:'domcontentloaded'});
  const frame = page.frameLocator('#panel-frame');
  const board = frame.locator('#panel-board');
  const act = item => mobile ? item.tap() : item.click();
  await frame.locator('.studio-nav').waitFor();
  await page.evaluate(p => LightingProjectHost.replace(p), fixture.project);
  await board.locator('[data-part="'+fixture.rcd+'"]').waitFor({state:'attached'});
  if (!mobile && await frame.locator('#panel-overview').getAttribute('aria-expanded') !== 'true') {
    await act(frame.locator('#panel-overview'));
  }

  async function openBoard() {
    if (mobile && await frame.locator('#panel-mobile-zoom').isVisible()) {
      await act(frame.locator('#panel-mobile-zoom'));
    }
    await board.waitFor({state:'visible'});
  }
  async function actual(svg, color, expected, hasOutlet) {
    const data = await svg.evaluate((root, {expected,earth}) => {
      const neutral = selector => {
        const conductor = root.querySelector(selector);
        const group = conductor?.querySelector('[data-neutral-wire]');
        if (!group) return null;
        const outline = group.querySelector('[data-neutral-outline]');
        const core = group.querySelector('[data-neutral-core]');
        const marker = group.querySelector('[data-n-badge]');
        const attrs = path => ['d','stroke','stroke-width','stroke-dasharray'].map(key => path?.getAttribute(key));
        return {color:group.dataset.neutralWire, outline:attrs(outline), core:attrs(core),
          badge:marker?.querySelector('text')?.textContent, endpoint:conductor.getAttribute('data-wire')};
      };
      return {all:[...root.querySelectorAll('[data-wire] [data-neutral-wire]')].map(n => n.closest('[data-wire]').dataset.wire).sort(),
        wires:expected.map(id => neutral('[data-wire="'+CSS.escape(id)+'"]')),
        outlet:neutral('[data-outlet-conductor="load:N"]'),
        earth:[...root.querySelectorAll('[data-wire="'+earth+'"] path')].map(p=>p.getAttribute('stroke'))};
    }, {expected,earth});
    assert.deepEqual(data.all, [...expected].sort(), '電路圖的實際 N 線段須有雙線');
    assert.ok(data.earth.includes('#437350') && data.earth.includes('#e5d46b'), 'PE 仍應呈現黃綠接地線');
    assert.equal(Boolean(data.outlet),hasOutlet,'只有已指派的照明電纜會有出線 N');
    const palette = color === 'white' ? ['#F8FAFC','#07111E'] : ['#A8B5C4','#05080D'];
    for (const spec of [...data.wires, ...(hasOutlet ? [data.outlet] : [])]) {
      assert.equal(spec.color,color);
      assert.ok(spec.outline[0] && spec.outline[0] === spec.core[0], '兩道實線必須走同一路徑');
      assert.deepEqual([spec.outline[1],spec.core[1]],palette);
      assert.deepEqual([Number(spec.outline[2]),Number(spec.core[2])],[6.5,2.5]);
      assert.deepEqual([spec.outline[3],spec.core[3]],[null,null]);
      assert.equal(spec.badge,'N');
    }
  }

  for (const color of ['white','black']) {
    await check(color+' 現場 N 的進線、回線與出線；PE 和供電不變', async () => {
      if (color === 'black') await page.evaluate(() => {
        LightingProjectHost.update(p => LightingProject.setNeutralColor(p,'black'));
      });
      if (mobile) {
        if (await frame.locator('#panel-mobile-done').isVisible()) await act(frame.locator('#panel-mobile-done'));
        const thumbnail = frame.locator('[data-panel-thumbnail]');
        const counts = await thumbnail.evaluate((img,color) => {
          const xml = new DOMParser().parseFromString(decodeURIComponent(img.src.split(',').slice(1).join(',')),'image/svg+xml');
          return xml.querySelectorAll('[data-neutral-wire="'+color+'"] [data-n-badge]').length;
        }, color);
        assert.equal(counts,3,'縮圖的三條 N 應與真實盤面一致');
      }
      await openBoard();
      await actual(board,color,[incoming,returning],true);
      const result = await page.evaluate(() => {
        const p = LightingProjectHost.get(), evaluation = PanelModel.evaluate(p.panel);
        const xml = new DOMParser().parseFromString(PanelGraphics.preview(p.panel,LightingProject.panelRoomLoads(p),p.nColor),'image/svg+xml');
        return [evaluation.returnReady, evaluation.branchPower.d3,
          xml.querySelectorAll('[data-neutral-wire="'+p.nColor+'"] [data-n-badge]').length];
      });
      assert.deepEqual(result,[true,true,3], '靜態盤面與實際送電一致');
      if (shots) {
        if (mobile) await act(board.locator('[data-part="d3"] > rect').first());
        await page.screenshot({path:join(shots,(mobile?'mobile':'desktop')+'-panel-'+color+'.png'),animations:'disabled'});
      }
    });
  }
  await check('點實際進線上的 N 圓標可選線，抽屜正確顯示兩端與現場色',async () => {
    const wire = board.locator('[data-wire="'+incoming+'"]');
    const badge = wire.locator('[data-n-badge] circle');
    assert.equal(await badge.count(),1);
    const position = await badge.boundingBox();
    const x = position.x+position.width/2, y = position.y+position.height/2;
    if (mobile) await page.touchscreen.tap(x,y);
    else await page.mouse.click(x,y);
    const drawer = frame.locator('#panel-inspector');
    await drawer.locator('#panel-delete').waitFor();
    assert.match(await drawer.innerText(),/中性線 N（現場黑線）/);
    assert.match(await drawer.innerText(),/中性排/);
    assert.match(await drawer.innerText(),/進線 N/);
  });
  await check('供電端拔除後保留真正安裝的回線、負載斷電；空回路不畫出線',async () => {
    await openBoard();
    await page.evaluate(id => LightingProjectHost.update(p => {
      p.panel = PanelModel.disconnect(p.panel,id);
    }),incoming);
    assert.equal(await board.locator('[data-wire="'+incoming+'"]').count(),0);
    const color = await page.evaluate(()=>LightingProjectHost.get().nColor || 'white');
    await actual(board,color,[returning],true);
    assert.equal(await page.evaluate(()=>PanelModel.evaluate(LightingProjectHost.get().panel).returnReady),false);
    await page.evaluate(()=>LightingProjectHost.update(p => LightingProject.assignRoomBranch(p,p.activeRoomId,null)));
    await actual(board,color,[returning],false);
    const floating = await page.evaluate(({returning,rcd}) => {
      const updated = LightingProjectHost.update(p => {
        p.panel = PanelModel.disconnect(p.panel,returning);
        p.panel = PanelModel.connect(p.panel,'d4:1',rcd+':n-in');
      });
      return updated.panel.wires.find(w => [w.from,w.to].includes(rcd+':n-in')).id;
    }, {returning,rcd:fixture.rcd});
    await actual(board,color,[floating],false);
    assert.equal(await page.evaluate(()=>PanelModel.evaluate(LightingProjectHost.get().panel).returnReady),false);
  });
}

async function run(file, shots) {
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const mobile of [false,true]) {
      const surface = mobile?'390×844 觸控':'1440×900';
      const context = await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(5500);
        await exercise(page,file,mobile,async (name,fn)=>{
          try {await fn();results.push(true);console.log('PASS 8.8p',surface,name);}
          catch(error){results.push(false);console.error('FAIL 8.8p',surface,name,error.message.replace(/\s+/g,' ').slice(0,375));}
        },shots);
      } finally {await context.close();}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
if (require.main === module) run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
