// Q5 W7–W10. Exercise the actual drawing after edits, including undo across views.
const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {navigate,overview,manager} = require('./verify-review-unassigned');

// All rectangles and lamp centres are in the drawing iframe's CSS pixels.
function drawingGeometry(svg) {
  const rect = n => {
    const {left,top,right,bottom,width,height}=n.getBoundingClientRect();
    return {left,top,right,bottom,width,height};
  };
  const centre = r => ({x:(r.left+r.right)/2,y:(r.top+r.bottom)/2});
  const visible = n => n.checkVisibility() && n.getBoundingClientRect().width && n.getBoundingClientRect().height;
  const overlap = (a,b) => Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*
    Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
  const wall=svg.querySelector('path[data-room]'), toWall=wall.getScreenCTM().inverse();
  const contains = (x,y) => wall.isPointInFill(new DOMPoint(x,y).matrixTransform(toWall));
  const buttons=[...document.querySelectorAll('.canvas-tools button,.canvas-legend [data-legend-toggle]')].filter(visible)
    .map(n=>({name:n.innerText.trim()||n.title,legend:n.hasAttribute('data-legend-toggle'),box:rect(n)}));
  const groups=[...svg.querySelectorAll('[data-item^="lamp:"]')];
  const lamps=groups.map(n=>({id:n.dataset.item.slice(5),...centre(rect(n.querySelector('[data-fixture="lens"]')))}));
  const pinTexts=[...svg.querySelectorAll('[data-item="ic:ic"] [data-model-label],[data-item="ic:ic"] [data-pin-label]')];
  const ic=pinTexts.filter(visible).map(n=>({port:n.dataset.pinLabel||'model',text:n.textContent,box:rect(n)}));
  const nameFaults=[], icFaults=[], cards=[];
  for (const [i,group] of groups.entries()) {
    const lamp=lamps[i],name=group.querySelector('[data-lamp-name]');
    // Include the pin/status line and painted name backgrounds in the card.
    const ink=[...group.querySelectorAll('[data-lamp-name],[data-name-backing],[data-lamp-pins],[data-lamp-status],[data-lamp-assignment]')].filter(visible);
    if (!name || !visible(name) || !ink.length) {nameFaults.push(lamp.id+' 沒有顯示燈名');continue;}
    const pieces=ink.map(rect), box={left:Math.min(...pieces.map(r=>r.left)),top:Math.min(...pieces.map(r=>r.top)),
      right:Math.max(...pieces.map(r=>r.right)),bottom:Math.max(...pieces.map(r=>r.bottom))};
    const association=(bounds,role)=>{
      const c=centre(bounds),ranked=lamps.map(l=>({id:l.id,d:Math.hypot(l.x-c.x,l.y-c.y)})).sort((a,b)=>a.d-b.d);
      const own=ranked.find(l=>l.id===lamp.id),other=ranked.find(l=>l.id!==lamp.id);
      if(other && own.d>=other.d-.01)nameFaults.push(lamp.id+' '+role+'離自己 '+own.d.toFixed(1)+'px，離 '+other.id+' '+other.d.toFixed(1)+'px');
      return {nearest:ranked[0],ownDistance:own.d};
    };
    const whole=association(box,'整張名卡');
    // A nearby return label must not make a distant fixture name pass. In the
    // 8×3 room the former g6 name sat next to g5 while the union still passed.
    const title=association(rect(name),'名稱「'+name.textContent+'」');
    const descriptions=[...group.querySelectorAll('text[data-lamp-pins],text[data-lamp-status],g[data-lamp-assignment] text')].filter(visible);
    const detailRows=descriptions.flatMap(n=>n.querySelector('tspan')?[...n.querySelectorAll('tspan')]:[n]);
    const details=detailRows.map(n=>({text:n.textContent,...association(rect(n),'接線或狀態「'+n.textContent+'」')}));
    const outside=[[box.left,box.top],[box.right,box.top],[box.left,box.bottom],[box.right,box.bottom]].some(([x,y])=>!contains(x,y));
    if(outside)nameFaults.push(lamp.id+' 名卡超出牆線');
    for(const button of buttons)if(overlap(box,button.box)>.5)nameFaults.push(lamp.id+' 名卡和 '+button.name+' 重疊');
    for(const label of ic)if(pieces.some(p=>overlap(p,label.box)>.5))icFaults.push(lamp.id+' 名卡蓋到 '+label.port+' '+label.text);
    cards.push({id:lamp.id,name:name.textContent,box,...whole,title,details,outside});
  }
  const noticeFaults=[], notices=[];
  const protectedLabels=[...svg.querySelectorAll('[data-item="ic:ic"] text,[data-item="box:box"] text')].filter(visible);
  const idsWithFlags=['[data-equipment-art="controller"]','[data-item="box:box"] > rect[stroke]:not([fill="none"])'];
  const equipment=idsWithFlags.map(s=>svg.querySelector(s)).filter(Boolean);
  for(const n of [...document.querySelectorAll('#linked-selection,[data-history-notice]')].filter(visible)){
    const box=rect(n);
    notices.push({text:n.innerText,box});
    for(const label of protectedLabels.concat(equipment)){
      if(overlap(box,rect(label))>.5)noticeFaults.push(n.textContent.trim().slice(0,20)+' 蓋住 '+(label.textContent.trim()||label.dataset.equipmentArt||'接線盒'));
    }
  }
  return {lamps,cards,ic,buttons,notices,nameFaults,icFaults,noticeFaults};
}

async function demo(f) {
  await f.page.goto(f.url,{waitUntil:'domcontentloaded'});
  await f.act(f.page.locator('[data-start-project=demo]'));
  await f.plan.locator('[data-lamp-name="g6"]').waitFor();
}

async function geometry(f,label) {
  await f.plan.evaluate(async node=>{
    await node.ownerDocument.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const result=await f.plan.evaluate(drawingGeometry);
  f.log[label]=result;
  f.log.drawing=await f.plan.evaluate(svg=>{
    const bounds=svg.getBoundingClientRect();
    return {viewBox:svg.getAttribute('viewBox'),camera:svg.querySelector('#plan-scene')?.getAttribute('transform'),
      width:bounds.width,height:bounds.height,layout:parent.LightingProjectHost.get().layout};
  });
  await f.shot(label);
  return result;
}

async function removeSecond(f) {
  await f.act(f.plan.locator('[data-item="lamp:g2"] [data-fixture=lens]'));
  await f.act(f.layout.locator('[data-direct-action=item-details]:visible').first());
  const dialog=f.layout.locator('#component-dialog[open]');
  await f.act(dialog.locator('[data-remove-lamp-info] > summary'));
  await f.act(dialog.locator('button[data-action=remove-lamp]'));
  await f.plan.locator('[data-item="lamp:g2"]').waitFor({state:'detached'});
}

async function arrange(f,kind) {
  await f.act(f.layout.locator('#geometry-open'));
  const editor=f.layout.locator('#geometry-editor[open]');
  await f.act(editor.locator('[data-ge-tab=room]'));
  if(kind==='8x3'){
    await editor.locator('[data-ge-field=width]').fill('8');
    await editor.locator('[data-ge-field=depth]').fill('3');
  }
  if(kind==='slant'){
    await f.act(editor.locator('[data-ge-action=shape-custom]'));
    const corner=editor.locator('[data-ge-vertex="1"]');
    await corner.scrollIntoViewIfNeeded();
    const a=await corner.boundingBox(),b=await editor.locator('[data-ge-vertex="0"]').boundingBox();
    const x=a.x+a.width/2,y=a.y+a.height/2,end=x-(a.x-b.x)*.29;
    if(f.mobile){
      const client=await f.page.context().newCDPSession(f.page);
      const touch=(type,point)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:point==null?[]:[{x:point,y,id:1,radiusX:2,radiusY:2}]});
      try {
        await touch('touchStart',x);
        for(let i=1;i<=8;i++)await touch('touchMove',x+(end-x)*i/8);
        await touch('touchEnd');
      } finally {await client.detach();}
    }else{
      await f.page.mouse.move(x,y); await f.page.mouse.down();
      await f.page.mouse.move(end,y,{steps:8}); await f.page.mouse.up();
    }
  }
  await f.act(editor.locator('[data-ge-tab=layout]'));
  if(kind==='24'){
    await editor.locator('[data-ge-field="x.count"]').fill('6');
    await editor.locator('[data-ge-field="y.count"]').fill('4');
    await editor.locator('[data-ge-field="y.count"]').press('Tab');
  }
  const confirm=editor.locator('[data-ge-action=review-removal]');
  if(await confirm.isVisible())await f.act(confirm);
  await f.act(editor.locator('[data-ge-action=apply]'));
  await editor.waitFor({state:'hidden'});
  const state=await f.page.evaluate(()=>{
    const p=LightingProjectHost.get();return {room:p.layout.room,count:p.layout.lamps.length};
  });
  if(kind==='8x3')assert.deepEqual([state.room.width,state.room.depth],[8,3]);
  if(kind==='24')assert.equal(state.count,24,'必須確實新增到六欄四排');
  if(kind==='slant'){
    const pts=state.room.outline;
    assert.ok(pts.some((p,i)=>{const q=pts[(i+1)%pts.length];return Math.abs(p.x-q.x)>.5 && Math.abs(p.y-q.y)>.5;}),'實際套用的房間應有斜牆');
  }
}

async function fourUndos(f) {
  const {page,act}=f;
  const snapshot=()=>page.evaluate(()=>{
    const p=LightingProjectHost.get();return {lamps:p.layout.lamps,wires:p.layout.wires,height:p.roomModel.height,
      branch:p.panel.devices.find(n=>n.id==='d2').on,cursor:LightingProjectHost.getHistory().cursor};
  });
  const start=await snapshot();
  await removeSecond(f);
  const afterDelete=await snapshot();
  assert.equal(afterDelete.lamps.length,start.lamps.length-1);
  const simulator=await navigate(page,'simulator',act);
  await act(simulator.locator('#board [data-edit-lamp=g1] .lamp-card'));
  const drawer=simulator.locator('#lamp-inline-tools:visible');
  await act(drawer.locator('#lamp-start-rewire'));
  await act(drawer.locator('[data-inline-return=open]'));
  await act(drawer.locator('#lamp-apply-rewire'));
  const afterWire=await snapshot();
  assert.ok(afterDelete.wires.some(w=>[w.from,w.to].includes('lamp:g1:b')) &&
    !afterWire.wires.some(w=>[w.from,w.to].includes('lamp:g1:b')));
  await act(drawer.locator('#lamp-inline-dismiss'));
  const space=await navigate(page,'space',act),height=space.locator('#space-room-height');
  if(!await height.isVisible())await act(space.locator('#space-room-inspect'));
  if(!await height.isVisible())await act(space.locator('#space-room-tab'));
  const value=start.height===2.8?2.6:2.8;
  await height.fill(String(value));
  await act(space.locator('#space-settings-apply'));
  await page.waitForFunction(h=>LightingProjectHost.get().roomModel.height===h,value);
  const afterHeight=await snapshot();
  if(await space.locator('#space-inspector-close').isVisible())await act(space.locator('#space-inspector-close'));
  const panel=await navigate(page,'panel',act),list=await overview(page,act);
  if(f.mobile){
    const card=list.locator('[data-device-card="d2"]'),heading=card.locator('[data-mobile-device="d2"]');
    if(await heading.getAttribute('aria-expanded')!=='true')await act(heading);
    await act(card.locator('#panel-toggle-selected:visible'));
  }else{
    await act(list.locator('[data-select-part="d2"]').first());
    await act(panel.locator('#panel-toggle-selected:visible'));
  }
  const changed=await snapshot();
  assert.notEqual(changed.branch,start.branch);
  assert.equal(changed.cursor,start.cursor+4,'四個分頁各寫入一筆實際變更');
  f.log.edits=[start,afterDelete,afterWire,afterHeight,changed].map(s=>({
    lights:s.lamps.length,wires:s.wires.length,height:s.height,branch:s.branch,cursor:s.cursor
  }));
  const results=[];
  for(let i=1;i<=4;i++){
    const visible=page.locator('iframe:visible').first();
    await act(visible.contentFrame().locator('[data-workbench-header] [data-history-undo]'));
    await page.waitForFunction(wanted=>LightingProjectHost.getHistory().cursor===wanted,start.cursor+4-i);
    results.push(await page.locator('iframe:visible').first().getAttribute('id'));
  }
  f.log.undoViews=results;
  await page.locator('#layout-frame').waitFor();
  await f.plan.locator('[data-lamp-name="g2"]').waitFor();
  assert.deepEqual(await snapshot(),start,'完整恢復各頁的四筆操作');
}

async function w7(f,scenario) {
  await demo(f);
  if(scenario==='four-undos')await fourUndos(f);
  if(scenario==='8x3')await arrange(f,'8x3');
  const result=await geometry(f,scenario);
  assert.equal(result.cards.length,result.lamps.length);
  assert.equal(result.cards.length,6);
  assert.deepEqual(result.cards.map(c=>c.name.trim()),Array.from({length:6},(_,i)=>'燈具 '+(i+1)),
    '六盞示範的名稱應逐盞完整顯示');
  assert.ok(result.buttons.some(b=>b.legend && b.name.includes('圖例') && b.box.width>0 && b.box.height>0),'應量到目前可見的圖例按鈕');
  assert.deepEqual(result.nameFaults,[],'名卡歸屬、房間牆線與工具列');
  if(f.mobile && scenario==='8x3'){
    f.log.compactLampDetails=[];
    for(const [index,source] of ['藍輸出','黃輸出','白輸出','藍輸出','黃輸出','白輸出'].entries()){
      const number=index+1,id='g'+number;
      if(await f.plan.locator('[data-lamp-pins="'+id+'"]').isVisible())continue;
      const name=f.plan.locator('[data-lamp-name="'+id+'"]');
      const bounds=await name.boundingBox();
      assert.ok(bounds && bounds.width>0 && bounds.height>0,'緊湊燈名應可直接點選');
      await f.page.touchscreen.tap(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
      const drawer=f.layout.locator('#layout-drawer[data-lamp-context]');
      const heading=drawer.locator('.context-heading:visible');
      await heading.waitFor();
      assert.equal((await heading.locator('strong').innerText()).trim(),'燈具 '+number);
      const summary=heading.locator('span:visible');
      const text=(await summary.innerText()).trim();
      assert.ok(text.includes('A：'+source+' · B：N'),id+' 工具卡須顯示自己的兩端接線，實際為 '+text);
      const exposed=await summary.evaluate(node=>{
        const doc=node.ownerDocument,range=doc.createRange(),box=node.getBoundingClientRect();
        range.selectNodeContents(node);
        const lines=[...range.getClientRects()];
        return lines.length>0 && lines.every(r=>r.width>0 && r.left>=box.left-1 && r.right<=box.right+1 &&
          [r.left+1,(r.left+r.right)/2,r.right-1].every(x=>node.contains(doc.elementFromPoint(x,(r.top+r.bottom)/2))));
      });
      assert.ok(exposed,id+' 接線摘要應實際露出');
      f.log.compactLampDetails.push({id,text,exposed});
      await f.shot('compact-'+id);
      await f.act(drawer.locator('#layout-drawer-close'));
      await drawer.waitFor({state:'hidden'});
    }
  }
}

async function w8(f,scenario) {
  await demo(f);
  await arrange(f,scenario);
  const result=await geometry(f,scenario);
  assert.ok(result.lamps.length>0,'應量到此房間的實際燈面');
  assert.equal(result.cards.length,scenario==='24'?24:result.lamps.length);
  assert.deepEqual(result.nameFaults,[],'密集與斜牆配置的名稱、接線及整卡應靠近本燈、留在牆內並避開工具');
  const names=result.ic.map(t=>t.port).sort();
  assert.deepEqual(names,['ic:blue','ic:common','ic:neutral','ic:red','ic:white','ic:yellow','model'].sort());
  for(const [id,word] of [['ic:red','紅'],['model','IC'],['ic:neutral','COM']]){
    const actual=result.ic.find(t=>t.port===id);
    assert.equal(actual.text.trim(),word,'必須量到 IC 上排的 '+word);
    assert.ok(actual.box.width>0 && actual.box.height>0,'IC 上排的 '+word+' 必須有實際印刷範圍');
  }
  assert.deepEqual(result.icFaults,[],'每一個 IC 字和端名均應可讀');
}

function noticeExposure(svg) {
  const issues=[], sample=[];
  const junction=[...svg.querySelectorAll('[data-item="box:box"] text')].find(n=>n.textContent.trim()==='接線盒');
  const red=svg.querySelector('[data-item="ic:ic"] [data-pin-label="ic:red"]');
  const model=svg.querySelector('[data-item="ic:ic"] [data-model-label]');
  const com=svg.querySelector('[data-item="ic:ic"] [data-pin-label="ic:neutral"]');
  for(const [name,label] of [['接線盒',junction],['紅',red],['IC',model],['COM',com]]){
    if(!label || label.textContent.trim()!==name ||
       !label.checkVisibility({opacityProperty:true,visibilityProperty:true}) || !label.getNumberOfChars()){
      issues.push('缺少可見的 '+name);
      continue;
    }
    const box=label.getBoundingClientRect(), m=label.getScreenCTM();
    // A nonzero SVG text box can still be clipped by the canvas or by a
    // scroll container. Require the whole text to fit in its painted viewport.
    const clip={left:0,top:0,right:innerWidth,bottom:innerHeight};
    for(let ancestor=label.parentElement;ancestor;ancestor=ancestor.parentElement){
      const css=getComputedStyle(ancestor), r=ancestor.getBoundingClientRect();
      if(/hidden|clip|scroll|auto/.test(css.overflowX)){
        clip.left=Math.max(clip.left,r.left);clip.right=Math.min(clip.right,r.right);
      }
      if(/hidden|clip|scroll|auto/.test(css.overflowY)){
        clip.top=Math.max(clip.top,r.top);clip.bottom=Math.min(clip.bottom,r.bottom);
      }
    }
    if(!box.width || !box.height || box.left<clip.left-.5 || box.top<clip.top-.5 ||
       box.right>clip.right+.5 || box.bottom>clip.bottom+.5)issues.push(name+' 被圖框或視窗裁切');
    const charHits=[];
    for(let i=0;i<label.getNumberOfChars();i++){
      const glyph=label.getExtentOfChar(i);
      const p=new DOMPoint(glyph.x+glyph.width/2,glyph.y+glyph.height/2).matrixTransform(m);
      const hit=document.elementFromPoint(p.x,p.y);
      const frame=window.frameElement, outer=frame.getBoundingClientRect();
      const parentHit=parent.document.elementFromPoint(outer.left+frame.clientLeft+p.x,outer.top+frame.clientTop+p.y);
      const tl=new DOMPoint(glyph.x,glyph.y).matrixTransform(m);
      const br=new DOMPoint(glyph.x+glyph.width,glyph.y+glyph.height).matrixTransform(m);
      const shiftX=outer.left+frame.clientLeft+parent.scrollX,shiftY=outer.top+frame.clientTop+parent.scrollY;
      const area={left:tl.x+shiftX,top:tl.y+shiftY,right:br.x+shiftX,bottom:br.y+shiftY};
      charHits.push({char:name[i],area,hit:hit?.id||hit?.tagName,insidePlan:svg.contains(hit),frameOnTop:parentHit===frame});
      if(!svg.contains(hit) || parentHit!==frame)issues.push(name+' 的 '+name[i]+' 前方有遮罩或工具列');
    }
    sample.push({name,clip,charHits});
  }
  const viewport=window.visualViewport, outer=parent.visualViewport;
  return {sample,issues,viewport:{scrollY,outerScrollY:parent.scrollY,scale:viewport.scale,
    outerScale:outer.scale,offsetTop:viewport.offsetTop,outerOffsetTop:outer.offsetTop,
    dpr:devicePixelRatio,zoom:document.querySelector('#zoom-in')?.parentElement.innerText,
    viewBox:svg.getAttribute('viewBox'),scene:svg.querySelector('#plan-scene')?.getAttribute('transform'),
    active:document.activeElement?.id||document.activeElement?.tagName}};
}

async function visibleGlyphs(page,sample) {
  const glyphs=sample.flatMap(label=>label.charHits.map(g=>({name:label.name,char:g.char,area:g.area})));
  const x=Math.floor(Math.min(...glyphs.map(g=>g.area.left))),y=Math.floor(Math.min(...glyphs.map(g=>g.area.top)));
  const right=Math.ceil(Math.max(...glyphs.map(g=>g.area.right))),bottom=Math.ceil(Math.max(...glyphs.map(g=>g.area.bottom)));
  const options={clip:{x,y,width:right-x,height:bottom-y},type:'png',scale:'css',animations:'disabled'};
  const painted=await page.screenshot(options);
  // Both shots keep the notices, clipping and every other layer in place.
  // Hiding only the lettering should change pixels inside every visible glyph.
  // This also detects a painted overlay with pointer-events:none.
  const hidden=await page.screenshot({...options,style:
    '#plan [data-item="box:box"] text,#plan [data-item="ic:ic"] [data-model-label],'+
    '#plan [data-item="ic:ic"] [data-pin-label="ic:red"],#plan [data-item="ic:ic"] [data-pin-label="ic:neutral"]{visibility:hidden!important}'});
  return page.evaluate(async ({glyphs,x,y,images})=>{
    async function decode(str){
      const bytes=Uint8Array.from(atob(str),c=>c.charCodeAt(0));
      const bmp=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=document.createElement('canvas');
      canvas.width=bmp.width;canvas.height=bmp.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(bmp,0,0);bmp.close();
      return ctx.getImageData(0,0,canvas.width,canvas.height);
    }
    const [on,off]=await Promise.all(images.map(decode));
    return glyphs.map(({name,char,area})=>{
      let changed=0;
      for(let row=Math.max(0,Math.floor(area.top-y));row<Math.min(on.height,Math.ceil(area.bottom-y));row++){
        for(let col=Math.max(0,Math.floor(area.left-x));col<Math.min(on.width,Math.ceil(area.right-x));col++){
          const i=(row*on.width+col)*4;
          if([0,1,2].some(ch=>Math.abs(on.data[i+ch]-off.data[i+ch])>20))changed++;
        }
      }
      return {name,char,changed};
    });
  },{glyphs,x,y,images:[painted.toString('base64'),hidden.toString('base64')]});
}

async function w9(f,scenario) {
  await demo(f);
  if(scenario==='one-room'){
    const list=await manager(f.page,f.act), rooms=await f.page.evaluate(()=>LightingProjectHost.get().rooms);
    await f.act(list.locator('[data-delete-room="'+rooms[1].id+'"]'));
    await f.act(f.page.locator('[data-room-delete-confirm]:visible #room-delete-apply'));
    await list.waitFor({state:'hidden'});
    await f.page.waitForFunction(()=>LightingProjectHost.get().rooms.length===1);
  }
  const original=await f.page.evaluate(()=>LightingProjectHost.get().layout);
  await removeSecond(f);
  await f.act(f.layout.locator('[data-history-notice]:visible [data-history-action=undo]'));
  await f.plan.locator('[data-lamp-name="g2"]').waitFor();
  const locate=f.layout.locator('#linked-selection:visible'), receipt=f.layout.locator('[data-history-notice]:visible');
  await locate.locator('[data-linked-locate]').waitFor();
  const redo=receipt.locator('[data-history-action=redo]');
  await redo.waitFor();
  // Sample the layout as the tap leaves it, while both notices are visible.
  // Moving focus here can change the viewport and the notice timer.
  const exposed=await f.plan.evaluate(noticeExposure);
  const result=await f.plan.evaluate(drawingGeometry);
  f.log.exposure=exposed;
  f.log['local-undo']=result;
  await f.shot('local-undo');
  assert.deepEqual(await f.page.evaluate(()=>LightingProjectHost.get().layout),original);
  assert.match(await locate.innerText(),/燈具\s*2/);
  assert.match(await receipt.innerText(),/已復原/);
  assert.equal(result.notices.length,2,'須在定位與復原兩列同時可見時量測');
  assert.ok(result.notices.some(n=>/定位/.test(n.text)) && result.notices.some(n=>/已復原/.test(n.text)));
  assert.equal(exposed.sample.length,4,'接線盒、紅、IC、COM 都必須有可見文字');
  assert.deepEqual(exposed.issues,[],'設備文字須在真正可見的圖面');
  f.log.glyphPixels=await visibleGlyphs(f.page,exposed.sample);
  assert.deepEqual(f.log.glyphPixels.filter(g=>g.changed===0),[],'定位及復原列顯示時，每個字都要在實際截圖中留下筆畫');
  assert.deepEqual(result.noticeFaults,[],'布局內復原時提示必須讓出 IC 和接線盒');
}

async function w10(f) {
  await demo(f);
  const snapshot=()=>f.page.evaluate(()=>({wires:LightingProjectHost.get().layout.wires,cursor:LightingProjectHost.getHistory().cursor}));
  const original=await snapshot();
  const originalFeed=original.wires.filter(w=>[w.from,w.to].includes('lamp:g2:a'));
  assert.equal(originalFeed.length,1,'示範燈具 2 的 A 端只有一條原線');
  assert.ok([originalFeed[0].from,originalFeed[0].to].includes('ic:yellow'),'示範案由黃色輸出供電，改藍才是實際草稿');
  f.log.originalFeed=originalFeed[0];
  await f.act(f.plan.locator('[data-item="lamp:g2"] [data-fixture=lens]'));
  const drawer=f.layout.locator('#direct-context:visible'),edit=drawer.getByRole('button',{name:'改接線',exact:true});
  const heading=drawer.locator('.context-heading > strong');
  assert.equal((await heading.innerText()).trim(),'燈具 2');
  await f.act(edit);
  const blue=drawer.locator('[data-direct-lamp="g2"][data-direct-source=blue]');
  await f.act(blue);
  assert.equal(await blue.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await snapshot(),original);
  const target=f.plan.locator('[data-item="lamp:g5"] [data-fixture=lens]');
  await f.shot('draft');
  f.log.before=await target.evaluate(n=>{
    const box=n.getBoundingClientRect(), x=box.x+box.width/2,y=box.y+box.height/2;
    const hit=document.elementFromPoint(x,y);
    const overlaps=[], controls=[];
    for(const control of document.querySelectorAll('#layout-drawer,#linked-selection,[data-history-notice]')){
      const r=control.getBoundingClientRect();
      if(!r.width || !r.height)continue;
      controls.push({name:control.id||'操作提示',top:r.top,bottom:r.bottom});
      if(Math.min(r.right,box.right)>Math.max(r.left,box.left)
        && Math.min(r.bottom,box.bottom)>Math.max(r.top,box.top))overlaps.push(control.id||'操作提示');
    }
    return {x,y,hit:hit?.id||hit?.getAttribute('data-fixture')||hit?.tagName,
      handle:hit?.closest('[data-lamp-handle]')?.getAttribute('data-lamp-handle'),
      lamp:hit?.closest('[data-item]')?.getAttribute('data-item'),overlaps,controls};
  });
  const r=await target.boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
  if(f.mobile)await f.page.touchscreen.tap(x,y); else await f.page.mouse.click(x,y);
  await f.shot('select-five');
  assert.deepEqual(await snapshot(),original,'點另盞燈不應寫回未確認的接線');
  assert.equal(f.log.before.handle,undefined,'第五盞燈心被移動把手攔截');
  assert.deepEqual(f.log.before.overlaps,[],'第五盞燈心不能被底卡或提示列遮住');
  assert.equal(f.log.before.lamp,'lamp:g5','第五盞的實際點按區應由該燈接收');
  assert.equal((await heading.innerText()).trim(),'燈具 5','點一次燈心就要在可見抽屜顯示第五盞');
  assert.ok(await edit.isVisible(),'第五盞處於查看模式');
}

const cases={W7:[w7,['demo','four-undos','8x3']],W8:[w8,['24','slant']],W9:[w9,['local','one-room']],W10:[w10,['draft']]};
async function run(file,out,only) {
  if(out)await mkdir(out,{recursive:true});
  const url=pathToFileURL(resolve(file)).href,browser=await chromium.launch();
  let passed=0,failed=0;
  try{
    for(const [id,[check,scenarios]] of Object.entries(cases)){
      if(only && only!==id)continue;
      for(const mobile of [true,false])for(const s of scenarios){
        const prefix=(mobile?'mobile':'desktop')+'-'+id+'-'+s;
        const options=contextOptions(mobile);
        if(mobile && id==='W9')options.deviceScaleFactor=2;
        const context=await browser.newContext(options);
        const page=await context.newPage(),layout=page.frameLocator('#layout-frame');
        const log={},shot=async state=>{
          if(out)await page.screenshot({path:join(out,prefix+'-'+state+'.png'),scale:'css',animations:'disabled'});
        };
        try{
          await check({page,url,layout,plan:layout.locator('#plan'),mobile,act:n=>mobile?n.tap():n.click(),log,shot},s);
          console.log('PASS 8.19-'+id,prefix);passed++;
        }catch(err){
          log.error=err.message;console.error('FAIL 8.19-'+id,prefix,err.message);failed++;
        }finally{
          if(out)await writeFile(join(out,prefix+'.json'),JSON.stringify(log,null,2));
          await context.close();
        }
      }
    }
  }finally{await browser.close();}
  return {passed,failed};
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
