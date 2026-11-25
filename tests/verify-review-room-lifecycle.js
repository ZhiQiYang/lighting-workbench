const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {LightingProject:P, LayoutModel:L, SpaceModel:S} = loadProjectModels(process.argv[2]);
const plain = value => JSON.parse(JSON.stringify(value));
const db = () => {
  const data = new Map();
  return {getItem:key=>data.get(key)??null, setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key)};
};
const open = (storage, options={})=>P.open({isHost:true,storage,...options});
function content(project) {
  const {history,updatedAt,revision,resetToken,...data} = P.toStoredProject(project);
  return plain(data);
}
let passed=0, failed=0;
function check(code,label,run) {
  try {run(); passed++; console.log('PASS',code,label);}
  catch (error) {failed++; console.error('FAIL',code,label,error.message);}
}
check('8.10m1','首次選擇前重新整理仍須選擇；空白房 6×4、零燈零線、下一盞從 1 號起',()=>{
  const storage=db(), template=P.fromLayout(L.demoState());
  let s=open(storage,{fallbackProject:template});
  assert.equal(s.status.needsWelcome,true); assert.equal(storage.getItem(P.STORAGE),null);
  s.destroy(); s=open(storage,{fallbackProject:template}); assert.equal(s.status.needsWelcome,true);
  const p=s.startProject('blank'); assert.equal(s.status.needsWelcome,false);
  assert.equal(p.rooms.length,1); assert.equal(p.rooms[0].name,'房間 1');
  assert.deepEqual([p.layout.room.width,p.layout.room.depth,p.layout.lamps.length,p.layout.wires.length],[6,4,0,0]);
  assert.equal(L.setLampCount(p.layout,1).lamps[0].number,1);
  assert.equal(s.getHistory().cursor,0); s.destroy();
  s=open(storage); assert.equal(s.status.needsWelcome,false); assert.equal(s.get().id,p.id); s.destroy();
});
check('8.10m2','示範兩房實際接線與供電、燈數及房間尺寸符合目標',()=>{
  const p=P.createDemoProject();
  assert.deepEqual(plain(p.rooms.map(r=>r.name)),['房間 1','臥室']);
  for(const [i,[name,number,width,depth]] of [['客廳照明',6,6,4],['房間照明',4,4,3.5]].entries()) {
    const room=p.rooms[i], q=P.switchRoom(p,room.id), branch=q.panel.devices.find(d=>d.id===room.branchId);
    assert.equal(branch.name,name); assert.deepEqual([q.layout.room.width,q.layout.room.depth],[width,depth]);
    assert.equal(q.layout.lamps.length,number); assert.equal(Object.values(q.panel.assignments).length,number);
    assert.ok(Object.values(q.panel.assignments).every(b=>b===room.branchId));
    assert.equal(q.layout.wires.length,number*2+2);
    assert.ok(P.evaluateLayout(q).lamps.some(lamp=>lamp.isOn),'示範房應可實際亮燈');
  }
});
check('8.10m3','新房重用第一個未使用名稱，名稱含空白或舊重名時仍可安全修正',()=>{
  let p=P.fromLayout(L.defaultState()); p=P.addRoom(p,'房間 3');
  p=P.addRoom(p); assert.equal(p.rooms.at(-1).name,'房間 2'); assert.equal(p.layout.lamps.length,0);
  assert.equal(p.activeRoomId,p.rooms.at(-1).id); assert.equal(P.nextRoomName(p),'房間 4');
  assert.throws(()=>P.renameRoom(p,p.activeRoomId,' 房間 1 ')); assert.throws(()=>P.addRoom(p,'房間 2'));
  assert.throws(()=>P.renameRoom(p,p.activeRoomId,'  '));
  p=P.renameRoom(p,p.activeRoomId,' 玄關 '); assert.equal(p.rooms.at(-1).name,'玄關');
  p.rooms[1].name='房間 1'; p=P.sanitize(p);
  assert.equal(P.renameRoom(p,p.rooms[1].id,'書房').rooms[1].name,'書房');
});
check('8.10m4','刪除整間房只記一步，完整還原分路、配置與順序，最後一房受保護',()=>{
  const storage=db(), p=P.createDemoProject(), id=p.rooms[1].id;
  let s=open(storage,{initialProject:p}); s.update(q=>P.switchRoom(q,id));
  s.update(q=>{
    const room=q.layout.room;
    room.outline=[{x:0,y:0},{x:room.width,y:0},{x:room.width,y:room.depth-0.2},
      {x:room.width-0.2,y:room.depth},{x:0,y:room.depth}];
    const opening=S.createOpeningDraft(q.roomModel,room,'door',0);
    q.roomModel=S.upsertOpening(q.roomModel,room,{...opening,name:'臥室木門'});
    q.layout.lamps[0].name='床頭燈';q.layout.lamps[0].quantity=2;
  });
  const before=content(s.get()); const notes=[];s.subscribe((q,meta)=>notes.push(meta));
  s.edit({view:'rooms',label:'刪除臥室'},q=>P.removeRoom(q,id));
  assert.equal(s.get().rooms.length,1);assert.equal(s.get().activeRoomId,p.rooms[0].id);
  assert.equal(s.getHistory().cursor,1);assert.equal(notes.at(-1).view,'rooms');
  assert.throws(()=>P.removeRoom(s.get(),p.rooms[0].id),/至少.*一間/);
  s.destroy();s=open(storage,{initialProject:p});const replay=[];s.subscribe((q,meta)=>replay.push(meta));
  assert.deepEqual(content(s.undo()),before);assert.equal(replay.at(-1).label,'刪除臥室');
  s.redo();assert.equal(s.get().rooms.length,1);s.undo();
  s.update(q=>P.switchRoom(q,p.rooms[0].id));
  const inactiveBefore=content(s.get());
  s.edit({view:'rooms',label:'刪除非目前的臥室'},q=>P.removeRoom(q,id));
  assert.deepEqual(content(s.undo()),inactiveBefore);s.destroy();
});
check('8.10m5','已有專案切換後可跨重新整理由共用歷程復原、重做及繼續撤回原先步驟',()=>{
  const storage=db();let s=open(storage);
  s.startProject('demo');s.update(p=>P.switchRoom(p,p.rooms[1].id));
  s.edit({view:'space',label:'改房名'},p=>P.renameRoom(p,p.activeRoomId,'主臥'));
  const before=content(s.get());const next=s.startProject('blank',P.revisionKey(s.get()),'panel');
  assert.equal(next.layout.lamps.length,0);assert.equal(next.id,before.id);
  const h=s.getHistory();assert.equal(h.cursor,2);assert.equal(h.entries.at(-1).view,'panel');
  s.destroy();s=open(storage);assert.deepEqual(content(s.undo(h.entries.at(-1).id)),before);
  s.destroy();s=open(storage);assert.deepEqual(content(s.redo()),content(next));
  s.undo();s.undo();assert.equal(s.get().rooms[1].name,'臥室');s.destroy();
});
check('8.10m6','舊專案、嵌入檔、原始布局、問題存檔不彈首次選擇；首次匯入不再顯示',()=>{
  const template=P.fromLayout(L.demoState()), stale=plain(template);stale.schemaVersion=5;
  for(const [key,value] of [['ws5003-lighting-project-v5',JSON.stringify(stale)],['ws5003-lighting-layout-v1',JSON.stringify(template.layout)],[P.STORAGE,'not-json']]){
    const storage=db();storage.setItem(key,value);const s=open(storage);
    assert.equal(s.status.needsWelcome,false);assert.equal(storage.getItem(key),value);s.destroy();
  }
  const embedded=open(db(),{initialProject:template});assert.equal(embedded.status.needsWelcome,false);embedded.destroy();
  const s=open(db());s.importProject(template,P.revisionKey(s.get()));assert.equal(s.status.needsWelcome,false);
  assert.equal(s.importUndoStatus().available,false,'首次匯入不能撤回為從未選過的背景範本');s.destroy();
});
check('8.10m7','另一分頁先建立或編輯時，舊確認不得覆蓋；當前專案完整保留',()=>{
  const storage=db(),a=open(storage),b=open(storage);const old=P.revisionKey(b.get());
  a.startProject('demo');assert.throws(()=>b.startProject('blank',old));
  assert.equal(b.get().id,a.get().id);assert.equal(b.status.needsWelcome,false);
  const before=P.revisionKey(a.get());b.edit({view:'rooms',label:'改名'},p=>P.renameRoom(p,p.activeRoomId,'工作間'));
  assert.throws(()=>a.startProject('blank',before));assert.equal(a.get().rooms[0].name,'工作間');a.destroy();b.destroy();
});
check('8.10m8','同名第一房換案仍分隔舊頁、完整工作區匯出續復原；內容判斷承認無燈房的編輯',()=>{
  const s=open(db());const original=s.startProject('blank');
  assert.equal(P.hasProjectContent(original),false);
  s.edit({view:'rooms',label:'自訂房名'},p=>P.renameRoom(p,p.activeRoomId,'閣樓'));
  assert.equal(P.hasProjectContent(s.get()),true);
  const current=content(s.get()), oldChild=P.open({environment:{parent:{LightingProjectHost:s}}});
  const next=s.startProject('demo');assert.notEqual(next.activeRoomId,original.activeRoomId);
  assert.throws(()=>oldChild.edit({view:'rooms',label:'先前頁面的改名'},q=>P.renameRoom(q,q.activeRoomId,'過期')));
  const embedded=open(db(),{initialProject:plain(P.toStoredProject(next))});
  assert.deepEqual(content(embedded.undo()),current);assert.deepEqual(content(embedded.redo()),content(next));
  oldChild.destroy();embedded.destroy();s.destroy();
});
console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;
