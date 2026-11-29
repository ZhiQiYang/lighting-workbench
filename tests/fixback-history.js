// Follow-up review of the shared room manager, history and drawing cameras.
const assert = require('node:assert/strict');
const {manager,navigate} = require('./verify-review-unassigned');

const visibleFrame = page => page.locator('iframe:visible').first().contentFrame();
const notice = frame => frame.locator('[data-history-notice]:visible');
const welcome = page => page.locator('dialog[data-workbench-welcome-dialog][open]');
async function startDemo(page,act) {
  const chooser = welcome(page);
  await act(chooser.locator('[data-start-project="demo"]'));
  await chooser.waitFor({state:'hidden'});
}
async function changeBranch(page,act,branch) {
  const room = await manager(page,act);
  await room.locator('#room-branch').selectOption(branch);
  await page.waitForFunction(id => {
    const p=LightingProjectHost.get();
    return p.rooms.find(r=>r.id===p.activeRoomId).branchId===id;
  },branch);
  await act(room.locator('#room-close'));
  await room.waitFor({state:'hidden'});
}
async function settle(frame) {
  await frame.locator('body').evaluate(async () => {
    await document.fonts.ready;
    for(let i=0;i<4;i++) await new Promise(requestAnimationFrame);
  });
}
async function replayBranch({act,open,shot}) {
  const page=await open();
  await startDemo(page,act);
  await changeBranch(page,act,'d3');
  const frame=visibleFrame(page),card=notice(frame);
  await act(frame.locator('[data-workbench-header] [data-history-undo]'));
  await page.waitForFunction(()=>LightingProjectHost.get().rooms[0].branchId==='d2');
  await settle(frame); await shot(page);
  const undoText=await card.innerText(), redoLink=card.locator('[data-history-action="redo"]');
  const offerRedo=await redoLink.isVisible();
  // Exercise both directions, even when a broken notification forces the user to use the header.
  await act(offerRedo?redoLink:frame.locator('[data-workbench-header] [data-history-redo]'));
  await page.waitForFunction(()=>LightingProjectHost.get().rooms[0].branchId==='d3');
  await settle(frame); await shot(page,'redo');
  const redoText=await card.innerText(), offerUndo=await card.locator('[data-history-action="undo"]').isVisible();
  const panel=await navigate(page,'panel',act);
  await act(panel.locator('[data-workbench-header] [data-history-undo]'));
  await page.waitForFunction(()=>!document.querySelector('#layout-frame').hidden&&LightingProjectHost.get().rooms[0].branchId==='d2');
  await settle(frame);await shot(page,'cross-page');
  const crossText=await card.innerText(),crossRedo=await card.locator('[data-history-action="redo"]').isVisible();
  await changeBranch(page,act,'d3');
  const newCard=notice(visibleFrame(page));await newCard.locator('[data-linked-locate]').waitFor();
  const newText=await newCard.innerText();
  assert.match(newText,/6 盞燈改到「房間照明」/,'新的真正修改仍會發布可定位的六盞變更');
  assert.ok(offerRedo&&offerUndo&&/已復原/.test(undoText)&&/已重做/.test(redoText)&&
    crossRedo&&/已復原/.test(crossText)&&[undoText,redoText,crossText].every(text=>text.includes('房間管理')&&!text.includes('定位')),
  '房間分路真的復原、重做後應可直接反向操作。復原：'+undoText+'；重做：'+redoText+'；從配電盤復原：'+crossText);
  assert.deepEqual(await page.evaluate(()=>{const h=LightingProjectHost.getHistory();return [h.cursor,h.entries.length];}),[1,1]);
}

async function roomQuantity({act,open,shot}) {
  const page=await open(); await startDemo(page,act);
  const counts=[];
  for(const [i,name] of ['房間 1','臥室'].entries()){
    let room=await manager(page,act);
    if(i){
      await act(room.locator('[data-select-room]').filter({hasText:name}));
      room=await manager(page,act);
    }
    const options=await room.locator('#room-branch option').evaluateAll(nodes=>
      nodes.filter(n=>n.value==='d2'||n.value==='d3').map(n=>n.textContent));
    counts.push(options);
    await shot(page,i?'':'six');
    await act(room.locator('#room-close'));
  }
  for(const [i,options] of counts.entries()){
    const qty=[6,4][i];
    assert.deepEqual(options,['客廳照明','房間照明'].map(name=>name+'（這間 '+qty+' 盞）'),
      '每個分路選項明示目前房間的實際盞數（'+qty+'）');
  }
}

async function historyPresentation({act,open,shot,mobile}) {
  const page=await open(),chooser=welcome(page);
  await page.clock.setFixedTime(new Date(2026,7,21,12,0));
  await chooser.waitFor(); await shot(page);
  const outlinedHeading=await chooser.locator('h2').evaluate(h=>{
    const style=getComputedStyle(h);
    return h===document.activeElement&&style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>0;
  });
  await page.keyboard.press('Tab');
  const keyboardFocus=await chooser.evaluate(d=>{
    const button=document.activeElement,style=getComputedStyle(button);
    return d.contains(button)&&button.matches('button:focus-visible')&&style.outlineStyle!=='none';
  });
  await startDemo(page,act);
  const space=await navigate(page,'space',act),height=space.locator('#space-room-height');
  if(!await height.isVisible())await act(space.locator('#space-room-inspect'));
  if(!await height.isVisible())await act(space.locator('#space-room-tab'));
  const oldHeight=Number(await height.inputValue()),newHeight=oldHeight===2.8?2.6:2.8;
  await height.fill(String(newHeight));
  await act(space.locator('#space-settings-apply'));
  await page.waitForFunction(h=>LightingProjectHost.get().roomModel.height===h,newHeight);
  if(await space.locator('#space-inspector-close').isVisible())await act(space.locator('#space-inspector-close'));
  const heightAt=await page.evaluate(()=>LightingProjectHost.getHistory().entries.at(-1).time);
  // Model the reader reopening the history seven minutes later, without changing any saved entry.
  await page.clock.setFixedTime(new Date(heightAt+7*60*1000));
  await changeBranch(page,act,'d3');
  const bar=space.locator('[data-workbench-header]');
  if(mobile)await act(bar.locator('[data-workbench-file] > summary'));
  await act(bar.locator(mobile?'[data-file-history]':'[data-open-history]'));
  const history=space.locator('dialog[data-history-dialog][open]');await history.waitFor();
  await shot(page,'history');
  const entries=await history.locator('[data-history-entry]').evaluateAll(nodes=>nodes.map(n=>({
    source:n.querySelector('[data-history-source]').textContent,
    label:n.querySelector('[data-history-label]').textContent,time:n.querySelector('small').textContent
  })));
  await act(history.locator('[data-history-close]'));
  const room=await manager(page,act);await act(room.locator('#room-create'));
  await room.locator('#room-name').press('Enter');
  const empty=await room.locator('#room-branch option:checked').textContent();
  await shot(page,'empty');
  const problems=[];
  if(outlinedHeading)problems.push('首次選擇標題顯示了整行焦點外框');
  if(!keyboardFocus)problems.push('首次選擇的鍵盤操作缺少可見焦點');
  const ceiling=entries.find(r=>r.source==='房間建模'),branch=entries.find(r=>r.source==='房間管理');
  if(ceiling?.label!=='天花板高度 '+oldHeight+' → '+newHeight+' m')problems.push('高度說明：'+ceiling?.label);
  if(!/7 分鐘前/.test(ceiling?.time||''))problems.push('七分鐘前的操作：'+ceiling?.time);
  if(!/6 盞燈改到「房間照明」/.test(branch?.label||''))problems.push('換分路說明：'+branch?.label);
  if(!/剛剛/.test(branch?.time||''))problems.push('剛完成的操作：'+branch?.time);
  if(empty!=='還沒有燈')problems.push('空房間的分路：'+empty);
  assert.deepEqual(problems,[]);
}

// Project real physical parts onto the screen. These bounds include zoom,
// pan, native scroll, and (for a phone panel) the regular/expanded presentation.
function cameraGeometry(_,view){
  const pick=selector=>{
    for(const el of document.querySelectorAll(selector)){
      const r=el.getBoundingClientRect();
      if(r.width>0&&r.height>0)return {x:r.x,y:r.y,w:r.width,h:r.height};
    }
    return null;
  };
  const parts={
    layout:{
      box:'#plan [data-item="box:box"] > rect:not([data-component-hit]):not([fill="none"])',
      ic:'#plan [data-item="ic:ic"] [data-equipment-art="controller"]'
    },
    simulator:{ic:'#board .controller-body rect',lamp:'#board [data-edit-lamp="g1"]'},
    space:{floor:'#space-scene [data-space-part="floor"]',lamp:'#space-scene [data-space-lamp="g1"][role="button"]'},
    panel:{main:'#panel-board [data-part="d1"] [data-component-face]',thumb:'[data-panel-thumbnail]'}
  };
  const geometry=Object.fromEntries(Object.entries(parts[view]).map(([id,selector])=>[id,pick(selector)]));
  const prompt=pick('[data-history-notice]:not([hidden])'),covered=[];
  const extra=view==='layout'?'#plan [data-item^="lamp:"] text':view==='panel'?'#panel-board [data-panel-device-label="d1"],#panel-board [data-port^="d1:"] > :is(g,rect,circle):not([fill="transparent"]):not([fill="none"])':
    view==='simulator'?'#board [data-edit-lamp]':null;
  if(extra && prompt)for(const n of document.querySelectorAll(extra)){
    const r=n.getBoundingClientRect();
    const clip=n.closest('.phone-circuit-scroll,#panel-board-wrap')?.getBoundingClientRect();
    if(Math.min(innerWidth,r.right,prompt.x+prompt.w,clip?.right??innerWidth)-Math.max(0,r.left,prompt.x,clip?.left??0)>1&&
       Math.min(innerHeight,r.bottom,prompt.y+prompt.h,clip?.bottom??innerHeight)-Math.max(0,r.top,prompt.y,clip?.top??0)>1){
      covered.push(n.getAttribute('aria-label')||n.textContent.trim()||'螺絲端子');break;
    }
  }
  for(const [id,b] of Object.entries(geometry)){
    if(!b||!prompt)continue;
    // These two scenarios in R10 involve the actual switch, box and controller.
    if(!(view==='layout'&&['box','ic'].includes(id) || view==='panel'&&id==='main'))continue;
    if(Math.min(innerWidth,b.x+b.w,prompt.x+prompt.w)-Math.max(0,b.x,prompt.x)>1&&
       Math.min(innerHeight,b.y+b.h,prompt.y+prompt.h)-Math.max(0,b.y,prompt.y)>1)covered.push(id);
  }
  const clipped=[];
  const circuitScroll=view==='simulator' && document.querySelector('.phone-circuit-scroll');
  if(circuitScroll && document.querySelector('#board [data-linked-located]')){
    const r=circuitScroll.getBoundingClientRect();
    if(prompt && prompt.y+prompt.h>r.top+1)covered.push('接線圖的可捲動範圍');
    for(const lamp of document.querySelectorAll('#board [data-edit-lamp][data-linked-located]')){
      const b=lamp.getBoundingClientRect();
      if(b.top<r.top-2||b.bottom>r.bottom+2||b.left<r.left-2||b.right>r.right+2)clipped.push(lamp.dataset.editLamp);
    }
  }
  if(view==='simulator' && prompt && !circuitScroll){
    const wires=document.querySelectorAll('#board path.wire-core,#board path.power-rail,#board path[data-neutral-core],#board path[data-wire-role]');
    if(!wires.length)throw Error('未找到桌面實際配線');
    for(const wire of wires){
      const rect=wire.getBoundingClientRect();
      if(rect.right<prompt.x||rect.left>prompt.x+prompt.w||rect.bottom<prompt.y||rect.top>prompt.y+prompt.h)continue;
      const matrix=wire.getScreenCTM(),length=wire.getTotalLength();
      const scale=Math.max(Math.hypot(matrix.a,matrix.b),Math.hypot(matrix.c,matrix.d));
      const count=Math.ceil(length*scale/3);
      for(let k=0;k<=count;k++){
        const p=wire.getPointAtLength(count?k*length/count:0).matrixTransform(matrix);
        if(p.x>prompt.x-2&&p.x<prompt.x+prompt.w+2&&p.y>prompt.y-2&&p.y<prompt.y+prompt.h+2){
          covered.push('實際配線 '+(wire.dataset.wireRole||'N'));break;
        }
      }
    }
  }
  if(view==='layout'||view==='panel'){
    const clip=document.querySelector(view==='layout'?'#plan-viewport':'#panel-board-wrap').getBoundingClientRect();
    for(const [name,r] of Object.entries(geometry)){
      if(r&&name!=='thumb'&&(r.x<Math.max(0,clip.left)-2||r.y<Math.max(0,clip.top)-2||
        r.x+r.w>Math.min(innerWidth,clip.right)+2||r.y+r.h>Math.min(innerHeight,clip.bottom)+2))clipped.push(name);
    }
  }
  return {geometry,covered,clipped};
}
function changedParts(before,after) {
  const moved=[];
  for(const [name,b] of Object.entries(before)){
    const a=after[name];
    if(Boolean(a)!==Boolean(b)){moved.push(name+' 已'+(a?'顯示':'隱藏'));continue;}
    if(!b)continue;
    const delta=Math.max(...['x','y','w','h'].map(k=>Math.abs(a[k]-b[k])));
    if(delta>2)moved.push(name+' 的畫面位置或尺寸改變 '+Math.round(delta)+' px');
  }
  return moved;
}
async function tapBlankPlan(page,frame) {
  const point=await frame.locator('#plan').evaluate(svg=>{
    const r=svg.getBoundingClientRect(),f=window.frameElement.getBoundingClientRect();
    for(let y=Math.max(0,r.top)+6;y<Math.min(innerHeight,r.bottom)-6;y+=12){
      for(let x=Math.max(0,r.left)+6;x<Math.min(innerWidth,r.right)-6;x+=12){
        const hit=document.elementFromPoint(x,y);
        if(svg.contains(hit)&&!hit.closest('[data-item],[data-port],[data-wire],[data-wire-core]'))return [x+f.left,y+f.top];
      }
    }
    throw Error('可見圖面上找不到可以取消標示的空白處');
  });
  await page.touchscreen.tap(...point);
}
async function checkScrolledCircuit(page,frame,act){
  const scroller=frame.locator('.phone-circuit-scroll'),card=notice(frame);
  await changeBranch(page,act,'d2');
  await act(card.locator('[data-linked-locate]'));await scroller.locator('#board').waitFor();
  await page.waitForFunction(()=>LightingSelection.snapshot().located);await settle(frame);
  const {startY,x,delta,scrollTop}=await scroller.evaluate(el=>{
    const r=el.getBoundingClientRect(),f=window.frameElement.getBoundingClientRect();
    const delta=el.scrollTop>70?64:-64;
    return {x:f.left+r.left+r.width*.66,startY:f.top+r.top+r.height*.55,delta,scrollTop:el.scrollTop};
  });
  const session=await page.context().newCDPSession(page);
  try{
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:startY}]});
    for(let i=1;i<=6;i++){
      await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:startY+delta*i/6}]});
      await frame.locator('body').evaluate(()=>new Promise(requestAnimationFrame));
    }
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }finally{await session.detach();}
  const drawingPoint=await scroller.evaluate(async(el,before)=>{
    let last=el.scrollTop,stable=0;
    for(let i=0;i<60&&stable<3;i++){
      await new Promise(requestAnimationFrame);
      stable=el.scrollTop===last?stable+1:0;last=el.scrollTop;
    }
    if(Math.abs(last-before)<12)throw Error('觸控滑動沒有改變已定位的接線圖視野');
    const r=el.getBoundingClientRect(),p=new DOMPoint(r.x+r.width/2,r.y+r.height/2);
    const anchor=p.matrixTransform(el.querySelector('#board').getScreenCTM().inverse());
    return {x:anchor.x,y:anchor.y};
  },scrollTop);
  await page.keyboard.press('Escape');await page.waitForFunction(()=>!LightingSelection.snapshot().located);
  await settle(frame);
  return scroller.evaluate((el,anchor)=>{
    const r=el.getBoundingClientRect(),screen=new DOMPoint(anchor.x,anchor.y).matrixTransform(el.querySelector('#board').getScreenCTM());
    const nearest=Math.max(0,Math.min(el.scrollHeight-el.clientHeight,el.scrollTop+screen.y-r.y-r.height/2));
    return Math.abs(nearest-el.scrollTop);
  },drawingPoint);
}
async function locateRestore({open,act,mobile,shot}){
  const errors=[];
  for(const view of ['layout','simulator','space','panel']){
    const page=await open();await startDemo(page,act);
    const frame=await navigate(page,view,act),body=frame.locator('body');
    await settle(frame);
    const initial=(await body.evaluate(cameraGeometry,view)).geometry;
    await changeBranch(page,act,'d3');
    const card=notice(frame);await card.locator('[data-linked-locate]').waitFor();
    await settle(frame); await shot(page,view+'-notice');
    const covered=(await body.evaluate(cameraGeometry,view)).covered;
    await act(card.locator('[data-linked-locate]'));
    await page.waitForFunction(()=>LightingSelection.snapshot().located);
    await settle(frame);await shot(page,view+'-located');
    const afterFit=await body.evaluate(cameraGeometry,view);
    if(mobile&&view==='layout')await tapBlankPlan(page,frame);
    else await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!LightingSelection.snapshot().located);
    await settle(frame);await shot(page,view==='layout'?'':view+'-cancel');
    const after=(await body.evaluate(cameraGeometry,view)).geometry;
    if(!Object.values(initial).some(Boolean))errors.push(view+' 未量到原始實體或縮圖');
    for(const tag of covered)errors.push(view+' 變更提示蓋到 '+tag);
    for(const tag of afterFit.covered)errors.push(view+' 定位提示蓋到 '+tag);
    for(const tag of afterFit.clipped)errors.push(view+' 定位後重要設備仍裁切：'+tag);
    for(const issue of changedParts(initial,after))errors.push(view+' 取消定位後 '+issue);
    if(view==='layout'||view==='space'){
      // A generic "reset to default" would seem to restore a first-open view.
      // The next journey must preserve a deliberately different user camera.
      await act(frame.locator(view==='layout'?'#zoom-in':'#space-rotate-right'));
      await settle(frame);
      const manual=(await body.evaluate(cameraGeometry,view)).geometry;
      if(!changedParts(after,manual).length)errors.push(view+' 手動調整視角應實際改變畫面');
      await changeBranch(page,act,'d2');
      await act(card.locator('[data-linked-locate]'));
      await page.waitForFunction(()=>LightingSelection.snapshot().located);
      await settle(frame);await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!LightingSelection.snapshot().located);
      await settle(frame);
      const restored=(await body.evaluate(cameraGeometry,view)).geometry;
      for(const issue of changedParts(manual,restored))errors.push(view+' 原本手動視角 '+issue);
    }
    if(view==='layout'||view==='space'||view==='simulator'&&!mobile){
      await changeBranch(page,act,view==='simulator'?'d2':'d3');
      await act(card.locator('[data-linked-locate]'));
      await page.waitForFunction(()=>LightingSelection.snapshot().located);
      await settle(frame);
      const control={layout:'#zoom-in',space:'#space-rotate-right',simulator:'#circuit-zoom-in'}[view];
      await act(frame.locator(control));await settle(frame);
      const manual=(await body.evaluate(cameraGeometry,view)).geometry;
      await page.keyboard.press('Escape');await page.waitForFunction(()=>!LightingSelection.snapshot().located);
      await settle(frame);
      const cleared=(await body.evaluate(cameraGeometry,view)).geometry;
      for(const issue of changedParts(manual,cleared))errors.push(view+' 定位後的手動視角被取消覆寫：'+issue);
    }
    if(view==='simulator'&&mobile){
      const error=await checkScrolledCircuit(page,frame,act);
      if(error>2)errors.push('接線圖取消定位時離開手指剛捲到的區域 '+Math.round(error)+' px');
    }
    if(view==='layout'){
      const beforeSwitch=(await body.evaluate(cameraGeometry,view)).geometry;
      await changeBranch(page,act,'d2');await act(card.locator('[data-linked-locate]'));
      await page.waitForFunction(()=>LightingSelection.snapshot().located);await settle(frame);
      await navigate(page,'space',act);
      // No extra click to focus the destination: Escape is the next real user action.
      await page.keyboard.press('Escape');await page.waitForFunction(()=>!LightingSelection.snapshot().located);
      await navigate(page,'layout',act);await settle(frame);
      for(const issue of changedParts(beforeSwitch,(await body.evaluate(cameraGeometry,view)).geometry))errors.push('跨頁取消定位後 '+issue);
    }
    await page.context().close();
  }
  assert.deepEqual(errors,[],'四頁定位與取消的實際圖面');
}

module.exports.cases=[
  {id:'R3',title:'房間換路後真正復原、從提示重做',run:replayBranch},
  {id:'R10',title:'四頁定位提示避開元件、取消還原原畫面',run:locateRestore},
  {id:'R14',title:'分路選項標明目前房間的盞數',run:roomQuantity},
  {id:'R15',title:'初次焦點、操作說明與相對時間、空房的分路',run:historyPresentation}
];
