// Required startup choices have different Escape semantics from ordinary drawers.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const {contextOptions}=require('./verify-header');
const {createSite,openFork}=require('./verify-review-save-fork-ui');
const {legacyProject,seedStored,openExisting,migration,roomsState}=require('./verify-review-ic-ui');
const {reportChecks}=require('./suite-result');

async function reach(page,control,back=false) {
  await control.waitFor();
  const selected=()=>control.evaluate(el=>el.ownerDocument.hasFocus() && el.ownerDocument.activeElement===el);
  for(let i=0;i<12;i++) {
    if(await selected())return;
    await page.keyboard.press(back?'Shift+Tab':'Tab');
  }
  assert.fail('鍵盤無法到達 '+await control.evaluate(el=>el.outerHTML.slice(0,150)));
}

async function firstChoice({page,file,shot}) {
  await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
  const dialog=page.locator('dialog[data-workbench-welcome-dialog][open]');
  const blank=dialog.locator('[data-start-project="blank"]'), demo=dialog.locator('[data-start-project="demo"]');
  const importFile=dialog.locator('[data-welcome-import]');
  await reach(page,blank);await reach(page,demo);await reach(page,importFile);
  await reach(page,demo,true);
  const before=await page.evaluate(()=>JSON.stringify(LightingProjectHost.get()));
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible(),'首次歡迎不能被 Esc 略過');
  assert.equal(await page.evaluate(()=>JSON.stringify(LightingProjectHost.get())),before);
  await shot(page,'welcome');
  await reach(page,demo);await page.keyboard.press('Space');await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().rooms.map(r=>r.name)),['房間 1','臥室']);
}

async function branchChoice({page,file,shot}) {
  const raw=legacyProject();
  await seedStored(page.context(),raw);
  await openExisting(page,file);
  const dialog=migration(page), rows=dialog.locator('[data-migration-room]');
  const stateBefore=await roomsState(page);
  assert.equal(stateBefore.length,2);assert.ok(stateBefore.every(r=>r.old && !r.branch));
  const choice=i=>rows.nth(i).locator('[data-migration-choice]');
  const apply=i=>rows.nth(i).locator('[data-migration-apply]');
  const later=dialog.locator('[data-migration-later]');
  for(const i of [0,1]){
    assert.ok(await apply(i).isDisabled());
    await reach(page,choice(i));await page.keyboard.press('ArrowDown');
    assert.equal(await choice(i).inputValue(),'d2');
    await reach(page,apply(i));
    await reach(page,choice(i),true);await reach(page,apply(i));
  }
  await reach(page,later);await reach(page,apply(1),true);
  await shot(page,'migration');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await roomsState(page),stateBefore,'Esc 稍後處理，不能套用任一房暫選值');
  await page.reload({waitUntil:'domcontentloaded'});await dialog.waitFor();
  assert.equal(await choice(0).inputValue(),'');
  const id=await rows.first().getAttribute('data-migration-room');
  await reach(page,choice(0));await page.keyboard.press('ArrowDown');
  await reach(page,apply(0));await page.keyboard.press('Enter');
  await page.waitForFunction(id=>LightingProjectHost.get().rooms.find(r=>r.id===id)?.branchId==='d2',id);
  const after=await roomsState(page);
  assert.ok(!after.find(r=>r.id===id).old);
  assert.deepEqual(after.find(r=>r.id!==id),stateBefore.find(r=>r.id!==id),'只確認一房，另一房必須繼續待選');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('ws5003-lighting-project-v6'))),raw);
}

async function saveChoice({browser,site,mobile,shot}) {
  // Let the actual v4.29 editor and the current editor each rename and save
  // the same project. The original fork suite handles the quota rescue path.
  const f=await openFork({browser,site,mobile});
  try {
    const {page}=f,dialog=page.locator('dialog[data-save-conflict][open]');
    const legacy=dialog.locator('[data-conflict-choice="legacy"]'),current=dialog.locator('[data-conflict-choice="current"]');
    await reach(page,legacy);await reach(page,current);await reach(page,legacy,true);
    await page.keyboard.press('Escape');
    assert.ok(await dialog.isVisible(),'分岔存檔必須明確選一份');
    const saved=()=>page.evaluate(()=>[6,7].map(v=>localStorage.getItem('ws5003-lighting-project-v'+v)));
    assert.deepEqual(await saved(),[f.legacy,f.current],'Tab 與 Esc 不得裁決或改寫任一份存檔');
    await shot(page,'save-conflict');
    await reach(page,current);await page.keyboard.press('Enter');await dialog.waitFor({state:'hidden'});
    assert.equal((await saved())[0],f.legacy,'繼續新版仍保留舊版原件');
    const actual=await page.evaluate(()=>LightingProjectHost.get());
    assert.deepEqual(actual.rooms.map(r=>r.name),JSON.parse(f.current).rooms.map(r=>r.name));
  }finally{await f.ctx.close();}
}

async function run(filename,out) {
  const file=path.resolve(filename),browser=await chromium.launch(),site=await createSite(file),results=[];
  const records=[];
  if(out)fs.mkdirSync(out,{recursive:true});
  try{
    for(const mobile of [true,false])for(const [name,test] of [['首次歡迎',firstChoice],['舊案分路',branchChoice],['存檔衝突',saveChoice]]){
      const device=mobile?'mobile':'desktop';
      const record={device,name};
      records.push(record);
      const shot=async(page,key)=>{
        if(!out)return;
        const modal=page.locator('dialog[open]').last();
        record.controls=await modal.locator('button:visible,select:visible,a[href]:visible').evaluateAll(nodes=>
          nodes.map(el=>({tag:el.tagName,name:el.getAttribute('aria-label') || el.textContent.trim().replace(/\s+/g,' '),
            disabled:el.matches(':disabled'),focused:el===el.ownerDocument.activeElement})));
        record.image=device+'-'+key+'.png';
        await page.screenshot({path:path.join(out,record.image),animations:'disabled'});
      };
      let context;
      try{
        if(test===saveChoice)await test({browser,site,mobile,shot});
        else{
          context=await browser.newContext(contextOptions(mobile));
          const page=await context.newPage();page.setDefaultTimeout(6000);
          await test({page,file,shot});
        }
        record.passed=true;console.log('PASS D4',device,name,'Tab、Esc、明確選擇與保存結果');results.push(true);
      }catch(e){record.passed=false;console.error('FAIL D4',device,name,e.stack);results.push(false);}
      finally{if(context)await context.close();}
    }
  }finally{await browser.close();await site.close();}
  if(out)fs.writeFileSync(path.join(out,'recovery.json'),JSON.stringify({
    sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),states:records
  },null,2));
  return reportChecks(results);
}
if(require.main===module)run(...process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
