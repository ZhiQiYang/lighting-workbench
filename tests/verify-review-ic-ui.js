// Exercise both user entry points with the same genuine split-assignment v6 project.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {manager} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const oldStorageKey='ws5003-lighting-project-v6';
const roomNames=['客廳','書房'];
const branchNames={d2:'客廳照明', d3:'房間照明'};
function legacyProject() {
  const {LightingProject:P,LayoutModel:L,PanelModel:Panel} = loadProjectModels(resolve(__dirname,'../app/lighting-layout-v4.29-construction.html'));
  const layout=L.setLampCount(L.demoState(),3);
  layout.lamps.forEach((lamp,i)=>{lamp.quantity=i+1;});
  let project=P.fromLayout(layout);
  project.panel=Panel.createDefault([]);
  project=P.renameRoom(project,project.activeRoomId,roomNames[0]);
  project=P.addRoom(project,roomNames[1]);
  project=P.replaceLayout(project,layout);
  project.panel.assignments={g1:'d3',g2:'d2',g3:'d3'};
  project.rooms[0].saved.assignments={g1:'d2',g2:'d2',g3:'d3'};
  // Fixed IDs keep old/new screenshot comparisons and reload assertions reproducible.
  project.id='v6SplitBranchFixture';
  project.activeRoomId=project.rooms[1].id='r2';
  return structuredClone(P.sanitize(project));
}

async function seedStored(context,raw) {
  await context.addInitScript(({key,raw})=>{
    if(window===parent && location.protocol==='file:' && !sessionStorage.getItem('old-branch-loaded')) {
      localStorage.setItem(key,JSON.stringify(raw));
      sessionStorage.setItem('old-branch-loaded','1');
    }
  },{key:oldStorageKey,raw});
}
async function enterFile(page,raw,activate) {
  const layout=page.frameLocator('#layout-frame');
  await activate(layout.locator('#file-menu > summary'));
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),activate(layout.locator('#import-json'))]);
  await picker.setFiles({name:'舊版兩房.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
  const preview=layout.locator('dialog[open] [data-import-action=confirm]');
  await preview.waitFor();
  assert.notEqual(await page.evaluate(()=>LightingProjectHost.get().id),raw.id,'匯入預覽不可先替換專案');
  await activate(preview);
}
async function openExisting(page,file) {
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
  await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
}
async function roomsState(page) {
  return page.evaluate(()=>{
    const project=LightingProjectHost.get();
    return project.rooms.map(room=>{
      const saved=LightingProject.roomSnapshot(project,room.id);
      const assignments=saved.layout.lamps.map(lamp=>saved.assignments[lamp.id]??null);
      return {id:room.id,branch:room.branchId??null,old:room.branchMigration?.assignments??null,assignments};
    });
  });
}
const migration=page=>page.locator('dialog[data-branch-migration][open]');
async function checkReadable(dialog) {
  const blocked=await dialog.evaluate(node=>{
    const list=node.querySelector('[data-migration-list]');
    const scrollTop=list.scrollTop, problems=[];
    for(const item of list.querySelectorAll('h3,li,select,button')){
      item.scrollIntoView({block:'center',behavior:'instant'});
      const isText=item.matches('h3,li');
      const range=document.createRange();
      range.selectNodeContents(item);
      const rects=isText?Array.from(range.getClientRects()):[item.getBoundingClientRect()];
      for(const rect of rects){
        if(!rect.width || !rect.height) continue;
        const samples=isText?[.08,.5,.92]:[.5];
        for(const x of samples){
          const hit=document.elementFromPoint(rect.left+rect.width*x,rect.top+rect.height/2);
          if(!item.contains(hit)) problems.push(item.textContent.trim()+' 被 '+(hit?.tagName||'畫面邊界')+' 擋住');
        }
      }
    }
    list.scrollTop=scrollTop;
    return problems;
  });
  assert.deepEqual(blocked,[],'房名、每條舊分路的文字或按鈕被遮擋');
}
async function readConflict(page,raw,ids,fresh=true) {
  const dialog=migration(page);
  assert.ok(await dialog.count(),'舊檔載入後未顯示分路衝突對話框');
  assert.equal(await dialog.getAttribute('aria-labelledby'),'migration-title');
  assert.equal(await dialog.locator('[data-migration-room]').count(),ids.length);
  for (const id of ids) {
    const room=raw.rooms.find(room=>room.id===id);
    const row=dialog.locator('[data-migration-room="'+id+'"]');
    assert.ok((await row.innerText()).includes(room.name),'缺少房名 '+room.name);
    const history=await row.locator('[data-migration-previous]').innerText();
    const layout=room.saved?.layout??raw.layout;
    const assignments=room.saved?.assignments??raw.panel.assignments;
    for(const [branchId,branchName] of Object.entries(branchNames)) {
      const lamps=layout.lamps.filter(lamp=>assignments[lamp.id]===branchId);
      const total=lamps.reduce((n,lamp)=>n+lamp.quantity,0);
      assert.match(history,new RegExp(branchName+'[^\\n]*?'+total+'\\s*盞'),'舊分路實際盞數：'+history);
      for(const lamp of lamps) assert.ok(history.includes(lamp.name),'缺少原燈名 '+lamp.name);
    }
    if(fresh) {
      assert.equal(await row.locator('[data-migration-choice]').inputValue(),'');
      assert.ok(await row.locator('[data-migration-apply]').isDisabled());
    }
  }
  const layout=await dialog.evaluate(node=>({
    width:document.documentElement.clientWidth, right:node.getBoundingClientRect().right,
    left:node.getBoundingClientRect().left, overflow:node.scrollWidth>node.clientWidth+1,
    targets:[...node.querySelectorAll('select,button')].filter(el=>el.getClientRects().length)
      .map(el=>({name:el.textContent.trim(),width:el.offsetWidth,height:el.offsetHeight}))
  }));
  assert.ok(layout.left>=0 && layout.right<=layout.width+1 && !layout.overflow,'對話框不可橫向溢出');
  if(layout.width===390) for(const target of layout.targets){
    assert.ok(target.width>=44 && target.height>=44,'手機控制項小於 44px：'+target.name);
  }
}
async function runFlow(page,raw,mobile,record=async()=>{},pass=()=>{}) {
  const activate=locator=>mobile?locator.tap():locator.click();
  const roomIds=raw.rooms.map(room=>room.id);
  const dialog=migration(page);
  await readConflict(page,raw,roomIds);
  await checkReadable(dialog);
  const start=await roomsState(page);
  assert.deepEqual(start.map(x=>x.old),[raw.rooms[0].saved.assignments,raw.panel.assignments]);
  for (const state of start) assert.deepEqual(state.assignments,[null,null,null]);
  await record('initial');
  pass('舊分路、各房實際盞數及燈名可讀，待處理的 IC 無供電');
  const row=id=>dialog.locator('[data-migration-room="'+id+'"]');
  const first=row(roomIds[0]);
  const firstChoice=first.locator('[data-migration-choice]');
  await firstChoice.selectOption('d3');
  assert.deepEqual(await roomsState(page),start,'只選分路就寫入了專案');
  await activate(dialog.locator('[data-migration-later]'));
  const roomPanel=await manager(page,activate);
  await record('manager-pending');
  await activate(roomPanel.locator('[data-migration-reopen]'));
  await readConflict(page,raw,roomIds,false);
  assert.deepEqual(await roomsState(page),start);
  pass('稍後處理保留兩房紀錄，房間管理可再開，先前未確認的選擇未套用');
  await firstChoice.selectOption('d3');
  const apply=first.locator('[data-migration-apply]');
  if (mobile) await activate(apply);
  else {
    await firstChoice.focus();await page.keyboard.press('Tab');
    assert.equal(await apply.evaluate(n=>n===document.activeElement),true,'Tab 應由目前房的選單到確認鍵');
    await page.keyboard.press('Enter');
  }
  await readConflict(page,raw,[roomIds[1]]);
  const half=await roomsState(page);
  assert.equal(half[0].branch,'d3');assert.deepEqual(half[0].assignments,['d3','d3','d3']);
  assert.equal(half[0].old,null);assert.deepEqual(half[1],start[1]);
  pass('明確確認只改第一房，第二房的舊分路原樣保留');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
  await readConflict(page,raw,[roomIds[1]]);
  assert.deepEqual(await roomsState(page),half);
  pass('重新開啟只提示剩下的房間，已完成的整房指派仍在');
  const second=row(roomIds[1]);
  await second.locator('[data-migration-choice]').selectOption('__unassigned__');
  assert.deepEqual(await roomsState(page),half,'明確選未指派仍須按確認');
  await activate(second.locator('[data-migration-apply]'));
  await dialog.waitFor({state:'hidden'});
  const final=await roomsState(page);
  assert.deepEqual(final.map(s=>s.old),[null,null]);
  assert.deepEqual(final[1].assignments,[null,null,null]);
  assert.deepEqual(final[0],half[0]);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
  assert.equal(await dialog.count(),0);
  assert.deepEqual(await roomsState(page),final);
  const closed=await manager(page,activate);
  assert.equal(await closed.locator('[data-migration-reopen]:visible').count(),0);
  pass('確認第二房未指派後，原分路衝突全部清除，重開不再提示');
  await closed.locator('#room-choice').selectOption(roomIds[0]);
  assert.equal(await closed.locator('#room-branch').inputValue(),'d3');
  await closed.locator('#room-branch').selectOption('d2');
  // A room change reloads its srcdoc editor while the host dialog stays open.
  // Deliver a real iframe load before Apply so this race is reproducible even on a fast device.
  await page.locator('#layout-frame').evaluate(frame=>new Promise(done=>{
    frame.addEventListener('load',()=>done(true),{once:true});
    frame.srcdoc=frame.srcdoc;
  }));
  assert.equal(await closed.locator('#room-branch').inputValue(),'d2','編輯頁載入時清掉了選好的分路');
  await activate(closed.locator('#room-assign'));
  const reassigned=await roomsState(page);
  assert.deepEqual(reassigned[0].assignments,['d2','d2','d2']);
  assert.equal(reassigned[0].branch,'d2');
  assert.deepEqual(reassigned[1],final[1]);
  await record('manager-resolved');
  pass('房間管理再換分路時整顆 IC 同路，另一房的同號燈維持未指派');
}
async function run(file){
  const browser=await chromium.launch(), results=[], raw=legacyProject();
  try{
    for(const mobile of [false,true]) for(const entry of ['儲存','匯入']){
      const prefix='8.4u '+(mobile?'手機':'桌面')+' '+entry;
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      const mark=title=>{results.push(true);console.log('PASS',prefix,title);};
      try {
        if(entry==='儲存') await seedStored(ctx,raw);
        const page=await ctx.newPage();
        page.setDefaultTimeout(6000);
        const errors=[];page.on('pageerror',err=>errors.push(err.message));
        await openExisting(page,file);
        if(entry==='匯入') await enterFile(page,raw,n=>mobile?n.tap():n.click());
        assert.equal(await page.evaluate(()=>LightingProjectHost.get().id),raw.id);
        mark('工作台已從指定入口載入 v6 兩房專案');
        await runFlow(page,raw,mobile,undefined,mark);
        if(entry==='儲存'){
          assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),oldStorageKey),raw);
          mark('舊版 v6 儲存原封保留');
        }
        assert.deepEqual(errors,[]);
      }catch(e){results.push(false);console.error('FAIL',prefix,e.message.replace(/\s+/g,' ').slice(0,480));}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={legacyProject,openExisting,seedStored,runFlow,migration,roomsState};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
