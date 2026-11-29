const assert=require('node:assert/strict');
const {navigate}=require('./verify-review-unassigned');
const {gesture,point}=require('./verify-review-wiring-touch-mode');

const snapshot=page=>page.evaluate(()=>{
  const p=LightingProjectHost.get(),history=LightingProjectHost.getHistory();
  return {room:p.activeRoomId,wires:p.layout.wires,cursor:history.cursor,stage:p.layout.stageIndex};
});
const peer=(wires,port)=>{
  const wire=wires.find(w=>w.from===port||w.to===port);
  return wire && (wire.from===port?wire.to:wire.from);
};
const others=(wires,port)=>wires.filter(w=>w.from!==port&&w.to!==port);
const between=(a,b)=>Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*
  Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));

async function swipeFromPin(page,frame,context,wires){
  const pane=frame.locator('.phone-circuit-scroll');
  const find=()=>pane.evaluate((el,wires)=>{
    const visible=el.getBoundingClientRect(),doc=el.ownerDocument,offset=doc.defaultView.frameElement.getBoundingClientRect();
    const pins=[];
    for(const pin of el.querySelectorAll('.terminal[data-terminal=a]')){
      const r=pin.querySelector('[data-port-hit]').getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      if(y<visible.top+9||y>visible.bottom-12||!pin.contains(doc.elementFromPoint(x,y)))continue;
      const id=pin.dataset.group,port='lamp:'+id+':a',wire=wires.find(w=>w.from===port || w.to===port);
      const output=wire?.from===port?wire.to:wire?.from;
      if(output?.startsWith('ic:'))pins.push({x:x+offset.left,y:y+offset.top,id,output});
    }
    const from=pins.find(p=>pins.some(q=>q.output!==p.output && p.y>q.y+40));
    return from?{from,to:pins.find(q=>q.output!==from.output && from.y>q.y+40)}:null;
  },wires);
  const client=await context.newCDPSession(page);
  let pair,before,after;
  try {
    pair=await find();
    if(!pair){
      const r=await pane.boundingBox();
      const x=r.x+8,y=r.y+r.height*.70;
      await gesture(client,{x,y},{x,y:y-85},0,24);
      await pane.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      pair=await find();
    }
    assert.ok(pair,'圖上必須找到真實可點、分屬不同輸出的兩個 A 端');
    before=await pane.evaluate(el=>el.scrollTop);
    const {from,to}=pair;
    await gesture(client,{x:from.x,y:from.y},{x:to.x,y:to.y},0,16);
    await pane.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    after=await pane.evaluate(el=>el.scrollTop);
  }finally{await client.detach();}
  assert.ok(after>before+10,'從可觸的 A 端上滑應捲動接線圖');
  assert.equal(await frame.locator('#touch-wiring-mode').getAttribute('aria-pressed'),'false');
  return {...pair,before,after};
}

async function editReturnInDrawer(frame,act) {
  const drawer=frame.locator('#lamp-inline-tools');
  await act(drawer.locator('#lamp-start-rewire'));
  await act(drawer.locator('[data-inline-return="open"]'));
  return drawer;
}

async function pickSource(page,frame,mobile,act){
  const pin=frame.locator('#board .terminal[data-group=g4][data-terminal=b]');
  const source=frame.locator('#controller .port[data-source=live]').first();
  if(mobile){
    await act(frame.locator('#add-junction'));
    const id=await page.evaluate(()=>LightingProjectHost.get().layout.junctions.at(-1).id);
    const junction=frame.locator('#board .port[data-junction="'+id+'"]');
    const dismiss=async()=>{
      const close=frame.locator('[data-history-notice]:visible').getByRole('button',{name:'關閉操作提示'});
      if(await close.isVisible())await act(close);
    };
    await dismiss();
    await act(frame.locator('#touch-wiring-mode'));
    for(const entry of [junction,source]){
      await entry.scrollIntoViewIfNeeded();
      const p=await point(entry);
      await page.touchscreen.tap(p.x,p.y);
    }
    await dismiss();
    const base=await snapshot(page),terminal='junction:'+id;
    assert.equal(peer(base.wires,terminal),'box:live','共接點必須有真實火線，才能用來教學診斷');
    for(const entry of [pin,junction]){
      await entry.scrollIntoViewIfNeeded();
      const p=await point(entry);
      await page.touchscreen.tap(p.x,p.y);
    }
    await act(frame.locator('#touch-wire-done'));
    return {terminal,base};
  }else{
    const base=await snapshot(page);
    const a=await point(pin),b=await point(source);
    await page.mouse.move(a.x,a.y);await page.mouse.down();
    await page.mouse.move(b.x,b.y,{steps:14});await page.mouse.up();
    return {terminal:'box:live',base};
  }
}

module.exports=async function({page,context,mobile,url,act,shot,mark}){
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const welcome=page.locator('[data-workbench-welcome-dialog][open]');
  await act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  const f=await navigate(page,'simulator',act),drawer=f.locator('#lamp-inline-tools');
  const lamp=()=>f.locator('#board [data-edit-lamp=g4]').first();
  const current=()=>snapshot(page), before=await current(),pin='lamp:g4:b';
  const dock=f.locator('#switch-dock'), compare=f.locator('#open-comparison');
  const originalDock=await dock.boundingBox();
  assert.equal(peer(before.wires,pin),'box:neutral');
  assert.equal(peer(before.wires,'lamp:g4:a'),peer(before.wires,'lamp:g1:a'),'兩盞須實接同一輸出');
  const movement=mobile?await swipeFromPin(page,f,context,before.wires):null;
  await act(lamp());
  await drawer.waitFor();
  assert.equal(await drawer.getAttribute('data-mode'),'view');
  assert.equal(await drawer.locator('[data-inline-output],[data-inline-return]').count(),0);
  assert.match(await drawer.locator('#lamp-drawer-terminals').innerText(),/中性線 N/);
  assert.equal(await drawer.locator('#lamp-drawer-stages li').count(),3);
  assert.deepEqual(await current(),before);
  mark('A1',movement?'從 '+movement.from.id+' A（'+movement.from.output+'）滑到 '+movement.to.id+' A（'+movement.to.output+'），圖面捲動 '+movement.before+' → '+movement.after+' px，所有導線和歷程保留。':
    '點第 4 盞查看三段與真實 A／B 端，所有導線與歷程保留。');
  if(mobile)assert.deepEqual(await dock.boundingBox(),originalDock,'選燈抽屜開啟時段位列保持原位');
  await shot('learner-view');
  await act(drawer.locator('#lamp-inline-dismiss'));
  if(mobile)assert.deepEqual(await dock.boundingBox(),originalDock,'關閉抽屜後段位列保持原位');
  await act(f.locator('#wiring-tools'));
  await act(f.locator('#sample-wiring'));
  const demo=f.locator('#demo-notice');
  await demo.waitFor();
  await act(lamp());
  await editReturnInDrawer(f,act);
  assert.deepEqual(await current(),before,'示範草稿不能改到主案');
  await act(drawer.locator('#lamp-apply-rewire'));
  assert.match(await drawer.locator('#lamp-drawer-terminals').innerText(),/未接|待補|缺 B/);
  assert.deepEqual(await current(),before,'套用示範內編輯也不能覆寫主案');
  await shot('learner-demo');
  await act(drawer.locator('#lamp-inline-dismiss'));
  await act(f.locator('#demo-undo'));
  await demo.waitFor({state:'hidden'});
  assert.deepEqual(await current(),before);

  // Explicitly detach B in the drawer, then connect its empty terminal to the
  // actual upstream L point. Neither operation requires importing a fixture.
  await act(lamp());
  await editReturnInDrawer(f,act);
  assert.deepEqual(await current(),before,'選拔除後、按完成前仍保有主案原線');
  await act(drawer.locator('#lamp-apply-rewire'));
  const open=await current();assert.equal(peer(open.wires,pin),undefined);
  assert.deepEqual(others(open.wires,pin),others(before.wires,pin));
  assert.equal(open.cursor,before.cursor+1);
  await act(drawer.locator('#lamp-inline-dismiss'));
  const note=f.locator('[data-history-notice]:visible');
  if(await note.isVisible())await act(note.getByRole('button',{name:'關閉操作提示'}));
  const faultSetup=await pickSource(page,f,mobile,act);
  const wrong=await current();
  assert.equal(peer(wrong.wires,pin),faultSetup.terminal,'第 4 盞 B 應實接開關前 L 的導體');
  assert.deepEqual(others(wrong.wires,pin),others(faultSetup.base.wires,pin));
  assert.equal(wrong.cursor,faultSetup.base.cursor+1);
  if(await note.isVisible())await act(note.getByRole('button',{name:'關閉操作提示'}));
  const trigger=f.locator('#wiring-issues'),list=f.locator('#wiring-issues-dialog');
  const ring=f.locator('#board .terminal:has([data-fault-terminal])');
  assert.equal(await ring.count(),1);
  assert.equal(await ring.getAttribute('data-group'),'g4');
  assert.equal(await ring.getAttribute('data-terminal'),'b');
  assert.equal(await f.locator('#stage-buttons [aria-pressed=true]').getAttribute('data-stage'),'0');
  assert.equal(await f.locator('#board [data-edit-lamp=g1]').first().evaluate(el=>el.classList.contains('lit')),true,'藍輸出供電，同線燈 1 應亮');
  assert.equal(await lamp().evaluate(el=>el.classList.contains('lit')),false,'錯接 B→L 的燈 4 應滅');
  await act(trigger);
  assert.equal(await list.locator('li').count(),1);
  assert.match(await list.innerText(),/B 端接到火線 L/);
  await act(list.locator('[data-locate-issue=g4]'));
  assert.equal(await drawer.getAttribute('data-lamp-id'),'g4');
  assert.equal(await drawer.locator('[data-pin-issue]').getAttribute('data-pin-issue'),'b');
  assert.match(await drawer.locator('#lamp-drawer-status').innerText(),/B 端接到火線 L/);
  assert.match(await drawer.innerText(),/燈具 1.*接法正確/);
  await shot('learner-fault');
  const fix=drawer.locator('#lamp-repair-b');
  assert.match(await fix.innerText(),/B 端.*N/);
  await act(fix);
  const fixed=await current();
  assert.equal(peer(fixed.wires,pin),'box:neutral');
  assert.deepEqual(others(fixed.wires,pin),others(faultSetup.base.wires,pin));
  assert.equal(fixed.cursor,wrong.cursor+1);
  assert.equal(fixed.stage,before.stage);
  assert.equal(await ring.count(),0);
  await note.locator('[data-history-action=undo]').waitFor();
  for(const target of [drawer,dock,compare])assert.ok(between(await note.boundingBox(),await target.boundingBox())<1,'修正提示不能擋住抽屜、段位或結果按鈕');
  assert.ok(await drawer.locator('#lamp-start-rewire').evaluate(b=>{
    const r=b.getBoundingClientRect();return b.contains(b.ownerDocument.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  await shot('learner-repaired');
  mark('A8','第 4 盞 B 實接火線 L，只有它的 B 有紅圈、診斷僅一筆。藍輸出供電時同線燈 1 亮、燈 4 滅；定位到燈 4，修成 N 後紅圈歸零，其餘 '+others(fixed.wires,pin).length+' 條線保留。');
  mark('A10','查看時無改接控制，示範編輯可返回主案。拔除須按完成，修正提示與抽屜、段位、三段結果的交集為零，改接按鈕可點。');
  await act(drawer.locator('#lamp-inline-dismiss'));
  await trigger.waitFor({state:'hidden'});
  await act(f.locator('#stage-buttons [data-stage="1"]'));
  assert.equal((await current()).cursor,fixed.cursor,'切段只供觀察');
  await act(f.locator('#stage-buttons [data-stage="'+before.stage+'"]'));
  const layout=await navigate(page,'layout',act);
  const undo=layout.locator('[data-history-undo]');
  assert.ok(await undo.isEnabled());
  await act(undo);
  await page.locator('#simulator-frame:visible').waitFor();
  assert.deepEqual(await current(),wrong,'跨頁復原須回到錯接時的房、線、段及歷程游標');
  await shot('learner-cross-undo');
  await act(f.locator('[data-history-redo]'));
  assert.deepEqual(await current(),fixed,'重做恢復剛才的單筆修正');
  mark('A3','從布局頁復原，回到原房接線圖，燈 4 B 恢復接 L；重做後接 N。歷程游標 '+fixed.cursor+' → '+wrong.cursor+' → '+fixed.cursor+'。');
};
