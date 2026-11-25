const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadProjectModels}=require('./review-model');
const {reportChecks}=require('./suite-result');
const file=process.argv[2];
const context=loadProjectModels(file);
const html=fs.readFileSync(file,'utf8');
const host=html.match(/<script[^>]*data-project-module="shared\/host\.js"[^>]*>([\s\S]*?)<\/script>/)[1];
context.window=context;
context.document={documentElement:{dataset:{initialView:'layout'}}};
vm.runInContext(host.slice(host.indexOf('function createWorkbenchSelection'),host.indexOf('function installSaveConflict')),context);
const {LightingProject:P,LayoutModel:L}=context;
const results=[];
function check(title,test){try{test();results.push(true);console.log('PASS B4',title);}catch(error){results.push(false);console.error('FAIL B4',title,error.message);}}
function projectFixture(install,models) {
  const {LightingProject:P,LayoutModel:L}=models || window;
  const layout=L.demoState();
  layout.lamps=layout.lamps.filter(l=>['g1','g3','g5'].includes(l.id));
  layout.wires=layout.wires.filter(w=>![w.from,w.to].some(port=>/^lamp:g[246]:/.test(port)));
  const p=P.assignRoomBranch(P.fromLayout(layout),'r1','d2');
  const first=p.activeRoomId;
  let q=P.addRoom(p,'客房');
  const second=q.activeRoomId;
  q=P.replaceLayout(q,layout,q.layout);
  q=P.assignRoomBranch(q,second,'d2');
  const project=P.switchRoom(q,first);
  if(install){window.LightingProjectHost.replace(project);return {first,second};}
  return {project,first,second};
}
function house(){
  const {project,first,second}=projectFixture(false,context);
  const store=P.open({isHost:true,initialProject:project,storage:null});
  return {store,bus:context.createWorkbenchSelection(store),first,second};
}
check('整房轉路，來源與三個不連號的實際燈位',()=>{
  const {store,bus,first}=house();
  store.edit({view:'rooms',label:'變更照明分路',roomId:first},p=>P.assignRoomBranch(p,first,'d3'));
  const change=bus.snapshot().change;
  assert.equal(change.source,'rooms');assert.match(change.title,/3 盞.*房間照明/);
  assert.match(change.detail,/1.*3.*5.*客廳照明/);
  assert.deepEqual(Array.from(change.rooms[0].lampIds),['g1','g3','g5']);
  assert.deepEqual(Array.from(change.rooms,r=>r.roomId),[first]);
  assert.deepEqual(Array.from(change.branchIds),['d2','d3']);
  const other=store.get().rooms.find(r=>r.id!==first);
  store.update(p=>P.switchRoom(p,other.id));
  store.undo();
  assert.equal(store.get().activeRoomId,first);
  const reverted=bus.snapshot().change;
  assert.equal(reverted.source,'rooms');assert.match(reverted.title,/3 盞.*客廳照明/);
  assert.match(reverted.detail,/原本：房間照明/);
  store.destroy();
});
check('配電盤改分路名稱，兩間房的相同燈 ID 分別計算',()=>{
  const {store,bus,first,second}=house();
  store.edit({view:'panel',label:'更新分路'},p=>{p.panel.devices.find(d=>d.id==='d2').name='全屋閱讀';});
  const change=bus.snapshot().change;
  assert.equal(change.source,'panel');assert.match(change.title+' '+change.detail,/全屋閱讀/);
  assert.equal(change.quantity,6);
  assert.deepEqual(Array.from(change.rooms,r=>[r.roomId,Array.from(r.lampIds)]),[[first,['g1','g3','g5']],[second,['g1','g3','g5']]]);
  store.destroy();
});
check('分組數量與真實盞數不同，仍全數核對',()=>{
  const {store,bus,first}=house();
  store.edit({view:'layout',label:'調整組內盞數'},p=>{p.layout.lamps[0].quantity=4;});
  store.edit({view:'rooms',label:'變更分路'},p=>P.assignRoomBranch(p,first,'d3'));
  const c=bus.snapshot().change;
  assert.equal(c.quantity,6);assert.match(c.title,/6 盞/);assert.match(c.detail,/燈具 1（4 盞）/);
  assert.deepEqual(Array.from(c.rooms[0].lampIds),['g1','g3','g5']);
  store.destroy();
});
check('接線圖與房間建模各自帶回真正來源和受影響物件',()=>{
  const {store,bus}=house();
  store.edit({view:'simulator',label:'改燈名'},p=>{p.layout.lamps[0].name='閱讀';p.layout.lamps[1].name='走道';});
  let c=bus.snapshot().change;assert.equal(c.source,'simulator');assert.equal(c.quantity,2);
  assert.match(c.detail,/閱讀.*走道/);
  store.edit({view:'space',label:'修改房間淨高'},p=>{p.roomModel.height+=.1;});
  c=bus.snapshot().change;assert.equal(c.source,'space');assert.match(c.title,/房間/);
  store.destroy();
});
for (const kind of ['blank','demo']) check('首次選擇 '+kind+' 後全頁同步，無編輯紀錄與虛假分路提示',()=>{
  const store=P.open({isHost:true,fallbackProject:P.fromLayout(L.demoState()),storage:null});
  const bus=context.createWorkbenchSelection(store), notes=[];
  store.subscribe((p,meta)=>notes.push({rooms:p.rooms.length,meta}));
  store.startProject(kind);
  assert.equal(notes.length,1);
  assert.equal(notes[0].rooms,kind==='blank'?1:2);
  assert.equal(store.getHistory().cursor,0);assert.equal(bus.snapshot().change?.title??null,null);
  assert.equal(notes[0].meta.kind,'load');
  assert.equal(bus.snapshot().selection,null);store.destroy();
});
check('匯入、替換、切換專案及其共用復原／重做都清空舊定位，後續改名照常定位',()=>{
  const {store,bus,first}=house(), notes=[];
  store.subscribe((p,meta)=>notes.push(meta));
  const assertLoad=()=>{
    assert.equal(notes.at(-1).kind,'load');
    assert.equal(bus.snapshot().change,null);
    assert.equal(bus.snapshot().selection,null);
    assert.equal(bus.snapshot().located,false);
  };
  const edit=()=>store.edit({view:'rooms',label:'變更分路'},p=>P.assignRoomBranch(p,p.activeRoomId,'d3'));
  edit();assert.equal(notes.at(-1).kind,'edit');bus.locate(first);
  const before=store.get();store.startProject('demo',P.revisionKey(before),'panel');assertLoad();
  const switchId=store.getHistory().entries.at(-1).id;
  store.undo(switchId);assertLoad();assert.equal(store.get().activeRoomId,before.activeRoomId);
  store.redo(switchId);assertLoad();
  store.importProject(before,P.revisionKey(store.get()));assertLoad();
  store.restoreImport(P.revisionKey(store.get()));assertLoad();
  store.replace(before);assertLoad();
  store.edit({view:'simulator',label:'更名床頭燈'},p=>{p.layout.lamps[0].name='床頭燈';});
  assert.equal(notes.at(-1).kind,'edit');
  assert.equal(bus.snapshot().change.source,'simulator');assert.deepEqual(Array.from(bus.snapshot().change.rooms[0].lampIds),['g1']);
  store.undo();assert.equal(notes.at(-1).kind,'undo');store.redo();assert.equal(notes.at(-1).kind,'redo');store.destroy();
});
check('切段與切房屬於瀏覽，定位轉到另一個受影響房仍保留該次真實修改',()=>{
  const {store,bus,first,second}=house();
  store.update(p=>P.selectStage(p,1));assert.equal(bus.snapshot().change,null);
  store.edit({view:'panel',label:'改分路名稱'},p=>{p.panel.devices.find(d=>d.id==='d2').name='全屋照明';});
  const id=bus.snapshot().change.id;bus.locate(second);
  assert.equal(store.get().activeRoomId,second);assert.equal(bus.snapshot().located,true);
  assert.equal(bus.snapshot().change.id,id);assert.equal(bus.snapshot().selection.lampIds.length,3);
  store.update(p=>P.switchRoom(p,first));store.destroy();
});
check('另一視窗從存檔同步分路改動與復原，載入整案時清除舊卡',()=>{
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const {project,first}=projectFixture(false,context),options={isHost:true,initialProject:project,storage};
  const writer=P.open(options),reader=P.open(options),bus=context.createWorkbenchSelection(reader);
  const events=[];reader.subscribe((_,meta)=>events.push(meta));
  const read=()=>{
    // A just-focused tab reads the latest saved bytes before its storage event.
    reader.getHistory();assert.equal(events.at(-1).source,'storage');return events.at(-1).kind;
  };
  writer.edit({view:'rooms',label:'變更照明分路'},p=>P.assignRoomBranch(p,first,'d3'));
  assert.equal(read(),'edit');assert.equal(bus.snapshot().change.source,'rooms');bus.locate();
  writer.undo();assert.equal(read(),'undo');assert.match(bus.snapshot().change.title,/客廳照明/);
  writer.redo();assert.equal(read(),'redo');assert.match(bus.snapshot().change.title,/房間照明/);
  writer.startProject('blank');assert.equal(read(),'load');assert.equal(bus.snapshot().change,null);
  writer.undo();assert.equal(read(),'load');assert.equal(bus.snapshot().change,null);
  assert.equal(reader.get().rooms.length,2);writer.destroy();reader.destroy();
});
async function testUI(){
  const {chromium}=require('playwright');
  const {pathToFileURL}=require('node:url');
  const {resolve}=require('node:path');
  const {seedLegacyWorkbench}=require('./existing-workbench');
  const {manager,navigate}=require('./verify-review-unassigned');
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        const page=await ctx.newPage();page.setDefaultTimeout(6000);
        const activate=el=>mobile?el.tap():el.click();
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
        const ids=await page.evaluate(projectFixture,true);
        await navigate(page,'panel',activate);
        const rooms=await manager(page,activate);
        await rooms.locator('#room-branch').selectOption('d3');
        await page.waitForFunction(()=>LightingProjectHost.get().rooms.find(r=>r.id===LightingProjectHost.get().activeRoomId).branchId==='d3');
        await activate(rooms.locator('#room-close'));
        const plan=await navigate(page,'layout',activate);
        const card=plan.locator('[data-linked-notice]');
        await card.waitFor();assert.equal(await card.locator('[data-history-source]').innerText(),'房間管理');
        assert.match(await card.locator('strong').innerText(),/3 盞.*房間照明/);
        assert.match(await card.locator('small').innerText(),/1.*3.*5.*客廳照明/);
        assert.equal(await plan.locator('[data-history-notice]').count(),1,'同一畫面只能有一張操作卡');
        await activate(card.locator('[data-linked-locate]'));
        const highlights=plan.locator('#plan [data-item^="lamp:"][data-linked-located]');
        await highlights.first().waitFor();
        assert.deepEqual(await highlights.evaluateAll(items=>items.map(el=>el.dataset.item).sort()),['lamp:g1','lamp:g3','lamp:g5']);
        assert.equal(await plan.locator('#plan [data-linked-outline] [data-linked-ring="inner"]').count(),3);
        assert.equal(await plan.locator('#plan [data-linked-outline] [data-linked-ring="outer"]').count(),3);
        assert.equal(await card.locator('[data-history-source]').innerText(),'已標出 3 盞');
        assert.match(await card.locator('strong').innerText(),/1.*3.*5.*房間照明/);
        if(mobile){
          const point=await plan.locator('#plan').evaluate(svg=>{
            const r=svg.getBoundingClientRect(),frame=window.frameElement.getBoundingClientRect();
            for(let y=Math.max(0,r.top)+6;y<Math.min(innerHeight,r.bottom)-6;y+=12){
              for(let x=Math.max(0,r.left)+6;x<Math.min(innerWidth,r.right)-6;x+=12){
                const el=document.elementFromPoint(x,y);
                if(svg.contains(el) && !el.closest('[data-item],[data-port],[data-wire],[data-wire-core]'))return {x:x+frame.left,y:y+frame.top};
              }
            }
            throw new Error('視野內找不到能取消定位的空白圖面');
          });
          await page.touchscreen.tap(point.x,point.y);
        }else await page.keyboard.press('Escape');
        await card.waitFor({state:'hidden'});assert.equal(await highlights.count(),0);
        const snapshot=await page.evaluate(()=>LightingProjectHost.get().rooms.map(r=>[r.id,r.branchId]));
        assert.deepEqual(snapshot,[[ids.first,'d3'],[ids.second,'d2']]);
        results.push(true);console.log('PASS B4',mobile?'手機':'桌面','房管換路、跨頁真來源、定位三盞與取消');
      }catch(error){results.push(false);console.error('FAIL B4',mobile?'手機':'桌面',error.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
}
if(process.argv[3]==='--model')process.exitCode=reportChecks(results);
else testUI().then(()=>{process.exitCode=reportChecks(results);}).catch(error=>{console.error(error);process.exitCode=1;});
