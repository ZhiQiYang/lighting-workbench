const assert = require('node:assert/strict');
const path = require('node:path');
const {loadProjectModels} = require('./review-model');

const P = loadProjectModels(process.argv[2]).LightingProject;
const historical = loadProjectModels(path.join(__dirname,'../app/lighting-layout-v4.29-construction.html'));
const oldP = historical.LightingProject;
const key = (version,id) => 'ws5003-lighting-project-v' + version + (id ? ':project:' + id : '');
function bank() {
  const rows = new Map();
  return {getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
}
function fixture() {
  const storage=bank();
  const seed=oldP.fromLayout(historical.LayoutModel.demoState());
  const old=oldP.open({isHost:true,initialProject:seed,storage});
  let olderFormat;
  try {
    olderFormat=old.update(p=>{p.layout.lamps[0].name='舊版最後的修改';});
  } finally {old.destroy();}
  const id=seed.id;
  const raw=storage.getItem(key(6,id));
  assert.equal(JSON.parse(raw).updatedAt,olderFormat.updatedAt);
  const current=P.sanitize(seed);
  current.layout.lamps[0].name='新版保留的修改';
  current.revision=olderFormat.revision+8;
  current.updatedAt=olderFormat.updatedAt-1000;
  const currentRaw=JSON.stringify(P.toStoredProject(current));
  storage.setItem(key(7),currentRaw);
  storage.setItem(key(7,id),currentRaw);
  return {storage,id,current,raw,olderFormat};
}
let passed=0,failed=0;
function check(id,label,run) {
  try {run();passed++;console.log('PASS',id,label);}
  catch(error){failed++;console.error('FAIL',id,label,error.message);}
}
check('8.7m1','真實 v4.29 寫出的專案封存日期較晚，即使舊版修訂數較小也能提示',()=>{
  const {storage,id,current,olderFormat}=fixture();
  storage.setItem(key(6),JSON.stringify({...olderFormat,id:'other-house'}));
  const store=P.open({storage});
  try {
    const conflict=store.saveConflict();
    assert.equal(conflict.current.updatedAt,current.updatedAt);
    assert.equal(conflict.legacy.updatedAt,olderFormat.updatedAt);
    assert.equal(conflict.legacy.version,6);
    assert.equal(conflict.current.revision,current.revision);
    assert.equal(store.get().id,id);
    assert.equal(store.get().layout.lamps[0].name,'新版保留的修改');
  } finally {store.destroy();}
});
check('8.7m2','沿用新版不覆寫舊檔，重新打開同一份不重問，下一筆舊版異動會再問',()=>{
  const {storage,id,raw,olderFormat}=fixture();
  let store=P.open({storage});
  try {
    store.resolveSaveConflict(store.saveConflict().token,'current');
    assert.equal(store.saveConflict(),null);
    assert.equal(storage.getItem(key(6,id)),raw);
  } finally {store.destroy();}
  store=P.open({storage});
  try {
    assert.equal(store.saveConflict(),null);
    const changed=structuredClone(olderFormat);
    changed.layout.lamps[0].name='第二次舊版修改'; changed.revision++; changed.updatedAt++;
    storage.setItem(key(6,id),JSON.stringify(changed));
    assert.equal(store.saveConflict().legacy.revision,changed.revision);
  } finally {store.destroy();}
});
check('8.7m3','採用舊版前備份完整 v7 內容，舊鍵及其他專案保留，重開後仍可取回備份',()=>{
  const {storage,id,current,raw}=fixture();
  const other={...current,id:'other-active'};
  storage.setItem(key(7),JSON.stringify(P.toStoredProject(other)));
  let store=P.open({initialProject:current,storage});
  try {
    const result=store.resolveSaveConflict(store.saveConflict().token,'legacy');
    assert.equal(result.layout.lamps[0].name,'舊版最後的修改');
    assert.ok(result.revision>current.revision);
    assert.equal(storage.getItem(key(6,id)),raw);
    assert.equal(JSON.parse(storage.getItem(key(7))).id,'other-active');
  } finally {store.destroy();}
  store=P.open({initialProject:current,storage});
  try {
    assert.equal(store.saveConflict(),null);
    assert.equal(store.get().layout.lamps[0].name,'舊版最後的修改');
    const saved=store.storageRecovery().entries.find(row=>row.kind==='before-legacy');
    assert.equal(P.sanitize(JSON.parse(saved.raw)).layout.lamps[0].name,'新版保留的修改');
    assert.equal(store.status.recovery.blocked,false);
  } finally {store.destroy();}
});
check('8.7m4','首次遷移的相同內容、不同專案與沒有時間的原始接線檔不冒稱較新',()=>{
  const {storage,id,olderFormat}=fixture();
  const same=P.sanitize(olderFormat);
  same.updatedAt=olderFormat.updatedAt-20;
  const encoded=JSON.stringify(P.toStoredProject(same));
  storage.setItem(key(7),encoded);
  storage.setItem(key(7,id),encoded);
  storage.setItem('ws5003-physical-wiring-v2',JSON.stringify(historical.GraphModel.demoState()));
  const store=P.open({storage});
  try {
    assert.equal(store.saveConflict(),null);
    storage.setItem(key(6,id),JSON.stringify({...olderFormat,id:'unrelated',updatedAt:olderFormat.updatedAt+500}));
    assert.equal(store.saveConflict(),null);
  } finally {store.destroy();}
});
for (const choice of ['current','legacy']) check('8.7m5','答覆 v6（'+choice+'）後仍能看見另一份 v5 修改，兩份相同內容只問一次',()=>{
  for (const identical of [false,true]) {
    const {storage,id,olderFormat}=fixture();
    const v5={...olderFormat,schemaVersion:5,updatedAt:olderFormat.updatedAt-2,layout:structuredClone(olderFormat.layout)};
    if (!identical) v5.layout.lamps[0].name='v5 獨立接法';
    storage.setItem(key(5,id),JSON.stringify(v5));
    const store=P.open({storage});
    try {
      const first=store.saveConflict();
      assert.equal(first.legacy.version,6);
      store.resolveSaveConflict(first.token,choice);
      const second=store.saveConflict();
      if (identical) assert.equal(second,null);
      else {
        assert.equal(second?.legacy.version,5);
        store.resolveSaveConflict(second.token,'current');
        assert.equal(store.saveConflict(),null);
      }
    } finally {store.destroy();}
  }
});
check('8.7m6','採舊版時跨房保留原有燈號與下一號，新燈才領號，兩版本摘要計實際盞數',()=>{
  const {storage,id,current,olderFormat}=fixture();
  let modern=P.addRoom(current,'第二房'), legacy=oldP.addRoom(olderFormat,'第二房');
  const second=modern.activeRoomId;
  legacy.rooms.find(room=>room.id===legacy.activeRoomId).id=second;
  legacy.activeRoomId=second;
  for (const room of modern.rooms) {
    const layout=room.saved?.layout || modern.layout;
    layout.lamps.forEach((lamp,i)=>{lamp.number=11+i;lamp.quantity=2;});
    layout.nextLampNumber=44;
  }
  for (const room of legacy.rooms) {
    const layout=room.saved?.layout || legacy.layout;
    layout.lamps=layout.lamps.filter((_,i)=>i!==1 && i!==5).reverse();
    layout.wires=[];
    layout.lamps.forEach(lamp=>{lamp.quantity=3;});
    layout.lamps.push({...layout.lamps[0],id:'new'});
  }
  modern.updatedAt=100; legacy.updatedAt=200;
  const text=JSON.stringify(P.toStoredProject(modern));
  storage.setItem(key(7,id),text); storage.setItem(key(7),text);
  storage.setItem(key(6,id),JSON.stringify(legacy));
  const store=P.open({storage});
  try {
    const offered=store.saveConflict();
    assert.equal(offered.current.lampCount,24);
    assert.equal(offered.legacy.lampCount,30);
    const result=store.resolveSaveConflict(offered.token,'legacy');
    for(const room of result.rooms) {
      const layout=P.roomSnapshot(result,room.id).layout;
      assert.deepEqual(Array.from(layout.lamps,l=>[l.id,l.number]),[['g5',15],['g4',14],['g3',13],['g1',11],['new',44]]);
      assert.equal(layout.nextLampNumber,45);
    }
  } finally {store.destroy();}
});
check('8.7m7','同時或無時間的分岔用中性說明，只有表情符號不同的燈名也可辨別',()=>{
  for (const stamp of [100,undefined]) {
    const {storage,id,current,olderFormat}=fixture();
    current.updatedAt=100;
    olderFormat.updatedAt=stamp;
    current.layout.lamps[0].name='主燈😀';
    olderFormat.layout.lamps[0].name='主燈😁';
    storage.setItem(key(6,id),JSON.stringify(olderFormat));
    const text=JSON.stringify(P.toStoredProject(current));
    storage.setItem(key(7,id),text); storage.setItem(key(7),text);
    const store=P.open({storage});
    try {assert.equal(store.saveConflict()?.reason,'unknown');} finally {store.destroy();}
  }
});
check('8.7m8','同一舊格式的封存與活動鍵按實際修訂號選擇，裝置時鐘落後不會改選過時檔',()=>{
  const {storage,id,olderFormat}=fixture();
  const stale=structuredClone(olderFormat);
  stale.layout.lamps[0].name='修訂較小且時鐘超前的舊稿';
  stale.updatedAt+=9000; stale.revision--;
  storage.setItem(key(6),JSON.stringify(stale));
  const store=P.open({storage});
  try {
    const review=store.saveConflict();
    assert.equal(review.legacy.revision,olderFormat.revision);
    assert.equal(review.legacy.updatedAt,olderFormat.updatedAt);
    assert.equal(store.resolveSaveConflict(review.token,'legacy').layout.lamps[0].name,'舊版最後的修改');
  } finally {store.destroy();}
});
check('8.7m9','未完成紀錄受損時用另一份有效 v7 或備份開啟，保留毀損鍵的原文',()=>{
  for (const broken of ['index','json','only-backup']) {
    const {storage,id,current}=fixture();
    const original=JSON.stringify(P.toStoredProject(current));
    const partial={...JSON.parse(original),resetToken:'b5-interrupted',revision:current.revision+1};
    partial.layout.lamps[0].name='未完成的暫寫';
    const staged=JSON.stringify(partial), journalKey=key(7,id)+':legacy-choices';
    const journal=JSON.stringify({seen:{},backups:[{raw:original},{raw:'損壞原文'}],
      inProgress:{resetToken:partial.resetToken,backup:broken==='index'?777:1}});
    storage.setItem(journalKey,journal);
    storage.setItem(key(7),staged);
    if (broken==='only-backup') storage.setItem(key(7,id),staged);
    const store=P.open({storage});
    try {
      assert.equal(store.get().layout.lamps[0].name,'新版保留的修改');
      assert.equal(storage.getItem(key(7)),staged);
      assert.equal(storage.getItem(journalKey),journal);
      if (broken==='only-backup') assert.equal(storage.getItem(key(7,id)),staged);
      const recovery=store.storageRecovery();
      assert.ok(recovery.entries.some(row=>row.raw===journal && row.kind==='invalid'));
      assert.ok(recovery.entries.some(row=>row.raw===staged && row.kind==='invalid'));
      assert.ok(recovery.entries.some(row=>row.raw===original && row.kind==='before-legacy'));
    } finally {store.destroy();}
  }
});
console.log(passed+' 項通過，'+failed+' 項未通過');
process.exitCode=failed || !passed ? 1 : 0;
