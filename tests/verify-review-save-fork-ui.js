// Open real releases on one origin so the older workbench, not the test, writes its save.
const {currentRow, editRoomName} = require('./existing-workbench');
const assert=require('node:assert/strict');
const http=require('node:http');
const {readFile,writeFile,mkdtemp,unlink,rmdir}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {manager}=require('./verify-review-unassigned');
const {reportChecks}=require('./suite-result');
const {verifySaveChoiceRecovery}=require('./save-choice-recovery');

const names={base:'客廳・原始配置',current:'客廳・新版配置',legacy:'客廳・舊版修改',again:'客廳・再改一次',other:'另一案・書房'};
const key=version=>'ws5003-lighting-project-v'+version;
const dialog=page=>page.locator('dialog[data-save-conflict][open]');
const options=mobile=>({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,timezoneId:'Asia/Taipei',acceptDownloads:true});
async function createSite(file){
  const files=new Map();
  for(const [route,path] of [['/old.html','app/lighting-layout-v4.29-construction.html'],['/v5.html','app/lighting-layout-v4.27-rcd.html'],['/new.html',file]]){
    files.set(route,await readFile(resolve(__dirname,'..',path)));
  }
  const server=http.createServer((request,response)=>{
    const content=files.get(request.url);
    if(!content){response.writeHead(404);response.end();return;}
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});response.end(content);
  });
  await new Promise((ready,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',ready);});
  const origin='http://127.0.0.1:'+server.address().port;
  return {url:route=>origin+route,add:(route,bytes)=>files.set(route,bytes),close:()=>new Promise((done,reject)=>server.close(e=>e?reject(e):done()))};
}
async function go(f,route,hour){
  // The two real editors receive distinguishable wall times even on a fast workstation.
  await f.page.clock.setFixedTime(new Date('2026-11-25T'+hour+':00+08:00'));
  await f.page.goto(f.site.url(route),{waitUntil:'domcontentloaded'});
  await f.page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await f.page.waitForFunction(()=>!!window.LightingProjectHost?.get());
}
const saved=(page,k)=>page.evaluate(k=>localStorage.getItem(k),k);
const state=page=>page.evaluate(()=>{
  const p=LightingProjectHost.get();
  return {id:p.id,name:p.rooms?.find(r=>p.activeRoomId===r.id)?.name,count:p.layout.lamps.length};
});
async function rename(f,name){
  const {page,activate}=f;
  const rooms=await manager(page,activate);
  // The historical v4.29 release has a permanent name field. The current release edits a row.
  const input = await rooms.locator('#room-choice').count() ? rooms.locator('#room-name') : await editRoomName(rooms,activate);
  await input.fill(name);
  await activate(rooms.locator('#room-rename'));
  await page.waitForFunction(name=>{const p=LightingProjectHost.get();return p.rooms.find(r=>r.id===p.activeRoomId)?.name===name;},name);
  await activate(rooms.getByRole('button',{name:'關閉',exact:true}));
}
async function download(f,selector){
  const frame=f.page.frameLocator('#layout-frame'),button=frame.locator(selector);
  if(!await button.isVisible()) await f.activate(frame.locator('#file-menu > summary'));
  const [file]=await Promise.all([f.page.waitForEvent('download'),f.activate(button)]);
  return readFile(await file.path());
}
async function importProject(f,bytes,preview=async()=>{}){
  const welcome = f.page.locator('dialog[data-workbench-welcome-dialog][open]');
  const firstRun = await welcome.isVisible();
  const frame = firstRun ? f.page : f.page.frameLocator('#layout-frame');
  const button = firstRun ? welcome.locator('[data-welcome-import]') : frame.locator('#import-json');
  if(!firstRun && !await button.isVisible()) await f.activate(frame.locator('#file-menu > summary'));
  const [picker]=await Promise.all([f.page.waitForEvent('filechooser'),f.activate(button)]);
  await picker.setFiles({name:'另一案.json',mimeType:'application/json',buffer:bytes});
  const prompt=frame.locator('dialog[open]:has([data-import-target])');
  await prompt.waitFor();await preview(prompt);
  await f.activate(prompt.locator('[data-import-action="confirm"]'));
}
async function newSession(browser,site,mobile){
  const ctx=await browser.newContext(options(mobile)),page=await ctx.newPage();
  page.setDefaultTimeout(5000);
  return {browser,ctx,page,site,mobile,activate:node=>mobile?node.tap():node.click()};
}
async function openFork({browser,site,mobile}){
  const f=await newSession(browser,site,mobile);
  try{
    await go(f,'/old.html','08:05');await rename(f,names.base);
    f.id=(await state(f.page)).id;
    await go(f,'/new.html','09:10');
    assert.deepEqual(await state(f.page).then(s=>[s.id,s.name]),[f.id,names.base]);
    await rename(f,names.current);
    f.current=await saved(f.page,key(7));
    await go(f,'/old.html','10:35');await rename(f,names.legacy);
    f.legacy=await saved(f.page,key(6));
    assert.ok(JSON.parse(f.legacy).updatedAt>JSON.parse(f.current).updatedAt);
    await go(f,'/new.html','10:50');
    return f;
  }catch(error){await f.ctx.close();throw error;}
}
async function inspect(f){
  const box=dialog(f.page);
  assert.ok(await box.isVisible(),'舊版確實已寫入較新同案房名，新版卻沒有開啟選擇視窗');
  for(const choice of ['current','legacy']){
    const card=box.locator('[data-conflict-version="'+choice+'"]');
    const copy=await card.innerText();
    assert.ok(copy.includes(names[choice]),'缺少真實房名 '+names[choice]);
    assert.equal(await card.locator('time').getAttribute('datetime'),new Date(JSON.parse(f[choice]).updatedAt).toISOString());
    assert.match(copy,choice==='current'?/09:10|上午\s*9:10/:/10:35/);
    assert.ok(await box.locator('[data-conflict-choice="'+choice+'"]').isVisible());
  }
  await f.page.keyboard.press('Escape');
  if(f.mobile) await f.page.touchscreen.tap(3,3);else await f.page.mouse.click(3,3);
  assert.ok(await box.isVisible(),'Esc 或點遮罩意外裁決');
  assert.equal(await saved(f.page,key(7)),f.current);
  assert.equal(await saved(f.page,key(6)),f.legacy);
}
async function decide(f,choice){
  const box=dialog(f.page);
  assert.ok(await box.isVisible(),'缺少衝突提示');
  const button=box.locator('[data-conflict-choice="'+choice+'"]');
  if(f.mobile) await button.tap();
  else{
    // Follow the actual dialog tab order instead of focusing a detached or hidden button.
    for(let i=0;i<8&&!await button.evaluate(el=>el===document.activeElement);i++) await f.page.keyboard.press('Tab');
    assert.ok(await button.evaluate(el=>el===document.activeElement),'鍵盤無法到達選擇');
    await f.page.keyboard.press('Enter');
  }
  await box.waitFor({state:'hidden'});
}
async function visibleSavedRoom(f,expected){
  assert.equal((await state(f.page)).name,expected);
  const rooms=await manager(f.page,f.activate);
  assert.ok((await currentRow(rooms).innerText()).includes(expected));
  await f.activate(rooms.getByRole('button',{name:'關閉',exact:true}));
}
async function offlineCopy(f){
  const bytes=await download(f,'#save-html');
  const dir=await mkdtemp(join(tmpdir(),'lighting-fork-'));
  const file=join(dir,'已選版.html');
  const ctx=await f.browser.newContext({...options(f.mobile),offline:true});
  try{
    await writeFile(file,bytes);
    const page=await ctx.newPage();
    await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
    await page.frameLocator('#layout-frame').locator('#plan').waitFor();
    assert.equal((await state(page)).id,f.id);
    assert.equal((await state(page)).name,names.again);
    assert.equal(await dialog(page).count(),0);
  }finally{await ctx.close();await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
  return bytes;
}
async function isolate(f,bytes){
  const other=await newSession(f.browser,f.site,f.mobile);
  let otherJson,otherId;
  try{
    await go(other,'/old.html','11:40');await rename(other,names.other);
    otherJson=await download(other,'#export-json');otherId=(await state(other.page)).id;
  }finally{await other.ctx.close();}
  assert.notEqual(otherId,f.id);
  const archiveName='客廳・原案封存修改';
  await go(f,'/old.html','11:55');await rename(f,archiveName);
  await go(f,'/old.html','12:00');await importProject(f,otherJson);
  await rename(f,'另一案・最後修改');
  assert.equal((await state(f.page)).id,otherId);
  const otherSave=await saved(f.page,key(6));
  // An embedded workbench shares origin but only owns its own per-project archive.
  f.site.add('/portable.html',bytes);
  await go(f,'/portable.html','12:20');
  const box=dialog(f.page);
  assert.ok(await box.isVisible(),'其他專案成為作用中存檔後，同案舊修改仍應可由個別封存找到');
  assert.ok((await box.locator('[data-conflict-version="legacy"]').innerText()).includes(archiveName));
  assert.ok(!(await box.innerText()).includes('另一案'));
  await decide(f,'current');
  await go(f,'/portable.html','12:25');
  assert.equal((await state(f.page)).id,f.id);
  assert.equal((await state(f.page)).name,names.again);
  assert.equal(await dialog(f.page).count(),0);
  assert.equal(JSON.parse(otherSave).id,otherId);
  assert.equal(await saved(f.page,key(6)),otherSave);
}
async function importBackup(f,prior){
  const bytes=await download(f,'#download-storage-recovery');
  assert.equal(bytes.toString('utf8'),prior,'下載的復原檔應完整保留裁決前新版原文');
  const data=JSON.parse(bytes);
  assert.equal(data.rooms.find(r=>r.id===data.activeRoomId).name,names.current);
  const another=await newSession(f.browser,f.site,f.mobile);
  try{
    await go(another,'/new.html','12:35');
    await importProject(another,bytes,async()=>assert.notEqual((await state(another.page)).id,f.id));
    assert.equal((await state(another.page)).id,f.id);
    await visibleSavedRoom(another,names.current);
  }finally{await another.ctx.close();}
}
async function separateOrigins(browser,site,mobile){
  const f=await newSession(browser,site,mobile);
  try{
    const old=resolve(__dirname,'../app/lighting-layout-v4.29-construction.html');
    await f.page.goto(pathToFileURL(old).href,{waitUntil:'domcontentloaded'});
    await f.page.frameLocator('#layout-frame').locator('#plan').waitFor();
    await rename(f,'舊檔・跨來源');
    const exported=await download(f,'#export-json'),source=JSON.parse(exported);
    assert.equal(source.schemaVersion,6);
    await go(f,'/new.html','14:10');
    const fresh=await state(f.page);
    assert.notEqual(fresh.id,source.id);assert.equal(await dialog(f.page).count(),0);
    assert.equal(await saved(f.page,key(6)),null);
    await importProject(f,exported,async preview=>{
      assert.match(await preview.locator('[data-import-target]').innerText(),/燈具/);
      assert.equal((await state(f.page)).id,fresh.id);
    });
    assert.equal((await state(f.page)).id,source.id);
    await visibleSavedRoom(f,'舊檔・跨來源');
  }finally{await f.ctx.close();}
}
async function changeCount(f,n){
  const frame=f.page.frameLocator('#layout-frame'),input=frame.locator('#lamp-count');
  if(!await input.isVisible()) await f.activate(frame.locator('#configuration > summary'));
  await input.fill(String(n));await input.press('Enter');
  await f.page.waitForFunction(n=>LightingProjectHost.get().layout.lamps.length===n,n);
}
async function v5Fork(browser,site,mobile,beforeDecision){
  const f=await newSession(browser,site,mobile);
  try{
    await go(f,'/v5.html','08:00');await changeCount(f,9);
    const id=(await state(f.page)).id;
    await go(f,'/old.html','08:30');assert.equal((await state(f.page)).id,id);
    await go(f,'/new.html','09:00');await changeCount(f,10);
    await go(f,'/v5.html','10:30');await changeCount(f,11);
    const old=await saved(f.page,key(5));
    await go(f,'/new.html','11:00');
    const card=dialog(f.page).locator('[data-conflict-version="legacy"]');
    // Visual comparison can also capture what the previous release actually showed.
    if(beforeDecision) await beforeDecision(f);
    assert.ok(await card.isVisible(),'v4.27 寫 v5 後被較早的 v6 或 v7 蓋過');
    assert.match(await card.innerText(),/v5/);
    assert.match(await card.innerText(),/11\s*盞燈/);
    assert.match(await dialog(f.page).locator('[data-conflict-version="current"]').innerText(),/10\s*盞燈/);
    await decide(f,'legacy');
    assert.deepEqual(await state(f.page).then(s=>[s.id,s.count]),[id,11]);
    assert.equal(await saved(f.page,key(5)),old);
  }finally{await f.ctx.close();}
}
async function run(file){
  const site=await createSite(file),browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false]){
      const device=mobile?'手機':'桌面';
      const check=async(title,fn)=>{
        try{await fn();checks.push(true);console.log('PASS 8.7u',device,title);return true;}
        catch(error){checks.push(false);console.error('FAIL 8.7u',device,title,'→',error.message.replace(/\s+/g,' ').slice(0,320));return false;}
      };
      let f;
      try{
        f=await openFork({browser,site,mobile});
        if(await check('讀到 v4.29 真實新修改，同案雙稿列出各自房名與時間，兩份原稿未被覆寫',()=>inspect(f))){
          await check('寫入失敗仍可下載新版或暫時打開，重開可重試同一份舊檔',()=>verifySaveChoiceRecovery(f));
          await check('按鍵或觸控保留新版，真正房間顯示新版名稱，重新打開不會再問',async()=>{
            await decide(f,'current');await visibleSavedRoom(f,names.current);
            await go(f,'/new.html','11:05');assert.equal(await dialog(f.page).count(),0);
            await visibleSavedRoom(f,names.current);assert.equal(await saved(f.page,key(6)),f.legacy);
          });
          await check('同一專案在舊版又修改後重新提示，載入舊修改，兩份房名可核對',async()=>{
            await go(f,'/old.html','11:15');await rename(f,names.again);
            f.legacy=await saved(f.page,key(6));await go(f,'/new.html','11:25');
            const box=dialog(f.page);assert.ok(await box.isVisible());
            assert.ok((await box.locator('[data-conflict-version="current"]').innerText()).includes(names.current));
            assert.ok((await box.locator('[data-conflict-version="legacy"]').innerText()).includes(names.again));
            f.preChoiceRaw=await saved(f.page,key(7));
            await decide(f,'legacy');await visibleSavedRoom(f,names.again);
            await go(f,'/new.html','11:30');assert.equal(await box.count(),0);
            await visibleSavedRoom(f,names.again);assert.equal(await saved(f.page,key(6)),f.legacy);
          });
          await check('下載復原資料是採用前新版的完整專案原文，真實選檔匯入可找回房名',()=>importBackup(f,f.preChoiceRaw));
          let exported;
          if(await check('下載完整 HTML 到獨立離線環境，再開啟時保留已選版本',async()=>{exported=await offlineCopy(f);}))
            await check('同源內嵌工作台只比對同案舊封存，其他專案雖較晚存檔仍能獨立保留',()=>isolate(f,exported));
        }
      }catch(error){await check('建立跨版本真實開檔與修改流程',()=>{throw error;});}
      finally{if(f) await f.ctx.close();}
      await check('v4.27 真實 v5 修改晚於 v4.29/v6 和 v7，選舊版可還原實際燈數',()=>v5Fork(browser,site,mobile));
      await check('另一來源的舊檔可從原檔匯出 JSON，在新版預覽後確認匯入',()=>separateOrigins(browser,site,mobile));
    }
  }finally{await browser.close();await site.close();}
  return reportChecks(checks);
}
module.exports={createSite,openFork,decide,names,visibleSavedRoom,v5Fork};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
