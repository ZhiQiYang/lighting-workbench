const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate, overview} = require('./verify-review-unassigned');

// These are physical wires in saved projects, including the attempted return
// path. A lamp's A and B terminals are never a conducting edge of that path.
const faults = [
  {id:'line', pin:'box:live', label:'開關前 L'},
  {id:'switched', pin:'box:control', label:'開關後 L′'},
  {id:'red', pin:'ic:red', label:'接在 L′ 的 IC 紅線'},
  {id:'lamp', pin:'lamp:g1:a', label:'接在直接火線的燈具 A'},
  {id:'output', pin:'ic:yellow', label:'啟用的 IC 輸出'},
  {id:'board', label:'盤內分路出線'}
];
const faultId='w143';
const tripText=/短路[^。\n]*跳脫|跳脫[^。\n]*短路/;

function demo(models) {
  const {LightingProject:P, LayoutModel:L}=models;
  let project=P.createDemoProject();
  const first=project.activeRoomId, branch=project.rooms.find(r=>r.id===first).branchId;
  project=P.addRoom(project,'同分路書房');
  project=P.replaceLayout(project,L.demoState());
  project=P.assignRoomBranch(project,project.activeRoomId,branch);
  return structuredClone(P.toStoredProject(P.switchRoom(project,first)));
}

function wired(raw, fault) {
  const p=structuredClone(raw);
  if(fault.id==='board') {
    const branch=p.rooms.find(room=>room.id===p.activeRoomId).branchId;
    const bus=p.panel.devices.find(d=>d.kind==='neutral').id;
    p.panel.wires.push({id:faultId,from:branch+':out',to:bus+':3'});
    p.panel.nextId=144;
  } else {
    if(['line','lamp'].includes(fault.id)) p.layout.box.hasLive=true;
    if(fault.id==='lamp') {
      const feed=p.layout.wires.find(w=>[w.from,w.to].includes('lamp:g1:a'));
      feed[feed.from==='lamp:g1:a'?'to':'from']='box:live';
    }
    p.layout.wires.push({id:faultId,from:fault.pin,to:'box:neutral',bends:[]});
    p.layout.nextWireId=144;
  }
  return p;
}

function branchStatus(P, p) {
  const room=p.rooms.find(r=>r.id===p.activeRoomId);
  return {
    device:p.panel.devices.find(d=>d.id===room.branchId),
    main:p.panel.devices.find(d=>d.kind==='main'),
    independent:p.panel.devices.filter(d=>d.kind==='branch' && d.id!==room.branchId),
    supply:P.panelSupply(p),
    rooms:p.rooms.map(r=>({local:r.branchId===room.branchId,result:P.evaluateLayout(P.switchRoom(p,r.id))}))
  };
}

function verifyIsolatedTrip(P,p) {
  const {device,main,independent,supply,rooms}=branchStatus(P,p);
  assert.equal(device.tripped,true,'短路應鎖存到實際的分路斷路器');
  assert.equal(device.on,false);
  assert.ok(main.on && !main.tripped && independent.every(d=>d.on && !d.tripped),'其餘開關應保持原狀');
  assert.ok(!supply.fault && independent.every(d=>supply.branchSupply[d.id].powered),'斷開短路分路後，獨立分路應恢復正常電位');
  const local=rooms.filter(r=>r.local), remote=rooms.filter(r=>!r.local);
  assert.equal(local.length,2);
  for(const {result} of local) {
    assert.ok(result.lamps.every(l=>l.isOn===false),'同一分路的每一房都應斷電');
    assert.match(result.panelMessage,tripText);
  }
  assert.ok(remote.length && remote.every(r=>r.result.litCount>0),'其餘房間應繼續亮燈');
}

function modelResults(file) {
  const models=loadProjectModels(resolve(file));
  const {LightingProject:P, LayoutModel:L, PanelModel:M}=models;
  const base=demo(models), cases=[];
  const branch=base.rooms.find(r=>r.id===base.activeRoomId).branchId;
  const isTripped=p=>Boolean(p.panel.devices.find(d=>d.id===branch).tripped);
  for(const fault of faults) cases.push([fault.label+'短路只隔離其分路、存讀與復歸',()=>{
    const raw=wired(base,fault);
    const installed=fault.id==='board'?raw.panel.wires:raw.layout.wires;
    let p=P.sanitize(raw);
    verifyIsolatedTrip(P,p);
    const retained=fault.id==='board'?p.panel.wires:p.layout.wires;
    assert.deepEqual(Array.from(retained,w=>w.id),installed.map(w=>w.id),'跳脫不可刪除任何實線');
    p=P.sanitize(JSON.parse(JSON.stringify(P.toStoredProject(p))));
    verifyIsolatedTrip(P,p);
    if(fault.id==='board') p.panel=M.disconnect(p.panel,faultId);
    else p.layout=L.disconnect(p.layout,faultId);
    p=P.sanitize(p);
    assert.ok(isTripped(p),'修線後須等待手動復歸');
    p.panel=M.toggle(p.panel,branch);p=P.sanitize(p);
    assert.ok(!isTripped(p) && !p.panel.devices.find(d=>d.id===branch).on,'復歸應停在 OFF');
    p.panel=M.toggle(p.panel,branch);p=P.sanitize(p);
    assert.ok(branchStatus(P,p).rooms.every(r=>r.result.litCount>0),'移除故障後重合閘，各房恢復供電');
  }]);
  for(const id of ['switched','red','output','line']) cases.push([id+' 僅在實際帶電時跳脫',()=>{
    const raw=wired(base,faults.find(f=>f.id===id));
    if(id==='line') raw.panel=M.toggle(raw.panel,branch);
    else if(id==='output') {
      raw.layout.stageIndex=L.stagesFor(raw.layout).findIndex(outputs=>!outputs.includes('ic:yellow'));
      assert.notEqual(raw.layout.stageIndex,-1);
    } else raw.layout.powerOn=false;
    let p=P.sanitize(raw);
    assert.ok(!isTripped(p),'斷開的接點或未啟用的輸出不可先跳脫');
    if(id==='line') p.panel=M.toggle(p.panel,branch);
    else if(id==='output') p.layout.stageIndex=L.stagesFor(p.layout).findIndex(outputs=>outputs.includes('ic:yellow'));
    else p.layout.powerOn=true;
    verifyIsolatedTrip(P,P.sanitize(p));
  }]);
  cases.push(['合法電阻負載與真正的浮接端不跳脫',()=>{
    const p=P.sanitize(base);
    assert.ok(!isTripped(p) && P.evaluateLayout(p).litCount>0,'通過燈具 A→B 的負載電流不可視為短路');
    const raw=wired(base,faults.find(f=>f.id==='red'));
    raw.layout.wires=raw.layout.wires.filter(w=>!(w.from==='box:control' && w.to==='ic:red'));
    assert.ok(!isTripped(P.sanitize(raw)),'已拔除 L′ 的 IC 紅腳接 N 時，名稱不是帶電的證據');
  }]);
  cases.push(['無回流的導體與串接兩個分線點的短路，用實際電路判定',()=>{
    const raw=wired(base,faults.find(f=>f.id==='line'));
    const wire=raw.layout.wires.find(w=>w.id===faultId);
    raw.layout.junctions=[
      {id:'j1',name:'中繼 1',x:2.3,y:0.6},
      {id:'j2',name:'中繼 2',x:1.8,y:1.2}
    ];
    raw.layout.nextJunctionId=3;
    wire.to='junction:j1';
    raw.layout.wires.push(
      {id:'w144',from:'junction:j1',to:'junction:j2',bends:[]},
      {id:'w145',from:'junction:j2',to:'box:neutral',bends:[]}
    );
    raw.layout.nextWireId=146;
    raw.layout.powerOn=false;
    raw.panel=M.setBranchReturn(raw.panel,branch,null);
    let p=P.sanitize(raw);
    assert.ok(!isTripped(p),'分路的 N 回線斷開時，沒有回源的短路電流');
    p.panel=M.setBranchReturn(p.panel,branch,'load:N');
    verifyIsolatedTrip(P,P.sanitize(p));
  }]);
  cases.push(['兩條獨立分路同時短接到中性排時各自跳脫',()=>{
    const raw=structuredClone(base);
    const branches=raw.panel.devices.filter(d=>d.kind==='branch');
    const bus=raw.panel.devices.find(d=>d.kind==='neutral');
    for(const [i,breaker] of branches.entries()) {
      raw.panel=M.connect(raw.panel,breaker.id+':out',bus.id+':'+(i+2));
    }
    const panel=P.sanitize(raw).panel;
    assert.ok(branches.length>=2);
    for(const breaker of branches) {
      const result=panel.devices.find(d=>d.id===breaker.id);
      assert.deepEqual([result.on,result.tripped],[false,true],breaker.name);
    }
    assert.equal(panel.devices.find(d=>d.kind==='main').on,true);
  }]);
  cases.push(['中性排失去進線時不誤跳，接回電源 N 才隔離故障分路',()=>{
    const raw=wired(base,faults.find(f=>f.id==='board'));
    const incoming=raw.panel.wires.find(w=>[w.from,w.to].includes('supply:N'));
    raw.panel=M.disconnect(raw.panel,incoming.id);
    const floating=P.sanitize(raw);
    assert.equal(isTripped(floating),false);
    const connected=M.connect(floating.panel,incoming.from,incoming.to);
    verifyIsolatedTrip(P,P.sanitize({...floating,panel:connected}));
  }]);
  cases.push(['斷開的 L′ 和停用輸出與 N 等電位，直供燈仍亮',()=>{
    const p=structuredClone(base);
    let state={...p.layout,box:{...p.layout.box,hasLive:true},powerOn:false};
    const old=state.wires.find(w=>w.to==='lamp:g1:a');
    state=L.connect(L.disconnect(state,old.id),'box:live','lamp:g1:a');
    state=L.connect(state,'box:control','box:neutral');
    for(const withOutput of [false,true]){
      if (withOutput)state=L.connect(state,'ic:yellow','box:neutral');
      const current=P.sanitize({...p,layout:state}), result=P.evaluateLayout(current);
      assert.ok(!isTripped(current));
      for(const end of ['box:neutral','box:control','lamp:g1:b'])
        assert.equal(result.ports[end].nominalVolts,0,'回線端應保持 0 V：'+end);
      const lamp=result.lamps.find(l=>l.id==='g1');
      assert.deepEqual([lamp.isOn,lamp.voltageAcross],[true,110],'開關前火線仍供應直供燈');
      verifyIsolatedTrip(P,P.sanitize({...current,layout:{...state,powerOn:true}}));
    }
  }]);
  cases.push(['並聯的兩條短路跳線各自修復，保留 N 與輸出進線',()=>{
    const p=structuredClone(base);
    let state=L.addJunction(p.layout,{x:1.2,y:.9},'N 分線點');
    state=L.addJunction(state,{x:2.2,y:1.1},'黃線分線點');
    const feeders=state.wires.filter(w=>['box:neutral','ic:yellow'].includes(w.from) && w.to.startsWith('lamp:'));
    for(const wire of feeders){
      state=L.disconnect(state,wire.id);
      state=L.connect(state,wire.from==='box:neutral'?'junction:j1':'junction:j2',wire.to);
    }
    state=L.connect(state,'box:neutral','junction:j1');
    state=L.connect(state,'ic:yellow','junction:j2');
    const original=JSON.stringify(state.wires);
    state=L.connect(state,'lamp:g1:b','lamp:g2:a');
    state=L.connect(state,'lamp:g4:b','lamp:g5:a');
    const bridges=new Set(state.wires.slice(-2).map(w=>w.id));
    let current=P.sanitize({...p,layout:state});
    verifyIsolatedTrip(P,current);
    while(bridges.size){
      const installed=P.evaluateLayout(current).conductorShorts;
      const wire=installed.find(s=>s.source==='ic:yellow')?.wireId;
      assert.ok(bridges.delete(wire),'只修實際跳線，不能拔錯原有進線 '+wire);
      current=P.sanitize({...current,layout:L.disconnect(current.layout,wire)});
      assert.ok(isTripped(current),'修線中須保留跳脫紀錄');
      current.panel=M.toggle(current.panel,branch);
      current.panel=M.toggle(current.panel,branch);
      current=P.sanitize(current);
      assert.equal(isTripped(current),bridges.size>0,'仍有另一條跳線時，重新送電必須再次跳脫');
    }
    assert.equal(JSON.stringify(current.layout.wires),original);
    assert.ok(P.evaluateLayout(current).litCount>0);
  }]);
  cases.push(['舊檔錯線比進線線號小，維持中性排與其他房間的供電',()=>{
    const raw=wired(base,faults.find(f=>f.id==='board'));
    raw.panel.wires.find(w=>w.id===faultId).id='w1';
    raw.panel.wires.reverse();
    const faulted=P.sanitize(raw);
    const device=branchStatus(P,faulted).device;
    assert.deepEqual(Array.from(device.tripWireIds),['w1']);
    const disconnected=M.disconnect(faulted.panel,device.tripWireIds[0]);
    const closed=M.toggle(M.toggle(disconnected,device.id),device.id);
    const repaired=P.sanitize({...faulted,panel:closed});
    assert.deepEqual(Array.from(repaired.panel.wires,w=>w.id),raw.panel.wires.filter(w=>w.id!=='w1').map(w=>w.id));
    assert.ok(branchStatus(P,repaired).rooms.every(r=>r.result.litCount>0));
  }]);
  cases.push(['兩條錯線接在共用的下游進線時，保留供電線',()=>{
    let panel=M.createDefault([]);
    const [first,second]=panel.devices.filter(d=>d.kind==='branch');
    const neutral=panel.devices.find(d=>d.kind==='neutral');
    const incoming=panel.wires.find(w=>[w.from,w.to].includes(second.id+':in'));
    panel=M.connect(M.disconnect(panel,incoming.id),first.id+':out',second.id+':in');
    const original=Array.from(panel.wires,w=>w.id).sort();
    for(const [i,end] of [neutral.id+':2','load:N'].entries()){
      panel=M.connect(panel,second.id+':in',end);
      panel.wires.at(-1).id='w'+(i+1);
    }
    panel.wires.reverse();
    panel=M.settleBranchShorts(panel);
    const tripped=panel.devices.find(d=>d.id===first.id);
    assert.deepEqual(Array.from(tripped.tripWireIds).sort(),['w1','w2']);
    for(const id of tripped.tripWireIds) panel=M.disconnect(panel,id);
    panel=M.toggle(M.toggle(panel,first.id),first.id);
    assert.deepEqual(Array.from(panel.wires,w=>w.id).sort(),original);
    for(const branch of [first,second]) assert.ok(M.evaluate(panel).branchSupply[branch.id].powered);
  }]);
  return cases;
}

async function session(browser,file,mobile,raw,view,output,body) {
  const context=await browser.newContext(contextOptions(mobile));
  const mode=mobile?'mobile':'desktop';
  try {
    await seedExisting(context,raw);
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const url=pathToFileURL(resolve(file));
    url.searchParams.set('view',view);
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const act=el=>mobile?el.tap():el.click();
    const frame=await navigate(page,view,act);
    const shot=name=>output && page.screenshot({path:join(output,mode+'-W1-'+name+'.png'),animations:'disabled'});
    await body({page,frame,act,mobile,shot,raw});
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}

async function tapPin({page,frame,act,mobile},port) {
  const ring=frame.locator('#plan [data-port="'+port+'"] .potential-ring');
  const box=await ring.boundingBox();
  assert.ok(box,'圖上應有 '+port+' 接腳');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  if(mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
  const overlap=frame.locator('#component-dialog[open] [data-pick-port="'+port+'"]');
  if(await overlap.isVisible() && await overlap.isEnabled()) await act(overlap);
}

async function checkWarning(f) {
  const {page,frame,act,shot,raw}=f;
  await act(frame.locator('#start-wire'));
  await tapPin(f,'box:control');
  const selected=frame.locator('#plan [data-port="box:control"]');
  assert.equal(await selected.getAttribute('aria-pressed'),'true','先選接線盒 L′');
  await tapPin(f,'box:neutral');
  const dialog=frame.locator('#component-dialog[open]');
  if(await dialog.isVisible()){
    const more=dialog.locator('details:not([open]) > summary').filter({hasText:'其他接法'});
    if(await more.isVisible()) await act(more);
  }
  // Read the displayed dialog or refusal while it is still visible; capture
  // before failing so the original flow is also preserved in the audit.
  const inDialog=await dialog.isVisible();
  const warning=inDialog?await dialog.innerText():
    (await frame.locator('#toast.visible:visible,[role="alert"]:visible,#pending-description:visible').allInnerTexts()).join(' ');
  const atReview=await page.evaluate(()=>LightingProjectHost.get().layout.wires);
  await shot('layout-before-confirm');
  assert.deepEqual(atReview,raw.layout.wires,'接線前須先呈現警告');
  assert.match(warning,/短路/,'在實線寫入前，必須明確說明短路');
}

async function checkLegacy(f) {
  const {page,frame,act,mobile,raw,shot}=f;
  const branch=raw.rooms.find(r=>r.id===raw.activeRoomId).branchId;
  const issue=frame.locator('#wiring-issues'), list=frame.locator('#wiring-issue-list');
  const hasIssues=await issue.isVisible();
  if(hasIssues) await act(issue);
  const readout=frame.locator('#circuit-rcd-readout');
  const messages={simulator:await readout.isVisible()?await readout.innerText():''};
  const repair=list.getByRole('button',{name:/移除.*短路|短路.*移除/}).first();
  const canRepair=await repair.isVisible();
  await shot('legacy-wiring');
  if(hasIssues)await act(mobile?frame.locator('#wiring-issues-dialog button[type=submit]'):issue);
  for(const [view,selector] of [['layout','#wall-switch-hint'],['space','#space-switch-feedback']]) {
    const other=await navigate(page,view,act), warning=other.locator(selector);
    messages[view]=await warning.isVisible()?await warning.innerText():'';
    await shot('legacy-'+view);
  }
  const panel=await navigate(page,'panel',act);
  const inspect=async()=>{
    const picker=await overview(page,act);
    const device=picker.locator((mobile?'[data-mobile-device="':'[data-select-part="')+branch+'"]').first();
    if(!mobile || await device.getAttribute('aria-expanded')!=='true')await act(device);
    return panel.locator('#panel-inspector');
  };
  messages.panel=await (await inspect()).innerText();
  await shot('legacy-panel');
  for(const [view,reason] of Object.entries(messages))assert.match(reason,tripText,view+' '+reason);
  assert.ok(canRepair,'手機及桌面診斷都應有真正移除短路導線的操作');
  await navigate(page,'simulator',act);
  await act(issue);
  // A keyboard user can return to the visible Close control before using the
  // mouse. Moving focus off it must leave the repair button under the pointer.
  if(!mobile) {
    if(await repair.evaluate(el=>el===el.ownerDocument.activeElement)) await page.keyboard.press('Shift+Tab');
    assert.ok(await frame.locator('#wiring-issues-dialog form button').evaluate(el=>el===el.ownerDocument.activeElement));
  }
  const observed=await repair.evaluateHandle(button=>{
    const doc=button.ownerDocument, dialog=button.closest('dialog'), events=[];
    const expected=button.dataset.repairIssue;
    let pressed;
    function trace(e) {
      const target=e.target.closest?.('[data-repair-issue]');
      if (e.type==='pointerdown') pressed=target;
      const rect=button.getBoundingClientRect(), active=doc.activeElement;
      events.push({type:e.type,trusted:e.isTrusted,target:target?.dataset.repairIssue || e.target.id || e.target.tagName,
        sameButton:Boolean(target && target===pressed && target.dataset.repairIssue===expected),dialogOpen:dialog.open,
        active:active?.dataset.repairIssue || active?.id || active?.tagName,point:[e.clientX,e.clientY],
        button:[rect.x,rect.y,rect.width,rect.height],scroll:[doc.documentElement.scrollTop,dialog.scrollTop]});
    }
    const types=['pointerdown','pointerup','click'];
    for(const type of types) doc.addEventListener(type,trace,true);
    return {events,detail:()=>({events,dialogOpen:dialog.open,connected:button.isConnected,
      toast:doc.querySelector('#toast')?.textContent}),stop:()=>types.forEach(type=>doc.removeEventListener(type,trace,true))};
  });
  try {
    await act(repair);
    await page.waitForFunction(id=>!LightingProjectHost.get().layout.wires.some(w=>w.id===id),faultId,{timeout:4000});
    const events=await observed.evaluate(observer=>observer.events);
    assert.deepEqual(events.filter(e=>e.trusted && e.sameButton).map(e=>e.type),['pointerdown','pointerup','click'],
      '單次實體按壓應在同一顆修正鈕完成');
  } catch(error) {
    const detail=await observed.evaluate(observer=>observer.detail());
    await shot('repair-failed');
    throw new Error('修正未完成：'+JSON.stringify(detail)+'；'+error.message,{cause:error});
  } finally {
    await observed.evaluate(observer=>observer.stop());
    await observed.dispose();
  }
  const repaired=await page.evaluate(()=>LightingProjectHost.get().layout.wires.map(w=>w.id));
  assert.deepEqual(repaired,raw.layout.wires.filter(w=>w.id!==faultId).map(w=>w.id),'修正鈕必須只拔除致因的實體線');
  await navigate(page,'panel',act);
  const detail=await inspect(), toggle=detail.locator('#panel-toggle-selected');
  await act(toggle);await act(toggle);
  assert.ok(await page.evaluate(()=>LightingProject.evaluateLayout(LightingProjectHost.get()).litCount>0),'從面盤復歸並合閘後重新亮燈');
  await shot('repaired');
}

async function run(file,output) {
  if(output) mkdirSync(output,{recursive:true});
  const totals={passed:0,failed:0};
  async function check(label,body) {
    try {await body();totals.passed++;console.log('PASS 8.19-W1 '+label);}
    catch(error) {totals.failed++;console.error('FAIL 8.19-W1 '+label,error.stack);}
  }
  for(const [label,body] of modelResults(file))await check(label,body);
  const raw=demo(loadProjectModels(resolve(file)));
  const legacy=wired(raw,faults.find(f=>f.id==='switched'));
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false]) {
      const mode=mobile?'手機':'桌面';
      await check(mode+' 布局接 L′ 至 N 前明示短路',()=>session(browser,file,mobile,raw,'layout',output,checkWarning));
      await check(mode+' 載入、四頁短路診斷、移除實線、復歸及合閘',()=>session(browser,file,mobile,legacy,'simulator',output,checkLegacy));
    }
  } finally {await browser.close();}
  return totals;
}
module.exports={run,modelResults};
