const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {LightingProject:P, LayoutModel:L, PanelModel:Panel} = loadProjectModels(process.argv[2]);
const copy = value => structuredClone(value);
const bank = () => {
  const values = new Map();
  return {getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value)};
};
let passed = 0, failed = 0;
function check(id, text, fn) {
  try { fn(); passed++; console.log('PASS', id, text); }
  catch (error) { failed++; console.error('FAIL', id, text, error.message); }
}
function lamps() {
  const state = L.setLampCount(L.demoState(), 2);
  state.lamps.forEach(lamp => { lamp.watts=12; lamp.quantity=2; });
  return state;
}
function legacy(first, second) {
  let p = P.fromLayout(lamps());
  p.panel = Panel.createDefault([]);
  p = P.addRoom(p, '第二房');
  p = P.replaceLayout(p, lamps());
  p = copy(p);
  p.schemaVersion = 6;
  delete p.rooms[0].branchId; delete p.rooms[1].branchId;
  p.rooms[0].saved.assignments = first;
  p.panel.assignments = second;
  return p;
}
function storedShape(p) {
  assert.equal(p.schemaVersion, 7);
  assert.ok(!Object.hasOwn(p.panel, 'assignments'));
  assert.ok(p.rooms.every(r => Object.hasOwn(r,'branchId') && (!r.saved || !Object.hasOwn(r.saved,'assignments'))));
}
check('8.4m1','v6 保留兩房資料，分路一致自動沿用，不同分路保留原紀錄等待選擇', () => {
  const raw = legacy({g1:'d2',g2:'d2'},{g1:'d2',g2:'d3'});
  const p = P.sanitize(raw);
  assert.equal(p.schemaVersion,7);
  assert.equal(p.activeRoomId,raw.activeRoomId);
  assert.deepEqual(p.rooms.map(r=>r.id).join(','),raw.rooms.map(r=>r.id).join(','));
  assert.equal(p.rooms[0].branchId,'d2');
  assert.ok(!p.rooms[0].branchMigration);
  assert.equal(p.rooms[1].branchId,null);
  assert.deepEqual(copy(p.rooms[1].branchMigration.assignments),{g1:'d2',g2:'d3'});
  assert.deepEqual(copy(p.panel.assignments),{g1:null,g2:null});
  assert.equal(P.evaluateLayout(p).litCount,0);
  assert.equal(P.panelRoomLoads(p,'d3').length,0);
});
check('8.4m2','早期單房檔全無、空 key、明確未接與部分指派分別遷移', () => {
  for (const version of [2,3,4,5]) {
    for (const [map, expected, pending] of [[{},null,false],[{g1:null,g2:null},null,false],[{g1:'d3',g2:'d3'},'d3',false],[{g1:'d2'},null,true]]) {
      const raw=legacy({},map); raw.schemaVersion=version; delete raw.rooms; delete raw.activeRoomId;
      const p=P.sanitize(raw), room=p.rooms[0];
      assert.equal(p.rooms.length,1); assert.equal(p.activeRoomId,'r1');
      assert.equal(room.branchId,expected); assert.equal(Boolean(room.branchMigration),pending);
      if (pending) assert.deepEqual(copy(room.branchMigration.assignments),{g1:'d2',g2:null});
    }
  }
});
check('8.4m3','錯傳逐燈投影無法切割 IC，新增燈、切房與負載皆隨房間分路', () => {
  let p=P.sanitize(legacy({g1:'d2',g2:'d2'},{g1:'d3',g2:'d3'}));
  const expectedDemand=copy(P.panelLampDemand(p)), expectedLamps=copy(P.evaluateLayout(p).lamps);
  p.panel.assignments={g1:'d2',g2:null};
  p.rooms[0].saved.assignments={g1:null,g2:'d3'};
  const first=p.rooms[0].id, other=p.rooms[1].id;
  assert.deepEqual(P.panelRoomLoads(p,'d3').map(r=>r.roomId).join(','),other);
  assert.deepEqual(copy(P.roomSnapshot(p,first).assignments),{g1:'d2',g2:'d2'});
  assert.ok(expectedDemand.d3.knownWatts>0);
  assert.deepEqual(copy(P.panelLampDemand(p)),expectedDemand);
  assert.deepEqual(copy(P.evaluateLayout(p).lamps),expectedLamps);
  assert.equal(P.evaluateLayout({layout:p.layout,panel:p.panel}).litCount,0);
  assert.deepEqual(copy(P.evaluateLayout({layout:p.layout,panel:p.panel,branchId:'d3'}).lamps),expectedLamps);
  p=P.replaceLayout(p,L.setLampCount(p.layout,3));
  assert.deepEqual(copy(p.panel.assignments),{g1:'d3',g2:'d3',[p.layout.lamps[2].id]:'d3'});
  p=P.switchRoom(p,first);
  assert.deepEqual(copy(p.panel.assignments),{g1:'d2',g2:'d2'});
  const clean=P.toStoredProject(p); storedShape(clean);
  assert.deepEqual(copy(P.sanitize(clean)),copy(P.sanitize(p)));
});
check('8.4m4','舊版全域與單檔封存遷移獨立保存，原文及待確認紀錄都能復查', () => {
  const raw=legacy({g1:'d2'},{g1:'d2',g2:'d3'}), json=JSON.stringify(raw), storage=bank();
  storage.setItem('ws5003-lighting-project-v6',json);
  storage.setItem('ws5003-lighting-project-v6:project:'+raw.id,json);
  const store=P.open({storage});
  try {
    const file=JSON.parse(storage.getItem('ws5003-lighting-project-v7'));
    storedShape(file);
    assert.deepEqual(file,JSON.parse(storage.getItem('ws5003-lighting-project-v7:project:'+raw.id)));
    assert.equal(storage.getItem('ws5003-lighting-project-v6'),json);
    assert.deepEqual(file.rooms[0].branchMigration.assignments,{g1:'d2',g2:null});
    const isolated=bank(), other=structuredClone(raw);other.id='different-project';
    isolated.setItem('ws5003-lighting-project-v7',JSON.stringify({...file,id:other.id}));
    isolated.setItem('ws5003-lighting-project-v6:project:'+raw.id,json);
    const scoped=P.open({initialProject:raw,storage:isolated});
    try {
      storedShape(JSON.parse(isolated.getItem('ws5003-lighting-project-v7:project:'+raw.id)));
      assert.equal(JSON.parse(isolated.getItem('ws5003-lighting-project-v7')).id,other.id);
      assert.deepEqual(copy(scoped.get().rooms[1].branchMigration),file.rooms[1].branchMigration);
    } finally { scoped.destroy(); }
  } finally { store.destroy(); }
});
check('8.4m5','明確指派或保持未指派可結束遷移，跨房復原與重做恢復待確認紀錄', () => {
  const original=P.sanitize(legacy({g1:'d2',g2:'d3'},{g1:'d2'}));
  for(const room of original.rooms) for(const branch of [null,'d3']) {
    const next=P.assignRoomBranch(original,room.id,branch);
    const target=next.rooms.find(r=>r.id===room.id);
    assert.ok(!target.branchMigration);
    assert.equal(target.branchId,branch);
    const entry=P.historyEntry(original,next);
    const restored=P.replayHistory(next,entry);
    assert.deepEqual(copy(P.toStoredProject(restored)),copy(P.toStoredProject(original)));
    assert.deepEqual(copy(P.toStoredProject(P.replayHistory(restored,entry,{redo:true}))),copy(P.toStoredProject(next)));
  }
});
check('8.4m6','移除分路解除整顆 IC，其他房的舊分路待確認紀錄仍可取回', () => {
  const store=P.open({initialProject:legacy({g1:'d2',g2:'d2'},{g1:'d2',g2:'d3'}),storage:bank()});
  try {
    const before=store.get();
    const after=store.update(p=>{p.panel=Panel.remove(p.panel,'d2');});
    assert.equal(after.rooms[0].branchId,null);
    assert.deepEqual(copy(after.rooms[1].branchMigration.assignments),{g1:'d2',g2:'d3'});
    assert.equal(P.panelRoomLoads(after,'d2').length,0);
    const restored=store.update(p=>P.replayHistory(p,P.historyEntry(before,after)));
    assert.equal(restored.rooms[0].branchId,'d2');
    assert.equal(restored.rooms[1].branchMigration.assignments.g1,'d2');
  } finally {store.destroy();}
});
console.log(passed + ' 項通過，' + failed + ' 項未通過');
if (!passed || failed) process.exitCode=1;
