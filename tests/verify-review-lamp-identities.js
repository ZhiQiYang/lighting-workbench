const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');
const models = loadProjectModels(process.argv[2]);
const {LightingProject:P, LayoutModel:L, GraphModel:G} = models;

let passed = 0, failed = 0;
function check(id, label, run) {
  try { run(); passed++; console.log('PASS', id, label); }
  catch (error) { failed++; console.error('FAIL', id, label, error.message); }
}
function legacyLayout() {
  const layout = L.setLampCount(L.defaultState(),3);
  const ids = ['g93','spot_blue','g2'];
  for (const [i,lamp] of layout.lamps.entries()) {
    Object.assign(lamp,{id:ids[i],name:'主燈',quantity:i+1});
    delete lamp.number;
  }
  delete layout.nextLampNumber;
  layout.nextLampId = 100;
  return layout;
}
function record(items) {
  return Object.fromEntries(Array.from(items,item=>[item.id,item.number]));
}
function numberedProject() {
  const layout = legacyLayout();
  layout.lamps.forEach((lamp,i) => {lamp.number=[10,3,78][i];});
  layout.nextLampNumber = 101;
  return P.fromLayout(layout);
}
const known = {g93:10, spot_blue:3, g2:78};

check('8.6p1','舊資料按原順序分號，自訂 ID 和各組盞數不改變接線端點或燈組數', () => {
  const p=P.fromLayout(legacyLayout()), layout=p.layout;
  const expected={g93:1, spot_blue:2, g2:3};
  assert.deepEqual(record(layout.lamps),expected);
  assert.equal(layout.nextLampNumber,4);
  assert.equal(layout.nextLampId,100);
  const g=P.toGraph(p);
  assert.deepEqual(record(g.groups),expected);
  assert.equal(g.nextLampNumber,4);
  assert.equal(g.nextId,100);
  assert.equal(Object.keys(L.endpoints(layout)).filter(id=>id.startsWith('lamp:')).length,6);
  const rooms=P.panelRoomLoads(p);
  assert.deepEqual(record(rooms[0].lamps),expected);
  assert.equal(rooms[0].quantity,6);
  assert.equal(P.graphResults(p).current.groups.length,3);
});
check('8.6p2','同專案的接線操作保留既有燈號，刪除最高燈後新燈沿用下一號', () => {
  const p=numberedProject(), previous=P.toGraph(p);
  assert.deepEqual(record(previous.groups),known);
  assert.equal(previous.nextLampNumber,101);
  const fewer=G.removeGroup(previous,'g2');
  const afterDelete=P.applyGraph(p,fewer,previous);
  const added=G.addGroup(P.toGraph(afterDelete)), last=added.groups.at(-1);
  const result=P.applyGraph(afterDelete,added,P.toGraph(afterDelete));
  assert.equal(last.number,101);
  assert.deepEqual(record(result.layout.lamps),{g93:10,spot_blue:3,[last.id]:101});
  assert.equal(result.layout.nextLampNumber,102);
  assert.equal(P.toGraph(result).nextLampNumber,102);
});
check('8.6p3','兩房可同號，重排、更名、JSON 存讀及切房都保留各自的燈與下一號', () => {
  const original=numberedProject();
  let p=P.addRoom(original,'臥室');
  const second=p.activeRoomId, expectedSecond=record(p.layout.lamps);
  let first=P.switchRoom(p,original.activeRoomId), edited=structuredClone(first.layout);
  edited.lamps.reverse();
  edited.lamps[1].name='床頭燈';
  first=P.replaceLayout(first,edited,first.layout);
  assert.deepEqual(record(first.layout.lamps),known);
  assert.deepEqual(Array.from(first.layout.lamps,x=>x.id),['g2','spot_blue','g93']);
  p=P.switchRoom(first,second);
  const raw=JSON.stringify(P.toStoredProject(p)), restored=P.sanitize(JSON.parse(raw));
  assert.equal(P.roomSnapshot(restored,original.activeRoomId).layout.nextLampNumber,101);
  assert.deepEqual(record(P.roomSnapshot(restored,original.activeRoomId).layout.lamps),known);
  assert.deepEqual(record(restored.layout.lamps),expectedSecond);
  assert.equal(restored.layout.nextLampNumber,7);
  assert.equal(restored.layout.lamps[2].number,3);
  assert.equal(P.switchRoom(restored,original.activeRoomId).layout.lamps[1].name,'床頭燈');
});
check('8.6p4','復原新增退還該號並保留內部 ID 水位，重做或復原刪除把原燈號帶回原位', () => {
  const initial=numberedProject(), more=P.replaceLayout(initial,L.setLampCount(initial.layout,4),initial.layout);
  const newLamp=more.layout.lamps.at(-1), addEntry=P.historyEntry(initial,more);
  assert.equal(newLamp.number,101);
  const undoAdd=P.replayHistory(more,addEntry);
  assert.deepEqual(record(undoAdd.layout.lamps),known);
  assert.equal(undoAdd.layout.nextLampNumber,101);
  assert.equal(undoAdd.layout.nextLampId,more.layout.nextLampId);
  const redone=P.replayHistory(undoAdd,addEntry,{redo:true});
  assert.equal(redone.layout.lamps.at(-1).number,101);
  assert.equal(redone.layout.nextLampNumber,102);
  const deleted=P.replaceLayout(redone,L.removeLamp(redone.layout,'spot_blue'),redone.layout);
  const recovered=P.replayHistory(deleted,P.historyEntry(redone,deleted));
  assert.deepEqual(Array.from(recovered.layout.lamps,lamp=>lamp.number),[10,3,78,101]);
  const nextLamp=L.setLampCount(undoAdd.layout,4).lamps.at(-1);
  assert.equal(nextLamp.number,101);
  assert.notEqual(nextLamp.id,newLamp.id);
  const externalAdd=P.replaceLayout(more,L.setLampCount(more.layout,5),more.layout);
  const externalDelete=P.replaceLayout(externalAdd,L.setLampCount(externalAdd.layout,4),externalAdd.layout);
  const concurrentUndo=P.replayHistory(externalDelete,addEntry);
  assert.equal(concurrentUndo.layout.nextLampNumber,103,'保留另一編輯者真正刪除的 102 號');
  assert.equal(L.setLampCount(concurrentUndo.layout,4).lamps.at(-1).number,103);
});
check('8.6p5','獨立接線圖匯入以檔案內序號為準，技術 ID 相同的舊房不會覆蓋它', () => {
  const existing=numberedProject(), graph=P.toGraph(existing);
  graph.groups.forEach((group,i)=>{group.number=[42,19,2][i];});
  graph.nextLampNumber=170;
  const imported=P.fromGraph(graph,existing);
  assert.deepEqual(record(imported.layout.lamps),{g93:42,spot_blue:19,g2:2});
  assert.equal(imported.layout.nextLampNumber,170);
  assert.deepEqual(record(P.toGraph(imported).groups),record(graph.groups));
  for (const group of graph.groups) delete group.number;
  delete graph.nextLampNumber;
  const oldFile=P.fromGraph(graph,existing);
  assert.deepEqual(record(oldFile.layout.lamps),{g93:1,spot_blue:2,g2:3});
  assert.equal(oldFile.layout.nextLampNumber,4);
});
check('8.6p6','兩個編輯頁為不同新燈提出相同號碼時，各自的接點與既有燈號均保留', () => {
  const original=numberedProject(), previous=P.toGraph(original);
  const a=G.addGroup(previous), b=G.addGroup(previous);
  a.groups.at(-1).id='east_new';
  b.groups.at(-1).id='west_new';
  b.groups.at(-1).connections.a='blue';
  const first=P.applyGraph(original,a,previous);
  const both=P.applyGraph(first,b,previous);
  assert.deepEqual(record(both.layout.lamps),{...known,east_new:101,west_new:102});
  assert.equal(both.layout.nextLampNumber,103);
  assert.equal(P.toGraph(both).groups.find(l=>l.id==='west_new').connections.a,'blue');
});
check('8.6p7','舊版同專案頁面送回缺少燈號的記錄，重新開啟後仍保有既有編號與水位', () => {
  const initial=numberedProject();
  const values=new Map();
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const store=P.open({storage,initialProject:initial});
  try {
    store.update(p=>{
      const graph=P.toGraph(p);
      graph.groups.forEach(group=>{delete group.number;});
      delete graph.nextLampNumber;
      graph.groups[1].name='燈罩';
      return P.applyGraph(p,graph);
    });
    store.update(p=>{
      const layout=structuredClone(p.layout);
      layout.lamps.forEach(lamp=>{delete lamp.number;});
      delete layout.nextLampNumber;
      layout.lamps[1].watts=9;
      return P.replaceLayout(p,layout);
    });
  } finally {store.destroy();}
  const reopened=P.open({storage,initialProject:initial});
  try {
    const saved=reopened.get();
    assert.deepEqual(record(saved.layout.lamps),known);
    assert.equal(saved.layout.nextLampNumber,101);
    assert.equal(saved.layout.lamps[1].name,'燈罩');
    assert.equal(saved.layout.lamps[1].watts,9);
  } finally {reopened.destroy();}
});
check('8.6p8','兩分頁同時使用相同新識別碼時，晚到編輯需重試，不會覆寫另一盞燈', () => {
  const original=numberedProject(), before=P.toGraph(original);
  const a=G.addGroup(before), b=G.addGroup(before);
  a.groups.at(-1).name='玄關';
  b.groups.at(-1).name='樓梯';
  const first=P.applyGraph(original,a,before);
  assert.throws(()=>P.applyGraph(first,b,before),/另一分頁.*新增/);
  const proposed=L.setLampCount(original.layout,4);
  proposed.lamps.at(-1).name='樓梯';
  assert.throws(()=>P.replaceLayout(first,proposed,original.layout),/另一分頁.*新增/);
  assert.equal(first.layout.lamps.at(-1).name,'玄關');
  const latest=P.toGraph(first);
  const result=P.applyGraph(first,G.addGroup(latest),latest);
  assert.deepEqual(Array.from(result.layout.lamps,l=>l.number),[10,3,78,101,102]);
});
check('8.6p9','匯入差異以燈號辨別同名燈，單改燈號也能預覽，分線點仍用原名稱', () => {
  const html = fs.readFileSync(process.argv[2],'utf8');
  const packaged = JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  vm.runInContext(packaged['shared/project-io.js'],models,{filename:'shared/project-io.js'});
  const before = numberedProject();
  before.layout = L.addJunction(before.layout,{x:1,y:1},'分線點甲');
  const diff = next => Array.from(models.ProjectIO.differences(before,next),row=>[row.kind,row.text]);

  const edited = structuredClone(before), lamp = edited.layout.lamps[0];
  edited.layout.lamps.splice(1,1);
  Object.assign(lamp,{name:'吊燈',x:lamp.x+.2,quantity:4});
  edited.layout.lamps.push({...lamp,id:'spot_entry',number:101,name:'主燈'});
  edited.layout.nextLampNumber=102;
  const junction = edited.layout.junctions[0];
  Object.assign(junction,{name:'分線點乙',x:1.2});
  const rows = diff(edited);
  const has = (kind,pattern) => assert.ok(rows.some(([k,t])=>k===kind && pattern.test(t)),kind+' '+pattern);
  has('removed',/3 號 主燈/);
  has('added',/101 號 主燈/);
  has('name',/10 號 主燈.*10 號 吊燈/);
  has('position',/10 號 吊燈.*位置/);
  has('load',/10 號 吊燈/);
  has('name',/^分線點改名：分線點甲 → 分線點乙$/);
  has('position',/^分線點乙位置：\(1, 1\) m → \(1.2, 1\) m$/);

  const changedNumber = structuredClone(before);
  changedNumber.layout.lamps[0].number=55;
  const numberOnly = diff(changedNumber);
  assert.equal(numberOnly.length,1);
  assert.match(numberOnly[0][1],/10 號 主燈.*55 號 主燈/);
});
console.log(passed + ' 項通過，' + failed + ' 項未通過');
process.exitCode = failed || !passed ? 1 : 0;
