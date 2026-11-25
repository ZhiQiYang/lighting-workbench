const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');

const {LightingProject: P, LayoutModel: L, PanelModel: Panel} = loadProjectModels(process.argv[2]);
let passed = 0, failed = 0;
function check(id, name, test) {
  try { test(); passed++; console.log('PASS', id, name); }
  catch (error) { failed++; console.error('FAIL', id, name, error.message); }
}
function wiredRoom() {
  const layout = L.demoState();
  layout.lamps[0].watts = 12;
  return P.fromLayout(layout);
}
function checkUnassigned(project) {
  const result = P.evaluateLayout(project);
  const graph = P.graphResults(project).current;
  assert.equal(result.panelFeedOff, true);
  assert.equal(result.controllerPowered, false);
  assert.equal(result.litCount, 0);
  assert.equal(graph.litGroupCount, 0);
  assert.equal(Panel.lampPowered(project.panel, 'g1'), false);
  for (const lamp of [...result.lamps, ...graph.groups]) {
    assert.equal(lamp.isOn, false);
    assert.equal(lamp.panelUnassigned, true);
    assert.match(lamp.reason, /未指派・不亮/);
  }
}
check('8.2a', '未建配電盤，即使本地 IC 與燈已接齊仍然未指派、不亮', () => checkUnassigned(wiredRoom()));
check('8.2b', '既有空指派及明確解除指派的燈沒有獨立電源', () => {
  for (const assignments of [{}, {g1:null}]) {
    const p = wiredRoom();
    p.panel = {...Panel.createDefault([]), assignments};
    checkUnassigned(p);
    assert.equal(P.panelLampDemand(p).d2.knownWatts, 0);
  }
});
check('8.2c', '已接分路的房間可供電，關總開關後停止供電且保留指派', () => {
  const room = wiredRoom();
  const p = P.assignRoomBranch(room, room.activeRoomId, 'd2');
  assert.equal(P.evaluateLayout(p).lamps[0].isOn, true);
  assert.equal(P.graphResults(p).current.groups[0].isOn, true);
  assert.equal(P.panelLampDemand(p).d2.knownWatts, 12);
  p.panel = Panel.toggle(p.panel, 'd1');
  const lamp = P.evaluateLayout(p).lamps[0];
  assert.equal(lamp.isOn, false);
  assert.ok(!lamp.panelUnassigned);
  assert.match(lamp.reason, /分路未供電/);
});
check('8.2d', '未指派的燈同時保留缺接 B 端的接線診斷', () => {
  const p = wiredRoom();
  p.layout.wires = p.layout.wires.filter(wire => ![wire.from, wire.to].includes('lamp:g1:b'));
  const group = P.graphResults(p).current.groups[0];
  assert.equal(group.isOn, false);
  assert.equal(group.panelUnassigned, true);
  assert.equal(group.wiringStatus, 'incomplete');
  assert.equal(group.reasonCode, 'terminal-disconnected');
  assert.match(group.reason, /未指派・不亮/);
  assert.match(group.reason, /端點/);
});
check('8.2e', '首次指派其他房間不會替目前房間接上分路', () => {
  const first = wiredRoom(), second = P.addRoom(first, '未指派房');
  second.layout = L.demoState();
  const p = P.assignRoomBranch(second, first.activeRoomId, 'd2');
  checkUnassigned(p);
  const assigned = P.switchRoom(p, first.activeRoomId);
  assert.equal(P.evaluateLayout(assigned).lamps[0].isOn, true);
});
function oneLamp(watts, quantity) {
  const layout = L.setLampCount(L.demoState(), 1);
  Object.assign(layout.lamps[0], {watts, quantity});
  return layout;
}
check('8.2f', '舊逐燈指派專案新增接好線的燈，不會借用另一盞的分路', () => {
  const first = P.fromLayout(oneLamp(12, 3));
  const p = P.assignRoomBranch(first, first.activeRoomId, 'd2');
  let layout = L.setLampCount(p.layout, 2);
  const id = layout.lamps[1].id;
  Object.assign(layout.lamps[1], {watts:20, quantity:4});
  layout = L.connect(layout, 'ic:blue', 'lamp:' + id + ':a');
  layout = L.connect(layout, 'box:neutral', 'lamp:' + id + ':b');
  const expanded = P.replaceLayout(p, layout);
  assert.equal(Object.hasOwn(expanded.panel.assignments, id), false);
  const physical = P.evaluateLayout(expanded), graph = P.graphResults(expanded).current;
  for (const lamps of [physical.lamps, graph.groups]) {
    assert.equal(lamps.find(lamp => lamp.id === 'g1').isOn, true);
    assert.equal(lamps.find(lamp => lamp.id === id).isOn, false);
    assert.match(lamps.find(lamp => lamp.id === id).reason, /未指派・不亮/);
  }
  assert.equal(graph.litLampCount, 3);
  assert.equal(graph.liveWatts, 36);
  assert.equal(P.panelLampDemand(expanded).d2.knownWatts, 36);
});
check('8.2g', '配電盤建立前新增房間，來回切換或重新載入仍未指派', () => {
  const first = P.fromLayout(oneLamp(12, 2));
  let second = P.addRoom(first, '施工中');
  second = P.replaceLayout(second, oneLamp(9, 3));
  const saved = P.assignRoomBranch(P.switchRoom(second, first.activeRoomId), first.activeRoomId, 'd2');
  const restored = P.sanitize(JSON.parse(JSON.stringify(saved)));
  checkUnassigned(P.switchRoom(restored, second.activeRoomId));
  assert.equal(P.panelLampDemand(restored).d2.knownWatts, 24);
  const assigned = P.assignRoomBranch(restored, second.activeRoomId, 'd2');
  // Each room uses its own local g1, contributing respectively 2 x 12 W and 3 x 9 W.
  for (const room of assigned.rooms) {
    const demand = P.panelLampDemand(P.switchRoom(assigned, room.id)).d2;
    assert.equal(demand.knownWatts, 51);
    assert.equal(demand.unknownGroups, 0);
  }
});
console.log(passed + ' 項通過，' + failed + ' 項未通過');
process.exitCode = failed || !passed ? 1 : 0;
