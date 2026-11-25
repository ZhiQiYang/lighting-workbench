// First-time choices, replacing an existing project, and importing a personal file.
const assert = require('node:assert/strict');
const {resolve,join} = require('node:path');
const {mkdtemp,unlink,rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {contextOptions,fixture,seedHistory} = require('./verify-header');

const welcome = 'dialog[data-workbench-welcome-dialog][open]';
const activeFrame = page => page.locator('iframe:visible').first().contentFrame();
async function contents(page) {
  return page.evaluate(() => {
    const p=LightingProjectHost.get(), stored=LightingProject.toStoredProject(p);
    return {rooms:stored.rooms,active:p.activeRoomId,panel:p.panel,nColor:p.nColor,layout:p.layout,
      loads:LightingProject.panelRoomLoads(p).map(({roomName,quantity,lamps})=>({roomName,quantity,branch:lamps[0]?.branchId}))};
  });
}
async function checkChoice(page,mobile,url,capture) {
  await page.goto(url);
  const modal=page.locator(welcome),activate=el=>mobile?el.tap():el.click();
  await modal.waitFor({timeout:3500});
  const blank=modal.locator('[data-start-project="blank"]'),demo=modal.locator('[data-start-project="demo"]');
  for(const card of [blank,demo]){
    const b=await card.boundingBox();assert.ok(b.width>=44&&b.height>=44);
  }
  const [a,b]=await Promise.all([blank.boundingBox(),demo.boundingBox()]);
  assert.ok(mobile?b.y>=a.y+a.height-1:b.x>=a.x+a.width-1,'兩張選擇卡應隨手機/桌面上下或並排');
  await page.keyboard.press('Escape');
  if(mobile)await page.touchscreen.tap(4,4);else await page.mouse.click(4,4);
  assert.equal(await modal.isVisible(),true,'首次操作必須明確選擇');
  await page.reload();await modal.waitFor();
  if(capture)await capture('welcome',page);
  await activate(blank);await modal.waitFor({state:'hidden'});
  const empty=await contents(page);
  assert.deepEqual(empty.rooms.map(r=>r.name),['房間 1']);
  assert.equal(empty.layout.room.width,6);assert.equal(empty.layout.room.depth,4);
  assert.equal(empty.layout.lamps.length,0);assert.equal(empty.layout.wires.length,0);
  await page.reload();await activeFrame(page).locator('[data-open-rooms]').waitFor();
  assert.equal(await modal.count(),0,'已有新案，重新開啟要直接進工作台');
  async function reopen(){
    const files=activeFrame(page).locator('[data-workbench-file]');
    await activate(files.locator('summary'));await activate(files.locator('[data-workbench-welcome]'));
    await modal.waitFor();
  }
  await reopen();await activate(demo);
  const confirm=modal.locator('[data-welcome-confirm]');
  if(await confirm.isVisible())await activate(confirm);
  await modal.waitFor({state:'hidden'});
  const example=await contents(page);
  assert.deepEqual(example.rooms.map(r=>r.name),['房間 1','臥室']);
  const profile=example.loads.map(l=>[l.roomName,l.quantity,example.panel.devices.find(d=>d.id===l.branch)?.name]);
  assert.deepEqual(profile,[['房間 1',6,'客廳照明'],['臥室',4,'房間照明']]);
  await reopen();await activate(blank);
  await confirm.waitFor();assert.match(await modal.innerText(),/復原/);
  await activate(modal.locator('[data-welcome-cancel]'));
  assert.deepEqual(await contents(page),example);
  if(!await modal.isVisible())await reopen();
  await activate(blank);await activate(confirm);await modal.waitFor({state:'hidden'});
  assert.equal((await contents(page)).layout.lamps.length,0);
  await page.reload();const undo=activeFrame(page).locator('[data-history-undo]');await undo.waitFor();
  await activate(undo);assert.deepEqual(await contents(page),example);
}

async function checkImport(page,mobile,url) {
  const activate=el=>mobile?el.tap():el.click();
  await page.goto(url);
  const modal=page.locator(welcome),button=modal.locator('[data-welcome-import]');
  await modal.waitFor({timeout:3500});
  const file=fixture();file.rooms[0].name='匯入的客廳';
  const choose=async payload=>{
    const chooser=page.waitForEvent('filechooser');
    await activate(button);await (await chooser).setFiles({name:'我的專案.json',mimeType:'application/json',buffer:Buffer.from(payload)});
  };
  await choose('{');
  await modal.getByRole('alert').filter({hasText:'JSON'}).waitFor();
  assert.equal(await modal.isVisible(),true);
  await choose(JSON.stringify(file));
  const preview=page.locator('dialog.project-import-dialog[open]');
  await preview.waitFor();
  assert.match(await preview.innerText(),/我的專案\.json/);
  await activate(preview.locator('[data-import-action="close"]').last());
  assert.equal(await modal.isVisible(),true,'取消匯入仍可選新案或示範');
  await choose(JSON.stringify(file));await preview.waitFor();
  await activate(preview.locator('[data-import-action="confirm"]'));await modal.waitFor({state:'hidden'});
  await page.reload();await activeFrame(page).locator('[data-open-rooms]').waitFor();
  assert.equal(await modal.count(),0);
  assert.equal((await contents(page)).rooms[0].name,'匯入的客廳');
}
async function checkSavedFiles(page,mobile,url) {
  await seedHistory(page.context());
  await page.goto(url);await activeFrame(page).locator('[data-open-rooms]').waitFor();
  assert.equal(await page.locator(welcome).count(),0,'舊 v6 檔應直接開啟並保留房間');
  const original=await contents(page);assert.equal(original.rooms[1].name,'臥室');
  const activate=el=>mobile?el.tap():el.click();
  const menu=activeFrame(page).locator('[data-workbench-file]');
  await activate(menu.locator('summary'));
  const pending=page.waitForEvent('download');await activate(menu.locator('[data-file-primary]'));
  const download=await pending,dir=await mkdtemp(join(tmpdir(),'lighting-welcome-')),file=join(dir,'個人工作台.html');
  try{
    await download.saveAs(file);
    const fresh=await page.context().browser().newContext(contextOptions(mobile));
    try{
      const offline=await fresh.newPage();offline.setDefaultTimeout(5000);
      await offline.goto(pathToFileURL(file).href);await activeFrame(offline).locator('[data-open-rooms]').waitFor();
      assert.equal(await offline.locator(welcome).count(),0,'乾淨裝置的個人 HTML 應優先載入內嵌的案場');
      assert.deepEqual(await contents(offline),original);
    }finally{await fresh.close();}
  }finally{await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
}
async function run(file) {
  const app=resolve(file),url=pathToFileURL(app).href;
  const browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false])for(const [label,verify] of [['選擇、換案和復原',checkChoice],['取消和確認匯入',checkImport],['保留舊版存檔與個人 HTML',checkSavedFiles]]){
      const context=await browser.newContext(contextOptions(mobile));
      try{
        const page=await context.newPage();page.setDefaultTimeout(5000);
        await verify(page,mobile,url);checks.push(true);console.log('PASS 8.10w',mobile?'手機':'桌面',label);
      }catch(e){checks.push(false);console.error('FAIL 8.10w',mobile?'手機':'桌面',label,e.message.replace(/\s+/g,' ').slice(0,500));}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={checkChoice,checkImport};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
