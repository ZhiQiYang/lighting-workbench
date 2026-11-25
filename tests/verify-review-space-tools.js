// Real room-view controls, camera movement, render output, and stage/history isolation.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');
const keys = ['space-rotate-left','space-rotate-right','space-pan-mode','space-reset-view','space-display-toggle'];
const labels = ['左轉','右轉','平移','重設視角','顯示'];

async function touchSequence(client, initial, movements) {
  const points = coords=>coords.map(([x,y],id)=>({x:Math.round(x),y:Math.round(y),id,radiusX:3,radiusY:3}));
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(initial)});
  for (const coords of movements)
    await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(coords)});
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
}
async function centered(control) {
  return control.evaluate(el=>{
    const box=el.getBoundingClientRect(), hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
    return {x:box.x,y:box.y,right:box.right,bottom:box.bottom,w:box.width,h:box.height,hit:el.contains(hit)};
  });
}
async function checkMobileSizing(s) {
  const issues=await s.locator('body').evaluate(body=>{
    const errors=[];
    for (const root of body.querySelectorAll('#space-viewport,#space-power-bar')) {
      for (const el of root.querySelectorAll('button,summary,input,select')) {
        const b=el.getBoundingClientRect();
        if (b.width && b.height && (b.width<44 || b.height<44 || b.left<0 || b.right>innerWidth+.5))
          errors.push((el.id||el.textContent.trim())+' '+b.width+'×'+b.height);
      }
      const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      while(walk.nextNode()) {
        const t=walk.currentNode,p=t.parentElement;
        if (!t.textContent.trim() || p.closest('svg') || !p.getClientRects().length) continue;
        const css=getComputedStyle(p);
        if(css.visibility==='visible' && Number.parseFloat(css.fontSize)<12) errors.push(t.textContent.trim()+' '+css.fontSize);
      }
    }
    return errors;
  });
  assert.deepEqual(issues,[],'手機可見工具、段位、面板按鈕和文字須符合 H17');
}
async function exercise(page,mobile) {
  const act=el=>mobile?el.tap():el.click();
  await act(page.locator('[data-start-project="demo"]'));
  const s=await navigate(page,'space',act);
  await s.locator('#space-scene svg').first().waitFor();
  const by=id=>s.locator('#'+id);
  const floor=s.locator('#space-scene path[data-space-part="floor"]').first();
  const geometry=()=>floor.getAttribute('d');
  const history=()=>page.evaluate(()=>LightingProjectHost.getHistory());
  const initialHistory=await history();
  const bar=await centered(by('space-power-bar'));
  assert.ok(Math.abs(bar.bottom-page.viewportSize().height)<3,'段位列須在螢幕底端：'+JSON.stringify(bar));
  const rects=[];
  for(let i=0;i<keys.length;i++){
    const c=by(keys[i]),label=await c.innerText();
    assert.ok(label.includes(labels[i]),keys[i]+' 缺乏可見「'+labels[i]+'」文字');
    const box=await centered(c);
    assert.ok(box.w>=44 && box.h>=(mobile?52:44) && box.hit,keys[i]+' 工具尺寸/命中 '+JSON.stringify(box));
    assert.ok(box.bottom<=bar.y+1,'工具和段位列相交');
    rects.push(box);
  }
  assert.ok(rects.every((b,i)=>i===0||b.x>=rects[i-1].right-1),'五鍵順序');
  if(mobile){
    await checkMobileSizing(s);
    assert.ok(Math.max(...rects.map(b=>b.w))-Math.min(...rects.map(b=>b.w))<2,'五鍵等寬');
    assert.ok(Math.abs(rects[4].bottom-bar.y)<12,'手機工具列必須緊接段位列上方');
    assert.equal(await s.locator('html').evaluate(el=>el.scrollWidth<=390),true);
    const minus=await centered(by('space-zoom-out')),plus=await centered(by('space-zoom-in'));
    assert.ok(Math.abs(minus.x-plus.x)<1 && plus.y>=minus.bottom,'手機縮放需直排');
  }
  const modes=s.locator('#space-view-modes [data-space-mode]');
  assert.deepEqual(await modes.allTextContents(),['3D','平面','牆面正視']);
  for(const mode of ['plan','elevation','3d']){
    const choice=by('space-view-modes').locator('[data-space-mode="'+mode+'"]');
    await act(choice);
    assert.equal(await choice.getAttribute('aria-pressed'),'true');
  }
  const start=await geometry();
  await act(by('space-rotate-left'));assert.notEqual(await geometry(),start,'左轉必須改變投影');
  await act(by('space-rotate-right'));assert.equal(await geometry(),start,'左右同量回到原投影');
  if(mobile){
    const client=await page.context().newCDPSession(page);
    try{
      const viewport=await by('space-scene').boundingBox(),x=viewport.x+viewport.width*.45,y=viewport.y+viewport.height*.56;
      const waitForMovement=()=>page.waitForFunction(start=>document.querySelector('#space-frame').contentDocument.querySelector('#space-scene path[data-space-part="floor"]').getAttribute('d')!==start,start);
      async function rotateWithFinger(){
        await touchSequence(client,[[x,y]],[[[x+14,y+3]],[[x+34,y+7]],[[x+55,y+12]]]);
        await waitForMovement();
      }
      await rotateWithFinger();
      await act(by('space-reset-view'));
      assert.equal(await geometry(),start,'手機單指旋轉後，第一次點重設視角應還原地板投影');
      const pan=by('space-pan-mode');
      assert.equal(await pan.getAttribute('aria-pressed'),'false');
      const panTaps=await pan.evaluateHandle(button=>{
        const record={count:0,controller:new AbortController()};
        button.addEventListener('click',()=>{record.count++;},{signal:record.controller.signal});
        return record;
      });
      try{
        await rotateWithFinger();
        await act(pan);
        assert.equal(await panTaps.evaluate(record=>record.count),1,'手機單指旋轉後，第一次點平移應只觸發一次');
        assert.equal(await pan.getAttribute('aria-pressed'),'true','第一次點平移應切換到平移模式');
      }finally{
        await panTaps.evaluate(record=>record.controller.abort());
        await panTaps.dispose();
      }
      await act(by('space-reset-view'));
      assert.equal(await geometry(),start,'進入平移模式後，重設視角應還原地板投影');
      const pos=()=>floor.evaluate(path=>{const b=path.getBBox();return [b.x,b.y,b.width,b.height];});
      const a=await pos();
      await touchSequence(client,[[x,y]],[[[x+10,y+4]],[[x+35,y+10]],[[x+52,y+16]]]);
      await waitForMovement();
      const b=await pos();assert.ok(b[0]>a[0]+20 && Math.abs(b[2]-a[2])<2,'平移應移動畫面而保留比例');
      await touchSequence(client,[[x-24,y],[x+24,y]],[[[x-31,y],[x+31,y]],[[x-46,y],[x+46,y]],[[x-55,y],[x+55,y]]]);
      assert.ok(parseInt(await by('space-zoom-value').textContent())>125,'雙指張開應拉近模型');
      await act(by('space-reset-view'));assert.equal(await geometry(),start,'手機雙指縮放後，第一次點重設視角應還原地板投影');
    }finally{await client.detach();}
  }else{
    await act(by('space-zoom-in'));assert.ok(parseInt(await by('space-zoom-value').textContent())>100);
    await act(by('space-reset-view'));assert.equal(await geometry(),start,'桌面放大後重設視角應還原地板投影');
  }
  await act(by('space-help-toggle'));
  const help=by('space-help-panel'),hint=await help.innerText();
  if(mobile){assert.match(hint,/單指旋轉/);assert.match(hint,/雙指縮放/);assert.doesNotMatch(await s.locator('body').innerText(),/Shift|滾輪/);}
  else assert.match(hint,/滑鼠|拖曳/);
  await page.keyboard.press('Escape');await help.waitFor({state:'hidden'});
  const display=by('space-display-panel'),toggle=by('space-display-toggle');
  await act(toggle);await display.waitFor();
  if(mobile) await checkMobileSizing(s);
  assert.ok((await centered(display)).bottom<=bar.y+1,'顯示面板不能遮住段位列');
  for(const [value,opacity] of [['transparent','.2'],['solid','1'],['cutaway',null]]){
    await act(display.locator('[data-ceiling-mode="'+value+'"]'));
    assert.equal(await s.locator('[data-ceiling-mode="'+value+'"]').getAttribute('aria-pressed'),'true');
    const surface=s.locator('#space-scene [data-space-part="ceiling"]');
    if(opacity===null)assert.equal(await surface.count(),0);
    else assert.equal(Number(await surface.first().getAttribute('fill-opacity')),Number(opacity));
  }
  const lamp=s.locator('#space-scene [data-space-lamp="g1"]');
  assert.ok(await lamp.count());
  await act(s.locator('label').filter({has:by('space-show-lamps')}));
  assert.equal(await lamp.count(),0,'關閉崁燈時必須改變真實場景');
  await act(s.locator('label').filter({has:by('space-show-lamps')}));
  assert.ok(await lamp.count());
  const dims=s.locator('#space-scene .space-dimension');
  assert.equal(await dims.count(),0);
  await act(s.locator('label').filter({has:by('space-show-dimensions')}));
  assert.ok(await dims.count());
  assert.match(await toggle.textContent(),/剖視/);
  if(mobile)assert.match(await display.innerText(),/選取牆面[\s\S]*門[\s\S]*窗/);
  await act(by('space-display-near'));assert.ok(parseInt(await by('space-zoom-value').textContent())>100);
  await display.waitFor({state:'hidden'});
  await act(toggle);await page.keyboard.press('Escape');await display.waitFor({state:'hidden'});
  assert.ok(await toggle.evaluate(el=>el===document.activeElement));
  await act(s.locator('#space-stage-buttons button').nth(1));
  assert.deepEqual(await history(),initialHistory,'視角、顯示、說明或切段位不能寫歷程');
}

async function exerciseNotice(page,mobile) {
  const act=el=>mobile?el.tap():el.click();
  async function editLayoutAndReturn() {
    const layout=await navigate(page,'layout',act);
    await act(layout.locator('#geometry-open'));
    const dialog=layout.locator('dialog[open]:has([data-ge-tab="room"])');
    await act(dialog.locator('[data-ge-tab="room"]'));
    const width=dialog.locator('[data-ge-field="width"]'),next=Number(await width.inputValue())+1;
    await width.fill(String(next));await act(dialog.locator('[data-ge-action="apply"]'));
    await page.waitForFunction(value=>LightingProjectHost.get().layout.room.width===value,next);
    const space=await navigate(page,'space',act);
    await space.locator('[data-linked-notice]').waitFor();
    return space;
  }
  async function hitCheck(space,displayOpen) {
    const result=await space.locator('body').evaluate(async(body,expanded)=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const doc=body.ownerDocument,note=doc.querySelector('[data-linked-notice]');
      const box=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round);};
      const active=note && note.getClientRects().length && getComputedStyle(note).visibility==='visible';
      const blocked=[];
      const selectors=['#space-view-modes button','#space-help-toggle','#space-room-inspect','.space-view-actions > button','#space-power-bar button'];
      if(expanded)selectors.push('#space-display-panel button','#space-display-panel label');
      else selectors.push('.zoom-tools button');
      for(const target of doc.querySelectorAll(selectors.join(','))){
        const b=target.getBoundingClientRect();
        if (!b.width || !b.height || target.disabled) continue;
        const hit=doc.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
        if (!target.contains(hit)) blocked.push({
          target:target.id||target.dataset.spaceMode||target.dataset.ceilingMode||target.textContent.trim(),
          rect:box(target),hit:hit?.id||hit?.tagName,notice:!!hit?.closest('[data-linked-notice],[data-history-notice]')
        });
      }
      return {active:Boolean(active),notice:active?box(note):null,blocked};
    },displayOpen);
    assert.ok(result.active,'必須在真實跨頁提示仍可見時測量');
    assert.deepEqual(result.blocked,[],(displayOpen?'展開顯示時':'編輯後切到建模時')+'按鈕中心被遮擋 '+JSON.stringify(result));
  }
  async function activateDuringNotice(control) {
    await control.evaluate(el=>el.addEventListener('pointerdown',()=>{
      const card=el.ownerDocument.querySelector('[data-linked-notice]');
      el.dataset.noticeAtPointerDown=String(Boolean(card?.getClientRects().length));
    },{once:true,capture:true}));
    await act(control);
    assert.equal(await control.getAttribute('data-notice-at-pointer-down'),'true','按鍵必須在提示自動消失前直接命中');
  }
  let space=await editLayoutAndReturn();
  await hitCheck(space,false);
  await activateDuringNotice(space.locator('#space-room-inspect'));
  await space.locator('#space-inspector').waitFor();
  await act(space.locator('#space-inspector-close'));
  space=await editLayoutAndReturn();
  await activateDuringNotice(space.locator('#space-display-toggle'));
  await space.locator('#space-display-panel').waitFor();
  await hitCheck(space,true);
  await act(space.locator('#space-display-close'));
}
async function run(file){
  const browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false]){
      const context=await browser.newContext(contextOptions(mobile));
      try{
        const page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(35000);
        await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
        await exercise(page,mobile);
        await exerciseNotice(page,mobile);
        checks.push(true);console.log('PASS 8.11s',mobile?'390×844 觸控':'1440×900','工具列、圖面操作、顯示、段位與跨頁提示命中');
      }catch(e){checks.push(false);console.error('FAIL 8.11s',mobile?'手機':'桌面',e.stack.split('\n').slice(0,6).join('\n'));}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={exercise,exerciseNotice};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
