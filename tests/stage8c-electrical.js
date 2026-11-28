const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {wholePanelRcd} = require('./stage8b-polarity');
const {createFixture} = require('./verify-review-rcd-ui');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate, overview} = require('./verify-review-unassigned');

const liveNeutral = /燈具側\s*N\s*(?:仍)?帶(?:電)?[^。]{0,8}110\s*V/;
const coldShort = /火線與\s*N\s*短路[\s\S]{0,28}未形成短路電流/;
const coldOutput = /IC\s*輸出與\s*N\s*短路[\s\S]{0,28}未形成短路電流/;

function wired(P, pin, on) {
  const raw = structuredClone(P.toStoredProject(P.createDemoProject()));
  raw.layout.powerOn = on;
  if (pin === 'box:live' || pin === 'lamp:g1:a') raw.layout.box.hasLive = true;
  if (pin === 'lamp:g1:a') {
    const feed = raw.layout.wires.find(w => [w.from, w.to].includes(pin));
    feed[feed.from === pin ? 'to' : 'from'] = 'box:live';
  }
  raw.layout.wires.push({id:'w143', from:pin, to:'box:neutral', bends:[], color:null, routeOrigin:'manual'});
  raw.layout.nextWireId = 144;
  return raw;
}

async function session(browser, file, raw, mobile, output, view, action) {
  const context = await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(context, structuredClone(raw));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = pathToFileURL(file);
    url.searchParams.set('view',view);
    await page.goto(url.href, {waitUntil:'domcontentloaded'});
    const act = n => mobile ? n.tap() : n.click();
    const mode = mobile ? 'mobile' : 'desktop';
    const record = async (name, data) => {
      if (!output) return;
      const prefix = join(output, mode+'-'+name);
      await page.screenshot({path:prefix+'.png', animations:'disabled'});
      await writeFile(prefix+'.json', JSON.stringify(data,null,2)+'\n');
    };
    await action({page, act, mobile, record});
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function selectBreaker({page, act, mobile}, id) {
  const overviewList = await overview(page,act);
  const selector = mobile ? '[data-mobile-device="' : '[data-select-part="';
  const button = overviewList.locator(selector+id+'"]').first();
  if (!mobile || await button.getAttribute('aria-expanded') !== 'true') await act(button);
  return page.frameLocator('#panel-frame').locator('#panel-inspector');
}
async function toggleBreaker(f, id) {
  const inspector = await selectBreaker(f,id);
  await f.act(inspector.locator('#panel-toggle-selected'));
  await f.page.waitForFunction(id => !LightingProjectHost.get().panel.devices.find(d => d.id === id).on, id);
}

async function offDock(f, id, kind, swapped) {
  await toggleBreaker(f, id);
  const frame = await navigate(f.page, 'simulator', f.act);
  const hint = frame.locator('#wall-switch-hint');
  const dock = await hint.innerText();
  const trips = await f.page.evaluate(() => LightingProjectHost.get().panel.devices.filter(d => d.tripped).map(d => d.id));
  const top = frame.locator('#circuit-rcd-readout');
  await f.record('X1-'+kind+'-'+(swapped?'reversed':'normal'), {
    dock, visible: await hint.isVisible(), top: await top.isVisible() ? await top.innerText() : '', trips
  });
  assert.deepEqual(trips, [], '操作的是未跳脫的手動開關');
  assert.doesNotMatch(dock, /跳脫/);
  assert.match(dock, kind === 'branch' ? /分路已關閉/ : /總開關已關閉/);
  if (swapped) {
    assert.match(dock, /進線\s*L\s*\/\s*N\s*接反/);
    assert.match(dock, liveNeutral);
    assert.ok(await top.isVisible());
    assert.match(await top.innerText(), liveNeutral);
  } else assert.doesNotMatch(dock, liveNeutral);
  if (!f.mobile) assert.ok(await hint.isVisible(), '桌面實際狀態列須可見');
}

async function dormant(f, pin) {
  const {page, act, record} = f;
  const expected = pin === 'ic:yellow' ? coldOutput : coldShort;
  const readings = {};
  for (const [view,selector] of [['layout','#wall-switch-hint'], ['space','#space-switch-feedback'],
         ['simulator','#wall-switch-hint']]) {
    const frame = await navigate(page,view,act);
    const hint = frame.locator(selector);
    readings[view] = await hint.innerText();
    const shown = await hint.isVisible();
    if (view === 'layout') {
      const banner = frame.locator('#fault-message');
      readings.banner = await banner.isVisible() ? await banner.innerText() : '';
      if (readings.banner) {
        const geometry = await banner.evaluate(el=>{
          const rect = el.closest('#fault-banner').getBoundingClientRect();
          const doc = el.ownerDocument;
          const labels = [...doc.querySelectorAll('#plan [data-lamp-name],#plan [data-lamp-status],#plan [data-lamp-assignment] text,#plan text[data-lamp-pins]')]
            .map(n=>({label:n.textContent,rect:n.getBoundingClientRect()}))
            .filter(n=>n.rect.width && n.rect.height);
          return {count:labels.length, covered:labels.filter(n=>n.rect.left < rect.right && n.rect.right > rect.left &&
              n.rect.top < rect.bottom && n.rect.bottom > rect.top).map(n=>n.label)};
        });
        await record('X3-'+pin.replace(':','-')+'-banner',geometry);
        assert.ok(geometry.count>=6,'應實際量到燈名和供電狀態');
        assert.deepEqual(geometry.covered, [],'可見的故障列遮住燈名或狀態');
      }
    } else if (view === 'simulator') {
      const issues = frame.locator('#wiring-issues');
      await act(issues);
      const item = frame.locator('#wiring-issue-list [data-short-issue]').first();
      readings.diagnosis = await item.innerText();
      await record('X3-'+pin.replace(':','-')+'-diagnosis', {diagnosis:readings.diagnosis});
      await act(f.mobile ? frame.locator('#wiring-issues-dialog button[type=submit]') : issues);
    } else {
      assert.ok(shown,'房間建模的開關提示須實際可見');
    }
    await record('X3-'+pin.replace(':','-')+'-'+view, {text:readings[view], visible:shown, banner:readings.banner});
  }
  const before = await page.evaluate(() => LightingProjectHost.get().panel.devices.filter(d=>d.tripped).map(d=>d.id));
  if (pin === 'box:control') {
    await navigate(page,'panel',act);
    const id = await page.evaluate(() => {
      const p = LightingProjectHost.get();
      return p.rooms.find(r=>r.id===p.activeRoomId).branchId;
    });
    const inspector = await selectBreaker(f,id);
    const actual = await inspector.locator('[data-b2-status]:visible').innerText();
    await record('X3-cold-panel',{actual, id});
    assert.match(actual,/ON|合閘|送電/);
    assert.doesNotMatch(actual,/跳脫/);
    const frame = await navigate(page,'layout',act);
    await act(frame.locator('#power-toggle'));
    const branch = await page.evaluate(() => {
      const p = LightingProjectHost.get(), r = p.rooms.find(room=>room.id===p.activeRoomId);
      return p.panel.devices.find(d=>d.id===r.branchId);
    });
    assert.equal(branch.tripped, true, '同一實線於牆壁開關閉合後確實使分路跳脫');
    assert.match(await frame.locator('#wall-switch-hint').innerText(),/短路[^。]*跳脫/);
    await record('X3-switched-on', {branch:branch.id, reason:branch.tripReason});
  }
  assert.deepEqual(before, [], '未帶電的接線不得跳脫');
  for (const [view,text] of Object.entries(readings)) {
    assert.match(text,expected,view+' '+text);
    assert.doesNotMatch(text,/已跳脫/);
  }
}

async function trippedIc(f,pin) {
  const {page,act,record} = f;
  const frame = await navigate(page,'simulator',act);
  const chip = frame.locator('#controller .controller-body');
  const actual = await page.evaluate(() => {
    const p = LightingProjectHost.get(), r = p.rooms.find(room=>room.id===p.activeRoomId);
    const b = p.panel.devices.find(d=>d.id===r.branchId);
    const physical = LightingProject.evaluateLayout(p), graph = LightingProject.evaluateGraph(p);
    return {branch:b.id, tripped:b.tripped, physical:physical.controllerPowered, graph:graph.controllerPowered,
      lit:physical.litCount};
  });
  const chipText = await chip.textContent();
  const top = await frame.locator('#circuit-rcd-readout').innerText();
  const dock = await frame.locator('#wall-switch-hint').innerText();
  await record('X4-'+pin.replaceAll(':','-'),{chip:chipText, top, dock, ...actual});
  await act(frame.locator('#power-toggle'));
  const afterOpen = await chip.textContent();
  const latched = await page.evaluate(() => {
    const p = LightingProjectHost.get(), id = p.rooms.find(r=>r.id===p.activeRoomId).branchId;
    return {on:p.layout.powerOn, tripped:p.panel.devices.find(d=>d.id===id).tripped};
  });
  assert.deepEqual(latched,{on:false,tripped:true},'撥動下游的牆壁開關不能復歸分路');
  assert.match(afterOpen,/IC 未供電/,'實際仍跳脫，兩種牆壁開關位置都應顯示 IC 未供電');
  assert.equal(actual.tripped, true);
  assert.equal(actual.lit, 0);
  assert.match(top,/短路[^。]*跳脫/);
  assert.match(dock,/短路[^。]*跳脫/);
  assert.equal(actual.physical,false,'分路已隔離，房間 IC 端子沒有電源');
  assert.equal(actual.graph,false,'接線圖應沿用實際供電計算');
  assert.match(chipText,/IC 未供電/);
  assert.doesNotMatch(chipText,/未判定/);
  if (pin === 'ic:red') {
    const readings = {};
    for (const [view,selector] of [['layout','#fault-message'],['space','#space-switch-feedback']]) {
      const other = await navigate(page,view,act);
      const status = other.locator(selector);
      await status.waitFor();
      readings[view] = await status.innerText();
    }
    await navigate(page,'panel',act);
    readings.panel = await (await selectBreaker(f,actual.branch)).innerText();
    await record('X4-tripped-panel',readings);
    for (const [view,value] of Object.entries(readings)) assert.match(value,/短路[^。]*跳脫|跳脫[^。]*短路/,view);
  }
}

async function run(file, output, only) {
  file = resolve(file);
  if (output) await mkdir(output,{recursive:true});
  const totals = {passed:0,failed:0};
  async function check(id, label, body) {
    try { await body(); totals.passed++; console.log('PASS 8.20-'+id+' '+label); }
    catch(error) { totals.failed++; console.error('FAIL 8.20-'+id+' '+label, error.message); }
  }
  const {LightingProject:P, PanelModel:M} = loadProjectModels(file);
  if (!only || only === 'X1') await check('X1','斷開總開關只歸因於真正受其供電的分路', () => {
    const p = P.createDemoProject();
    const main = p.panel.devices.find(d=>d.kind==='main');
    const branch = p.rooms.find(r=>r.id===p.activeRoomId).branchId;
    const detachable = p.panel.wires.find(w=>[w.from,w.to].includes(main.id+':out') && [w.from,w.to].includes(branch+':in'));
    const disconnected = M.toggle(M.disconnect(p.panel,detachable.id),main.id);
    const off = P.sanitize({...p,panel:disconnected});
    assert.equal(P.evaluateLayout(off).panelFeedOff,true);
    assert.doesNotMatch(P.switchFeedback(off).message,/總開關已關閉|跳脫/);
    const bypass = P.sanitize({...p,panel:M.connect(disconnected,'supply:L',branch+':in')});
    assert.ok(P.evaluateLayout(bypass).litCount>0);
    assert.doesNotMatch(P.switchFeedback(bypass).message,/總開關已關閉|跳脫/);
  });
  const rcdProjects = (!only || only === 'X1') ? [true,false].map(swapped=>[swapped,wholePanelRcd(file,swapped).project]) : [];
  const genuineTrip = (!only || only === 'X1') ? P.toStoredProject(createFixture(file,{neutral:'bypassed'}).project) : null;
  const browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      const label = mobile ? '手機' : '桌面';
      if (!only || only === 'X1') {
        for (const [swapped,project] of rcdProjects) {
          const raw = P.toStoredProject(project);
          for (const kind of ['branch','main']) {
            const id = kind === 'branch' ? project.rooms.find(r=>r.id===project.activeRoomId).branchId
              : project.panel.devices.find(d=>d.kind==='main').id;
            await check('X1',label+' '+(swapped?'進線反接':'正常進線')+' 關閉'+(kind==='main'?'總開關':'分路')+'後讀接線圖底部', () =>
              session(browser,file,raw,mobile,output,'panel',f=>offDock(f,id,kind,swapped)));
          }
        }
      }
      if (genuineTrip) await check('X1',label+' 真正漏電跳脫仍顯示跳脫與下游斷電', () =>
        session(browser,file,genuineTrip,mobile,output,'layout',async f=>{
          const frame = await navigate(f.page,'simulator',f.act);
          const dock = await frame.locator('#wall-switch-hint').innerText();
          const top = await frame.locator('#circuit-rcd-readout').innerText();
          await f.record('X1-rcd-trip',{dock,top});
          assert.match(dock,/跳脫/);
          assert.match(dock,/斷電/);
          assert.match(top,/跳脫/);
          assert.doesNotMatch(dock, /已關閉/);
        }));
      if (!only || only === 'X3') {
        for (const pin of ['box:control', 'ic:yellow']) {
          const raw = wired(P,pin,pin === 'ic:yellow');
          if (pin === 'ic:yellow') raw.layout.stageIndex = 2;
          await check('X3',label+' 未帶電的 '+pin+' 與 N 相連的跨頁提示', () =>
            session(browser,file,raw,mobile,output,'layout',f=>dormant(f,pin)));
        }
      }
      if (!only || only === 'X4') {
        for (const pin of ['box:control','ic:red','box:live','lamp:g1:a']) {
          await check('X4',label+' '+pin+' 接 N 跳脫後的實際 IC 文字與電源', () =>
            session(browser,file,wired(P,pin,true),mobile,output,'layout',f=>trippedIc(f,pin)));
        }
      }
    }
  } finally { await browser.close(); }
  return totals;
}

if (require.main === module) run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode = failed ? 1 : 0;
}).catch(err=>{console.error(err);process.exitCode=1;});
module.exports = {run};
