const assert = require('node:assert/strict');
const {mkdtemp, unlink, rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {selectRoom} = require('./existing-workbench');
const {contextOptions} = require('./verify-header');
const {navigate, manager} = require('./verify-review-unassigned');
const {constructionPage} = require('./construction-page');

async function prepareDrawing(page, act) {
  const frame = await navigate(page,'layout',act);
  const dialog = frame.locator('#component-dialog[open]');
  async function settings(id) {
    await act(frame.locator('#plan [data-item="lamp:'+id+'"] [data-fixture="trim"]').first());
    await act(frame.locator('[data-direct-action="item-details"]:visible').first());
    await dialog.waitFor();
  }
  // A homeowner has taken down the middle lamp. Two of the remaining fixtures
  // carry the same name on site, so the numbers must stay attached to the fittings.
  await settings('g2');
  await act(dialog.locator('[data-remove-lamp-info] > summary'));
  await act(dialog.locator('[data-action="remove-lamp"]'));
  await frame.locator('#plan [data-item="lamp:g2"]').waitFor({state:'detached'});
  for (const id of ['g1','g3']) {
    await settings(id);
    const form = dialog.locator('#component-item-form');
    await form.locator('input[name="name"]').fill('主燈');
    await act(form.locator('button[type="submit"]'));
    await page.waitForFunction(id => LightingProjectHost.get().layout.lamps.find(l=>l.id===id).name === '主燈',id);
    if (await dialog.isVisible()) await act(dialog.locator('#close-component'));
    const close = frame.locator('#layout-drawer-close:visible');
    if (await close.count()) await act(close);
  }
}

function readHouse() {
  const p = LightingProjectHost.get();
  return {id:p.id, states:p.panel.devices.map(d=>[d.id,d.on]), rooms:p.rooms.map(r=>{
    const room = LightingProject.switchRoom(p,r.id);
    return {id:r.id,name:r.name,branch:r.branchId,
      on:LightingProject.evaluateLayout(room).lamps.filter(l=>l.isOn===true).map(l=>l.id).sort(),
      fixtures:room.layout.lamps.map(l=>[l.id,l.number,l.name]), wires:room.layout.wires};
  })};
}

async function inspectSwitches(page, mobile, act, shot, mark) {
  const before = await page.evaluate(readHouse);
  assert.deepEqual(before.rooms.map(r=>r.name),['房間 1','臥室']);
  assert.notEqual(before.rooms[0].branch,before.rooms[1].branch);
  before.rooms.forEach(r=>assert.ok(r.on.length>0,r.name+' 原本應有亮燈'));
  const panel = await navigate(page,'panel',act);
  if (mobile) await act(panel.locator('#panel-mobile-zoom'));
  const board = panel.locator('#panel-board');
  const snapshot = () => page.evaluate(()=>JSON.stringify([LightingProjectHost.get(),LightingProjectHost.getHistory()]));
  const initial = await snapshot();
  for (const room of before.rooms) {
    const part = board.locator('[data-part="'+room.branch+'"]');
    const grip = part.locator('[data-handle-state]').first();
    await grip.scrollIntoViewIfNeeded();
    // The handle is drawn from several SVG shapes. Hit the physical middle,
    // the spot that historically flipped the breaker when users inspected it.
    const point = await grip.evaluate(node=>{
      const r=node.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      const hit=document.elementFromPoint(x,y)?.closest('[data-part]');
      const frame=window.frameElement.getBoundingClientRect();
      return {id:hit?.dataset.part,x:frame.x+x,y:frame.y+y};
    });
    assert.equal(point.id,room.branch);
    if (mobile) await page.touchscreen.tap(point.x,point.y);
    else await page.mouse.click(point.x,point.y);
    await board.locator('[data-part="'+room.branch+'"][aria-pressed="true"]').waitFor();
    const detail = panel.locator(mobile?'#panel-mobile-current':'#panel-inspector');
    const branchName = room.name==='臥室'?'房間照明':'客廳照明';
    assert.ok((await detail.innerText()).includes(branchName));
    assert.equal(await snapshot(),initial);
  }
  await shot('兩分路檢視');
  if (mobile) await act(panel.locator('#panel-mobile-detail'));
  const toggle = panel.locator('#panel-inspector #panel-toggle-selected');
  assert.match(await toggle.innerText(),/撥到\s*OFF/);
  await act(toggle);
  assert.deepEqual((await page.evaluate(readHouse)).states,
    before.states.map(([id,on])=>[id,id===before.rooms[1].branch?false:on]));
  const wiring = await navigate(page,'simulator',act);
  for (const [i,room] of before.rooms.entries()) {
    if (await page.evaluate(()=>LightingProjectHost.get().activeRoomId)!==room.id) {
      await selectRoom(await manager(page,act),room.id,act);
    }
    await wiring.locator('[data-room-name]').filter({hasText:room.name}).waitFor();
    const ids = await wiring.locator('#board [data-edit-lamp].lit').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.dataset.editLamp))].sort());
    assert.deepEqual(ids,i===1?[]:room.on,room.name+' 實際顯示的亮燈');
    const caption = await wiring.locator('#lamp-count').innerText();
    if (i===1) assert.match(caption,/分路已關閉/);
    else assert.doesNotMatch(caption,/分路已關閉/);
    await shot(i===1?'臥室分路關閉':'客廳持續供電');
  }
  mark('A6',{檢視兩手柄:'名稱與兩顆實體元件相符，檢視並未改寫專案或歷程',
    明確關閉:before.rooms[1].branch,客廳仍亮:before.rooms[0].on,臥室亮燈:[]});
  return {wiring,house:await page.evaluate(readHouse)};
}

async function inspectDrawing(drawing, room, act, captureWires) {
  await drawing.choose('room',room.id);
  const plan = drawing.plan(room.id);
  assert.deepEqual(await plan.locator('[data-plan-lamp] [data-lamp-number]').allTextContents(),['1','3','4','5','6']);
  await drawing.tab('lamps');
  for (const n of [1,3]) {
    const entry = drawing.root.locator('[data-load-row="g'+n+'"][data-room-id="'+room.id+'"]');
    assert.equal(await entry.getAttribute('data-lamp-number'),String(n));
    assert.match(await entry.innerText(),/主燈/);
  }
  await drawing.tab('wires');
  const rows = drawing.rows(room.id,'wire');
  const text = await rows.allInnerTexts();
  assert.doesNotMatch(text.join(' '),/本段輸出未啟用|目前接線狀態/);
  const pins = {};
  for (const n of [1,3]) {
    const wireIds=[];
    for (const pin of ['a','b']) {
      const port='lamp:g'+n+':'+pin;
      const real=room.wires.filter(w=>w.from===port || w.to===port);
      assert.equal(real.length,1);
      const wire=real[0],peer=wire.from===port?wire.to:wire.from;
      const physical=pin==='b'?'box:neutral':n===1?'ic:blue':'ic:white';
      assert.equal(peer,physical,'現場實體接點');
      const row = drawing.root.locator('[data-room-id="'+room.id+'"][data-wire-row="'+wire.id+'"]');
      const from = await row.locator('[data-c-from]').innerText(), to=await row.locator('[data-c-to]').innerText();
      const lamp = wire.from===port?from:to, source = wire.from===port?to:from;
      assert.match(lamp,new RegExp(n+'\\s*(?:號\\s*)?主燈\\s*[·・]?\\s*'+pin.toUpperCase()+'\\s*端'));
      assert.match(source,pin==='b'?/接線盒.*N/s:n===1?/IC.*藍/s:/IC.*白/s);
      wireIds.push(wire.id);
    }
    pins[n]=wireIds;
  }
  if (captureWires) {
    const row = drawing.root.locator('[data-room-id="'+room.id+'"][data-wire-row="'+pins[3][0]+'"]');
    await row.scrollIntoViewIfNeeded();
    await captureWires();
  }
  await drawing.tab('plan');
  await act(plan.locator('[data-plan-lamp="g3"]'));
  const card = drawing.root.locator('[data-lamp-card]');
  await card.waitFor();
  assert.equal(await card.getAttribute('data-lamp-number'),'3');
  assert.match(await card.locator('h2').innerText(),/主燈/);
  const ends=card.locator('.end-block');
  assert.match(await ends.nth(0).innerText(),/A 端[\s\S]*IC[\s\S]*白/);
  assert.match(await ends.nth(1).innerText(),/B 端[\s\S]*接線盒[\s\S]*N/);
  return {pins,card};
}

async function leaveLayers(page,drawing,card,roomId,url,originalView) {
  await page.goBack();
  await card.waitFor({state:'hidden'});
  assert.equal(await drawing.root.getAttribute('data-view'),'room');
  assert.equal(await drawing.root.locator('[data-vp]').first().getAttribute('data-room-id'),roomId);
  assert.equal(page.url(),url);
  await page.goBack();
  await drawing.home.waitFor();
  assert.equal(page.url(),url);
  if (originalView) {
    await page.goBack();await drawing.root.waitFor({state:'hidden'});
    assert.equal(page.url(),url);
    assert.equal(await page.locator('iframe:visible').getAttribute('id'),originalView+'-frame');
  }
}

async function takeFile(page,frame,act,selector,destination) {
  const menu = frame.locator('details[data-workbench-file]');
  if (!await menu.evaluate(n=>n.open)) await act(menu.locator(':scope > summary'));
  const [file]=await Promise.all([page.waitForEvent('download'),act(menu.locator(selector))]);
  assert.match(file.suggestedFilename(),/\.html$/i);
  await file.saveAs(destination);
  return file.suggestedFilename();
}

module.exports = async function installer({page,browser,mobile,url,act,shot,mark}) {
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:35000});
  const welcome=page.locator('dialog[data-workbench-welcome-dialog][open]');
  await act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  await prepareDrawing(page,act);
  const {wiring,house}=await inspectSwitches(page,mobile,act,shot,mark), room=house.rooms[0];
  await act(wiring.locator('[data-open-construction]'));
  const drawing=constructionPage(page,act);
  await drawing.home.waitFor();
  await shot('工作台施工圖首頁');
  const {pins,card}=await inspectDrawing(drawing,room,act,()=>shot('同名燈實體線表'));
  await shot('同名三號接法');
  mark('B3',{刪除2號後:[1,3,4,5,6],同名主燈的實體線:pins,三號A:'IC 白輸出',三號B:'接線盒 N'});
  await leaveLayers(page,drawing,card,room.id,url,'simulator');
  mark('A9','從 3 號主燈逐層返回原房施工圖、首頁、原接線圖，全程留在同一工作台');
  const dir=await mkdtemp(join(tmpdir(),'installer-delivery-'));
  const installerFile=join(dir,'工班施工圖.html'),ownerFile=join(dir,'屋主工作台.html');
  const offline=await browser.newContext({...contextOptions(mobile),offline:true});
  const errors=[],external=[];
  offline.on('page',p=>p.on('pageerror',error=>errors.push(error.message)));
  offline.on('request',request=>{if(/^https?:/.test(request.url()))external.push(request.url());});
  try {
    const readOnlyName=await takeFile(page,wiring,act,'[data-download-construction]',installerFile);
    const editableName=await takeFile(page,wiring,act,'[data-file-primary]',ownerFile);
    assert.notEqual(readOnlyName,editableName);
    const delivery=await offline.newPage(), location=pathToFileURL(installerFile).href;
    const previous='data:text/html,<title>files</title>';
    await delivery.goto(previous);
    await delivery.goto(location);assert.equal(await delivery.evaluate(()=>navigator.onLine),false);
    const field=constructionPage(delivery,act);
    await field.home.waitFor();assert.match(await field.home.innerText(),/這是給師傅的施工圖/);
    assert.equal(await delivery.locator('iframe,[data-workbench-file], [contenteditable=true]').count(),0);
    assert.equal(await field.home.locator('[data-go-room]').count(),house.rooms.length);
    await shot('師傅離線開檔',delivery);
    const fromFile=await inspectDrawing(field,room,act);
    assert.deepEqual(fromFile.pins,pins);
    await shot('離線燈卡',delivery);
    await leaveLayers(delivery,field,fromFile.card,room.id,location);
    await delivery.goBack();
    await field.root.getByText(/再按一次.*返回/).first().waitFor();
    assert.equal(delivery.url(),location);
    await shot('離線返回提示',delivery);
    await delivery.goBack();await delivery.waitForURL(previous);
    mark('A9','師傅離線檔依序返回房圖和首頁，第一次返回有提示，再按才離開');
    const owner=await offline.newPage();
    await owner.goto(pathToFileURL(ownerFile).href);
    const layout=owner.frameLocator('#layout-frame');
    await layout.locator('#plan [data-item="lamp:g3"]').waitFor();
    assert.equal(await owner.locator('iframe:visible').getAttribute('id'),'layout-frame');
    assert.equal(await owner.evaluate(()=>navigator.onLine),false);
    assert.deepEqual(await owner.evaluate(readHouse),house,'兩個下載檔必須來自這次斷電後的同一份專案');
    const rooms=await manager(owner,act);
    assert.ok(await rooms.locator('[data-rename-room]').first().isVisible());
    await act(rooms.getByRole('button',{name:'關閉',exact:true}));
    await shot('屋主離線開檔',owner);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    mark('A7',{入口:'接線圖頁首',工班:readOnlyName,離線起始:'唯讀施工圖首頁',屋主:editableName,屋主起始:'可編輯燈具布局',專案:house.id});
  } finally {
    await offline.close();
    for (const file of [installerFile,ownerFile]) await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await rmdir(dir);
  }
};
