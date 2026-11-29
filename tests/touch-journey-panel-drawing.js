const assert=require('node:assert/strict');
const {mkdtemp,unlink,rmdir}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {navigate}=require('./verify-review-unassigned');
const {gesture}=require('./verify-review-wiring-touch-mode');
const tap=n=>n.tap();
const devices=page=>page.evaluate(()=>LightingProjectHost.get().panel.devices.map(d=>({id:d.id,name:d.name,on:d.on})));

async function breakerInspection({page,client,record,shot}){
  const frame=await navigate(page,'panel',tap),board=frame.locator('#panel-board');
  const zoom=frame.locator('#panel-mobile-zoom');
  if(await zoom.isVisible())await zoom.tap();
  const documentAndHistory=()=>page.evaluate(()=>JSON.stringify([LightingProjectHost.get(),LightingProjectHost.getHistory?.()]));
  const before=await devices(page),saved=await documentAndHistory(),inspected=[];
  for(const id of ['d2','d3']){
    const part=board.locator('[data-part="'+id+'"]'),grip=part.locator('[data-handle-state]').first();
    await grip.scrollIntoViewIfNeeded();
    const hit=await grip.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      const owner=document.elementFromPoint(x,y)?.closest('[data-part]')?.dataset.part;
      const offset=window.frameElement.getBoundingClientRect();
      return {owner,screen:{x:x+offset.x,y:y+offset.y}};
    });
    assert.equal(hit.owner,id,'必須點中實體手柄');
    await gesture(client,hit.screen);
    const selected=await board.locator('[data-part][aria-pressed=true]').evaluateAll(ns=>ns.map(n=>n.dataset.part));
    const detail=frame.locator('#panel-mobile-current:visible,#panel-inspector:visible').first();
    const title=await detail.count()?await detail.innerText():'';
    inspected.push({id,...hit,selected,title,states:await devices(page),unchanged:saved===await documentAndHistory()});
  }
  await shot('second');
  record('依序觸碰兩顆真實手柄',{before,inspected});
  for(const entry of inspected){
    assert.deepEqual(entry.states,before,'只看 '+entry.id+' 就改寫了開關');
    assert.ok(entry.unchanged,'只查看手柄不應寫入任何專案或歷程變更');
    assert.deepEqual(entry.selected,[entry.id]);
    assert.ok(entry.title.includes(before.find(d=>d.id===entry.id).name),'詳情與手柄不是同一顆');
  }
  await frame.locator('#panel-mobile-detail').tap();
  const toggle=frame.locator('#panel-drawer #panel-toggle-selected');
  assert.match(await toggle.innerText(),/撥到\s*OFF/);
  await toggle.tap();
  const off=await devices(page);
  assert.deepEqual(off,before.map(d=>d.id==='d3'?{...d,on:false}:d));
  await page.reload();await navigate(page,'panel',tap);
  assert.deepEqual(await devices(page),off);
  await frame.locator('[data-history-undo]').tap();
  assert.deepEqual(await devices(page),before);
  record('明確關閉、重開、復原',{switched:'d3',stored:off,restored:await devices(page)});
}

async function drawingBack({page,client,url,record,shot}){
  const frame=await navigate(page,'simulator',tap),entry=frame.locator('[data-open-construction]');
  if(!await entry.count()){
    // v4.29 only provided this actual preview from the layout file menu.
    const layout=await navigate(page,'layout',tap);
    await layout.locator('#file-menu > summary').tap();await layout.locator('#open-construction-sheet').tap();
    await layout.locator('#construction-sheet[open]').waitFor();
    await shot('card');await page.goBack();
    const left=page.url()!==url;await shot('back');
    record('從舊施工圖按瀏覽器返回',{left,href:page.url()});
    assert.equal(left,false,'在舊施工圖裡返回一次即離開工作台');
    throw Error('工作台缺少逐層的房間與燈卡');
  }
  await entry.tap();
  const root=page.locator('[data-construction-viewer]'),home=root.locator('[data-go-room]').first();
  await home.tap();
  const roomId=await root.locator('[data-vp]').first().getAttribute('data-room-id');
  await root.locator('[data-c-tab="lamps"]').tap();await root.locator('[data-c-tab="plan"]').tap();
  const vp=root.locator('[data-vp]').first(),scale=()=>vp.locator('svg').first().evaluate(n=>n.getScreenCTM().a);
  await vp.scrollIntoViewIfNeeded();const r=await vp.boundingBox(),x=r.x+r.width/2,y=r.y+Math.min(75,r.height/2);
  const initial=await scale();
  for(const [i,d] of [20,29,40,52].entries())await client.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:x-d,y,id:1},{x:x+d,y,id:2}]});
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const pinched=await scale();assert.ok(pinched>initial*1.3,'實際雙指捏合應放大平面');
  await root.locator('[data-z="0"]').first().tap();
  await vp.locator('[data-plan-lamp="g2"]').tap();await root.locator('[data-lamp-card]').waitFor();
  await shot('card');
  const layers=['lamp'];
  await page.goBack();await root.locator('[data-lamp-card]').waitFor({state:'hidden'});assert.equal(await root.getAttribute('data-view'),'room');assert.equal(page.url(),url);layers.push('room');
  assert.equal(await root.locator('[data-vp]').first().getAttribute('data-room-id'),roomId);
  await page.goBack();await home.waitFor();assert.equal(page.url(),url);layers.push('home');
  await page.goBack();await root.waitFor({state:'hidden'});assert.equal(page.url(),url);
  assert.equal(await page.locator('iframe:visible').getAttribute('id'),'simulator-frame');layers.push('simulator');
  await shot('back');record('縮放和切頁籤沒有加返回層級',{roomId,initial,pinched,layers});
}

async function downloadBack({page,context,previous,record,shot}){
  const frame=await navigate(page,'layout',tap),menu=frame.locator('details[data-workbench-file],#file-menu').first();
  await menu.locator(':scope > summary').tap();
  const delivery=menu.locator('[data-download-construction]');
  if(!await delivery.count()){await shot('file-menu');throw Error('檔案選單沒有可用的師傅施工圖下載');}
  const dir=await mkdtemp(join(tmpdir(),'touch-drawing-')),destination=join(dir,'drawing.html');
  try{
    const [download]=await Promise.all([page.waitForEvent('download'),delivery.tap()]);
    await download.saveAs(destination);
    await context.setOffline(true);
    const installer=await context.newPage(),url=pathToFileURL(destination).href;
    await installer.goto(previous);await installer.goto(url);
    const root=installer.locator('[data-construction-viewer][data-standalone]');
    // Browsers may skip same-document history entries until actual interaction.
    // Enter a room and return as an installer would before trying to leave.
    await root.locator('[data-go-room]').first().tap();await installer.goBack();await root.locator('[data-go-room]').first().waitFor();
    await installer.goBack();await root.getByText(/再按一次.*返回/).waitFor();assert.equal(installer.url(),url);
    await shot('guard',installer);
    await installer.goBack();await installer.waitForURL(previous);
    record('下載檔確實離線、兩次實際返回',{filename:download.suggestedFilename(),first:'施工圖首頁（有提示）',second:await installer.title()});
  }finally{await unlink(destination).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
}
module.exports={breakerInspection,drawingBack,downloadBack};
