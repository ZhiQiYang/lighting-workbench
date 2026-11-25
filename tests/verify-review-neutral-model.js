const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');

const {LightingProject:P, LayoutModel:L, GraphModel:G} = loadProjectModels(process.argv[2]);
const copy = value => JSON.parse(JSON.stringify(value));
const start = () => P.fromLayout(L.demoState());
function memory() {
  const data = new Map();
  return {getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key)};
}
function old(project) {
  const raw = copy(project);
  raw.schemaVersion = 6;
  delete raw.nColor;
  return raw;
}
let passed = 0, failed = 0;
function check(id, title, run) {
  try { run(); passed++; console.log('PASS', id, title); }
  catch (error) { failed++; console.error('FAIL', id, title, error.message); }
}
check('8.8m1','新案與缺欄的既有 v7／v6 預設白，明確錯值中止',()=>{
  const project = start(), v7 = copy(project);
  delete v7.nColor;
  for (const value of [project,P.sanitize(v7),P.sanitize(old(project))]) assert.equal(value.nColor,'white');
  for (const value of [null,'green',false,'']) {
    assert.throws(()=>P.sanitize({...project,nColor:value}),/線色/);
    assert.throws(()=>P.setNeutralColor(project,value),/線色/);
  }
  assert.throws(()=>P.setNeutralColor(project,undefined),/線色/);
});
check('8.8m2','整案黑色跨房間及頁面投影，線路與電氣結果不變',()=>{
  const base = start(), black = P.setNeutralColor(base,'black');
  assert.equal(base.nColor,'white');
  assert.equal(black.nColor,'black');
  assert.deepEqual(copy(P.evaluateLayout(black)),copy(P.evaluateLayout(base)));
  assert.deepEqual(copy(P.toGraph(black)),copy(P.toGraph(base)));
  const second = P.addRoom(black,'客房');
  const first = P.switchRoom(second,base.activeRoomId);
  assert.equal(first.nColor,'black');
  for (const room of first.rooms) assert.ok(!Object.hasOwn(room.saved || {},'nColor'));
  const next = P.applyGraph(first,P.toGraph(first));
  assert.equal(next.nColor,'black');
  assert.equal(P.setNeutralColor(next,'white').nColor,'white');
});
check('8.8m3','寫入 active、ID 封存、JSON 及可攜 HTML 內嵌專案後能重開',()=>{
  const storage = memory(), store = P.open({storage});
  const saved = store.update(p=>P.setNeutralColor(p,'black'));
  try {
    for (const key of [P.STORAGE,P.STORAGE+':project:'+saved.id]) {
      assert.equal(JSON.parse(storage.getItem(key)).nColor,'black');
    }
    const embedded = copy(P.toStoredProject(store.forExport(saved)));
    assert.equal(embedded.nColor,'black');
    const reopened = P.open({initialProject:embedded,storage:memory()});
    try { assert.equal(reopened.get().nColor,'black'); } finally { reopened.destroy(); }
  } finally { store.destroy(); }
});
check('8.8m4','同案與異案匯入缺欄舊檔均為白色，明確黑色的匯入可還原',()=>{
  const current = P.setNeutralColor(start(),'black');
  const historical = old(current), foreign = {...historical,id:'another-house'};
  const store = P.open({initialProject:current,storage:memory()});
  try {
    assert.equal(store.importProject(historical).nColor,'white');
    assert.equal(store.importProject(current).nColor,'black');
    assert.equal(store.importProject(foreign).nColor,'white');
  } finally { store.destroy(); }
});
check('8.8m5','舊分支缺少線色不誤報，採用真正舊版修改還原白色並備份新版黑色',()=>{
  const storage = memory(), initial = old(start());
  initial.updatedAt=100;
  const current = P.setNeutralColor(P.sanitize(initial),'black');
  const legacyKey='ws5003-lighting-project-v6:project:'+initial.id;
  storage.setItem(P.STORAGE,JSON.stringify(P.toStoredProject(current)));
  storage.setItem(legacyKey,JSON.stringify({...initial,updatedAt:200}));
  const store=P.open({storage});
  try {
    assert.equal(store.saveConflict(),null);
    initial.layout.lamps[0].name='舊版新燈名'; initial.updatedAt=300;
    storage.setItem(legacyKey,JSON.stringify(initial));
    const review=store.saveConflict();
    assert.equal(review.legacy.updatedAt,300);
    const result=store.resolveSaveConflict(review.token,'legacy');
    assert.equal(result.nColor,'white');
    const backup=store.storageRecovery().entries.find(entry=>entry.kind==='before-legacy');
    assert.equal(JSON.parse(backup.raw).nColor,'black');
    assert.equal(result.layout.lamps[0].name,'舊版新燈名');
    assert.equal(JSON.parse(storage.getItem(P.STORAGE)).nColor,'white');
    assert.equal(JSON.parse(storage.getItem(legacyKey)).nColor,undefined);
  } finally { store.destroy(); }
});
check('8.8m6','另一分頁改色後併入燈具改名，復原燈具時保留較新的線色',()=>{
  const storage=memory(), a=P.open({storage}), b=P.open({storage});
  try {
    a.update(p=>P.setNeutralColor(p,'black'));
    const renamed=b.update(p=>{
      const {nColor,...legacyFields}=p;
      legacyFields.layout.lamps[0].name='走道';
      return legacyFields;
    });
    assert.equal(renamed.nColor,'black');
    const before=renamed, after=b.update(p=>{p.layout.lamps[0].name='次臥';});
    const latest=a.update(p=>P.setNeutralColor(p,'white'));
    const restored=P.replayHistory(latest,P.historyEntry(before,after));
    assert.equal(restored.nColor,'white');
    assert.equal(restored.layout.lamps[0].name,'走道');
  } finally { a.destroy(); b.destroy(); }
});
check('8.8m7','實際安裝的 N 共用模組產生可定位的雙軌、接點及獨立圓標',()=>{
  const html=fs.readFileSync(process.argv[2],'utf8');
  const moduleTag=html.match(/<script\b[^>]*data-project-module="shared\/neutral-wire\.js"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(moduleTag,'找不到 N 線模組');
  const ctx=vm.createContext({});
  vm.runInContext(moduleTag[1],ctx);
  const N=ctx.NeutralWire, d='M15,30H80';
  for (const [color,outline,core] of [['white','#F8FAFC','#07111E'],['black','#A8B5C4','#05080D']]) {
    const s=N.style(color);
    assert.deepEqual([s.outline,s.core,s.outlineWidth,s.coreWidth,s.flowColor,s.flowWidth],[outline,core,6.5,2.5,'#F8FAFC',1.6]);
    const path=N.svg(d,{color,title:'<臥房>',outlineAttrs:{'data-plan-wire':'w3'},marker:{x:45,y:30}});
    assert.equal((path.match(/d="M15,30H80"/g)||[]).length,2);
    assert.match(path,/data-plan-wire="w3"[^>]*><title>&lt;臥房&gt;<\/title>/);
    assert.match(path,/data-n-badge=/);
    assert.match(path,/font-size="12"[^>]*>N<\/text>/);
    assert.ok(path.includes('style="fill:'+s.markerInk+'"'));
    assert.doesNotMatch(N.svg(d,{color}),/data-n-badge=|stroke-dasharray/);
    assert.match(N.dot(15,30,{color}),/r="5.5"/);
    assert.match(N.dot(15,30,{color}),/r="2.2"/);
    assert.match(N.badge(45,30,{color}),/r="10"/);
    assert.match(N.svg(d,{color,idle:true}),/opacity="0.28"/);
    const branch=N.svg(d,{color,outlineWidth:6,coreWidth:1.6,scale:.5});
    assert.match(branch,/stroke-width="3" data-neutral-outline/);
    assert.match(branch,/stroke-width="0.8" data-neutral-core/);
    const legend=N.legend(color);
    assert.ok(legend.includes('<svg aria-hidden="true"'));
    assert.ok(legend.includes(color === 'black' ? 'N 線（黑）' : 'N 線（白）'));
    assert.match(legend,/data-n-badge=/);
  }
});
check('8.8m8','只匯入舊接線圖沿用黑色專案，明確載入整份缺欄舊專案則為白色',()=>{
  const project=P.setNeutralColor(P.addRoom(start(),'次臥'),'black');
  const store=P.open({initialProject:project,storage:memory()});
  try {
    const graph=G.demoState();
    graph.groups[0].name='接線檔的第一盞';
    const result=store.importProject(graph);
    assert.equal(result.id,project.id);
    assert.equal(result.activeRoomId,project.activeRoomId);
    assert.equal(result.rooms.length,project.rooms.length);
    assert.equal(result.layout.lamps[0].name,'接線檔的第一盞');
    assert.equal(result.nColor,'black');
    const replaced=store.importProject(old(project));
    assert.equal(replaced.id,project.id);
    assert.equal(replaced.nColor,'white');
    assert.equal(store.restoreImport(P.revisionKey(replaced)).nColor,'black');
  } finally { store.destroy(); }
});
console.log(passed+' 項通過，'+failed+' 項未通過');
process.exitCode=failed ? 1 : 0;
