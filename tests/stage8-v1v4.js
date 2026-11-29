const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {resolve,join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {navigate,overview} = require('./verify-review-unassigned');
const {point} = require('./verify-review-wiring-touch-mode');
const {activateVisible} = require('./visible-control-input');

const key='ws5003-lighting-project-v7';
const bridge={id:'w143',from:'lamp:g1:b',to:'lamp:g2:a',bends:[],color:null,routeOrigin:'manual'};
function storedFixture(file, short) {
  const P=loadProjectModels(resolve(file)).LightingProject;
  const data=JSON.parse(JSON.stringify(P.toStoredProject(P.createDemoProject())));
  if(short) {
    data.layout.wires.push(bridge);
    data.layout.nextWireId=144;
  }
  return data;
}
async function open(browser,file,mobile,short,output,action) {
  const context=await browser.newContext(contextOptions(mobile));
  try {
    const saved=storedFixture(file,short);
    await context.addInitScript(({key,saved})=>{
      if(window===parent && location.protocol==='file:' && !localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(saved));
    },{key,saved});
    const page=await context.newPage();
    page.setDefaultTimeout(5500);
    await page.goto(pathToFileURL(resolve(file)).href+'?view=simulator',{waitUntil:'domcontentloaded'});
    const act=el=>mobile?el.tap():el.click();
    const tab=link=>activateVisible(link,mobile);
    const frame=await navigate(page,'simulator',tab);
    async function shot(name){if(output)await page.screenshot({path:join(output,(mobile?'mobile-':'desktop-')+name+'.png'),animations:'disabled'});}
    await action({page,frame,screen:mobile?'手機':'桌面',mobile,act,tab,saved,shot});
  }finally{await context.close();}
}
async function checkTargets({page,frame,mobile,act,shot,saved}) {
  const port=(id,pin)=>frame.locator('#board .terminal[data-group="'+id+'"][data-terminal="'+pin+'"]');
  const from=port('g1','b'),to=port('g2','a');
  let offered=false;
  if(mobile) {
    await act(frame.locator('#touch-wiring-mode'));
    await from.scrollIntoViewIfNeeded();
    const start=await point(from);await page.touchscreen.tap(start.x,start.y);
    await to.scrollIntoViewIfNeeded();
    offered=await to.evaluate(n=>n.classList.contains('wire-target-available'));
    await shot('V1-選擇短路目標');
    const end=await point(to);await page.touchscreen.tap(end.x,end.y);
  }else{
    const start=await point(from),end=await point(to);
    await page.mouse.move(start.x,start.y);await page.mouse.down();
    await page.mouse.move(end.x,end.y,{steps:12});await page.mouse.up();
  }
  await shot('V1-嘗試跳接');
  const actual=await page.evaluate(()=>LightingProjectHost.get().layout.wires);
  assert.ok(!offered,'N 與輸出不可標成可接的藍框');
  assert.deepEqual(actual,saved.layout.wires,'確認短路之前既有接線必須保持');
}
async function checkLayoutTargets({page,mobile,act,tab,shot,saved}) {
  const frame=await navigate(page,'layout',tab);
  await act(frame.locator('#start-wire'));
  const plan=frame.locator('#plan');
  const from=plan.locator('[data-port="lamp:g1:b"]'), to=plan.locator('[data-port="lamp:g2:a"]');
  // Choose the physical B terminal through the component action sheet. This is
  // the same operation on touch and desktop even when adjacent hit regions overlap.
  const lamp=plan.locator('[data-item="lamp:g1"] [data-fixture="trim"]');
  const b=await lamp.boundingBox();
  const x=b.x+b.width/2,y=b.y+b.height/2;
  if(mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
  const menu=frame.locator('#direct-context');
  await shot('V1-布局拉線選燈');
  const startControl=menu.locator('[data-direct-port="lamp:g1:b"]');
  const keptMode=await startControl.isVisible(), visibleControls=await menu.innerText();
  if(keptMode) await act(startControl);
  else {
    // Also capture the original faulty candidates when the older release
    // unexpectedly leaves wiring mode after selecting a lamp body.
    await act(frame.locator('#start-wire'));
    const ring=await from.locator('.potential-ring').boundingBox();
    const px=ring.x+ring.width/2,py=ring.y+ring.height/2;
    if(mobile) await page.touchscreen.tap(px,py); else await page.mouse.click(px,py);
    const picker=frame.locator('#component-dialog[open] [data-pick-port="lamp:g1:b"]');
    if(await picker.isVisible()) await act(picker);
  }
  assert.equal(await from.getAttribute('aria-pressed'),'true');
  const marked=await to.getAttribute('data-wire-target');
  await act(frame.locator('#choose-target'));
  await frame.locator('#component-select').selectOption('lamp:g2');
  const keyboard=frame.locator('#component-dialog [data-pick-port="lamp:g2:a"]');
  const disabled=await keyboard.isDisabled();
  await shot('V1-布局終點清單');
  assert.deepEqual({keptMode,marked,disabled},{keptMode:true,marked:null,disabled:false},
    'D33：燈體保留拉線，短路端點不標成建議，手動選擇可進入確認。實際操作：'+visibleControls);
  assert.match(await keyboard.innerText(),/短路/,'清單中這個接點要有短路警示');
  await act(keyboard);
  const review=frame.locator('#component-dialog[open]');
  assert.match(await review.innerText(),/通電.*跳脫/);
  assert.ok(await review.getByRole('button',{name:'確認接線',exact:true}).isVisible());
  assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.wires),saved.layout.wires);
  await act(frame.locator('#close-component'));
  await act(frame.locator('#cancel-wire'));
  assert.equal(await frame.locator('#start-wire').getAttribute('aria-pressed'),'false');
  if(mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
  assert.ok(await menu.getByRole('button',{name:'改接線'}).isVisible(),'取消拉線後再次點燈應先顯示查看畫面');
  assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.wires),saved.layout.wires);
}

async function checkLegacy({page,frame,mobile,act,tab,saved,shot}){
  const branch=saved.rooms.find(r=>r.id===saved.activeRoomId).branchId;
  const status=()=>page.evaluate(branch=>{
    const p=LightingProjectHost.get(),live=LightingProject.evaluateLayout(p);
    return {device:p.panel.devices.find(d=>d.id===branch),others:p.panel.devices.filter(d=>d.kind==='branch' && d.id!==branch),
      lamps:live.lamps.map(l=>l.isOn),message:live.panelMessage,wires:p.layout.wires};
  },branch);
  const initial=await status();
  assert.deepEqual(initial.wires,saved.layout.wires);
  const issue=frame.locator('#wiring-issues');
  if(await issue.isVisible())await act(issue);
  await shot('V1-舊檔短路診斷');
  assert.equal(initial.device.tripReason,'output-neutral-short','啟用段的實際短路必須鎖存到該分路');
  assert.ok(initial.device.tripped && !initial.device.on && initial.others.every(d=>d.on&&!d.tripped));
  assert.ok(initial.lamps.every(on=>on===false));
  assert.match(initial.message,/短路.*跳脫|跳脫.*短路/);
  const list=frame.locator('#wiring-issue-list');
  assert.match(await list.innerText(),/黃.*N.*短路/);
  await act(mobile ? frame.locator('#wiring-issues-dialog button[type=submit]') : issue);
  for(const [view,target] of [['layout','#wall-switch-hint'],['space','#space-switch-feedback']]){
    const other=await navigate(page,view,tab), warning=other.locator(target);
    assert.ok(await warning.isVisible(),view+' 需能看到斷路器的短路診斷');
    assert.match(await warning.innerText(),/短路.*跳脫|跳脫.*短路/);
    await shot('V1-'+(view==='layout'?'布局':'建模')+'短路跳脫');
  }
  const panel=await navigate(page,'panel',tab), picker=await overview(page,act,tab);
  const device=picker.locator((mobile?'[data-mobile-device="':'[data-select-part="')+branch+'"]').first();
  if(!mobile || await device.getAttribute('aria-expanded')!=='true')await act(device);
  const inspection=panel.locator('#panel-inspector');
  assert.match(await inspection.innerText(),/短路/);
  await shot('V1-面盤分路跳脫');
  await navigate(page,'simulator',tab);
  await act(issue);

  await act(list.getByRole('button',{name:/移除.*短路/}).first());
  const fixed=await status();
  assert.deepEqual(fixed.wires,saved.layout.wires.filter(w=>w.id!==bridge.id),'只移除造成短路的跳線');
  assert.equal(fixed.device.tripped,true,'修線後保護器仍須明確復歸');
  await page.reload({waitUntil:'domcontentloaded'});
  await frame.locator('#board .lamp-assembly').first().waitFor();
  assert.equal((await status()).device.tripped,true);
  const header=frame.locator('[data-workbench-header]');
  await act(header.locator('[data-history-undo]'));
  assert.deepEqual((await status()).wires,saved.layout.wires,'復原只帶回同一條短路線');
  await act(header.locator('[data-history-redo]'));
  assert.deepEqual((await status()).wires,fixed.wires);
}
async function checkCommon({frame,shot}){
  const text=await frame.locator('#controller').textContent();
  await shot('V4-示範實接COM');
  assert.doesNotMatch(text,/COM\s*未接/);
  assert.match(text,/IC 黑線（COM）/);
}
function checkPersistentModels(file) {
  const {LightingProject:P,LayoutModel:L,PanelModel:M}=loadProjectModels(resolve(file));
  const reopen=p=>P.sanitize(JSON.parse(JSON.stringify(P.toStoredProject(p))));
  const start=P.createDemoProject(), first=start.activeRoomId, nearby=start.rooms.find(r=>r.id!==first).id;
  const branch=start.rooms.find(r=>r.id===first).branchId;
  let p=P.addRoom(start,'同路書房'), another=p.activeRoomId;
  p.layout=L.demoState();p=P.assignRoomBranch(p,another,branch);p=P.switchRoom(p,first);
  p.layout.stageIndex=L.stagesFor(p.layout).findIndex(outputs=>!outputs.includes('ic:yellow'));
  assert.ok(p.layout.stageIndex>=0);
  p.layout.wires.push({...bridge});p.layout.nextWireId=144;
  p=reopen(p);
  const breaker=()=>p.panel.devices.find(d=>d.id===branch);
  const lit=(room)=>P.evaluateLayout(P.switchRoom(p,room)).litCount;
  assert.ok(breaker().on && !breaker().tripped && lit(first)>0,'停用黃輸出的段位應保留其他輸出');
  assert.ok(lit(another)>0 && lit(nearby)>0);
  p.layout.stageIndex=L.stagesFor(p.layout).findIndex(outputs=>outputs.includes('ic:yellow'));
  p.layout.powerOn=false;
  p=reopen(p);assert.ok(!breaker().tripped,'開關 OFF 的 IC 輸出不會讓分路跳脫');
  p.layout.powerOn=true;p=reopen(p);
  assert.equal(breaker().tripReason,'output-neutral-short');
  assert.ok(lit(first)===0 && lit(another)===0 && lit(nearby)>0,'同路兩間停電，獨立房照常');
  p.layout=L.disconnect(p.layout,bridge.id);p=reopen(p);
  assert.ok(breaker().tripped && lit(first)===0,'修線後仍保留斷路器鎖存');
  p.panel=M.toggle(p.panel,branch);p=reopen(p);assert.ok(!breaker().tripped && !breaker().on);
  p.panel=M.toggle(p.panel,branch);p=reopen(p);assert.ok(breaker().on && lit(first)>0 && lit(another)>0 && lit(nearby)>0);
  const fixture=P.createDemoProject();
  const cable=fixture.layout.wires.find(w=>[w.from,w.to].includes('ic:neutral')), original=fixture.layout.wires.length;
  for(const pin of ['ic:neutral','ic:common']){
    const legacy=JSON.parse(JSON.stringify(P.toStoredProject(fixture)));
    const wire=legacy.layout.wires.find(w=>w.id===cable.id);
    if(wire.from==='ic:neutral') wire.from=pin; else wire.to=pin;
    const restored=P.sanitize(legacy),result=P.evaluateLayout(restored);
    assert.equal(result.ports['ic:neutral'].nodeId,result.ports['ic:common'].nodeId);
    assert.equal(result.ports[pin].nodeId,result.ports['box:neutral'].nodeId);
    assert.equal(result.controllerPowered,true);
    assert.equal(restored.layout.wires.length,original);
    assert.equal(restored.layout.wires.find(w=>w.id===cable.id).to,wire.to);
  }
}

async function run(file,outputDir,only){
  if(outputDir)mkdirSync(outputDir,{recursive:true});
  const browser=await chromium.launch();let passed=0,failed=0;
  try{
    try {checkPersistentModels(file);passed++;console.log('PASS 8.18-V1/V4 跨房短路保護、復歸與舊黑線存檔');} catch(e){failed++;console.error('FAIL 8.18-V1/V4 模型',e.stack);}
    for(const mobile of [true,false])for(const [label,short,action] of [
      ['V1 新跳線兩端接線資格',false,checkTargets],['V1 布局真端子與終點清單',false,checkLayoutTargets],['V1 舊檔短路診斷與修復',true,checkLegacy],['V4 同一條 IC 黑線共用端',false,checkCommon]
    ]){
      if(only && !label.includes(only)) continue;
      try{await open(browser,file,mobile,short,outputDir,action);passed++;console.log('PASS 8.18-'+label,mobile?'手機':'桌面');}
      catch(error){failed++;console.error('FAIL 8.18-'+label,mobile?'手機':'桌面',error.message);}
    }
  }finally{await browser.close();}
  return {passed,failed};
}
module.exports={run,checkPersistentModels};
if(require.main===module)run(process.argv[2],process.argv[3],process.argv[4]).then(({passed,failed})=>{console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;}).catch(e=>{console.error(e);process.exitCode=1;});
