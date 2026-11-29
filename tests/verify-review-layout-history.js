const {seedLegacyWorkbench} = require('./existing-workbench');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {reportChecks}=require('./suite-result');
const {navigate}=require('./verify-review-unassigned');

function draftControls(file){
  const html=fs.readFileSync(file,'utf8');
  const modules=JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const editor=modules['layout/geometry-editor.js'];
  assert.ok(editor.includes("button('discard-draft'"),'對話框要能放棄整份草稿');
  assert.ok(!editor.includes("button('undo', '復原草稿')"),'排燈對話框還有第二套復原');
}
async function exercise(page,file,mobile){
  const activate=control=>mobile?control.tap():control.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
  const layout=page.frameLocator('#layout-frame');
  await layout.locator('#geometry-open').waitFor();
  const history=()=>page.evaluate(()=>LightingProjectHost.getHistory());
  const before=await history();
  const width=()=>page.evaluate(()=>LightingProjectHost.get().layout.room.width);
  const originalRoom=await page.evaluate(()=>LightingProjectHost.get().layout.room);
  const original=await width();
  const openRoom=async()=>{
    await activate(layout.locator('#geometry-open'));
    const dialog=layout.locator('dialog[open]:has([data-ge-tab="room"])');
    await activate(dialog.locator('[data-ge-tab="room"]'));
    return dialog;
  };
  let dialog=await openRoom();
  assert.equal(await dialog.locator('[data-ge-action="undo"],[data-ge-action="redo"]').count(),0);
  await dialog.locator('[data-ge-field="width"]').fill(String(original+1));
  await activate(dialog.locator('[data-ge-action="discard-draft"]'));
  assert.equal(await width(),original);
  assert.equal((await history()).cursor,before.cursor);
  dialog=await openRoom();
  await dialog.locator('[data-ge-field="width"]').fill(String(original+2));
  await activate(dialog.locator('[data-ge-action="apply"]'));
  assert.equal(await width(),original+2);
  const step=await history();
  assert.equal(step.cursor,before.cursor+1);
  assert.equal(step.entries[step.cursor-1].view,'layout');
  assert.match(step.entries[step.cursor-1].label,/房間|輪廓/);
  const layoutReceipt=layout.locator('[data-history-notice]');
  await layoutReceipt.locator('[data-history-action="undo"]').waitFor();
  const receipt=await layoutReceipt.innerText();
  assert.ok(receipt.includes('房間尺寸 '+original+' × '+originalRoom.depth+' → '+(original+2)+' × '+originalRoom.depth+' m'),receipt);
  assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.room),{...originalRoom,width:original+2});
  assert.equal(await layout.locator('#toast.visible').count(),0,'幾何套用只顯示一張操作提示');

  const space=await navigate(page,'space',activate);
  await activate(space.locator('#space-view-modes button[data-space-mode="plan"]'));
  await activate(space.locator('#space-view-modes button[data-space-mode="3d"]'));
  assert.equal((await history()).cursor,step.cursor);
  await activate(space.locator('#space-room-inspect'));
  await activate(space.locator('#space-openings-tab'));
  await activate(space.locator('#space-add-door'));
  const form=space.locator('#space-opening-form');
  await form.locator('#space-opening-name').fill('驗收側門');
  assert.equal((await history()).cursor,step.cursor);
  await activate(space.locator('#space-undo'));
  await activate(space.locator('#space-dirty-stay'));
  assert.equal(await form.locator('#space-opening-name').inputValue(),'驗收側門');
  assert.equal((await history()).cursor,step.cursor);
  await activate(space.locator('#space-undo'));
  // An edit from a second view may arrive while the user is reading the prompt.
  const externalId=await page.evaluate(()=>{
    const store=LightingProjectHost;
    store.edit({view:'layout',label:'另一頁調整 N 線顏色'},p=>({...p,nColor:p.nColor==='white'?'black':'white'}));
    const {entries,cursor}=store.getHistory();
    return entries[cursor-1].id;
  });
  await activate(space.locator('#space-dirty-discard'));
  assert.match(await space.locator('#space-dirty-error').innerText(),/草稿仍保留/);
  await activate(space.locator('#space-dirty-stay'));
  assert.equal(await form.locator('#space-opening-name').inputValue(),'驗收側門');
  await page.evaluate(id=>LightingProjectHost.undo(id),externalId);
  await activate(space.locator('#space-undo'));
  assert.equal(await space.locator('#space-dirty-save').textContent(),'只套用變更');
  await activate(space.locator('#space-dirty-save'));
  const saved=await history();
  assert.equal(saved.cursor,step.cursor+1);
  assert.equal(saved.entries[saved.cursor-1].view,'space');
  const spaceReceipt=space.locator('[data-history-notice]');
  await spaceReceipt.locator('[data-history-action="undo"]').waitFor();
  assert.match(await spaceReceipt.innerText(),/驗收側門/);
  assert.equal(await space.locator('#space-toast.visible').count(),0,'套用門窗只顯示一張操作提示');
  assert.ok(await page.evaluate(()=>LightingProjectHost.get().roomModel.openings.some(o=>o.name==='驗收側門')));
  await page.reload();
  await page.waitForFunction(()=>Boolean(window.LightingProjectHost?.getHistory));
  assert.equal((await history()).cursor,saved.cursor);
  const guard=await navigate(page,'space',activate);
  await activate(guard.locator('#space-undo'));
  await page.waitForFunction(()=>!LightingProjectHost.get().roomModel.openings.some(o=>o.name==='驗收側門'));
  await activate(guard.locator('#space-undo'));
  await page.waitForFunction(w=>LightingProjectHost.get().layout.room.width===w,original);
  assert.equal((await history()).cursor,before.cursor);
}
async function run(file){
  const results=[];
  try{draftControls(file);results.push(true);console.log('PASS 8.9l 排燈只有專案復原，草稿仍能放棄');}
  catch(error){results.push(false);console.error('FAIL 8.9l 排燈草稿控制',error.message);}
  if(process.argv[3]==='--controls')return reportChecks(results);
  const browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try {
        const page=await ctx.newPage();page.setDefaultTimeout(5000);
        await exercise(page,file,mobile);
        results.push(true);console.log('PASS 8.9l',mobile?'手機':'桌面','草稿放棄、幾何套用、門窗與重開跨頁復原');
      }catch(error){results.push(false);console.error('FAIL 8.9l',mobile?'手機':'桌面',error.message);}
      finally{await ctx.close();}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
