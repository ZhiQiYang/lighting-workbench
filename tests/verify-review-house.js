const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {LightingProject: P, LayoutModel: L, PanelModel: Panel} = loadProjectModels(process.argv[2]);

let passed = 0, failed = 0;
function check(id, name, test) {
  try { test(); passed++; console.log('PASS', id, name); }
  catch (error) { failed++; console.error('FAIL', id, name, error.message); }
}
function layout(...quantities) {
  const state = L.setLampCount(L.demoState(), quantities.length);
  state.lamps.forEach((lamp, i) => { lamp.quantity = quantities[i]; });
  return state;
}
function house() {
  let project = P.fromLayout(layout(2, 3));
  const east = project.activeRoomId;
  project = P.renameRoom(project, east, '東房');
  project = P.assignRoomBranch(project, east, 'd2');
  project = P.addRoom(project, '西房');
  const west = project.activeRoomId;
  project = P.replaceLayout(project, layout(4));
  project = P.assignRoomBranch(project, west, 'd2');
  project = P.addRoom(project, '另一分路');
  const other = project.activeRoomId;
  project = P.replaceLayout(project, layout(7));
  project = P.assignRoomBranch(project, other, 'd3');
  project = P.addRoom(project, '未指派房');
  const unassigned = project.activeRoomId;
  project = P.replaceLayout(project, layout(6));
  return {project, east, west, other, unassigned};
}
function rooms(project, branch) {
  return structuredClone(P.panelRoomLoads(project, branch));
}
function totals(project, branch) {
  return rooms(project, branch).map(row => [row.roomId, row.quantity]);
}
check('8.3m1', '同一分路列出所有房間和 IC，重複燈組 ID 依各房實際盞數計算', () => {
  const {project, east, west, other, unassigned} = house();
  const rows = rooms(project, 'd2');
  assert.deepEqual(rows.map(row => [row.roomId, row.roomName, row.quantity]), [[east, '東房', 5], [west, '西房', 4]]);
  assert.deepEqual(rows.map(row => row.lamps.map(lamp => [lamp.id, lamp.name, lamp.quantity, lamp.branchId])), [
    [['g1', '燈具 1', 2, 'd2'], ['g2', '燈具 2', 3, 'd2']], [['g1', '燈具 1', 4, 'd2']],
  ]);
  for (const row of rows) {
    const profile = L.profileFor(P.roomSnapshot(project, row.roomId).layout);
    assert.equal(row.profileId, profile.id);
    assert.equal(row.modelLabel, profile.modelLabel);
  }
  assert.deepEqual(totals(project), [[east, 5], [west, 4], [other, 7], [unassigned, 6]]);
  assert.deepEqual(totals(project, 'd3'), [[other, 7]]);
  assert.deepEqual(totals(project, null), [[unassigned, 6]]);
  assert.deepEqual(rooms(project, 'no-such-branch'), []);
});
check('8.3m2', '切房與存讀保持全案順序和盞數，修改目前房間即時生效', () => {
  const {project, east, west} = house();
  const original = rooms(project);
  const selected = P.switchRoom(project, east);
  assert.deepEqual(rooms(selected), original);
  const edited = P.replaceLayout(selected, layout(8, 3));
  assert.deepEqual(totals(edited, 'd2'), [[east, 11], [west, 4]]);
  const reopened = P.sanitize(JSON.parse(JSON.stringify(P.switchRoom(edited, west))));
  assert.deepEqual(rooms(reopened), rooms(edited));
  assert.deepEqual(rooms(project), original);
});
check('8.3m3', '無盤與空指派皆保留房間燈組，切房後維持未指派', () => {
  let p = P.fromLayout(layout(3));
  const first = p.activeRoomId;
  p = P.addRoom(p, '擴建房');
  const second = p.activeRoomId;
  p = P.replaceLayout(p, layout(1, 4));
  assert.deepEqual(totals(p, null), [[first, 3], [second, 5]]);
  p = P.assignRoomBranch(p, first, 'd2');
  assert.deepEqual(totals(p, 'd2'), [[first, 3]]);
  assert.deepEqual(totals(P.switchRoom(p, first), null), [[second, 5]]);
});
check('8.3m4', '移除分路只解開相關房間，復原及重做涵蓋目前與其他房的燈具', () => {
  const {project, east, west, other, unassigned} = house();
  for (const active of [unassigned, west]) {
    const storageData = new Map();
    const storage = {getItem: key => storageData.get(key) ?? null, setItem: (key, value) => storageData.set(key, value)};
    const store = P.open({initialProject:P.switchRoom(project, active), storage});
    try {
      let before;
      const removed = store.update(current => {
        before = structuredClone(current);
        return {...current, panel:Panel.remove(current.panel, 'd2')};
      });
      assert.deepEqual(totals(removed, 'd2'), []);
      assert.deepEqual(totals(removed, null), [[east, 5], [west, 4], [unassigned, 6]]);
      assert.deepEqual(totals(removed, 'd3'), [[other, 7]]);
      const step = P.historyEntry(before, removed);
      const restored = store.update(current => P.replayHistory(current, step));
      assert.deepEqual(rooms(restored), rooms(project));
      assert.deepEqual(structuredClone(restored.panel.wires), structuredClone(before.panel.wires));
      const redone = store.update(current => P.replayHistory(current, step, {redo:true}));
      assert.deepEqual(rooms(redone), rooms(removed));
    } finally { store.destroy(); }
  }
});
check('8.3m5', '在其他房間修改一顆 IC 的分路，復原及重做只影響指定房間', () => {
  const {project, east} = house();
  const changed = P.assignRoomBranch(project, east, 'd3');
  assert.deepEqual(structuredClone(changed.panel), structuredClone(project.panel));
  const step = P.historyEntry(project, changed);
  const undo = P.replayHistory(changed, step);
  assert.deepEqual(rooms(undo), rooms(project));
  assert.deepEqual(rooms(P.replayHistory(undo, step, {redo:true})), rooms(changed));
});
console.log(passed + ' 項通過，' + failed + ' 項未通過');
if (failed || !passed) process.exitCode = 1;
