// A2/A3: remove a real branch, then restore its hardware, wiring and room assignments.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {createFixture} = require('./verify-review-rcd-ui');

async function mobileNoticeScroll(page,panel,notice,snapshot,before,changed) {
  const cdp = await page.context().newCDPSession(page);
  const undo = panel.locator('[data-history-undo]'), redo = panel.locator('[data-history-redo]');
  const more = panel.locator('#panel-inspector details[data-b2-disclosure="more"]');
  const summary = more.locator(':scope > summary');
  // Real touch input scrolls the iframe's page, including any viewport scroll
  // listeners. The browser does not autoscroll the target of these taps.
  async function swipe(delta) {
    const start = delta>0?640:250, distance = Math.max(-340,Math.min(340,delta));
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:140,y:start}]});
    for (let step=1;step<=6;step++) {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:140,y:start-distance*step/6}]});
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(65);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(60);
  }
  async function hit(button) {
    assert.ok(await notice.isVisible(),'測試點擊時操作提示應仍可見');
    const exposed = await button.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      const recipient=el.ownerDocument.elementFromPoint(x,y);
      if (el.contains(recipient)) return '';
      return (el.id || el.getAttribute('aria-label') || el.textContent.trim())+' ('+Math.round(x)+','+Math.round(y)+') → '+
        (recipient?.outerHTML.slice(0,170) || '中心超出畫面');
    });
    assert.equal(exposed,'','按鈕中心被攔截：'+exposed);
    return button.boundingBox();
  }
  async function tapCenter(button) {
    const b=await hit(button);
    await page.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);
  }
  try {
    for(let i=0;i<8;i++) {
      const b=await summary.boundingBox(), center=b.y+b.height/2;
      if(center>=255 && center<=720) break;
      await swipe(center-460);
    }
    const visibleText = await summary.evaluate(el=>{
      const range = document.createRange(); range.selectNodeContents(el);
      return Array.from(range.getClientRects()).filter(r=>r.width&&r.height).every(r=>
        r.top>=0 && r.bottom<=innerHeight && [.08,.5,.92].every(f=>el.contains(document.elementFromPoint(r.left+r.width*f,r.top+r.height/2))));
    });
    assert.equal(visibleText,true,'提示顯示期間，「更多」文字須完整可讀');
    const open = await more.evaluate(el=>el.open);
    await tapCenter(summary);
    assert.notEqual(await more.evaluate(el=>el.open),open);
    await tapCenter(summary);
    assert.equal(await more.evaluate(el=>el.open),open);
    assert.ok((await undo.boundingBox()).y<0,'先確定已由頁首捲到分路詳細設定');
    for(let i=0;i<10 && (await undo.boundingBox()).y<0;i++) await swipe(-340);
    await hit(panel.locator('[data-open-rooms]'));
    await hit(redo);
    await tapCenter(undo);
    assert.deepEqual(await snapshot(),before);
    await hit(undo);
    await tapCenter(redo);
    assert.deepEqual(await snapshot(),changed);
  } finally {await cdp.detach();}
}

async function exercise(page,file,mobile) {
  const fixture = createFixture(file,{neutral:'unwired', referenceHouse:true});
  const branch = 'd3';
  const url = pathToFileURL(resolve(file));
  url.searchParams.set('view','panel');
  await seedLegacyWorkbench(page);
  await page.goto(url.href);
  const panel = page.frameLocator('#panel-frame');
  const activate = locator => mobile ? locator.tap() : locator.click();
  await panel.locator('#panel-board').waitFor({state:'attached'});
  await page.evaluate(p=>LightingProjectHost.replace(p),fixture.project);
  await panel.locator('#panel-board [data-part="'+fixture.rcd+'"]').waitFor({state:'attached'});
  const snapshot = () => page.evaluate(()=>{
    const p = LightingProjectHost.get();
    return {devices:p.panel.devices,wires:p.panel.wires,rooms:p.rooms.map(r=>[r.id,r.branchId]),
      loads:LightingProject.panelRoomLoads(p).map(room=>room.lamps.map(l=>[l.id,l.branchId,l.quantity]))};
  });
  const before = await snapshot();
  const open = panel.locator(mobile?'[data-mobile-device="d3"]':'#panel-inspector [data-select-part="d3"]').first();
  if (!mobile && !await open.isVisible()) await activate(panel.locator('#panel-overview'));
  await activate(open);
  const remove = panel.locator('#panel-inspector #panel-delete');
  const folded = remove.locator('xpath=ancestor::details[not(@open)]/summary');
  while (await folded.count()) await activate(folded.first());
  await activate(remove);
  const confirm = panel.locator('#panel-confirm[open]');
  assert.match(await confirm.innerText(),/1 顆 IC、共 6 盞/);
  await activate(confirm.locator('#panel-confirm-apply'));
  const removed = await snapshot();
  assert.ok(!removed.devices.some(d => d.id===branch) && removed.wires.length<before.wires.length);
  assert.equal(removed.rooms.find(([id]) => id===fixture.downstream)[1],null);
  const notice = panel.locator('[data-history-notice]:visible');
  assert.equal(await notice.count(),1,'成功移除分路要顯示共用的可復原提示');
  assert.match(await notice.innerText(),/配電盤/);
  assert.match(await notice.innerText(),/移除.*房間照明/);
  const undo = notice.locator('[data-history-action="undo"]');
  await activate(undo);
  assert.deepEqual(await snapshot(),before,'提示列要恢復同一組元件、導線與所有房的指派');
  const position = () => page.evaluate(()=>{
    const {entries,cursor} = LightingProjectHost.getHistory();
    return {cursor,entries:entries.map(e=>({id:e.id,view:e.view,label:e.label}))};
  });
  const undone = await position();
  assert.equal(undone.entries.at(undone.cursor).view,'panel');
  assert.match(undone.entries.at(undone.cursor).label,/移除.*房間照明/);
  await page.reload();
  await panel.locator('[data-history-redo]').waitFor();
  assert.deepEqual(await position(),undone,'重開要保留同一筆可重做的移除');
  await activate(panel.locator('[data-history-redo]'));
  assert.deepEqual(await snapshot(),removed);
  await activate(panel.locator('[data-history-undo]'));
  assert.deepEqual(await snapshot(),before);
  await activate(notice.getByRole('button',{name:'關閉操作提示'}));
  const destination = panel.locator(mobile?'[data-mobile-device="d2"]':'#panel-inspector [data-select-part="d2"]').first();
  if (!mobile && !await destination.isVisible()) await activate(panel.locator('#panel-overview'));
  await activate(destination);
  const assign = panel.locator('#panel-inspector input[data-b2-assign-room="'+fixture.downstream+'"]');
  const assignmentDisclosure = assign.locator('xpath=ancestor::details[not(@open)]/summary');
  while (await assignmentDisclosure.count()) await activate(assignmentDisclosure.first());
  assert.equal(await assign.isChecked(),false);
  await activate(assign);
  assert.equal(await assign.isChecked(),true);
  const changed = await snapshot();
  assert.equal(changed.rooms.find(([id])=>id===fixture.downstream)[1],'d2');
  assert.equal(changed.loads.flat().filter(([,id])=>id==='d2').reduce((sum,[,,quantity])=>sum+quantity,0),6);
  assert.match(await notice.innerText(),/配電盤/);
  assert.match(await notice.innerText(),/6 盞.*接到分路.*客廳照明/);
  if (mobile) await mobileNoticeScroll(page,panel,notice,snapshot,before,changed);
  await activate(notice.locator('[data-history-action="undo"]'));
  assert.deepEqual(await snapshot(),before,'一次點提示復原，整房六盞和其餘房間回到原有指派');
}

async function rcdReplay(page,file,mobile) {
  const {project,rcd} = createFixture(file,{neutral:'bypassed'});
  const act = loc => mobile ? loc.tap() : loc.click();
  const panel = page.frameLocator('#panel-frame');
  await page.evaluate(p=>LightingProjectHost.replace(p),project);
  const card = panel.locator(mobile?'[data-mobile-device="'+rcd+'"]':'#panel-inspector [data-select-part="'+rcd+'"]').first();
  if (!mobile && !await card.isVisible()) await act(panel.locator('#panel-overview'));
  await act(card);
  const toggle = panel.locator('#panel-toggle-selected');
  assert.match(await toggle.innerText(),/復歸至\s*OFF/);
  const circuit = () => page.evaluate(rcd=>{
    const p = LightingProjectHost.get(), supply = PanelModel.evaluate(p.panel);
    return {state:supply.rcdStatus[rcd].state, reason:supply.branchRcdTrip.d3?.reasonCode??null,
      rooms:p.rooms.map(room=>LightingProject.evaluateLayout(LightingProject.switchRoom(p,room.id)).lamps.map(lamp=>lamp.isOn))};
  },rcd);
  const tripped = await circuit();
  assert.deepEqual(tripped,{state:'tripped',reason:'rcd-neutral-bypass',rooms:[[false,false],[true,true]]});
  await act(toggle);
  const off = await circuit();
  assert.deepEqual(off,{state:'off',reason:null,rooms:tripped.rooms});
  await act(panel.locator('.studio-nav a:visible').filter({hasText:'燈具布局'}).first());
  const layout = page.frameLocator('#layout-frame');
  await layout.locator('#plan [data-item="lamp:g1"]').waitFor();
  await act(layout.locator('[data-history-undo]'));
  await panel.locator('.studio-nav').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.initialView),'panel');
  assert.deepEqual(await circuit(),tripped,'跨頁復原需回到配電盤、恢復 N 極跳脫記錄且不斷其他房的電');
  await act(panel.locator('[data-history-redo]'));
  assert.deepEqual(await circuit(),off);
}

async function run(file) {
  const browser = await chromium.launch(), results = [];
  try {
    for (const mobile of [false,true]) {
      const label = mobile?'390×844 觸控':'1440×900';
      const context = await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror',e=>errors.push(e.message));
        await exercise(page,file,mobile);
        await rcdReplay(page,file,mobile);
        assert.deepEqual(errors,[]);
        results.push(true);
        console.log('PASS 8.9p',label,'移除分路、整房改派、重開後重做及跨頁復原漏電斷路器');
      } catch(error) {
        results.push(false);
        console.error('FAIL 8.9p',label,error.message.replace(/\s+/g,' ').slice(0,450));
      } finally {await context.close();}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
