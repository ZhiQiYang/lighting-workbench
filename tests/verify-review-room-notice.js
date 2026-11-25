// Room changes must remain reversible from the foremost dialog and from its originating page.
const {currentRow, editRoomName} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {contextOptions, seedHistory} = require('./verify-header');

async function projectContents(page) {
  return page.evaluate(() => {
    const project = LightingProjectHost.get();
    return {
      activeRoomId: project.activeRoomId,
      devices: project.panel?.devices || [],
      wires: project.panel?.wires || [],
      rooms: LightingProject.toStoredProject(project).rooms,
      loads: LightingProject.panelRoomLoads(project)
    };
  });
}

async function assertClickable(control) {
  await control.waitFor();
  assert.ok(await control.isEnabled(), '提示中的復原或重做應啟用');
  const hit = await control.evaluate(button => {
    const doc = button.ownerDocument, rect = button.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const recipient = doc.elementFromPoint(x, y);
    const frame = doc.defaultView.frameElement, bounds = frame?.getBoundingClientRect();
    const outer = frame && doc.defaultView.parent.document.elementFromPoint(bounds.left + x, bounds.top + y);
    return {
      inside: button.contains(recipient),
      foreground: !frame || outer === frame,
      hit: recipient?.id || recipient?.tagName,
      outerHit: outer?.id || outer?.tagName
    };
  });
  assert.ok(hit.inside && hit.foreground, '按鈕中心被其他元件截取 ' + JSON.stringify(hit));
  return hit;
}

async function exerciseRoomNotice(page, mobile, {duringDialog, afterClose} = {}) {
  const activate = control => mobile ? control.tap() : control.click();
  const layout = page.frameLocator('#layout-frame');
  await layout.locator('[data-open-rooms]').waitFor();
  const before = await projectContents(page);
  const oldName = before.rooms.find(r => r.id === before.activeRoomId).name;
  const newName = '工作間';
  assert.ok(before.rooms.every(r => r.name !== newName));
  async function verifySavedName(expected) {
    await page.waitForFunction(({expected, id}) => {
      const live = LightingProjectHost.get();
      const saved = JSON.parse(localStorage.getItem('ws5003-lighting-project-v7'));
      return live.activeRoomId === id &&
        live.rooms.find(r => r.id === id)?.name === expected &&
        saved?.rooms?.find(r => r.id === id)?.name === expected;
    }, {expected, id:before.activeRoomId});
  }
  await activate(layout.locator('[data-open-rooms]'));
  const manager = page.locator('dialog[data-room-manager][open]');
  const name = await editRoomName(manager,activate);
  await activate(name);
  await name.fill(newName);
  await activate(manager.locator('#room-rename'));
  await verifySavedName(newName);
  const renamed = await projectContents(page);
  const dialogNotice = manager.locator('[data-history-notice]:visible');
  const undo = dialogNotice.locator('[data-history-action="undo"]');
  assert.equal(await manager.isVisible(), true);
  const hit = await assertClickable(undo);
  assert.ok((await dialogNotice.innerText()).includes(newName));
  if (duringDialog) await duringDialog(dialogNotice, hit);
  await activate(undo);
  await verifySavedName(oldName);
  assert.equal(await currentRow(manager).locator('[data-list-room-name]').innerText(), oldName);
  assert.deepEqual(await projectContents(page), before);

  const redo = dialogNotice.locator('[data-history-action="redo"]');
  await assertClickable(redo);
  await activate(redo);
  await verifySavedName(newName);
  assert.equal(await currentRow(manager).locator('[data-list-room-name]').innerText(), newName);
  assert.deepEqual(await projectContents(page), renamed);

  await activate(manager.getByRole('button', {name:'關閉', exact:true}));
  await manager.waitFor({state:'hidden'});
  const pageNotice = layout.locator('[data-history-notice]:visible');
  const pageUndo = pageNotice.locator('[data-history-action="undo"]');
  await assertClickable(pageUndo);
  const text = await pageNotice.innerText();
  for (const label of ['房間管理',oldName,newName]) assert.ok(text.includes(label),text);
  assert.equal(await layout.locator('[data-room-name]').innerText(), newName);
  if (afterClose) await afterClose(pageNotice);
  await activate(pageUndo);
  await verifySavedName(oldName);
  assert.equal(await layout.locator('[data-room-name]').innerText(), oldName);
  assert.deepEqual(await projectContents(page), before);
}

async function run(file) {
  const browser = await chromium.launch(), checks = [];
  try {
    for (const mobile of [true,false]) {
      const label = mobile ? '390×844 觸控' : '1440×900';
      const context = await browser.newContext(contextOptions(mobile));
      try {
        await seedHistory(context);
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        page.setDefaultNavigationTimeout(10000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto(pathToFileURL(resolve(file)).href);
        await exerciseRoomNotice(page,mobile);
        assert.deepEqual(errors,[]);
        checks.push(true);
        console.log('PASS 8.9r',label,'改名後在房間管理復原、重做，關閉後仍能在圖面復原並保存');
      } catch (error) {
        checks.push(false);
        console.error('FAIL 8.9r',label,error.message.replace(/\s+/g,' ').slice(0,420));
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return reportChecks(checks);
}
module.exports = {assertClickable, projectContents, exerciseRoomNotice};
if (require.main === module) run(process.argv[2]).then(code => { process.exitCode = code; }).catch(e => { console.error(e); process.exitCode = 1; });
