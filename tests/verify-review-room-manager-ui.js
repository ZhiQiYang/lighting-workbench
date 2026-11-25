// Verify the actual room list, inline editing, confirmation and persistent restoration.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions, fixture} = require('./verify-header');
const {projectContents} = require('./verify-review-room-notice');
const {reportChecks} = require('./suite-result');

async function exercise(page, mobile) {
  const act = button => mobile ? button.tap() : button.click();
  const manager = page.locator('dialog[data-room-manager]');
  const opener = page.frameLocator('#layout-frame').locator('[data-open-rooms]');
  const current = manager.locator('[data-room-row]:has([data-room-current])');
  const status = manager.locator('#room-message');
  const input = manager.locator('#room-name');
  const done = manager.locator('#room-rename');
  const confirmation = page.locator('dialog[data-room-delete-confirm]');
  const before = await projectContents(page);
  const id = before.activeRoomId;
  const count = before.loads.find(r => r.roomId === id).quantity;
  const selected = manager.locator('[data-room-row]').filter({has:page.locator('[data-room-current]')});
  const history = () => page.evaluate(() => LightingProjectHost.getHistory().cursor);
  await act(opener);
  assert.equal(await manager.locator('[data-room-row]').count(), 2, '每間房應各有一列');
  assert.equal(await current.getAttribute('data-room-row'), id);
  assert.match(await selected.innerText(), new RegExp(count + '\\s*盞燈'));
  const box = await manager.boundingBox();
  const viewport = page.viewportSize();
  if (mobile) {
    assert.equal(Math.round(box.y + box.height), viewport.height);
    assert.ok(box.height <= viewport.height * .86 + 1);
  } else {
    assert.equal(Math.round(box.width),420);
    assert.ok(Math.abs(box.y - (await opener.boundingBox()).y - (await opener.boundingBox()).height) < 15);
  }
  assert.ok((await current.boundingBox()).height >= 52);
  for (const btn of ['[data-rename-room]','[data-delete-room]']) {
    const rect = await current.locator(btn).boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44);
  }
  let pos = await history();
  await act(manager.locator('#room-create'));
  assert.equal(await input.inputValue(),'房間 2');
  assert.deepEqual(await input.evaluate(el => [el===document.activeElement,el.selectionStart,el.selectionEnd]),[true,0,4]);
  assert.equal(await history(),++pos);
  assert.match(await status.innerText(), /房間 2/);
  await input.fill('   ');
  assert.equal(await done.isDisabled(),true);
  await input.fill(' 房間 3 ');
  assert.equal(await done.isDisabled(),true);
  assert.match(await status.innerText(),/房間 3/);
  await input.press('Escape');
  assert.equal(await manager.isVisible(),true);
  assert.equal(await current.locator('[data-list-room-name]').innerText(),'房間 2');
  await act(current.locator('[data-rename-room]'));
  await input.fill('不儲存');
  await act(manager.locator('#room-title'));
  assert.equal(await input.count(),0);
  assert.equal(await current.locator('[data-list-room-name]').innerText(),'房間 2');
  await act(current.locator('[data-rename-room]'));
  await input.fill(' 書房 ');
  await input.press('Enter');
  assert.equal(await current.locator('[data-list-room-name]').innerText(),'書房');
  assert.equal(await history(),++pos);
  assert.equal(await opener.locator('[data-room-name]').innerText(),'書房');
  await act(manager.locator('[data-select-room="'+ id +'"]'));
  await manager.waitFor({state:'hidden'});
  assert.equal(await history(),pos);
  const original = await projectContents(page);
  await act(opener);
  await act(current.locator('[data-delete-room]'));
  assert.match(await confirmation.innerText(),new RegExp(count + '\\s*盞'));
  assert.match(await confirmation.innerText(),/門窗/);
  const cancel = confirmation.locator('#room-delete-cancel'), remove = confirmation.locator('#room-delete-apply');
  if (mobile) assert.ok((await remove.boundingBox()).y < (await cancel.boundingBox()).y);
  await act(cancel);
  assert.equal(await manager.isVisible(),true);
  assert.equal(await history(),pos);
  assert.deepEqual(await projectContents(page),original);
  await act(current.locator('[data-delete-room]'));
  await act(remove);
  await manager.waitFor({state:'hidden'});
  assert.equal(await history(),++pos);
  assert.equal((await projectContents(page)).rooms.some(r=>r.id===id),false);
  await page.reload();
  await act(page.frameLocator('#layout-frame').locator('[data-history-undo]'));
  await page.waitForFunction(id => LightingProjectHost.get().activeRoomId === id,id);
  assert.deepEqual(await projectContents(page),original,'重新整理後須救回原房的名稱、順序、接線、分路與幾何');

  // An open confirmation cannot authorize deleting a subsequently edited room.
  await act(opener);
  await act(current.locator('[data-delete-room]'));
  await page.evaluate(id=>{
    LightingProjectHost.edit({view:'rooms',label:'另一頁改名',roomId:id},p=>LightingProject.renameRoom(p,id,'重新命名的房間'));
  },id);
  const edited = await projectContents(page);
  await act(remove);
  await confirmation.waitFor({state:'hidden'});
  assert.match(await manager.locator('#room-feedback').innerText(),/重新確認/);
  assert.deepEqual(await projectContents(page),edited);

  if (!mobile) {
    // Existing stores at the revision ceiling use updatedAt to order writes.
    // Exercise this path on desktop, alongside the ordinary mobile revision.
    await page.evaluate(()=>{
      const p=LightingProject.toStoredProject(LightingProjectHost.get());
      p.revision=Number.MAX_SAFE_INTEGER;
      const value=JSON.stringify(p);
      localStorage.setItem(LightingProject.STORAGE+':project:'+p.id,value);
      localStorage.setItem(LightingProject.STORAGE,value);
    });
    await page.reload();
    await act(opener);
  }
  // A second store writes to the same storage while the confirmation click is
  // being dispatched. Its storage event has not updated the dialog's store.
  await act(current.locator('[data-delete-room]'));
  const cursorBeforeRemoteEdit = await history();
  await remove.evaluate((button,id)=>{
    button.addEventListener('click',()=>{
      const local=LightingProjectHost, writer=LightingProject.open({isHost:true,storage:localStorage,environment:{}});
      try {
        const previous=local.get();
        const updated=writer.edit({view:'rooms',roomId:id,label:'另一分頁在確認時改名'},
          p=>LightingProject.renameRoom(p,id,'確認時另一分頁的房名'));
        button.dataset.testInterleaving=JSON.stringify({
          revision:previous.revision,localRevision:local.get().revision,storedRevision:updated.revision,
          time:previous.updatedAt,localTime:local.get().updatedAt,storedTime:updated.updatedAt
        });
      } finally { writer.destroy(); }
    },{capture:true,once:true});
  },id);
  await act(remove);
  const race = JSON.parse(await remove.getAttribute('data-test-interleaving'));
  assert.equal(race.localRevision,race.revision,'房管應仍持有開啟確認時的舊版本');
  assert.equal(race.localTime,race.time);
  if (mobile) assert.ok(race.storedRevision>race.localRevision,'另一個 store 已先完成寫入');
  else {
    assert.equal(race.storedRevision,Number.MAX_SAFE_INTEGER);
    assert.equal(race.storedRevision,race.localRevision);
    assert.ok(race.storedTime>race.localTime,'版本已達上限時，以較晚寫入時間識別新修改');
  }
  await confirmation.waitFor({state:'hidden'});
  assert.equal(await manager.isVisible(),true);
  assert.match(await manager.locator('#room-feedback').innerText(),/重新確認/);
  assert.equal(await current.locator('[data-list-room-name]').innerText(),'確認時另一分頁的房名');
  assert.equal(await history(),cursorBeforeRemoteEdit+1,'只能留下另一頁的改名，不能留下刪除紀錄');
  assert.equal((await projectContents(page)).rooms.length,edited.rooms.length);

  // Delete two rooms using their real confirmation buttons and inspect the last one.
  for (let i=0;i<2;i++) {
    if (!await manager.isVisible()) await act(opener);
    await act(current.locator('[data-delete-room]'));
    await act(remove);
    await manager.waitFor({state:'hidden'});
  }
  await act(opener);
  assert.equal(await manager.locator('[data-room-row]').count(),1);
  const last = current.locator('[data-delete-room]');
  assert.equal(await last.isDisabled(),true);
  assert.equal(await last.getAttribute('title'),'至少要保留一間房');
}

async function run(file) {
  const browser = await chromium.launch(), checks = [];
  try {
    for (const mobile of [true,false]) {
      const ctx = await browser.newContext(contextOptions(mobile));
      try {
        const project = fixture();
        project.rooms[1].name = '房間 3';
        await ctx.addInitScript(p=>{
          if (window===parent && location.protocol==='file:' && !localStorage.getItem('ws5003-lighting-project-v6'))
            localStorage.setItem('ws5003-lighting-project-v6',JSON.stringify(p));
        },project);
        const page=await ctx.newPage();
        page.setDefaultTimeout(6500);
        await page.goto(pathToFileURL(resolve(file)).href);
        await exercise(page,mobile);
        console.log('PASS 8.10r',mobile?'手機':'桌面','房列、命名、取消與刪除後重新開檔復原');
        checks.push(true);
      } catch (error) {
        console.error('FAIL 8.10r',mobile?'手機':'桌面',error.stack.split('\n').slice(0,5).join('\n'));
        checks.push(false);
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  return reportChecks(checks);
}
if (require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
