// A homeowner starts from the actual chooser and works on one saved project throughout.
const assert = require('node:assert/strict');
const {manager, navigate} = require('./verify-review-unassigned');
const {constructionPage} = require('./construction-page');

const active = page => page.locator('iframe:visible').first().contentFrame();
const header = page => active(page).locator('[data-workbench-header]');
const project = page => page.evaluate(() => LightingProjectHost.get());
const history = page => page.evaluate(() => LightingProjectHost.getHistory());

async function ready(page) {
  await page.waitForFunction(() => !!window.LightingProjectHost?.get());
  await header(page).waitFor();
}

async function chooseProject({page, act, shot, mark}) {
  const welcome = page.locator('dialog[data-workbench-welcome-dialog][open]');
  await welcome.waitFor();
  for (const item of ['[data-start-project="blank"]', '[data-start-project="demo"]', '[data-welcome-import]']) {
    assert.ok(await welcome.locator(item).isVisible());
  }
  await shot('A11-first-choice');
  await act(welcome.locator('[data-start-project="blank"]'));
  await welcome.waitFor({state:'hidden'});
  await ready(page);
  const blank = await project(page);
  assert.deepEqual(blank.rooms.map(r => r.name), ['房間 1']);
  assert.deepEqual([blank.layout.room.width, blank.layout.room.depth, blank.layout.lamps.length, blank.layout.wires.length], [6,4,0,0]);
  await act(header(page).locator('[data-workbench-file] > summary'));
  await act(header(page).locator('[data-workbench-welcome]'));
  await act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  const rooms = await page.evaluate(() => {
    const p = LightingProjectHost.get();
    return p.rooms.map(r => {
      const {layout, assignments} = LightingProject.roomSnapshot(p,r.id);
      return {name:r.name, branch:p.panel.devices.find(d => d.id === r.branchId)?.name,
        count:layout.lamps.reduce((sum,lamp) => sum + lamp.quantity,0), wired:layout.wires.length > 0,
        allAssigned:layout.lamps.every(lamp => assignments[lamp.id] === r.branchId)};
    });
  });
  assert.deepEqual(rooms, [
    {name:'房間 1', branch:'客廳照明', count:6, wired:true, allAssigned:true},
    {name:'臥室', branch:'房間照明', count:4, wired:true, allAssigned:true}
  ]);
  mark('A11','首次可選空白、示範或匯入。實際空白案為 6 × 4 m、零燈零線。示範的六盞與四盞分別只接客廳照明、房間照明。');
  return (await project(page)).activeRoomId;
}

async function createStudio({page, act, shot, mark}) {
  const dialog = await manager(page,act);
  await act(dialog.locator('#room-create'));
  const input = dialog.locator('#room-name'), save = dialog.locator('#room-rename');
  assert.equal(await input.inputValue(),'房間 2');
  assert.ok(await input.evaluate(el => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length));
  await shot('A5-new-room');
  await input.fill('臥室');
  assert.ok(await save.isDisabled());
  assert.match(await dialog.innerText(),/已經有|重複|已存在/);
  await input.fill('工作室');
  await act(save);
  const p = await project(page), studio = p.activeRoomId;
  const names = p.rooms.map(r => r.name);
  assert.deepEqual(names,['房間 1','臥室','工作室']);
  assert.deepEqual(await dialog.locator('[data-room-row] [data-list-room-name]').allTextContents(), names);
  assert.equal(await header(page).locator('[data-room-name]').innerText(),'工作室');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  const sheets = constructionPage(page,act);
  await act(header(page).locator('[data-open-construction]'));
  await sheets.home.waitFor();
  assert.deepEqual(await sheets.home.locator('[data-c-room] [data-c-name]').allTextContents(),names);
  await sheets.close();
  mark('A5','新增房間 2 後輸入欄自動全選，已有的「臥室」無法再用。改為工作室後，頁首、房間管理與施工圖清單一致。');
  return studio;
}

async function arrangeStudio({page, act, shot, mark}) {
  const frame = page.frameLocator('#layout-frame'), editor = frame.locator('#geometry-editor[open]');
  const apply = editor.locator('[data-ge-action="apply"]');
  async function previewNarrower() {
    await act(frame.locator('#geometry-open'));
    await act(editor.locator('[data-ge-tab="room"]'));
    await editor.locator('[data-ge-field="width"]').fill('5');
    await act(editor.locator('[data-ge-tab="layout"]'));
    assert.match(await editor.locator('[data-ge-draft-notice]').innerText(),/寬.*6.*5/);
  }
  const start = (await history(page)).cursor;
  await previewNarrower();
  await editor.locator('[data-ge-field="x.count"]').fill('3');
  const rows = editor.locator('[data-ge-field="y.count"]');
  await rows.fill('2');
  await rows.press('Tab');
  await act(editor.locator('[data-ge-action="discard-size"]'));
  assert.equal(await apply.innerText(),'套用排燈');
  assert.equal(await editor.locator('[data-ge-new-lamp]').count(),6);
  assert.equal((await project(page)).layout.lamps.length,0);
  await act(apply);
  await editor.waitFor({state:'hidden'});
  const original = (await project(page)).layout;
  assert.deepEqual([original.room.width,original.room.depth,original.lamps.length],[6,4,6]);
  assert.equal((await history(page)).cursor,start+1);

  await previewNarrower();
  assert.equal(await apply.innerText(),'套用尺寸＋排燈');
  assert.match(await editor.locator('[data-ge-chip="size"]').innerText(),/6\s*×\s*4.*5\s*×\s*4/);
  const movedChip = (await editor.locator('[data-ge-chip="placement"]').innerText()).match(/(\d+)\s*盞燈重新排位/);
  assert.ok(movedChip,'底部應說明有幾盞燈真的需要移動');
  assert.equal(await editor.locator('[data-ge-old-lamp]').count(),6);
  assert.equal(await editor.locator('[data-ge-new-lamp]').count(),6);
  assert.ok(await editor.locator('[data-ge-current-outline]').isVisible());
  assert.deepEqual((await project(page)).layout,original,'草稿不得提前寫入');
  await shot('A4-mixed-preview');
  await act(apply);
  await editor.waitFor({state:'hidden'});
  const resized = (await project(page)).layout;
  assert.deepEqual([resized.room.width,resized.room.depth,resized.lamps.length],[5,4,6]);
  assert.deepEqual(resized.lamps.map(lamp=>lamp.id),original.lamps.map(lamp=>lamp.id));
  const moved = resized.lamps.filter((lamp,index) => Math.hypot(lamp.x-original.lamps[index].x,lamp.y-original.lamps[index].y) > .001);
  assert.ok(moved.length > 0);
  assert.equal(moved.length,Number(movedChip[1]),'預覽所報的數量須與實際變更的燈位一致');
  assert.equal((await history(page)).cursor,start+2);
  assert.equal(await frame.locator('#fit-view').getAttribute('aria-pressed'),'true');
  const wall = await frame.locator('#plan [data-room]').boundingBox(), svg = await frame.locator('#plan').boundingBox();
  const fraction = Math.max(wall.width/svg.width,wall.height/svg.height);
  assert.ok(fraction >= .6,'全圖外框佔比 ' + fraction);
  for (const id of ['ic:ic','box:box']) {
    const part = await frame.locator('#plan [data-item="'+id+'"] > rect[fill]:not([fill="none"]):not([data-component-hit])').boundingBox();
    assert.ok(part.x >= wall.x-.5 && part.y >= wall.y-.5 && part.x+part.width <= wall.x+wall.width+.5 && part.y+part.height <= wall.y+wall.height+.5, id+' 機身應留在工作室內');
  }
  await shot('A4-fitted');
  mark('A4','工作室先選「不改尺寸」排六盞，仍為 6 × 4 m。再對照六個現有和預計燈位，按「套用尺寸＋排燈」才改為 5 × 4 m。兩次各記一步。全圖房間佔 '+Math.round(fraction*100)+'%，IC 和接線盒均在牆內。');
  return {original,resized};
}

async function modeling({page, act, shot, mark, mobile}, studio, layouts) {
  const p = await project(page), savedSteps = await history(page);
  await page.reload({waitUntil:'domcontentloaded'});
  await ready(page);
  const opened = await project(page);
  assert.equal(opened.id,p.id);
  assert.equal(opened.activeRoomId,studio);
  assert.deepEqual(opened.layout,layouts.resized);
  assert.deepEqual(await history(page),savedSteps);
  const frame = await navigate(page,'space',act);
  await act(frame.locator('#space-help-toggle'));
  const help = frame.locator('#space-help-panel');
  assert.ok(await help.isVisible());
  const hint = await help.innerText();
  if (mobile) {
    assert.match(hint,/單指/);
    assert.match(hint,/雙指.{0,8}(捏合|縮放)/);
    assert.doesNotMatch(hint,/Shift|滾輪/i);
  } else {
    assert.match(hint,/滑鼠|滾輪/);
  }
  const controls = ['#space-rotate-left','#space-rotate-right','#space-pan-mode','#space-reset-view','#space-display-toggle'];
  for (const selector of controls) {
    assert.ok(await frame.locator(selector).evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }), '說明開啟時應可操作 '+selector);
  }
  await shot('A10-space-help');
  await page.keyboard.press('Escape');
  await help.waitFor({state:'hidden'});
  assert.equal((await history(page)).cursor,savedSteps.cursor);
  mark('A10',hint.trim()+'；說明展開時左轉、右轉、平移、重設視角與顯示五個控制中心均可點擊。');
  await act(header(page).locator('[data-history-undo]'));
  await page.locator('#layout-frame').waitFor();
  assert.deepEqual((await project(page)).layout,layouts.original);
  await act(header(page).locator('[data-history-redo]'));
  assert.deepEqual((await project(page)).layout,layouts.resized);
}

async function undoWire({page, act, shot, mark}, demoRoom) {
  const rooms = await manager(page,act);
  await act(rooms.locator('[data-select-room="'+demoRoom+'"]'));
  await rooms.waitFor({state:'hidden'});
  const frame = await navigate(page,'simulator',act);
  const before = (await project(page)).layout.wires, cursor = (await history(page)).cursor;
  const hasEnd = (w,end) => w.from === end || w.to === end;
  const wire = before.find(w=>hasEnd(w,'lamp:g1:b') && hasEnd(w,'box:neutral'));
  assert.ok(wire, '示範房第一盞燈 B 端原本接現場 N');
  await act(frame.locator('#board [data-edit-lamp="g1"]'));
  const drawer = frame.locator('#lamp-inline-tools:visible');
  await act(drawer.locator('#lamp-start-rewire'));
  await act(drawer.locator('[data-inline-return="open"]'));
  assert.deepEqual((await project(page)).layout.wires,before);
  await act(drawer.locator('#lamp-apply-rewire'));
  const after = (await project(page)).layout.wires;
  assert.deepEqual(after,before.filter(w=>w.id!==wire.id));
  assert.equal((await history(page)).cursor,cursor+1);
  await act(drawer.locator('#lamp-inline-dismiss'));
  await navigate(page,'panel',act);
  await page.reload({waitUntil:'domcontentloaded'});
  await ready(page);
  await navigate(page,'panel',act);
  const undo = header(page).locator('[data-history-undo]');
  assert.ok(await undo.isEnabled());
  await act(undo);
  await page.locator('#simulator-frame').waitFor();
  assert.equal((await project(page)).activeRoomId,demoRoom);
  assert.deepEqual((await project(page)).layout.wires,before);
  await shot('A3-wire-undo');
  await act(header(page).locator('[data-history-redo]'));
  assert.deepEqual((await project(page)).layout.wires,after);
  await act(header(page).locator('[data-history-undo]'));
  assert.deepEqual((await project(page)).layout.wires,before);
  mark('A3','在房間 1 的接線圖拔除燈具 1 的 B 端回線 '+wire.id+'。切配電盤並重新載入後，頁首復原帶回原房接線圖，還原全部 '+before.length+' 條線；重做只移除該條線。');
}

async function removeAccidentalRoom({page, act, shot, mark}) {
  let dialog = await manager(page,act);
  const savedRooms = await page.evaluate(() => {
    const p = LightingProjectHost.get();
    return p.rooms.map(r => ({name:r.name, id:r.id, layout:LightingProject.roomSnapshot(p,r.id).layout, branch:r.branchId}));
  });
  await act(dialog.locator('#room-create'));
  const field = dialog.locator('#room-name'), defaultName = await field.inputValue();
  await field.press('Escape');
  const mistake = await project(page);
  const deletedId = mistake.activeRoomId;
  assert.equal(defaultName,'房間 2');
  assert.equal(mistake.layout.lamps.length,0);
  const cursor = (await history(page)).cursor;
  await act(dialog.locator('[data-delete-room="'+deletedId+'"]'));
  const confirm = page.locator('dialog[data-room-delete-confirm][open]');
  await confirm.waitFor();
  const summary = await confirm.innerText();
  for (const phrase of [defaultName,'接線','門窗','復原']) assert.ok(summary.includes(phrase));
  assert.match(summary,/0\s*盞/);
  await shot('A2-delete-confirm');
  await act(confirm.locator('#room-delete-apply'));
  await dialog.waitFor({state:'hidden'});
  const after = await project(page);
  assert.deepEqual(after.rooms.map(r=>r.id),savedRooms.map(r=>r.id));
  assert.equal((await history(page)).cursor,cursor+1);
  await page.reload({waitUntil:'domcontentloaded'});
  await ready(page);
  await act(header(page).locator('[data-history-undo]'));
  const recovered = await project(page);
  assert.deepEqual(recovered.rooms.map(r=>[r.id,r.name,r.branchId]),mistake.rooms.map(r=>[r.id,r.name,r.branchId]));
  assert.deepEqual(recovered.layout,mistake.layout);
  await act(header(page).locator('[data-history-redo]'));
  const restored = await page.evaluate(() => {
    const p = LightingProjectHost.get();
    return p.rooms.map(r => ({name:r.name,id:r.id,layout:LightingProject.roomSnapshot(p,r.id).layout,branch:r.branchId}));
  });
  assert.deepEqual(restored,savedRooms);
  mark('A2','確認內容列出誤加的'+defaultName+'、零盞燈、接線、門窗及復原方式。刪除只記一步；重新載入可整房救回，再重做，三間原房的名稱、完整布局、接線及分路均與刪除前一致。');
}

module.exports = async function owner(f) {
  await f.page.goto(f.url,{waitUntil:'domcontentloaded',timeout:45000});
  const demoRoom = await chooseProject(f);
  const studio = await createStudio(f);
  const layouts = await arrangeStudio(f);
  await modeling(f,studio,layouts);
  await undoWire(f,demoRoom);
  await removeAccidentalRoom(f);
};
