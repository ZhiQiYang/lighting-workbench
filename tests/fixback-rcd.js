const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {createFixture} = require('./verify-review-rcd-ui');
const {manager, navigate, overview} = require('./verify-review-unassigned');
const {selectRoom} = require('./existing-workbench');

function removeLink(model, panel, a, b) {
  const wire = panel.wires.find(w => (w.from === a && w.to === b) || (w.from === b && w.to === a));
  assert.ok(wire, `找不到測試使用的盤內導線 ${a} → ${b}`);
  return model.disconnect(panel, wire.id);
}

function mixedFeed(file, M) {
  const fixture = createFixture(file, {neutral:'unwired'});
  const {project, rcd} = fixture;
  let panel = project.panel;
  for (const [from, to, pole] of [['d1:out', 'd3:in', 'l'], ['supply:N', 'd4:1', 'n']]) {
    panel = removeLink(M, panel, from, to);
    panel = M.connect(panel, from, rcd + ':' + pole + '-in');
    panel = M.connect(panel, rcd + ':' + pole + '-out', to);
  }
  return {...fixture, panel};
}

function verifyModel(M, file, panel, rcd) {
  // Each branch ID denotes a real local load awaiting panel supply.
  const state = (p, loads) => M.evaluate(p, loads).rcdStatus[rcd].state;
  assert.equal(state(panel, ['d2']), 'tripped', '只有 L 繞過開關的客廳用電也應跳脫');
  assert.equal(state(panel, ['d3']), 'on', '只有臥室用電，兩極流過相同的負載');
  assert.equal(state(panel, []), 'on', '沒有負載就沒有殘餘電流');
  assert.equal(state(M.toggle(panel,'d2'), ['d2','d3']), 'on', '已關閉客廳分路不能算作電流');
  assert.notEqual(state(M.toggle(panel,'d1'), ['d2','d3']), 'tripped', '總開關 OFF 時沒有負載電流');
  const cut = removeLink(M,panel,rcd + ':n-out','d4:1');
  assert.equal(M.evaluate(cut,['d2','d3']).returnReady, false);
  assert.notEqual(state(cut, ['d2','d3']), 'tripped', '照明回線已開路，不得跳脫');
  const healthy = createFixture(file,{neutral:'connected'});
  assert.equal(state(healthy.project.panel, ['d2','d3']), 'on', '兩房的 L 和 N 都經過同一顆時應保持合閘');
  const latched = M.settleRcdTrips(panel,['d2','d3']);
  const persisted = M.normalize(JSON.parse(JSON.stringify(latched)));
  const saved = persisted.devices.find(d => d.id === rcd);
  assert.equal(saved.tripped, true);
  assert.equal(saved.on, false);
  assert.equal(saved.tripReason, 'rcd-line-bypass');
  assert.equal(M.evaluate(persisted).rcdStatus[rcd].reasonCode, saved.tripReason);
  const reset = M.toggle(persisted,rcd);
  assert.equal(state(reset, ['d2','d3']), 'off');
  assert.equal(state(M.toggle(reset,rcd), ['d2','d3']), 'tripped', '原接法未修，再次合閘仍會跳');

  // Two devices in series on the bedroom live. The first carries both rooms'
  // neutral and the second carries no neutral. Each sees a separate imbalance.
  let series = M.add(panel,'rcd');
  const second = series.devices.at(-1).id;
  series = removeLink(M,series,rcd + ':l-out','d3:in');
  series = M.connect(series,rcd + ':l-out',second + ':l-in');
  series = M.connect(series,second + ':l-out','d3:in');
  const both = M.evaluate(M.settleRcdTrips(series,['d2','d3']));
  assert.equal(both.rcdStatus[rcd].reasonCode, 'rcd-line-bypass');
  assert.equal(both.rcdStatus[second].reasonCode, 'rcd-neutral-bypass');
  assert.equal(both.branchPower.d2, true);
  assert.equal(both.returnReady, false);
}

async function exercise({file,mobile,act,open,shot}) {
  const {LightingProject:P,PanelModel:M} = loadProjectModels(file);
  const {project,panel,rcd,bypass} = mixedFeed(file,M);
  // Start balanced. Turning on the living room through the inspector must
  // latch the trip through the normal edit, save, and shared frame pathways.
  project.panel = M.toggle(panel, 'd2');
  const page = await open(P.toStoredProject(project),'panel');
  const frame = page.frameLocator('#panel-frame');
  const inspector = frame.locator('#panel-inspector');
  async function select(id) {
    const list = await overview(page,act);
    await act(list.locator(`[${mobile ? 'data-mobile-device':'data-select-part'}="${id}"]`));
    await inspector.locator('#panel-toggle-selected').waitFor();
  }
  await select('d2');
  const toggle = inspector.locator('#panel-toggle-selected');
  assert.match(await toggle.innerText(),/ON/);
  await act(toggle);
  await select(rcd);
  const cause = inspector.locator('[data-rcd-cause]:visible');
  const reason = await cause.count() ? await cause.innerText() : '';
  await (reason ? cause : toggle).scrollIntoViewIfNeeded();
  const action = await toggle.innerText();
  await shot(page, '漏電斷路器');
  const roomView = await navigate(page,'simulator',act);
  async function roomViewState(variant) {
    const summary = await roomView.locator('#lamp-count').innerText();
    const lit = await roomView.locator('#board [data-edit-lamp].lit').count();
    const diagnostic = roomView.locator('#circuit-rcd-readout');
    const cause = await diagnostic.isVisible() ? await diagnostic.innerText() : '';
    await shot(page,variant);
    return {summary,lit,cause};
  }
  const bedroom = await roomViewState('臥室');
  await selectRoom(await manager(page,act),bypass,act);
  await page.waitForFunction(id => LightingProjectHost.get().activeRoomId === id,bypass);
  await roomView.locator('#board [data-edit-lamp="g1"]').first().waitFor();
  const living = await roomViewState('客廳');
  assert.match(action,/復歸至\s*OFF/, '兩房有負載，漏電斷路器仍顯示 ' + action +
    '，臥室 ' + bedroom.summary + '，客廳 ' + living.summary);
  assert.match(reason,/L\s*極/);
  assert.match(reason,/N\s*極/);
  assert.match(reason,/不平衡/);
  for (const room of [bedroom,living]) {
    assert.match(room.summary,/^0\s*[／/]\s*2\s*組亮/);
    assert.equal(room.lit,0);
    assert.match(room.cause,/跳脫/);
  }
  assert.match(living.cause,/L\s*仍帶電/);
  assert.match(living.cause,/N\s*回路中斷/);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => typeof window.LightingProjectHost?.get === 'function');
  const persisted = await page.evaluate(id => {
    const project = LightingProjectHost.get(), supply = LightingProject.panelSupply(project);
    return {device:project.panel.devices.find(d => d.id === id),power:supply.branchPower,neutral:supply.returnReady};
  },rcd);
  assert.equal(persisted.device.tripReason,'rcd-line-bypass');
  assert.equal(persisted.device.tripped,true);
  assert.equal(persisted.power.d2,true,'客廳的火線仍由獨立的直接分路供電');
  assert.equal(persisted.power.d3,false);
  assert.equal(persisted.neutral,false);
  verifyModel(M,file,panel,rcd);
}

module.exports = {mixedFeed,cases:[{id:'R2',title:'客廳火線旁路、兩房共用漏保 N 回流時跳脫',run:exercise}]};
