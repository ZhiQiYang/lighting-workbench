const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');
const {createFixture} = require('./verify-review-rcd-ui');

const file = process.argv[2];
const {LightingProject: P, LayoutModel: L, PanelModel: M} = loadProjectModels(file);
const project = P.createDemoProject();
const branch = project.rooms.find(room => room.id === project.activeRoomId).branchId;
const main = project.panel.devices.find(device => device.kind === 'main');
const manualOff = {...project, panel: M.toggle(project.panel, branch)};
const results = [];

function check(title, verify) {
  try {
    verify();
    results.push(true);
    console.log('PASS 8.14b ' + title);
  } catch (error) {
    results.push(false);
    console.error('FAIL 8.14b ' + title + ' ' + error.message);
  }
}

check('房間照明分路由資訊按鈕關閉時，布局與接線模型說明分路已關閉', () => {
  const off = P.evaluateLayout(manualOff);
  assert.equal(off.upstreamLive, false);
  assert.equal(off.litCount, 0);
  assert.match(off.panelMessage, /分路已關閉/);
  assert.equal(off.panelBranchOff, true);
  const graph = P.evaluateGraph(manualOff);
  assert.equal(graph.physical.panelBranchOff, true);
  assert.equal(graph.panelMessage, off.panelMessage);
  assert.equal(graph.litGroupCount, 0);
  const restored = P.evaluateLayout({...manualOff, panel: M.toggle(manualOff.panel, branch)});
  assert.ok(restored.litCount > 0);
  assert.ok(!restored.panelBranchOff);
});

check('總開關斷開、分路未指派或漏電跳脫時，保留各自的原因', () => {
  const sources = [
    [{...project, panel: M.toggle(project.panel, main.id)}, /未供電/],
    [P.assignRoomBranch(project, project.activeRoomId, null), /未指派/],
    [createFixture(file, {neutral: 'bypassed'}).project, /跳脫/]
  ];
  for (const [source, message] of sources) {
    const layout = P.evaluateLayout(source);
    assert.ok(!layout.panelBranchOff);
    assert.match(layout.panelMessage, message);
    assert.doesNotMatch(layout.panelMessage, /分路已關閉/);
  }
});

check('手柄 OFF 但實體出線另接 L 仍供電時，亮燈摘要反映電路', () => {
  const bypass = {...manualOff, panel: M.connect(manualOff.panel, 'supply:L', branch + ':out')};
  const layout = P.evaluateLayout(bypass);
  assert.equal(layout.upstreamLive, true);
  assert.ok(layout.litCount > 0);
  assert.ok(!layout.panelBranchOff);
});
check('已有實體分路的空房 IC 仍列入移除影響，數量為零', () => {
  const emptyRoom = P.replaceLayout(project, L.setLampCount(project.layout, 0));
  const rows = P.panelRoomLoads(emptyRoom, branch);
  const row = rows.find(item => item.roomId === project.activeRoomId);
  assert.ok(row, '應列出仍接在分路上的 IC');
  assert.equal(row.quantity, 0);
  assert.equal(row.lamps.length, 0);
});
process.exitCode = reportChecks(results);
