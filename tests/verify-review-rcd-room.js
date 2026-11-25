const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');

const {LightingProject:P, LayoutModel:L, PanelModel:M} = loadProjectModels(process.argv[2]);
let passed = 0, failed = 0;
function check(id, name, run) {
  try { run(); passed++; console.log('PASS', id, name); }
  catch (error) { failed++; console.error('FAIL', id, name, error.message); }
}

function roomLayout() {
  const layout = L.setLampCount(L.demoState(), 1);
  layout.lamps[0].watts = 12;
  return layout;
}
function house(secondBranch = 'd3') {
  let p = P.fromLayout(roomLayout());
  p = P.assignRoomBranch(p, p.activeRoomId, 'd2');
  p = P.addRoom(p, '餐廳');
  p = P.replaceLayout(p, roomLayout());
  return P.assignRoomBranch(p, p.activeRoomId, secondBranch);
}
function disconnect(panel, from, to) {
  const wire = panel.wires.find(w => w.from === from && w.to === to);
  assert.ok(wire, from + ' → ' + to);
  return M.disconnect(panel, wire.id);
}
function rcdOnBranch(p) {
  let panel = M.add(p.panel, 'rcd');
  const id = panel.devices.at(-1).id;
  panel = M.rename(panel, id, '客廳漏電保護');
  panel = disconnect(panel, 'd1:out', 'd2:in');
  panel = M.connect(panel, 'd1:out', id + ':l-in');
  panel = M.connect(panel, id + ':l-out', 'd2:in');
  return {project:{...p,panel}, id};
}
function checkTrip(result, id) {
  assert.equal(result.panelFeedOff, true);
  assert.equal(result.panelRcdTrip.deviceId, id);
  assert.equal(result.panelRcdTrip.deviceName, '客廳漏電保護');
  assert.equal(result.panelRcdTrip.reasonCode, 'rcd-neutral-bypass');
  assert.match(result.panelMessage, /客廳漏電保護/);
  assert.match(result.panelMessage, /N.*回流|回流.*N/);
  assert.match(result.panelMessage, /跳脫/);
}

check('8.5r1', '非目前房間的真實負載會觸發分路 RCCB，旁路房間仍能點亮', () => {
  const {project,id} = rcdOnBranch(house());
  const p = P.sanitize(project);
  const device = p.panel.devices.find(d => d.id === id);
  assert.equal(device.tripped, true);
  assert.equal(device.on, false);
  const dining = P.graphResults(p).current;
  assert.equal(dining.groups[0].isOn, true);
  assert.ok(!dining.panelRcdTrip);
  const living = P.switchRoom(p, 'r1');
  const physical = P.evaluateLayout(living);
  checkTrip(physical, id);
  assert.equal(physical.controllerPowered, false);
  assert.equal(physical.lamps[0].isOn, false);
  assert.equal(physical.lamps[0].reasonCode, 'rcd-neutral-bypass');
  assert.equal(physical.lamps[0].reason, physical.panelMessage);
  for (const graph of [P.graphResults(living).current, ...P.stageSummaryGraph(living)]) {
    checkTrip(graph, id);
    assert.equal(graph.groups[0].reasonCode, 'rcd-neutral-bypass');
    assert.equal(graph.groups[0].isOn, false);
    assert.equal(graph.liveWatts, 0);
  }
  assert.equal(P.panelLampDemand(living).d2.knownWatts, 0);
  assert.equal(P.panelLampDemand(living).d3.knownWatts, 12);
});
check('8.5r2', '同一分路由另一房間觸發跳脫時，未接齊的燈仍指出缺端點', () => {
  const p = house('d2');
  p.layout.wires = p.layout.wires.filter(w => w.to !== 'lamp:g1:b');
  const {project,id} = rcdOnBranch(p);
  const graph = P.graphResults(project).current;
  checkTrip(graph,id);
  assert.equal(graph.groups[0].reasonCode, 'terminal-disconnected');
  assert.equal(graph.groups[0].wiringStatus, 'incomplete');
  assert.match(graph.groups[0].reason, /端點/);
  assert.match(graph.groups[0].reason, /客廳漏電保護/);
});
check('8.5r3', '負載 N 完全斷開時不會跳脫，房間可見 L 側仍帶電', () => {
  const {project,id} = rcdOnBranch(house());
  project.panel = disconnect(project.panel, 'd4:6', 'load:N');
  const living = P.switchRoom(project, 'r1');
  const graph = P.graphResults(living).current;
  const device = living.panel.devices.find(d => d.id === id);
  assert.equal(device.on,true);
  assert.ok(!device.tripped);
  assert.ok(!graph.panelRcdTrip);
  assert.equal(graph.groups[0].isOn, false);
  assert.equal(graph.physical.ports['box:control'].potential, 'live');
  assert.match(graph.panelMessage, /N.*未接通/);
});
check('8.5r4', '牆壁開關關閉時維持合閘，閉合負載才跳脫並鎖存', () => {
  let p = P.fromLayout(roomLayout());
  p = P.assignRoomBranch(p,p.activeRoomId,'d2');
  p = P.toggleWallSwitch(p,1000);
  const {project,id} = rcdOnBranch(p);
  let off = P.sanitize(project);
  assert.equal(off.panel.devices.find(d => d.id === id).on, true);
  assert.ok(!P.graphResults(off).current.panelRcdTrip);
  // hypothetically displaying other stages cannot trip the physical switch.
  P.stageSummaryGraph(off);
  assert.ok(!off.panel.devices.find(d => d.id === id).tripped);
  const on = P.toggleWallSwitch(off,10000);
  assert.equal(on.panel.devices.find(d => d.id === id).tripped, true);
  off = P.toggleWallSwitch(on,11000);
  assert.equal(P.sanitize(JSON.parse(JSON.stringify(off))).panel.devices.find(d => d.id === id).tripped,true);
});
check('8.5r5', '預覽有負載的段位不會改寫盤面，真的選到該段才會鎖存', () => {
  const layout = roomLayout();
  layout.stageIndex = 1; // This lamp is on blue. The second stage only enables yellow.
  const wired = P.assignRoomBranch(P.fromLayout(layout),'r1','d2');
  const {project,id} = rcdOnBranch(wired);
  const idle = P.sanitize(project);
  const {current,stages} = P.graphResults(idle);
  assert.equal(current.groups[0].isOn, false);
  assert.ok(!current.panelRcdTrip);
  checkTrip(stages[0],id);
  assert.equal(idle.panel.devices.find(d => d.id === id).on,true);
  const selected = P.selectStage(idle,0);
  assert.equal(selected.panel.devices.find(d => d.id === id).tripped,true);
  assert.ok(!idle.panel.devices.find(d => d.id === id).tripped);
});
check('8.5r6', '已知零瓦與未填瓦數的點亮負載分別處理，跳脫在存檔與重開後保留', () => {
  const layout = roomLayout();
  layout.lamps[0].watts = 0;
  const {project,id} = rcdOnBranch(P.assignRoomBranch(P.fromLayout(layout),'r1','d2'));
  const zero = P.sanitize(project);
  assert.equal(zero.panel.devices.find(d => d.id === id).on, true);
  const values = new Map();
  const storage = {getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value)};
  const store = P.open({initialProject:zero,storage});
  try {
    store.update(p => {p.layout.lamps[0].watts = null;});
    assert.equal(store.get().panel.devices.find(d => d.id === id).tripped, true);
  } finally { store.destroy(); }
  const restarted = P.open({initialProject:zero,storage});
  try {
    const saved = restarted.get();
    assert.equal(saved.panel.devices.find(d => d.id === id).tripReason,'rcd-neutral-bypass');
    checkTrip(P.graphResults(saved).current,id);
  } finally { restarted.destroy(); }
});
console.log(passed + ' 項通過，' + failed + ' 項未通過');
process.exitCode = failed || !passed ? 1 : 0;
