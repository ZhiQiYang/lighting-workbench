const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadProjectModels}=require('./review-model');
const models=loadProjectModels(process.argv[2]);
const {LightingProject:P,LayoutModel:L}=models;
const plain=v=>JSON.parse(JSON.stringify(v));
function storage() {
  const data=new Map();
  return {max:Infinity,getItem:k=>data.get(k)??null,removeItem:k=>data.delete(k),setItem(k,v){
    const size=[...data.entries()].reduce((n,[key,s])=>n+(key===k?0:s.length),v.length);
    if(size>this.max){const e=new Error('quota');e.name='QuotaExceededError';throw e;}
    data.set(k,v);
  }};
}
const meta=(view,label,roomId)=>({view,label,roomId});
const rename=(s,name)=>s.edit(meta('layout','改燈名為'+name),p=>{p.layout.lamps[0].name=name;});
const lamp=s=>s.get().layout.lamps[0].name;
let success=0,failed=0;
function check(code,title,fn){
  try{fn();console.log('PASS',code,title);success++;}
  catch(e){console.error('FAIL',code,title,e.message);failed++;}
}
check('8.9m1','從舊檔開啟、記一筆欄位差異、重開可復原與重做',()=>{
  const db=storage(),seed=P.fromLayout(L.demoState());delete seed.history;
  let s=P.open({initialProject:seed,storage:db});const original=lamp(s);
  assert.equal(s.getHistory().entries.length,0);
  rename(s,'走道');const h=s.getHistory(), e=h.entries[0];
  assert.equal(h.cursor,1);assert.ok(e.id && Number.isFinite(e.time));
  assert.deepEqual([e.view,e.label,e.roomId,e.roomName],['layout','改燈名為走道',seed.activeRoomId,'房間 1']);
  const raw=db.getItem(P.STORAGE+':project:'+seed.id);
  assert.ok(JSON.stringify(JSON.parse(raw).history).length<JSON.stringify(seed.layout).length);
  s.destroy();s=P.open({initialProject:seed,storage:db});
  assert.equal(s.undo(e.id).layout.lamps[0].name,original);s.destroy();
  s=P.open({initialProject:seed,storage:db});
  assert.equal(s.getHistory().cursor,0);assert.equal(s.redo(e.id).layout.lamps[0].name,'走道');s.destroy();
});
check('8.9m2','跨房新增、改名、切房、刪房與復原重做回到來源',()=>{
  const s=P.open({storage:storage()}), first=s.get().activeRoomId;
  const second=s.edit(meta('rooms','新增客房'),p=>P.addRoom(p,'客房')).activeRoomId;
  rename(s,'客房燈');s.update(p=>P.switchRoom(p,first));
  assert.equal(s.getHistory().entries.length,2);
  assert.equal(s.undo().activeRoomId,second);
  assert.equal(s.undo().activeRoomId,first);assert.equal(s.get().rooms.length,1);
  assert.equal(s.redo().activeRoomId,second);s.redo();
  s.edit(meta('rooms','刪除客房',second),p=>{
    const result=P.switchRoom(p,first);result.rooms=result.rooms.filter(r=>r.id!==second);return result;
  });
  assert.equal(s.undo().activeRoomId,second);assert.equal(lamp(s),'客房燈');
  assert.equal(s.redo().activeRoomId,first);s.destroy();
});
check('8.9m3','非編輯操作不增加步數，重做保留，新編輯取代重做分支',()=>{
  const s=P.open({storage:storage()});rename(s,'甲');rename(s,'乙');s.undo();
  const undone=s.getHistory().entries[1].id;
  s.edit(meta('layout','相同燈名'),p=>p);s.update(p=>P.selectStage(p,1));
  assert.equal(s.getHistory().cursor,1);assert.equal(s.getHistory().entries[1].id,undone);
  rename(s,'丙');assert.equal(s.getHistory().entries.length,2);
  assert.ok(!s.getHistory().entries.some(e=>e.id===undone));assert.equal(s.get().layout.stageIndex,1);s.destroy();
});
check('8.9m4','一次只接受最新步驟，另一分頁的新修改不被舊按鈕蓋掉',()=>{
  const db=storage(),s=P.open({storage:db}),t=P.open({storage:db});
  rename(s,'客廳');const first=s.getHistory().entries[0].id;
  rename(t,'次臥');assert.throws(()=>s.undo(first));assert.equal(s.getHistory().entries.length,2);
  s.undo();assert.equal(lamp(s),'客廳');assert.equal(t.getHistory().cursor,1);s.destroy();t.destroy();
});
check('8.9m5','最多 50 步，完整 JSON 及可攜專案攜帶已復原的位置',()=>{
  const s=P.open({storage:storage()});
  for(let i=0;i<54;i++)rename(s,'燈'+i);
  s.undo();const history=s.getHistory();assert.equal(history.entries.length,50);assert.equal(history.cursor,49);
  assert.equal(history.entries[0].label,'改燈名為燈4');
  const transferred=plain(P.toStoredProject(s.get())), t=P.open({initialProject:transferred,storage:storage()});
  t.redo();assert.equal(lamp(t),'燈53');const first=t.undo();assert.equal(first.layout.lamps[0].name,'燈52');s.destroy();t.destroy();
});
check('8.9m6','儲存配額不足先裁最舊紀錄，主鍵、封存與重開的進度相同',()=>{
  const db=storage(),s=P.open({storage:db});
  for(let i=0;i<8;i++)rename(s,'甲'+i);
  const archive=P.STORAGE+':project:'+s.get().id;
  db.max=db.getItem(P.STORAGE).length+db.getItem(archive).length+1;
  rename(s,'新的名字很長且必須保存');
  assert.equal(s.status.persistent,true);const latest=s.getHistory();
  assert.ok(latest.entries.length>0 && latest.entries.length<9);
  assert.equal(db.getItem(archive),db.getItem(P.STORAGE));
  const t=P.open({storage:db});assert.equal(lamp(t),'新的名字很長且必須保存');
  assert.deepEqual(plain(latest),plain(t.getHistory()));s.destroy();t.destroy();
});
check('8.9m7','搬動燈後仍能還原名稱，遇新名稱衝突時保留目前資料',()=>{
  const s=P.open({storage:storage()});
  const orig=lamp(s);rename(s,'通道燈');
  s.update(p=>{p.layout.lamps[0].x+=.02;});
  const moved=s.get().layout.lamps[0].x;
  assert.equal(s.undo().layout.lamps[0].name,orig);assert.equal(s.get().layout.lamps[0].x,moved);
  s.redo();s.update(p=>{p.layout.lamps[0].name='外部的新名字';});
  assert.throws(()=>s.undo());assert.equal(lamp(s),'外部的新名字');s.destroy();
});
check('8.9m9','新增再復原退還當次燈號，真刪與其他編輯已用的燈號仍保留',()=>{
  const s=P.open({storage:storage()});
  const initial=s.get().layout;
  const add=p=>{p.layout=L.setLampCount(p.layout,p.layout.lamps.length+1);};
  const first=s.edit(meta('layout','新增一盞'),add), added=first.layout.lamps.at(-1);
  const undone=s.undo().layout;
  assert.equal(undone.nextLampNumber,initial.nextLampNumber);
  assert.equal(undone.nextLampId,first.layout.nextLampId);
  assert.equal(s.redo().layout.lamps.at(-1).number,added.number);
  s.edit(meta('layout','刪除燈具'),p=>{p.layout=L.removeLamp(p.layout,added.id);});
  s.update(p=>{p.layout.lamps[0].name='保留另一盞的新名字';});
  const restored=s.undo();
  assert.equal(restored.layout.lamps[0].name,'保留另一盞的新名字');
  assert.equal(restored.layout.lamps.at(-1).number,added.number);
  assert.equal(restored.layout.lamps.length,initial.lamps.length+1);
  // A separate editor can add and really delete the next lamp while this
  // creation is still on the undo stack. Its retired number must survive.
  s.update(add);
  const reserved=s.get().layout.nextLampNumber;
  s.update(p=>{p.layout=L.setLampCount(p.layout,restored.layout.lamps.length);});
  assert.equal(s.undo().layout.nextLampNumber,reserved);
  assert.equal(s.get().layout.lamps.length,initial.lamps.length);
  s.destroy();
});
check('8.9m10','大型 JSON 先緊湊輸出，超過 4 MB 時保留可重匯的最多連續紀錄與原專案',()=>{
  const html=fs.readFileSync(process.argv[2],'utf8');
  const modules=JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  vm.runInContext(modules['shared/project-io.js'],models,{filename:'shared/project-io.js'});
  const io=models.ProjectIO, p=P.fromLayout(L.demoState()), room=p.rooms[0];
  assert.match(io.exportJSON(p),/^\{\n  "format"/);
  const boundary=plain(p), baseBytes=Buffer.byteLength(JSON.stringify(P.toStoredProject(boundary)));
  boundary.rooms[0].name='A'.repeat(io.MAX_FILE_BYTES-baseBytes-80);
  const smallEnough=io.exportJSON(boundary);
  assert.doesNotMatch(smallEnough,/\n/);
  assert.ok(Buffer.byteLength(smallEnough)<=io.MAX_FILE_BYTES);
  assert.equal(JSON.parse(smallEnough).rooms[0].name,boundary.rooms[0].name);
  const large='廠'.repeat(130000);
  const label=n=>large+n;
  const entries=Array.from({length:6},(_,i)=>({id:'step'+i,view:'rooms',label:'改房名',roomId:room.id,roomName:'工程案',
    time:i+1,changes:[{path:['rooms',room.id,'name'],before:label(i),after:label(i+1)}]}));
  room.name=label(5);p.history={entries,cursor:5};
  const raw=io.exportJSON(p), restored=P.sanitize(JSON.parse(raw));
  assert.ok(Buffer.byteLength(raw)<=io.MAX_FILE_BYTES);
  assert.equal(restored.rooms[0].name,room.name);assert.equal(p.history.entries.length,6);
  const kept=restored.history;
  assert.equal(kept.entries.at(-1).id,'step5');
  assert.equal(kept.cursor,kept.entries.length-1);
  const extra=entries[entries.length-kept.entries.length-1];assert.ok(extra);
  const larger={...JSON.parse(raw),history:{entries:[extra,...kept.entries],cursor:kept.cursor+1}};
  assert.ok(Buffer.byteLength(JSON.stringify(larger))>io.MAX_FILE_BYTES);
  const s=P.open({initialProject:restored,storage:storage()});
  assert.equal(s.redo().rooms[0].name,label(6));s.destroy();
});
check('8.9m8','未經驗證的紀錄路徑不能改動識別、歷程或其他物件',()=>{
  const s=P.open({storage:storage()});rename(s,'樓梯');
  const raw=plain(P.toStoredProject(s.get()));
  assert.equal(raw.history.entries.length,1);
  const row=raw.history.entries[0],change=row.changes[0];
  for(const path of [['__proto__','x'],['history','entries'],['id']]){
    const bad=plain(raw);bad.history.entries[0].changes[0]={...change,path};
    assert.throws(()=>P.sanitize(bad));
  }
  const frozenShell=plain(raw);
  Object.freeze(frozenShell.history);
  P.sanitize(frozenShell);
  frozenShell.history.entries[0].changes[0].path=['id'];
  assert.throws(()=>P.sanitize(frozenShell));
  assert.equal({}.x,undefined);s.destroy();
});
console.log(success+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;
