const assert = require('node:assert/strict');
const {join, resolve} = require('node:path');
const {mkdir, writeFile} = require('node:fs/promises');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {navigate, overview} = require('./verify-review-unassigned');
const {seedExisting} = require('./verify-review-room-journey');

function wholePanelRcd(file, swapInput, swapOutput = false) {
  const {LightingProject: P, PanelModel: M} = loadProjectModels(file);
  const project = P.createDemoProject();
  let panel = M.add(project.panel, 'rcd');
  const rcd = panel.devices.at(-1).id;
  for (const [source, target, pole] of [['supply:L', 'd1:in', 'l'], ['supply:N', 'd4:1', 'n']]) {
    const old = panel.wires.find(w => [w.from,w.to].includes(source) && [w.from,w.to].includes(target));
    assert.ok(old, '示範盤原有進線 ' + source);
    const other = pole === 'l' ? 'n' : 'l';
    panel = M.disconnect(panel, old.id);
    panel = M.connect(panel, source, rcd + ':' + (swapInput ? other : pole) + '-in');
    panel = M.connect(panel, rcd + ':' + (swapOutput ? other : pole) + '-out', target);
  }
  project.panel = panel;
  return {project: P.sanitize(project), rcd};
}

const liveNeutral = /(?:燈具側|負載側)(?:的)?\s*N\s*(?:仍)?帶電/;
function modelCheck(file) {
  const {LightingProject: P, PanelModel: M} = loadProjectModels(file);
  for (const swapped of [true, false]) {
    const {project, rcd} = wholePanelRcd(file, swapped);
    const active = project.rooms.find(room => room.id === project.activeRoomId);
    const other = project.rooms.find(room => room.id !== active.id);
    assert.ok(P.evaluateLayout(project).litCount > 0);
    const off = P.sanitize({...project, panel:M.toggle(project.panel, active.branchId)});
    const result = P.evaluateLayout(off);
    assert.equal(result.litCount, 0);
    assert.ok(P.evaluateLayout(P.switchRoom(off, other.id)).litCount > 0);
    assert.equal(Boolean(off.panel.devices.find(d => d.id === rcd).tripped), false);
    const b = result.ports['lamp:g1:b'];
    assert.equal(b.nominalVolts, swapped ? 110 : 0);
    const diagram = P.evaluateGraph(off).electrical.nets;
    assert.equal(diagram.neutral.nominalVolts, b.nominalVolts);
    assert.equal(diagram.live.nominalVolts, null, '斷開的分路出線沒有接到已知電位');
    if (swapped) {
      assert.match(result.polarityWarning || '', liveNeutral);
      assert.match(result.panelMessage, /分路已關閉/);
      assert.match(result.panelMessage, liveNeutral);
      const isolated = P.sanitize({...off, panel:M.toggle(off.panel, rcd)});
      const after = P.evaluateLayout(isolated);
      assert.notEqual(after.ports['lamp:g1:b'].nominalVolts, 110);
      assert.doesNotMatch(after.polarityWarning || '', liveNeutral);
    } else assert.doesNotMatch(result.panelMessage + (result.polarityWarning || ''), liveNeutral);
  }
}

async function run(file, out) {
  file = resolve(file);
  if (out) await mkdir(out, {recursive:true});
  let passed = 0, failed = 0;
  try { modelCheck(file); passed++; console.log('PASS 8.19-W2 分路 OFF 的端子電位、鄰路與雙極分閘'); }
  catch (e) { failed++; console.error('FAIL 8.19-W2 模型', e.message); }
  const {LightingProject:P} = loadProjectModels(file);
  const {project} = wholePanelRcd(file, true);
  const branch = project.rooms.find(room => room.id === project.activeRoomId).branchId;
  const browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      const mode = mobile ? 'mobile' : 'desktop';
      const ctx = await browser.newContext(contextOptions(mobile));
      try {
        await seedExisting(ctx, structuredClone(P.toStoredProject(project)));
        const page = await ctx.newPage();
        const url = pathToFileURL(file);
        url.searchParams.set('view','panel');
        await page.goto(url.href,{waitUntil:'domcontentloaded'});
        const act = node => mobile ? node.tap() : node.click();
        const list = await overview(page, act);
        const card = list.locator('[data-select-part="'+branch+'"]').first();
        if (!mobile || await card.getAttribute('aria-expanded') !== 'true') await act(card);
        const panel = page.frameLocator('#panel-frame');
        await act(panel.locator('#panel-inspector #panel-toggle-selected'));
        await page.waitForFunction(id => !LightingProjectHost.get().panel.devices.find(d => d.id === id).on, branch);
        const readings = {};
        for (const view of ['panel', 'simulator', 'layout', 'space']) {
          const frame = await navigate(page,view,act);
          if (view === 'panel') {
            readings.panel = await panel.locator('#panel-inspector').innerText();
          } else if (view === 'simulator') {
            readings.simulator = await frame.locator('#circuit-rcd-readout').evaluate(n => n.hidden ? '' : n.innerText);
          } else if (view === 'layout') {
            readings.layout = await frame.locator('body').innerText();
          } else {
            readings.space = await frame.locator('#space-switch-supply').innerText();
          }
          if (out) await page.screenshot({path:join(out,mode+'-W2-'+view+'.png'),animations:'disabled'});
        }
        if (out) await writeFile(join(out,mode+'-W2.json'),JSON.stringify(readings,null,2));
        for (const [view, text] of Object.entries(readings)) assert.match(text, liveNeutral, view+' 須提醒燈具側 N 帶電');
        passed++; console.log('PASS 8.19-W2',mode,'關閉客廳分路後四頁仍提示 N 帶電');
      } catch (e) { failed++; console.error('FAIL 8.19-W2',mode,e.message); }
      finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  return {passed,failed};
}
module.exports={run,modelCheck,wholePanelRcd};
