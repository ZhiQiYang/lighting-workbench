// Phase 8.9. Real edits in three views are replayed through one shared project history.
const {selectRoom, editRoomName} = require('./existing-workbench');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright');
const {loadProjectModels}=require('./review-model');
const {navigate,manager,overview}=require('./verify-review-unassigned');
const {open}=require('./verify-review-number-ui');
const {reportChecks}=require('./suite-result');
const {activateVisible}=require('./visible-control-input');
const views=['layout','simulator','space','panel'];
const navNames=['燈具布局','接線圖','房間建模','配電盤'];
const viewTitles={layout:'布局',simulator:'接線',space:'房間',panel:'配電盤'};
const header='header[data-workbench-header]';
const choices=['[data-open-rooms]','[data-history-undo]','[data-history-redo]','[data-open-construction]','[data-workbench-file] > summary'];
const contextOptions=mobile=>({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
const visible=page=>page.locator('iframe:visible').first().contentFrame();
const history=page=>page.evaluate(()=>LightingProjectHost.getHistory?.()||null);
function fixture(){
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(resolve(__dirname,'../app/lighting-layout-v4.29-construction.html'));
  let p=P.fromLayout(L.demoState());const first=p.activeRoomId;
  p=P.assignRoomBranch(p,first,'d3');p=P.addRoom(p,'臥室');
  let other=L.setLampCount(L.defaultState(),4);
  for(const [a,b] of [['box:control','ic:red'],['box:neutral','ic:neutral'],['ic:white','lamp:g1:a']]) other=L.connect(other,a,b);
  p=P.replaceLayout(p,other);p=P.assignRoomBranch(p,p.activeRoomId,'d2');
  p=P.switchRoom(p,first);p.id='cross-view-history-fixture';
  return structuredClone(P.sanitize(p));
}
async function seedHistory(context){
  await context.addInitScript(project=>{
    if(window===parent&&location.protocol==='file:'&&!localStorage.getItem('ws5003-lighting-project-v6')){
      localStorage.setItem('ws5003-lighting-project-v6',JSON.stringify(project));
    }
  },fixture());
}
async function snapshot(page){
  return page.evaluate(()=>{
    const current=LightingProjectHost.get();
    const project=LightingProject.toStoredProject(LightingProject.switchRoom(current,current.rooms[0].id));
    const {revision,updatedAt,history,...content}=project;
    return JSON.parse(JSON.stringify(content));
  });
}
async function room(f,id){
  const p=await f.page.evaluate(()=>LightingProjectHost.get().activeRoomId);
  if(p===id)return;
  const dialog=await manager(f.page,f.act).catch(async error=>{
    const details=await visible(f.page).locator('[data-open-rooms]').first().evaluate(n=>{
      const b=n.getBoundingClientRect();
      return {y:b.y,cover:document.elementsFromPoint(b.x+b.width/2,b.y+b.height/2).slice(0,4).map(el=>[el.id,el.className,el.tagName]),modal:document.querySelector('dialog:modal')?.id};
    });
    throw Error('打開房間管理失敗 '+JSON.stringify(details)+' '+error.message);
  });
  await selectRoom(dialog,id,f.act);
  assert.equal(await f.page.evaluate(()=>LightingProjectHost.get().activeRoomId),id);
}
async function inspectHeader(f,view){
  const frame=await navigate(f.page,view,f.act),bar=frame.locator(header);
  assert.equal(await bar.count(),1,'現頁缺少共用頁首');
  const tabs=bar.locator('.studio-nav > :is(a,[aria-current])');
  assert.deepEqual((await tabs.allTextContents()).map(t=>t.trim()),navNames);
  const current=bar.locator('.studio-nav [aria-current="page"]');
  assert.equal(await current.innerText(),navNames[views.indexOf(view)]);
  assert.equal(await bar.locator('[data-history-undo]').innerText().then(t=>t.trim()),'復原');
  assert.equal(await bar.locator('[data-history-redo]').innerText().then(t=>t.trim()),'重做');
  assert.equal(await bar.locator('[data-open-history]').isVisible(),!f.mobile);
  assert.match(await bar.locator('[data-room-cap]').innerText(),/房間\s*1\s*[／/]\s*2/);
  const roomName=await bar.locator('[data-room-name]').innerText();
  assert.ok((await bar.locator('[data-open-rooms]').getAttribute('title')||'').includes(roomName));
  const bounds=await bar.boundingBox();
  assert.ok(Math.abs(bounds.height-(f.mobile?112:56))<=2,'共用頁首高度 '+bounds.height);
  const geometry=[];
  for(const selector of choices){
    const control=bar.locator(selector);
    assert.ok(await control.isVisible(),selector+' 應在第一列可見');
    const hit=await control.evaluate(n=>{
      const b=n.getBoundingClientRect(),h=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
      return {x:b.left,y:b.top,w:b.width,h:b.height,within:b.left>=0&&b.right<=innerWidth&&b.top>=0,
        hit:n.contains(h)||n.disabled&&h?.contains(n)};
    });
    assert.ok(hit.within&&hit.hit,selector+' 中心被其他元件遮住');
    if(f.mobile) assert.ok(hit.w>=44&&hit.h>=44,selector+' 的觸控面積不足');
    geometry.push(hit);
  }
  if(f.mobile){
    assert.equal(Math.round(geometry[3].w),56);
    assert.equal(Math.round(geometry[1].w),48);
    assert.ok(geometry.every(r=>Math.abs(r.y-geometry[0].y)<=1));
    assert.ok(geometry.every((r,i)=>!i||r.x>=geometry[i-1].x+geometry[i-1].w-1));
    for(const tab of await tabs.all()){
      const bounds=await tab.boundingBox();
      assert.ok(Math.abs(bounds.width-390/4)<=1&&bounds.height>=44);
    }
    assert.equal(await frame.locator('html').evaluate(e=>e.scrollWidth<=innerWidth),true);
  }
  return frame;
}
async function inspectFile(f,view,save){
  const frame=await navigate(f.page,view,f.act),menu=frame.locator(header+' [data-workbench-file]');
  assert.equal(await menu.count(),1,'缺少共用檔案選單');
  const toggle=menu.locator(':scope > summary');
  await activateVisible(toggle,f.mobile);
  try{
    const names=(await menu.locator('button:visible,a:visible').allInnerTexts()).map(t=>t.trim());
    assert.ok(names.some(s=>/施工圖/.test(s))&&names.some(s=>/JSON/.test(s)));
    assert.equal(await menu.locator('[data-file-history]').isVisible(),f.mobile);
    if(view==='layout')await save('file');
    return names;
  }finally{if(await menu.evaluate(n=>n.open))await activateVisible(toggle,f.mobile);}
}
async function openSheet(f){
  const button=visible(f.page).locator(header+' [data-open-construction]');
  assert.ok(await button.count(),'施工圖沒有獨立入口');await f.act(button);
  const shown=f.page.locator('[data-construction-viewer][data-view=home]');
  await shown.waitFor();
  assert.ok(await shown.locator('[data-c-room]').count()>0,'缺少真實專案施工內容');
  await f.page.keyboard.press('Escape');await shown.waitFor({state:'hidden'});
}
async function openHistory(f){
  const frame=visible(f.page),bar=frame.locator(header);
  if(f.mobile){
    await f.act(bar.locator('[data-workbench-file] > summary'));
    await f.act(bar.locator('[data-file-history]'));
  }else await f.act(bar.locator('[data-open-history]'));
  const panel=frame.locator('dialog[data-history-dialog][open]');await panel.waitFor();return panel;
}
async function awaitView(f,view,roomId){
  await f.page.waitForFunction(({view,roomId})=>
    document.querySelector('#'+view+'-frame')?.getBoundingClientRect().width>0&&LightingProjectHost.get().activeRoomId===roomId,{view,roomId});
  return f.page.frameLocator('#'+view+'-frame');
}
async function removeWhite(f,roomId){
  const frame=await navigate(f.page,'simulator',f.act);
  await f.act(frame.locator('#board [data-edit-lamp="g1"]').first());
  await f.act(frame.locator('#lamp-inline-details'));
  const dialog=frame.locator('#lamp-dialog[open]'),manual=dialog.locator('#lamp-manual-wiring');
  if(!await manual.evaluate(n=>n.open)) await f.act(manual.locator(':scope > summary'));
  await f.act(manual.locator('#lamp-disconnect'));
  if(await dialog.isVisible()) await f.page.keyboard.press('Escape');
  await f.page.waitForFunction(id=>{const p=LightingProjectHost.get();return p.activeRoomId===id&&!p.layout.wires.some(w=>[w.from,w.to].includes('lamp:g1:a'));},roomId);
}
async function changeLayout(f){
  const frame=await navigate(f.page,'layout',f.act),count=frame.locator('#lamp-count');
  if(!await count.isVisible()) await f.act(frame.locator('#configuration > summary'));
  await count.fill('7');await count.press('Enter');
  await f.page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===7);
  if(await frame.locator('#configuration').evaluate(n=>n.open)){
    await f.act(frame.locator(f.mobile?'[data-layout-more-close]':'#configuration > summary'));
    await frame.locator('.configuration-popover').waitFor({state:'hidden'});
  }
}
async function changePanel(f){
  const list=await overview(f.page,f.act),id='d2';
  const card=list.locator(f.mobile?'[data-mobile-device="'+id+'"]':'[data-select-part="'+id+'"]').first();
  if(!f.mobile||await card.getAttribute('aria-expanded')!=='true')await f.act(card);
  const panel=f.page.frameLocator('#panel-frame');
  await f.act(panel.locator('#panel-inspector #panel-toggle-selected'));
  await f.page.waitForFunction(()=>LightingProjectHost.get().panel.devices.find(d=>d.id==='d2')?.on===false);
}
async function toast(f,action,view){
  const frame=visible(f.page),note=frame.locator('[data-history-notice]:visible');
  await note.waitFor();
  const text=await note.innerText();
  assert.match(text,/復原|重做/);
  assert.ok(await note.locator('[data-history-source]').innerText());
  const button=note.locator('[data-history-action="'+action+'"]');assert.ok(await button.isVisible());
  const rect=await note.boundingBox(),tap=await button.boundingBox();
  assert.ok(rect.x>=0&&rect.x+rect.width<=(f.mobile?390:1440)+1);
  if(f.mobile){
    const inset=view==='simulator'?8:12;
    assert.ok(Math.abs(rect.width-(390-2*inset))<=1 && Math.abs(rect.x-inset)<=1 &&
      Math.abs(390-rect.x-rect.width-inset)<=1,
      viewTitles[view]+'頁手機提示應置中且兩側各 '+inset+'px');
  }
  else assert.ok(rect.width<=560&&Math.abs(rect.x+rect.width/2-720)<=1,'桌面提示應置中');
  assert.ok(tap.height>=(f.mobile?44:40),'提示操作按鍵高度不符');
  const hits=await note.evaluate(async n=>{
    await document.fonts.ready;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const a=n.getBoundingClientRect();
    return [...document.querySelectorAll('#switch-dock,#stage-dock,#panel-mobile-done,[data-legend-toggle],.zoom-controls button,#wiring-tools,#tidy-circuit,.circuit-tool-rail button')]
      .filter(e=>e!==n&&!n.contains(e)).filter(e=>{const b=e.getBoundingClientRect();
        return b.width&&b.height&&Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);})
      .map(e=>{const b=e.getBoundingClientRect();return {element:e.id||e.className,controlY:[b.top,b.bottom],noticeY:[a.top,a.bottom]};});
  });
  assert.deepEqual(hits,[],'提示遮住工作區操作');
  if(f.mobile&&await frame.locator('#wiring-tools').count()){
    const covered=await frame.locator('.circuit-tool-rail button:visible').evaluateAll(nodes=>nodes
      .map(node=>{
        const b=node.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
        return {id:node.id,hit:!!hit&&node.contains(hit),cover:hit?.closest('[data-history-notice]')?.getAttribute('aria-label')||hit?.id};
      }).filter(item=>!item.hit));
    assert.deepEqual(covered,[],'接線工具中心無法使用');
  }
  return {note,button};
}
async function waitReady(page){
  await page.waitForFunction(()=>!!window.LightingProjectHost?.get());
  await visible(page).locator('.studio-header .studio-nav a').first().waitFor();
}
async function workflow(f,check,save=async()=>{}){
  const ids=await f.page.evaluate(()=>LightingProjectHost.get().rooms.map(r=>r.id));
  const original=await snapshot(f.page);
  const menuByView=[];
  for(const view of views){
    await check(viewTitles[view]+'頁的共用頁首、四分頁、五個常用按鍵符合尺寸且可達',async()=>{
      await inspectHeader(f,view);await save(view);});
    await check(viewTitles[view]+'頁的檔案項目一致且可直接開啟真的施工圖',async()=>{
      const list=await inspectFile(f,view,save);if(menuByView.length)assert.deepEqual(list,menuByView[0]);menuByView.push(list);
      await openSheet(f);
    });
  }
  await navigate(f.page,'layout',f.act);
  const h0=await history(f.page);
  await check('切頁、施工圖和房間瀏覽不產生編輯紀錄',async()=>{
    assert.ok(h0,'沒有共用操作紀錄');assert.equal(h0.entries.length,0);
    await room(f,ids[1]);await room(f,ids[0]);
    assert.deepEqual(await history(f.page),h0);
  });
  await changeLayout(f);
  await room(f,ids[1]);await removeWhite(f,ids[1]);
  await navigate(f.page,'panel',f.act);
  await check('從配電盤可復原臥室拔掉的白線，復原與重做提示可直接操作',async()=>{
    const bar=visible(f.page).locator(header),undo=bar.locator('[data-history-undo]');
    assert.ok(await undo.count()&&await undo.isEnabled(),'配電盤無法復原接線圖的上一步');
    assert.match([await undo.getAttribute('title'),await undo.getAttribute('aria-label')].join(' '),/接線圖/);
    await save('switch-before');
    await f.page.reload({waitUntil:'domcontentloaded',timeout:30000});
    await waitReady(f.page);
    await navigate(f.page,'panel',f.act);await undo.waitFor();
    assert.ok(await undo.isEnabled());await save('switch-after');
    await f.act(undo);await awaitView(f,'simulator',ids[1]);
    assert.ok(await f.page.evaluate(()=>LightingProjectHost.get().layout.wires.some(w=>[w.from,w.to].includes('lamp:g1:a'))));
    const {button}=await toast(f,'redo','simulator');await save('undo-toast');
    await f.act(button);await toast(f,'undo','simulator');
    assert.ok(await f.page.evaluate(()=>!LightingProjectHost.get().layout.wires.some(w=>[w.from,w.to].includes('lamp:g1:a'))));
  });
  await changePanel(f);await room(f,ids[0]);
  await f.page.reload({waitUntil:'domcontentloaded',timeout:30000});
  await waitReady(f.page);
  await navigate(f.page,'panel',f.act);
  await check('刷新後能按三筆真實修改的原始順序跨房跨頁復原',async()=>{
    const hist=await history(f.page);
    assert.ok(hist,'重開後無歷程');
    assert.deepEqual(hist.entries.map(e=>e.view),['layout','simulator','panel']);
    assert.equal(hist.cursor,3);
    for(const e of hist.entries) assert.ok(e.id&&e.label&&e.roomId&&e.roomName&&e.time);
    assert.deepEqual(hist.entries.map(e=>e.roomId),[ids[0],ids[1],ids[1]]);
    const popup=await openHistory(f);
    const items=popup.locator('[data-history-entry]');assert.equal(await items.count(),3);
    const display=[...hist.entries].reverse();
    for(let i=0;i<display.length;i++){
      const e=display[i],text=await items.nth(i).innerText();
      assert.ok(text.includes(e.label)&&text.includes(e.roomName)&&text.includes(viewTitles[e.view]),'紀錄缺少真實來源、說明或房間：'+text);
      const time=items.nth(i).locator('time');
      assert.equal(await time.getAttribute('datetime'),new Date(e.time).toISOString(),'紀錄時間應對應原始操作');
      assert.match(await time.innerText(),/剛剛|分鐘前|小時前|\d{1,2}[:：]\d{2}/,'紀錄未顯示可讀的時間');
    }
    await save('history');
    await f.page.keyboard.press('Escape');await popup.waitFor({state:'hidden'});
    for(const e of [...hist.entries].reverse()){
      const undo=visible(f.page).locator(header+' [data-history-undo]');
      await f.act(undo);await awaitView(f,e.view,e.roomId);
    }
    const restored=await snapshot(f.page),expected=structuredClone(original);
    // Undo releases the seventh lamp's display number. Its technical ID stays retired.
    expected.layout.nextLampId++;
    assert.deepEqual(restored,expected,'復原三筆後，顯示燈號回復初始值，專案只保留已用的內部識別碼');
    assert.equal((await history(f.page)).cursor,0);
    const bar=visible(f.page).locator(header);
    assert.ok(await bar.locator('[data-history-undo]').isDisabled());
    assert.ok(await bar.locator('[data-history-redo]').isEnabled());
  });
  await check('一般頁籤的鍵盤可重做／復原，文字框內的復原只影響輸入',async()=>{
    const initial=await history(f.page);assert.ok(initial&&initial.cursor===0);
    await visible(f.page).locator(header+' [data-history-redo]').focus();
    await f.page.keyboard.press('Control+Shift+z');
    await f.page.waitForFunction(()=>LightingProjectHost.getHistory().cursor===1);
    const dialog=await manager(f.page,f.act),input=await editRoomName(dialog,f.act);
    await input.fill('測試輸入');await input.press('End');await input.press('A');
    await input.press('Control+z');
    assert.equal((await history(f.page)).cursor,1);
    assert.ok(!(await input.inputValue()).endsWith('A'));
    await f.act(dialog.getByRole('button',{name:'關閉',exact:true}));
    await visible(f.page).locator(header+' [data-history-undo]').focus();
    await f.page.keyboard.press('Control+z');await f.page.waitForFunction(()=>LightingProjectHost.getHistory().cursor===0);
    await visible(f.page).locator(header+' [data-history-redo]').focus();
    await f.page.keyboard.press('Meta+Shift+z');
    await f.page.waitForFunction(()=>LightingProjectHost.getHistory().cursor===1);
    await visible(f.page).locator(header+' [data-history-undo]').focus();
    await f.page.keyboard.press('Meta+z');
    await f.page.waitForFunction(()=>LightingProjectHost.getHistory().cursor===0);
    const popup=await openHistory(f),undone=popup.locator('[data-history-entry][data-history-undone]');
    assert.equal(await undone.count(),3);
    const style=await undone.first().evaluate(row=>({
      opacity:Number(getComputedStyle(row).opacity),label:getComputedStyle(row.querySelector('[data-history-label]')).textDecorationLine
    }));
    assert.ok(style.opacity<1&&style.label.includes('line-through'));
    await save('redo-history');await f.page.keyboard.press('Escape');
    await popup.waitFor({state:'hidden'});
    await changeLayout(f);
    assert.equal((await history(f.page)).entries.length,1);
    assert.equal(await visible(f.page).locator(header+' [data-history-redo]').isDisabled(),true);
  });
  await check('操作提示聚焦或滑鼠停留時保留，離開滿八秒自動收起',async()=>{
    const bar=visible(f.page).locator(header),undo=bar.locator('[data-history-undo]');
    assert.ok(await undo.count()&&await undo.isEnabled(),'需要一筆可在頁首復原的編輯');
    await f.page.clock.install();
    await f.act(undo);
    const {note,button}=await toast(f,'redo','layout');
    await button.focus();await f.page.clock.fastForward(8500);assert.ok(await note.isVisible());
    if(!f.mobile){
      await note.hover();
      await bar.locator('[data-history-redo]').focus();
      await f.page.clock.fastForward(8500);assert.ok(await note.isVisible());
      await f.page.mouse.move(1,1);
    }else await bar.locator('[data-history-redo]').focus();
    await f.page.clock.fastForward(7000);assert.ok(await note.isVisible());
    await f.page.clock.fastForward(1200);await note.waitFor({state:'hidden'});
  });
}
async function limit(f,check){
  await check('55 次真正修改後重新開啟僅有最近 50 筆，50 次實際復原後停止',async()=>{
    const layout=await navigate(f.page,'layout',f.act),input=layout.locator('#lamp-count');
    if(!await input.isVisible())await f.act(layout.locator('#configuration > summary'));
    const original=Number(await input.inputValue());let count=original;
    for(let i=1;i<=55;i++){
      count=count===original?original+1:original;
      await input.fill(String(count));await input.press('Enter');
      if(count===original)await activateVisible(layout.locator('#lamp-reduction-dialog[open] #lamp-reduction-apply'),f.mobile);
      await f.page.waitForFunction(n=>LightingProjectHost.get().layout.lamps.length===n,count)
        .catch(async e=>{throw Error('第 '+i+' 筆編輯預期 '+count+' 盞，實際 '+await f.page.evaluate(()=>LightingProjectHost.get().layout.lamps.length)+'：'+e.message);});
      if(i===1) assert.ok((await history(f.page))?.entries?.length,'真實修改未進入持久化紀錄');
    }
    const ctx=f.page.context(),url=f.page.url();
    await f.page.close();f.page=await ctx.newPage();f.page.setDefaultTimeout(5500);
    await f.page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});await waitReady(f.page);
    const h=await history(f.page);assert.equal(h.entries.length,50);assert.equal(h.cursor,50);
    for(let i=49;i>=0;i--){
      await f.act(visible(f.page).locator(header+' [data-history-undo]'));
      await f.page.waitForFunction(idx=>LightingProjectHost.getHistory().cursor===idx,i)
        .catch(async e=>{throw Error('第 '+(50-i)+' 次復原應到 '+i+'，實際 '+(await history(f.page)).cursor+'：'+e.message);});
      assert.equal(await f.page.evaluate(()=>LightingProjectHost.get().layout.lamps.length),
        i%2===0?count:original,'第 '+(50-i)+' 次復原的實際燈數');
    }
    assert.ok(await visible(f.page).locator(header+' [data-history-undo]').isDisabled());
    assert.equal(await f.page.evaluate(()=>LightingProjectHost.get().layout.lamps.length),count);
  });
}
async function run(file,saveState,{includeLimit=true}={}){
  const browser=await chromium.launch(),results=[];
  const journeys=[['跨頁',workflow]];
  if(includeLimit)journeys.push(['50筆',limit]);
  try{
    for(const mobile of [true,false]){
      const device=mobile?'手機':'桌面';
      const check=async(title,run)=>{
        try{await run();results.push(true);console.log('PASS 8.9h',device,title);}
        catch(e){results.push(false);console.error('FAIL 8.9h',device,title,e.message.replace(/\s+/g,' ').slice(0,650));}
      };
      for(const [name,task] of journeys){
        const ctx=await browser.newContext(contextOptions(mobile));
        try{
          await seedHistory(ctx);const page=await ctx.newPage();page.setDefaultTimeout(5500);
          await open(page,file);
          const f={page,mobile,act:n=>mobile?n.tap():n.click()};
          await task(f,check,saveState?key=>saveState(f,key):undefined);
        }catch(e){await check(name+'操作',()=>{throw e;});}
        finally{await ctx.close();}
      }
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={run,fixture,seedHistory,contextOptions,workflow,openHistory,inspectHeader,inspectFile,openSheet,changePanel,changeLayout,room,toast,limit};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
