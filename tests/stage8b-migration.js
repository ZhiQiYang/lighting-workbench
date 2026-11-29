const assert = require('node:assert/strict');
const {join,resolve} = require('node:path');
const {mkdir} = require('node:fs/promises');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {navigate} = require('./verify-review-unassigned');
const legacy = require('./fixtures/b4d8b22-double-swap.json');
const legacyPath = join(__dirname,'fixtures','b4d8b22-double-swap.json');
const rcdId = legacy.panel.devices.find(d => d.kind === 'rcd').id;
const device = project => project.panel.devices.find(d => d.id === rcdId);
function modelCheck(file) {
  const {LightingProject:P,PanelModel:M} = loadProjectModels(file);
  assert.deepEqual([device(legacy).on,device(legacy).tripReason], [false,'rcd-neutral-bypass']);
  const restored = P.sanitize(structuredClone(legacy));
  assert.deepEqual([device(restored).on, !!device(restored).tripped], [true,false]);
  assert.ok(Number.isSafeInteger(restored.rcdProtectionRevision) && restored.rcdProtectionRevision > 0);
  const unchanged = panel => JSON.stringify(panel.devices.filter(d => d.id !== rcdId));
  assert.equal(unchanged(restored.panel),unchanged(legacy.panel),'只校正造成誤跳的漏電斷路器');
  const versioned = P.toStoredProject(restored);
  assert.equal(versioned.rcdProtectionRevision,restored.rcdProtectionRevision,'匯出必須保存規則版本');
  function keepTrip(p, why) {
    const value=P.toStoredProject(P.sanitize(p));
    assert.deepEqual([device(value).on,device(value).tripped,device(value).tripReason],
      [false,true,device(p).tripReason],why);
    assert.equal(value.rcdProtectionRevision,restored.rcdProtectionRevision,why+'：重開不再遷移');
    assert.deepEqual(JSON.parse(JSON.stringify(value.panel.wires)), JSON.parse(JSON.stringify(p.panel.wires)),why+'：導線不可改變');
  }
  // An unmarked file with a neutral bypass which is still physically present.
  const bypassed=structuredClone(legacy);
  const branchId=legacy.rooms.find(r=>r.id===legacy.activeRoomId).branchId;
  bypassed.panel=M.setBranchReturn(bypassed.panel,branchId,'supply:N');
  keepTrip(bypassed,'仍有實際 N 旁路故障時不可復電');
  const unloaded=structuredClone(legacy);
  for (const room of unloaded.rooms) {
    for (const lamp of (room.saved?.layout || unloaded.layout).lamps) lamp.watts=0;
  }
  keepTrip(unloaded,'所有燈瓦數為零時不能由零殘流推論舊誤跳');
  const swappedIn=structuredClone(legacy);
  for(const wire of swappedIn.panel.wires) for(const end of ['from','to']) {
    if(wire[end]===rcdId+':n-out') wire[end]=rcdId+':l-out';
    else if(wire[end]===rcdId+':l-out')wire[end]=rcdId+':n-out';
  }
  keepTrip(swappedIn,'只有進線端對調不能校正');
  const currentTrip={...structuredClone(legacy),rcdProtectionRevision:restored.rcdProtectionRevision};
  keepTrip(currentTrip,'已標記專案中曾真跳脫的鎖存必須保留');
  const otherReason=structuredClone(legacy);
  device(otherReason).tripReason='rcd-neutral-parallel';
  keepTrip(otherReason,'其他漏電跳脫原因原樣保存');
  const deliberatelyOpen = structuredClone(legacy);
  delete device(deliberatelyOpen).tripped;
  delete device(deliberatelyOpen).tripReason;
  assert.equal(device(P.sanitize(deliberatelyOpen)).on,false,'舊檔手動分閘要保留');
  assert.equal(P.evaluateLayout(restored).litCount,4);
  assert.equal(JSON.stringify(restored.panel.wires),JSON.stringify(legacy.panel.wires));
  const saved = P.toStoredProject(restored);
  const opened = P.sanitize(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual([device(opened).on,!!device(opened).tripped],[true,false]);
  const manualOff = P.sanitize({...opened,panel:M.toggle(opened.panel,rcdId)});
  assert.deepEqual([device(manualOff).on,!!device(manualOff).tripped],[false,false]);
  // The second load uses the current rules. A real trip must survive saving even
  // after the electrician has corrected the wire and before the handle is reset.
  const neutral = opened.panel.wires.find(w=>[w.from,w.to].includes('supply:N') && [w.from,w.to].includes(rcdId+':l-in'));
  let bad = M.disconnect(opened.panel,neutral.id);
  bad = M.connect(bad,'supply:N','d4:3');
  const tripped = P.sanitize({...opened,panel:bad});
  assert.equal(device(tripped).tripped,true);
  const bypass=tripped.panel.wires.find(w=>[w.from,w.to].includes('supply:N') && [w.from,w.to].includes('d4:3'));
  const repaired = M.connect(M.disconnect(tripped.panel,bypass.id),'supply:N',rcdId+':l-in');
  const locked=P.sanitize(P.toStoredProject({...tripped,panel:repaired}));
  assert.deepEqual([device(locked).on,device(locked).tripped],[false,true]);
}

function checkLegacyCursor(P,cursor) {
  // b4d8b22 actually left the RCD OFF on both sides of the close operation.
  // Its old journal therefore omits the handle change and stores only the
  // false trip. Keep the original edit alongside its two unrelated neighbours.
  const raw=structuredClone(legacy), snapshot=(id,view,label,changes)=>({
    id,view,label,roomId:'r1',roomName:'房間 1',time:1,changes
  });
  raw.nColor='black';
  if (cursor===1) {
    delete device(raw).tripped;
    delete device(raw).tripReason;
  }
  raw.history={cursor,entries:[
    snapshot('color','layout','現場 N 線改黑色',[{path:['nColor'],before:'white',after:'black'}]),
    snapshot('switch','panel','合上漏電斷路器',[
      {path:['panel','devices',{id:rcdId},'tripped'],after:true},
      {path:['panel','devices',{id:rcdId},'tripReason'],after:'rcd-neutral-bypass'}]),
    snapshot('room','rooms','將房間改名為玄關',[{path:['rooms','r1','name'],before:'房間 1',after:'玄關'}])
  ]};
  const store=P.open({storage:null});
  store.importProject(raw,P.revisionKey(store.get()));
  function verify(active,index) {
    const p=active.get(), d=device(p), on=index>=2;
    assert.equal(p.history.cursor,index);
    assert.deepEqual(Array.from(p.history.entries,e=>e.id),['color','switch','room']);
    assert.equal(p.rooms.find(r=>r.id==='r1').name,index===3?'玄關':'房間 1');
    assert.equal(p.nColor,index===0?'white':'black');
    assert.deepEqual([d.on,!!d.tripped,d.tripReason,P.evaluateLayout(p).litCount],[on,false,undefined,on?4:0]);
  }
  verify(store,cursor);
  if(cursor===1){store.redo();verify(store,2);}
  store.redo();verify(store,3);
  for(const index of [2,1,0]){store.undo();verify(store,index);}
  for(const index of [1,2,3]){store.redo();verify(store,index);}
  store.undo();verify(store,2);
  const saved=JSON.parse(JSON.stringify(P.toStoredProject(store.get())));
  const reopened=P.open({initialProject:saved,storage:null});
  reopened.undo();verify(reopened,1);
  reopened.redo();verify(reopened,2);
}
async function run(file,out) {
  file=resolve(file);
  if(out) await mkdir(out,{recursive:true});
  let passed=0,failed=0;
  try { modelCheck(file); passed++; console.log('PASS 8.19-W12 舊錯誤跳脫一次修復，現版真跳脫保留鎖存'); }
  catch(e) {failed++; console.error('FAIL 8.19-W12 模型',e.message);}
  const {LightingProject:P}=loadProjectModels(file);
  for (const cursor of [2,1]) {
    try {checkLegacyCursor(P,cursor);passed++;console.log('PASS 8.19-W12 舊檔游標',cursor,'的匯入、復原、重做與再開');}
    catch(e){failed++;console.error('FAIL 8.19-W12 舊檔游標',cursor,e.message);}
  }
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false]) {
      const mode=mobile?'mobile':'desktop';
      const ctx=await browser.newContext(contextOptions(mobile));
      try {
        const page=await ctx.newPage(), act=el=>mobile?el.tap():el.click();
        await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
        const welcome=page.locator('[data-workbench-welcome-dialog][open]');
        const [picker]=await Promise.all([page.waitForEvent('filechooser'),act(welcome.locator('[data-welcome-import]'))]);
        await picker.setFiles(legacyPath);
        await act(page.locator('dialog.project-import-dialog[open] [data-import-action=confirm]'));
        await welcome.waitFor({state:'hidden'});
        const frame=await navigate(page,'layout',act);
        const read=()=>page.evaluate(id=>{
          const p=LightingProjectHost.get(),d=p.panel.devices.find(v=>v.id===id);
          return {on:d.on,tripped:!!d.tripped,lit:LightingProject.evaluateLayout(p).litCount};
        },rcdId);
        const afterImport=await read();
        if(out) await page.screenshot({path:join(out,mode+'-W12-import.png'),animations:'disabled'});
        assert.deepEqual(afterImport,{on:true,tripped:false,lit:4});
        assert.equal(await frame.locator('#plan [data-lamp-light="halo"]').count(),4);
        await page.reload({waitUntil:'domcontentloaded'});
        await navigate(page,'layout',act);
        assert.deepEqual(await read(),afterImport);
        passed++; console.log('PASS 8.19-W12',mode,'匯入 b4d8b22 的兩側對調檔並重新開啟');
      } catch(e) { failed++; console.error('FAIL 8.19-W12',mode,e.message); }
      finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  return {passed,failed};
}
module.exports={run,modelCheck,checkLegacyCursor};
