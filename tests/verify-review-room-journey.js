// Phase 8.10. Start at the actual first-run chooser, or reopen a project already on disk.
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {loadProjectModels}=require('./review-model');
const {contextOptions}=require('./verify-header');
const {reportChecks}=require('./suite-result');

const welcome='dialog[data-workbench-welcome-dialog][open]';
const manager='dialog[data-room-manager][open]';
const active=page=>page.locator('iframe:visible').first().contentFrame();
const state=page=>page.evaluate(()=>LightingProjectHost.get());
const roomNames=p=>p.rooms.map(r=>r.name);
const allRows=dialog=>dialog.locator('[data-room-row]');
const rows=async dialog=>(await allRows(dialog).locator('[data-list-room-name]').allInnerTexts()).map(t=>t.trim());
const header=page=>active(page).locator('[data-workbench-header]');

function savedThree(filename){
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(resolve(filename));
  let layout=L.demoState();
  for(const id of ['g6','g4','g2'])layout=L.removeLamp(layout,id);
  let p=P.assignRoomBranch(P.fromLayout(layout),'r1','d2');
  p=P.addRoom(p,'臥室');p=P.replaceLayout(p,L.setLampCount(L.defaultState(),4));
  p=P.assignRoomBranch(p,p.activeRoomId,'d2');p=P.switchRoom(p,'r1');
  return structuredClone(P.toStoredProject(p));
}
async function seedExisting(context,project){
  await context.addInitScript(raw=>{
    if(window===parent&&location.protocol==='file:'&&!localStorage.getItem('ws5003-lighting-project-v7'))
      localStorage.setItem('ws5003-lighting-project-v7',JSON.stringify(raw));
  },project);
}
async function ready(page){
  await page.waitForFunction(()=>!!window.LightingProjectHost?.get());
  await header(page).waitFor({state:'attached'});
}
async function go(f,view){
  const names={layout:'燈具布局',simulator:'接線圖',space:'房間建模',panel:'配電盤'};
  if(await f.page.locator('iframe:visible').first().getAttribute('id')!==view+'-frame'){
    await f.act(header(f.page).locator('.studio-nav a').filter({hasText:names[view]}).first());
  }
  const frame=f.page.frameLocator('#'+view+'-frame');
  await frame.locator('[data-workbench-header]').waitFor();return frame;
}
async function rooms(f){
  const dialog=f.page.locator(manager);
  if(!await dialog.isVisible())await f.act(header(f.page).locator('[data-open-rooms]'));
  await dialog.waitFor();return dialog;
}
async function closeRooms(f){
  const dialog=f.page.locator(manager);
  if(await dialog.isVisible())await f.page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
}
async function canonical(page){
  return page.evaluate(()=>{
    const project=LightingProject.toStoredProject(LightingProjectHost.get());
    const {updatedAt,revision,history,...content}=project;
    return JSON.parse(JSON.stringify(content));
  });
}
async function demo(f){
  const dialog=f.page.locator(welcome);await dialog.waitFor();
  await f.act(dialog.locator('[data-start-project="demo"]'));
  await dialog.waitFor({state:'hidden'});await ready(f.page);
}
async function verifyFreshStart(f){
  const loaded=await f.page.evaluate(async()=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const history=LightingProjectHost.getHistory();
    return {cursor:history.cursor,entries:history.entries.length,title:LightingSelection.snapshot().change?.title??null};
  });
  const notices=active(f.page).locator('[data-linked-notice]:visible');
  assert.deepEqual({loaded,cards:await notices.allInnerTexts()},
    {loaded:{cursor:0,entries:0,title:null},cards:[]},'第一次開啟後未編輯，不應記錄或顯示改路');
}
async function firstDemoBranch(f){
  await demo(f);await verifyFreshStart(f);
  await f.shot('demoReady');
  const before=await state(f.page),first=before.rooms[0],second=before.rooms[1];
  assert.deepEqual([first.branchId,second.branchId],['d2','d3']);
  const dialog=await rooms(f);await dialog.locator('#room-branch').selectOption('d3');
  await f.page.waitForFunction(()=>LightingProjectHost.get().rooms[0].branchId==='d3');
  await closeRooms(f);
  const note=active(f.page).locator('[data-history-notice][data-linked-notice]:visible');await note.waitFor();
  assert.equal(await note.locator('[data-history-source]').innerText(),'房間管理');
  assert.equal(await note.locator('strong').innerText(),'6 盞燈改到「房間照明」');
  assert.equal(await note.locator('small').innerText(),'燈具 1、2、3 等 6 盞（原本：客廳照明）');
  const saved=await f.page.evaluate(()=>{
    const history=LightingProjectHost.getHistory(),change=LightingSelection.snapshot().change;
    return {source:change.source,quantity:change.quantity,ids:change.rooms.map(r=>[r.roomId,r.lampIds]),
      cursor:history.cursor,view:history.entries[history.cursor-1].view};
  });
  assert.deepEqual(saved,{source:'rooms',quantity:6,ids:[[first.id,before.layout.lamps.map(l=>l.id)]],cursor:1,view:'rooms'});
}
async function inspectControls(panel,mobile){
  const size=await panel.boundingBox();assert.ok(size);
  assert.ok(size.x>=0&&size.y>=0&&size.x+size.width<=(mobile?391:1441)&&size.y+size.height<=(mobile?845:901));
  const bad=await panel.evaluate((root,phone)=>{
    if(!phone)return [];
    return [...root.querySelectorAll('button,select,input:not([type=file])')].filter(el=>{
      const b=el.getBoundingClientRect();return b.width&&b.height&&(b.width<43.8||b.height<43.8);
    }).map(el=>el.id||el.getAttribute('aria-label')||el.textContent.trim());
  },mobile);
  assert.deepEqual(bad,[],'手機面板觸控範圍不足');
}
async function blank(f){
  const dialog=f.page.locator(welcome);await dialog.waitFor();
  await f.page.keyboard.press('Escape');assert.ok(await dialog.isVisible());
  if(f.mobile)await f.page.touchscreen.tap(2,2);else await f.page.mouse.click(2,2);
  assert.ok(await dialog.isVisible());await inspectControls(dialog,f.mobile);
  const a=await dialog.locator('[data-start-project="blank"]').boundingBox(),b=await dialog.locator('[data-start-project="demo"]').boundingBox();
  assert.ok(f.mobile?b.y>=a.y+a.height-1:b.x>=a.x+a.width-1);
  assert.ok(await dialog.locator('[data-welcome-import]').isVisible());
  await f.shot('welcome');
  await f.act(dialog.locator('[data-start-project="blank"]'));await dialog.waitFor({state:'hidden'});await ready(f.page);
  await verifyFreshStart(f);
  await f.shot('blankReady');
  const p=await state(f.page);
  assert.deepEqual(roomNames(p),['房間 1']);assert.equal(p.layout.lamps.length,0);assert.equal(p.layout.wires.length,0);
  assert.deepEqual([p.layout.room.width,p.layout.room.depth],[6,4]);
  const rm=await rooms(f),del=rm.locator('[data-delete-room="'+p.activeRoomId+'"]');
  assert.ok(await del.isDisabled());assert.match(await del.getAttribute('title')||'',/至少.*一間房/);
  await f.page.reload({waitUntil:'domcontentloaded'});await ready(f.page);
  assert.ok(!await dialog.isVisible());assert.equal((await state(f.page)).layout.lamps.length,0);
  const layout=active(f.page);
  const guide=layout.locator('#plan [data-empty-room-guide]');
  await guide.waitFor();
  assert.deepEqual(await guide.locator('text').allTextContents(),['這間房還沒有燈','按「房間／排燈」開始']);
  assert.equal(await guide.evaluate(n=>getComputedStyle(n).pointerEvents),'none');
  await f.shot('empty');
  const start=layout.getByRole('button',{name:'房間／排燈',exact:true});
  await f.act(start);
  const editor=layout.locator('dialog[open]:has([data-ge-tab="layout"])');
  await f.act(editor.locator('[data-ge-tab="layout"]'));
  const columns=editor.locator('[data-ge-field="x.count"]');
  const rowCount=editor.locator('[data-ge-field="y.count"]');
  await columns.fill('3');
  await rowCount.fill('2');
  await rowCount.press('Tab');
  assert.match(await editor.locator('[data-ge-summary]').innerText(),/6\s*組可放置/,'空房應預覽兩排、每排三盞');
  assert.equal((await state(f.page)).layout.lamps.length,0,'預覽尚未寫入房間');
  await f.act(editor.locator('[data-ge-action="apply"]'));
  await editor.waitFor({state:'hidden'});await guide.waitFor({state:'hidden'});
  assert.equal((await state(f.page)).layout.lamps.length,6,'套用後房間應有六盞燈');
  await f.act(header(f.page).locator('[data-history-undo]'));
  await guide.waitFor();assert.equal((await state(f.page)).layout.lamps.length,0);
}
async function roomList(f){
  await demo(f);let p=await state(f.page);
  assert.deepEqual(roomNames(p),['房間 1','臥室']);
  const homes=await f.page.evaluate(()=>{
    const p=LightingProjectHost.get();return p.rooms.map(r=>{
      const room=LightingProject.roomSnapshot(p,r.id);
      return {name:r.name,branch:r.branchId,qty:room.layout.lamps.reduce((s,l)=>s+(l.quantity||1),0),
        assigned:[...new Set(Object.values(room.assignments))],wires:room.layout.wires.length,
        branchName:p.panel.devices.find(d=>d.id===r.branchId)?.name};
    });
  });
  for(const [i,r] of homes.entries()){
    assert.equal(r.qty,[6,4][i]);assert.equal(r.branchName,['客廳照明','房間照明'][i]);assert.deepEqual(r.assigned,[r.branch]);assert.ok(r.wires>0);
  }
  let dialog=await rooms(f);await inspectControls(dialog,f.mobile);
  assert.deepEqual(await rows(dialog),roomNames(p));
  assert.equal(await dialog.locator('[data-room-current]').count(),1);
  for(const [i,r] of p.rooms.entries()){
    const row=dialog.locator('[data-room-row="'+r.id+'"]');const text=await row.innerText();
    assert.ok(text.includes(homes[i].branchName));assert.match(text,new RegExp(homes[i].qty+'\\s*盞'));
    assert.ok((await row.boundingBox()).height>=52);
  }
  await f.shot('rooms');
  for(const [idx,expected] of ['房間 2','房間 2','房間 4'].entries()){
    dialog=await rooms(f);await f.act(dialog.locator('#room-create'));
    const input=dialog.locator('#room-name'),save=dialog.locator('#room-rename');
    await input.waitFor();assert.equal(await input.inputValue(),expected);
    const selection=await input.evaluate(n=>[document.activeElement===n,n.selectionStart,n.selectionEnd]);
    assert.deepEqual(selection,[true,0,expected.length]);p=await state(f.page);
    assert.equal(p.rooms.find(r=>r.id===p.activeRoomId).name,expected);
    assert.equal(await header(f.page).locator('[data-room-name]').textContent(),expected);
    if(idx===0){
      await f.shot('newroom');await input.fill('臥室');assert.ok(await save.isDisabled());
      assert.match(await dialog.innerText(),/已經有|重複|已存在/);
      await input.fill('');assert.ok(await save.isDisabled());await input.fill('房間 3');await input.press('Enter');
    }else{
      await input.fill('尚未完成的名字');await input.press('Escape');
      assert.equal((await state(f.page)).rooms.find(r=>r.id===p.activeRoomId).name,expected);
    }
  }
  dialog=await rooms(f);p=await state(f.page);assert.equal(new Set(roomNames(p)).size,p.rooms.length);
  const bedroom=p.rooms.find(r=>r.name==='臥室');await f.act(dialog.locator('[data-rename-room="'+bedroom.id+'"]'));
  const input=dialog.locator('#room-name');await input.fill('主臥更衣間');await f.act(dialog.locator('#room-rename'));
  dialog=await rooms(f);await f.act(dialog.locator('[data-select-room="'+bedroom.id+'"]'));
  assert.equal(await header(f.page).locator('[data-room-name]').innerText(),'主臥更衣間');
  assert.equal(await header(f.page).locator('[data-room-name]').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
  dialog=await rooms(f);const listed=await rows(dialog);assert.deepEqual(listed,roomNames(await state(f.page)));await closeRooms(f);
  await f.act(header(f.page).locator('[data-open-construction]'));
  const sheet=f.page.frameLocator('#layout-frame').locator('#construction-sheet[open]');await sheet.waitFor();
  assert.deepEqual(await sheet.locator('#sheet-choice option[value^="room:"]').allTextContents(),listed);
}
async function removeRoom(f){
  await demo(f);const bed=(await state(f.page)).rooms[1],beforeCancel=await canonical(f.page);let dialog=await rooms(f);
  await f.act(dialog.locator('[data-delete-room="'+bed.id+'"]'));
  const confirm=f.page.locator('dialog[data-room-delete-confirm][open]');await confirm.waitFor();
  const text=await confirm.innerText();
  for(const rx of [/臥室/,/4\s*盞/,/接線/,/門窗/,/分路/,/復原/])assert.match(text,rx);
  await inspectControls(confirm,f.mobile);await f.shot('delete');await f.act(confirm.locator('#room-delete-cancel'));
  assert.deepEqual(await canonical(f.page),beforeCancel);
  await f.act(dialog.locator('[data-select-room="'+bed.id+'"]'));await dialog.waitFor({state:'hidden'});
  const original=await canonical(f.page),start=await f.page.evaluate(()=>LightingProjectHost.getHistory().cursor);
  dialog=await rooms(f);await f.act(dialog.locator('[data-delete-room="'+bed.id+'"]'));await f.act(confirm.locator('#room-delete-apply'));
  await confirm.waitFor({state:'hidden'});await dialog.waitFor({state:'hidden'});
  assert.deepEqual(roomNames(await state(f.page)),['房間 1']);
  assert.equal(await f.page.evaluate(()=>LightingProjectHost.getHistory().cursor),start+1);
  const note=active(f.page).locator('[data-history-notice]:visible');await note.waitFor();
  assert.match(await note.innerText(),/房間管理/);assert.match(await note.innerText(),/臥室/);assert.match(await note.innerText(),/4\s*盞/);
  await f.shot('deleted');await f.act(note.locator('[data-history-action="undo"]'));assert.deepEqual(await canonical(f.page),original);
  await f.act(header(f.page).locator('[data-history-redo]'));
  await f.page.reload({waitUntil:'domcontentloaded'});await ready(f.page);
  await f.act(header(f.page).locator('[data-history-undo]'));assert.deepEqual(await canonical(f.page),original);
}
async function hitTargets(note,phone){
  const errors=await note.evaluate(async(note,phone)=>{
    await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const box=note.getBoundingClientRect(),errors=[];
    if(phone&&(Math.abs(box.width-(innerWidth-24))>1||box.x<0||box.right>innerWidth+1))errors.push('手機提示寬度');
    const targets='#stage-dock,#switch-dock,#circuit-stage-rail,#wiring-tools,#tidy-circuit,.circuit-tool-rail button,[data-legend-toggle],.zoom-tools button,#panel-mobile-zoom,#panel-drawer-close';
    for(const button of document.querySelectorAll(targets)){
      const b=button.getBoundingClientRect();
      if(b.width&&b.height&&b.bottom>0&&b.top<innerHeight&&
        Math.min(box.right,b.right)>Math.max(box.left,b.left)&&Math.min(box.bottom,b.bottom)>Math.max(box.top,b.top))errors.push(button.id||button.className);
    }
    for(const el of note.querySelectorAll('button')){
      const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
      if((phone&&(r.width<44||r.height<44))||!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))errors.push(el.textContent);
    }
    return errors;
  },phone);assert.deepEqual(errors,[],'提示遮擋了操作');
}
async function branchChanges(f){
  await ready(f.page);assert.ok(!await f.page.locator(welcome).isVisible(),'已有存檔不應進入迎新');
  const expected=(await state(f.page)).layout.lamps.map(l=>l.id);
  assert.deepEqual(expected,['g1','g3','g5']);
  for(const [idx,target] of ['layout','simulator','space'].entries()){
    const branch=idx%2===0?'d3':'d2',old=idx%2===0?'客廳照明':'房間照明',name=idx%2===0?'房間照明':'客廳照明';
    await go(f,'panel');const dialog=await rooms(f);
    const before=await f.page.evaluate(()=>LightingProjectHost.getHistory().cursor);
    await dialog.locator('#room-branch').selectOption(branch);
    await f.page.waitForFunction(b=>LightingProjectHost.get().rooms[0].branchId===b,branch);
    await closeRooms(f);
    if(!idx){
      const panelNote=active(f.page).locator('[data-history-notice][data-linked-notice]:visible');
      await panelNote.waitFor();await hitTargets(panelNote,f.mobile);
    }
    const frame=await go(f,target),note=frame.locator('[data-history-notice][data-linked-notice]:visible');
    await note.waitFor();assert.equal(await note.locator('[data-history-source]').innerText(),'房間管理');
    const text=await note.innerText();
    assert.match(text,/3\s*盞/);assert.ok(text.includes(name)&&text.includes(old),'提示列出原分路及新分路');
    const detail=await note.locator('small').innerText();
    const identified=detail.split('（')[0].split('、').map(s=>Number(s.match(/\d+/)?.[0]));
    assert.deepEqual(identified,[1,3,5],'第二行逐一列出三盞燈的實際編號');
    const p=await state(f.page);assert.deepEqual(p.rooms.map(r=>r.branchId),[branch,'d2']);
    assert.equal(await f.page.evaluate(()=>LightingProjectHost.getHistory().cursor),before+1);
    await hitTargets(note,f.mobile);
    if(!idx)await f.shot('notice');
    await f.act(note.locator('[data-linked-locate]'));
    const marker=target==='layout'?'#plan [data-item^="lamp:"]':target==='simulator'?'#board [data-edit-lamp]':'#space-scene [data-space-lamp]';
    const marked=frame.locator(marker+'[data-linked-highlight]');
    await marked.first().waitFor();const seen=await marked.evaluateAll(nodes=>nodes.map(n=>
      n.getAttribute('data-item')?.replace('lamp:','')||n.getAttribute('data-edit-lamp')||n.getAttribute('data-space-lamp')));
    assert.deepEqual([...new Set(seen)].sort(),expected,'應標示所有受影響燈具');
    assert.match(await note.innerText(),/已標出\s*3\s*盞/);
    const offscreen=await marked.evaluateAll(async nodes=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      return nodes.filter(node=>{
        const box=node.getBoundingClientRect(),canvas=node.ownerSVGElement.getBoundingClientRect();
        const x=box.left+box.width/2,y=box.top+box.height/2;
        return !node.hasAttribute('data-linked-located')||!box.width||!box.height||
          x<Math.max(0,canvas.left)||x>Math.min(innerWidth,canvas.right)||y<Math.max(0,canvas.top)||y>Math.min(innerHeight,canvas.bottom);
      }).map(n=>({id:n.getAttribute('data-item')||n.getAttribute('data-edit-lamp')||n.getAttribute('data-space-lamp'),top:n.getBoundingClientRect().y}));
    });
    assert.deepEqual(offscreen,[],'定位後所有受影響燈應一起進入可見圖面');
    const outlines=frame.locator('[data-linked-outline]');
    const rings=await outlines.evaluateAll(nodes=>nodes.map(node=>{
      const inner=node.querySelector('[data-linked-ring="inner"]'),outer=node.querySelector('[data-linked-ring="outer"]');
      const innerBox=inner?.getBoundingClientRect(),outerBox=outer?.getBoundingClientRect();
      const painted=ring=>ring&&getComputedStyle(ring).stroke!=='none'&&parseFloat(getComputedStyle(ring).strokeWidth)>0;
      return [node.dataset.linkedOutline,!!(painted(inner)&&painted(outer)&&innerBox.width>0&&
        outerBox.width>innerBox.width&&outerBox.height>innerBox.height&&getComputedStyle(node).pointerEvents==='none')];
    }).sort());
    assert.deepEqual(rings,expected.map(id=>[id,true]),'每盞燈本體都有清楚的雙層外框，且可繼續觸控');
    if(!idx)await f.shot('located');
    await f.page.keyboard.press('Escape');await marked.first().waitFor({state:'hidden'});
  }
}
async function replaceProject(f){
  await demo(f);const initial=await canonical(f.page);
  await f.act(header(f.page).locator('[data-workbench-file] > summary'));
  await f.act(header(f.page).locator('[data-workbench-welcome]'));
  const dialog=f.page.locator(welcome);await dialog.waitFor();
  await f.act(dialog.locator('[data-start-project="blank"]'));
  assert.deepEqual(await canonical(f.page),initial);
  await f.act(dialog.locator('[data-welcome-cancel]'));assert.deepEqual(await canonical(f.page),initial);
  if(!await dialog.isVisible()){
    await f.act(header(f.page).locator('[data-workbench-file] > summary'));
    await f.act(header(f.page).locator('[data-workbench-welcome]'));
  }
  await f.act(dialog.locator('[data-start-project="blank"]'));await f.act(dialog.locator('[data-welcome-confirm]'));
  await dialog.waitFor({state:'hidden'});assert.equal((await state(f.page)).layout.lamps.length,0);
  await f.page.reload({waitUntil:'domcontentloaded'});await ready(f.page);
  await f.act(header(f.page).locator('[data-history-undo]'));assert.deepEqual(await canonical(f.page),initial);
}
async function importProject(f,project){
  const dialog=f.page.locator(welcome);await dialog.waitFor();
  const name='案場－舊案房間';
  project.rooms[0].name=name;
  const chooser=f.page.waitForEvent('filechooser');
  await f.act(dialog.locator('[data-welcome-import]'));
  await (await chooser).setFiles({name:'舊案.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  const preview=f.page.locator('dialog.project-import-dialog[open]');
  await preview.waitFor();await f.act(preview.locator('[data-import-action="confirm"]'));
  await f.page.waitForFunction(n=>window.LightingProjectHost?.get().rooms[0].name===n,name);
  await dialog.waitFor({state:'hidden'});
  assert.equal(await header(f.page).locator('[data-room-name]').innerText(),name);
  await f.page.reload({waitUntil:'domcontentloaded'});await ready(f.page);
  const reopened=await state(f.page);
  assert.ok(!await dialog.isVisible());assert.equal(reopened.rooms[0].name,name);
  assert.deepEqual(reopened.layout.lamps.map(l=>[l.id,l.number]),[['g1',1],['g3',3],['g5',5]]);
  assert.deepEqual(reopened.rooms.map(r=>r.branchId),['d2','d2']);
}
async function run(filename,capture){
  const file=resolve(filename),url=pathToFileURL(file).href,project=savedThree(file),results=[];
  const browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      const device=mobile?'手機':'桌面';
      for(const [name,test,seed] of [
        ['首次選擇空白案、最後一間和重開',blank],
        ['首次示範沒有改線提示，真正指派後才顯示正確六盞及房間管理來源',firstDemoBranch],
        ['示範單房單分路、清單與命名跨頁同步',roomList],
        ['刪除取消、確認、提示與重新整理後完整復原',removeRoom],
        ['回到選擇畫面換案、取消、重新整理復原',replaceProject],
        ['首次真正選取 JSON 舊案、重開保留',f=>importProject(f,structuredClone(project))],
        ['既有存檔直接復原、三頁顯示全部受影響燈與正確來源',branchChanges,true],
      ]){
        const context=await browser.newContext(contextOptions(mobile));const page=await context.newPage();page.setDefaultTimeout(6000);
        try{
          if(seed)await seedExisting(context,project);
          await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
          const f={page,mobile,act:n=>mobile?n.tap():n.click(),shot:key=>capture?.(page,mobile,key)};
          await test(f);results.push(true);console.log('PASS 8.10q',device,name);
        }catch(e){results.push(false);console.error('FAIL 8.10q',device,name,e.message.replace(/\s+/g,' ').slice(0,900));}
        finally{await context.close();}
      }
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={run,savedThree,seedExisting,blank,branchChanges};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
