const {constructionPage} = require('./construction-page');
const assert = require('node:assert/strict');

async function dragCorner(page, editor, mobile) {
  const corner = editor.locator('[data-ge-vertex="1"]');
  await corner.scrollIntoViewIfNeeded();
  const [start,left] = await Promise.all([corner,editor.locator('[data-ge-vertex="0"]')].map(n=>n.boundingBox()));
  const x = start.x+start.width/2, y = start.y+start.height/2;
  const end = x-(start.x-left.x)*.29;
  if (mobile) {
    const session = await page.context().newCDPSession(page);
    try {
      const touch = (type,px) => session.send('Input.dispatchTouchEvent',{type,
        touchPoints:px===undefined ? [] : [{x:px,y,id:1,radiusX:2,radiusY:2}]});
      await touch('touchStart',x);
      for(let step=1;step<=8;step++) await touch('touchMove',x+(end-x)*step/8);
      await touch('touchEnd');
    } finally { await session.detach(); }
  } else {
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(end,y,{steps:8});await page.mouse.up();
  }
}

function readDrawing(svg, isSheet) {
  const layout=parent.LightingProjectHost.get().layout;
  const wall=svg.querySelector(isSheet?'polygon':'path[data-room]').getBoundingClientRect();
  const screen=(rect)=>({x:rect.x+rect.width/2,y:rect.y+rect.height/2});
  function meters(p){return {x:(p.x-wall.x)*layout.room.width/wall.width,y:(p.y-wall.y)*layout.room.depth/wall.height};}
  const centers={},wireErrors=[];
  for(const [id,name] of [['ic','控制器'],['box','接線盒']]){
    let body;
    if(isSheet){
      const group=[...svg.querySelectorAll('g')].find(node=>node.firstElementChild?.tagName==='title' && node.firstElementChild.textContent===name);
      body=group.querySelector(':scope > rect');
    } else body=svg.querySelector(id==='ic'?'[data-equipment-art="controller"]':'[data-item="box:box"] > rect[stroke]:not([fill="none"])');
    const rect=body.getBoundingClientRect();
    centers[id]=meters(screen(rect));
    if(isSheet) continue;
    const key=id+':'+id, group=svg.querySelector('[data-item="'+key+'"]');
    const hit=group.querySelector('[data-component-hit]');
    if(hit) {
      const {x,y}=screen(rect),r=hit.getBoundingClientRect();
      if(x<r.left||x>r.right||y<r.top||y>r.bottom)wireErrors.push(key+' 機身不在選取區');
    }
    for(const pin of svg.querySelectorAll('[data-port^="'+id+':"]')){
      const key=pin.dataset.port;
      const ring=pin.querySelector('.potential-ring'),center=screen(ring.getBoundingClientRect());
      if(center.x<rect.left-1||center.x>rect.right+1||center.y<rect.top-1||center.y>rect.bottom+1) wireErrors.push(key+' 端子離開機身');
      for(const wire of layout.wires.filter(w=>w.from===key||w.to===key)){
        const line=svg.querySelector('[data-wire-group="'+wire.id+'"] [data-wire-core],[data-wire-group="'+wire.id+'"] [data-neutral-outline]');
        if(!line) {wireErrors.push(wire.id+' 缺少接線');continue;}
        const p=line.getPointAtLength(wire.from===key?0:line.getTotalLength()).matrixTransform(line.getScreenCTM());
        if(Math.hypot(p.x-center.x,p.y-center.y)>1) wireErrors.push(wire.id+' 未接 '+key);
      }
    }
  }
  return {centers,wireErrors};
}

async function actualDevicePositions({mobile,open,act,shot}) {
  const problems=[];
  for(const mode of ['斜牆','五米']){
    const page=await open();
    await act(page.locator('[data-workbench-welcome-dialog][open] [data-start-project="demo"]'));
    const f=page.frameLocator('#layout-frame'),editor=f.locator('#geometry-editor[open]');
    const state=()=>page.evaluate(()=>({layout:LightingProjectHost.get().layout,cursor:LightingProjectHost.getHistory().cursor}));
    const before=await state();
    await act(f.locator('#geometry-open'));
    await act(editor.locator('[data-ge-tab="room"]'));
    if(mode==='斜牆'){
      await act(editor.locator('[data-ge-action="shape-custom"]'));await dragCorner(page,editor,mobile);
    } else await editor.locator('[data-ge-field="width"]').fill('5');
    const placementTab=editor.locator('[data-ge-tab="layout"]');
    await act(placementTab);
    if(await placementTab.getAttribute('aria-selected')!=='true'){
      problems.push({mode,error:'拖動牆角後第一次觸控未切到排燈'});
      await act(placementTab);
    }
    const count=editor.locator('[data-ge-field="x.count"]');
    await count.fill('2');await count.press('Tab');
    await count.fill('3');await count.press('Tab');
    const review=editor.locator('[data-ge-action="review-removal"]');
    if(await review.isVisible()) {
      await act(review);
      assert.ok(await editor.locator('[data-ge-field="allowRemove"]').isChecked());
    }
    await act(editor.locator('[data-ge-action="apply"]'));await editor.waitFor({state:'hidden'});
    const after=await state();
    assert.equal(after.cursor,before.cursor+1,'尺寸、設備與排燈屬於一次編輯');
    if(mode==='斜牆'){
      const vertices=await f.locator('#plan').evaluate(()=>RoomGeometry.vertices(parent.LightingProjectHost.get().layout.room));
      assert.ok(vertices.some((p,i)=>{const q=vertices[(i+1)%vertices.length];return Math.abs(p.x-q.x)>.5&&Math.abs(p.y-q.y)>.5;}),'實際拖動應形成斜牆');
    } else assert.equal(after.layout.room.width,5);
    assert.deepEqual(after.layout.box,before.layout.box,'兩種改房都不能搬動未受新牆影響的接線盒');
    assert.ok(after.layout.lamps.length>0 && (mode==='五米'?after.layout.lamps.length===6:after.layout.lamps.length<6),'要實際套用排燈和斜牆的移除項目');
    const drawing=await f.locator('#plan').evaluate(readDrawing,false);
    await shot(page,mode+'-布局');
    await act(f.locator('[data-open-construction]:visible'));
    const viewer=constructionPage(page,act),sheet=viewer.root;
    await viewer.choose('room',await page.evaluate(()=>LightingProjectHost.get().activeRoomId));
    const svg=sheet.locator('[data-sheet-room] svg').first();
    await svg.scrollIntoViewIfNeeded();
    const field=await svg.evaluate(readDrawing,true);
    await shot(page,mode+'-施工圖');
    for(const id of ['ic','box']){
      const coord=p=>[p.x,p.y].map(v=>v.toFixed(3)).join(',');
      console.log('S1',mobile?'手機':'桌面',mode,after.layout.lamps.length+'盞',id,'安裝',coord(after.layout[id]),'布局',coord(drawing.centers[id]),'施工',coord(field.centers[id]));
    }
    for(const id of ['ic','box']){
      for(const [view,xy] of [['布局',drawing.centers[id]],['施工圖',field.centers[id]]]){
        const actual=after.layout[id];
        if(Math.hypot(xy.x-actual.x,xy.y-actual.y)>.025)problems.push({mode,id,view,actual:[actual.x,actual.y],drawn:[xy.x,xy.y]});
      }
    }
    problems.push(...drawing.wireErrors.map(error=>({mode,error})));
    await viewer.close();
    await act(f.locator('[data-history-undo]:visible').first());
    const restored=await state();
    assert.equal(restored.cursor,before.cursor);
    assert.deepEqual(restored.layout,before.layout,'單步復原必須同時還原房間、設備、燈與每條導線');
  }
  assert.deepEqual(problems,[],'施工圖、布局機身、選取區及真實導線要與同一安裝點對齊');
}

async function verifyCompactIC(plan) {
  const label=plan.locator('[data-equipment-caption="ic"]');
  assert.ok(await label.isVisible(),'密集燈位要能讀到同一顆 IC 的六個端名');
  const geometry=await plan.evaluate(readDrawing,false);
  assert.deepEqual(geometry.wireErrors,[],'緊湊設備的實線及選取面必須接到機身');
  const install=await plan.evaluate(svg=>svg.ownerDocument.defaultView.parent.LightingProjectHost.get().layout.ic);
  assert.ok(Math.hypot(geometry.centers.ic.x-install.x,geometry.centers.ic.y-install.y)<.025);
  const face=await plan.evaluate(svg=>{
    const center=svg.querySelector('[data-equipment-art="controller"]').getBoundingClientRect();
    const lamps=[...svg.querySelectorAll('[data-fixture="trim"]')].map(g=>{
      const r=g.getBoundingClientRect();
      return {id:g.closest('[data-item]').dataset.item,width:r.width,distance:Math.hypot(r.x+r.width/2-center.x-center.width/2,r.y+r.height/2-center.y-center.height/2)};
    });
    const nearest=lamps.sort((a,b)=>a.distance-b.distance)[0];
    return {lamp:nearest.id,diameter:nearest.width,normal:Math.max(...lamps.map(l=>l.width))};
  });
  console.log('S7 最近燈面',face.lamp,face.diameter.toFixed(1),'px／同圖正常',face.normal.toFixed(1),'px');
  assert.ok(face.diameter>=12 && face.diameter>=face.normal*.70,'緊鄰 IC 的燈面仍須可辨 '+JSON.stringify(face));
  const warning=plan.locator('[data-item="'+face.lamp+'"] > rect[stroke="#b96a29"]');
  assert.equal(await warning.count(),0,'分開的燈面與斜放 IC 不能畫重疊警告');
  const actualOverlap=await plan.evaluate((svg,key)=>{
    const w=svg.ownerDocument.defaultView,state=structuredClone(w.parent.LightingProjectHost.get().layout);
    const lamp=state.lamps.find(lamp=>'lamp:'+lamp.id===key);
    state.ic={x:lamp.x,y:lamp.y};
    const rendered=w.LayoutView.measure(390,state,{height:480,encloseEquipment:true});
    return rendered.overlaps.some(group=>group.includes('ic:ic') && group.includes(key));
  },face.lamp);
  assert.ok(actualOverlap,'真的同一安裝點仍要回報 IC 和該盞燈重疊');
  const details=await label.evaluate(g=>({
    names:[...g.querySelectorAll('[data-pin-label]')].map(t=>t.dataset.pinLabel).sort(),
    minFont:Math.min(...[...g.querySelectorAll('text')].map(t=>parseFloat(getComputedStyle(t).fontSize)*t.getScreenCTM().a)),
    terminals:g.querySelectorAll('[data-port],[data-port-hit],[data-picker-port-hit],[data-wire-core]').length,
    pointerEvents:getComputedStyle(g).pointerEvents
  }));
  assert.deepEqual(details.names,['ic:blue','ic:common','ic:neutral','ic:red','ic:white','ic:yellow']);
  assert.ok(details.minFont>=11.98,'端名須保留可讀字級，實際最小 '+details.minFont+' px');
  assert.equal(details.terminals,0);assert.equal(details.pointerEvents,'none');
  const ic=plan.locator('[data-item="ic:ic"]');
  await ic.focus();
  assert.ok(await ic.evaluate(g=>g.ownerDocument.activeElement===g && g.tabIndex===0),'緊湊設備可取得鍵盤焦點');
}

module.exports={readDrawing,verifyCompactIC,cases:[{id:'S1',title:'斜牆及 5 × 4 m 套用，設備實際安裝位置與施工圖一致',run:actualDevicePositions}]};
