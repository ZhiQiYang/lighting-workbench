const assert = require('node:assert/strict');
const {manager, navigate} = require('./verify-review-unassigned');
const {createFixture} = require('./verify-review-rcd-ui');
const {mixedFeed} = require('./fixback-rcd');
const {loadProjectModels} = require('./review-model');

function headerState(header) {
  const selectors = ['[data-open-rooms]', '[data-history-undo]', '[data-history-redo]',
    '[data-open-construction]', '[data-workbench-file] > summary', '.studio-nav > *'];
  return selectors.flatMap(selector => [...header.querySelectorAll(selector)].map(control => {
    const r = control.getBoundingClientRect();
    const center = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
    return {name:control.innerText.trim(), hittable:control.contains(center), width:r.width, height:r.height,
      visible:r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth};
  }));
}

function checkHeader(results,mobile) {
  assert.equal(results.length,9,'共用頁首應有五項操作與四個分頁');
  for(const button of results){
    assert.ok(button.visible && button.hittable,JSON.stringify(button));
    if(mobile)assert.ok(button.width>=44 && button.height>=44,JSON.stringify(button));
  }
}

async function locatePanel(env) {
  const {act,mobile,open,shot} = env;
  const page=await open();
  await act(page.locator('dialog[open] [data-start-project="demo"]'));
  const rooms=await manager(page,act);
  const project=await page.evaluate(()=>LightingProjectHost.get());
  assert.equal(project.rooms.length,2,'使用真實的兩房示範');
  const first=project.rooms.find(r=>r.id===project.activeRoomId);
  const other=project.panel.devices.find(d=>d.kind==='branch' && d.id!==first.branchId);
  const ids=[first.branchId,other.id].sort();
  const branch=rooms.locator('#room-branch');
  if(mobile)await act(branch);
  await branch.selectOption(other.id);
  await act(rooms.getByRole('button',{name:'關閉',exact:true}));
  const frame=await navigate(page,'panel',act);
  await act(frame.locator('[data-linked-notice] [data-linked-locate]'));
  await frame.locator('#panel-board [data-part][data-linked-located]').first().waitFor({state:'attached'});
  // Allow the linked-fit-all handler and the ensuing paint to finish on both versions.
  await frame.locator('body').evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await shot(page,'located');
  const bar=frame.locator('[data-workbench-header]');
  const locatedHeader=await bar.evaluate(headerState);
  const boardIds=await frame.locator('#panel-board [data-part][data-linked-located]').evaluateAll(nodes=>nodes.map(n=>n.dataset.part).sort());
  const errors=[];
  function check(f){try{f();}catch(e){errors.push(e.message);}}
  check(()=>assert.deepEqual(boardIds,ids,'原分路、新分路實際上都已定位'));
  check(()=>checkHeader(locatedHeader,mobile));
  if(mobile){
    const full=frame.locator('#panel-mobile-done');
    const forceZoom=await full.isVisible();
    check(()=>assert.equal(forceZoom,false,'「定位」不應自動進入放大盤面'));
    if(!forceZoom){
      const marked=frame.locator('[data-mobile-device][data-linked-located]');
      const cards=await marked.evaluateAll(nodes=>nodes.map(n=>{
        const r=n.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {id:n.dataset.mobileDevice,visible:r.top>=0 && r.bottom<=innerHeight && n.contains(hit)};
      }));
      check(()=>assert.deepEqual(cards.map(c=>c.id).sort(),ids,'卡片顯示此次變更的全部分路'));
      check(()=>assert.ok(cards.every(c=>c.visible),JSON.stringify(cards)));
    }else {
      await act(full);
    }
    await act(frame.locator('#panel-mobile-zoom'));
    await full.waitFor();
    await shot(page,'manual-zoom');
    const zoomHeader=await bar.evaluate(headerState);
    check(()=>checkHeader(zoomHeader,true));
  }
  assert.equal(errors.length,0,errors.join('\n'));
  // Use the persistent header from the located view. An actual replay must switch
  // back to the originating page and restore the original room's branch.
  await act(bar.locator('[data-history-undo]'));
  await page.waitForFunction(({room,branch})=>LightingProjectHost.get().rooms.find(r=>r.id===room)?.branchId===branch,
    {room:first.id,branch:first.branchId});
  const source=page.locator('iframe:visible').first();
  assert.equal(await source.getAttribute('id'),'layout-frame');
  await act(source.contentFrame().locator('[data-history-redo]'));
  await page.waitForFunction(({room,branch})=>LightingProjectHost.get().rooms.find(r=>r.id===room)?.branchId===branch,
    {room:first.id,branch:other.id});
}

async function fixturePanel(env,options) {
  const {LightingProject:P,PanelModel:M}=loadProjectModels(env.file);
  const fixture=options.neutral==='reverse'?mixedFeed(env.file,M):createFixture(env.file,options);
  if(fixture.panel)fixture.project=P.sanitize({...fixture.project,panel:fixture.panel});
  const page=await env.open(P.toStoredProject(fixture.project),'panel');
  const panel=page.frameLocator('#panel-frame');
  await panel.locator('#panel-board [data-part="'+fixture.rcd+'"]').waitFor({state:'attached'});
  return {fixture,page,panel};
}

async function swipeToHeader(page,frame) {
  const cdp=await page.context().newCDPSession(page);
  try {
    for(let i=0;i<10;i++){
      if(await frame.locator('.panel-page-scroll').evaluate(el=>el.scrollTop<1))return;
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:182,y:305}]});
      for(const y of [350,435,535,640,738]){
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:182,y}]});
        await page.waitForTimeout(20);
      }
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.waitForTimeout(50);
    }
    assert.fail('手機觸控捲動沒有回到配電盤頁首');
  } finally {await cdp.detach();}
}

async function assignmentReceipt(env) {
  const {act,mobile,shot}=env;
  const {fixture,page,panel}=await fixturePanel(env,{neutral:'unwired',referenceHouse:true});
  await act(panel.locator(mobile?'[data-mobile-device="d2"]':'[data-desktop-overview] [data-select-part="d2"]'));
  const checkbox=panel.locator('#panel-inspector [data-b2-assign-room="'+fixture.downstream+'"]');
  const collapsed=checkbox.locator('xpath=ancestor::details[not(@open)]/summary');
  while(await collapsed.count())await act(collapsed.first());
  assert.equal(await checkbox.isChecked(),false);
  const timer=await panel.locator('body').evaluateHandle(body=>{
    // Timestamp the real receipt's insertion, including time spent returning
    // from the original touch/click and synchronizing the frame.
    const trace={};
    trace.duration=new Promise(resolve=>{
      let card,started,timeout;
      const stop=value=>{clearTimeout(timeout);observer.disconnect();resolve(value);};
      const observer=new MutationObserver(()=>{
        if(!card){
          card=[...body.querySelectorAll('[data-history-notice]')].find(n=>n.textContent.includes('接到分路'));
          if(card){started=performance.now();timeout=setTimeout(()=>stop(null),9300);}
        }else if(!card.isConnected || !card.getBoundingClientRect().height)stop(Math.round(performance.now()-started));
      });
      observer.observe(body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','style','class']});
    });
    return trace;
  });
  await act(checkbox);
  const receipt=panel.locator('[data-history-notice]:visible');
  await receipt.waitFor();
  assert.match(await receipt.innerText(),/6 盞.*接到分路.*客廳照明/);
  if(!mobile)await page.mouse.move(2,880);
  if(mobile)await swipeToHeader(page,panel);
  await receipt.waitFor();
  const shownHeader=await panel.locator('[data-workbench-header]').evaluate(headerState);
  await shot(page);
  const controls=await panel.locator('.panel-work-tools').evaluate(tools=>{
    const receipt=document.querySelector('[data-history-notice]').getBoundingClientRect();
    const bar=document.querySelector('[data-workbench-header]').getBoundingClientRect();
    const describe=r=>[r.x,r.y,r.width,r.height].map(Math.round);
    const hits=[...tools.querySelectorAll('#panel-overview,#panel-library-menu > summary,#panel-config')].map(n=>{
      const r=n.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      const overlap=r.left<receipt.right && r.right>receipt.left && r.top<receipt.bottom && r.bottom>receipt.top;
      return {label:n.innerText.trim(),bounds:describe(r),hit:n.contains(hit),blockedBy:hit?.closest('[data-history-notice]')?'操作提示':'',overlap};
    });
    return {header:describe(bar),receipt:describe(receipt),hits};
  });
  const duration=await timer.evaluate(trace=>trace.duration);
  await timer.dispose();
  await shot(page,'after-8s');
  const errors=[];
  try{checkHeader(shownHeader,mobile);}catch(e){errors.push(e.message);}
  const usable=h=>h.hit && !h.overlap && (!mobile || (h.bounds[2]>=44 && h.bounds[3]>=44));
  if(controls.header[1]<-1 || controls.hits.length!==3 || !controls.hits.every(usable))errors.push(JSON.stringify(controls));
  if(duration===null || duration<7600 || duration>9200)errors.push('沒有焦點或滑鼠停留時，提示實際收起時間 '+duration+' ms');
  assert.equal(errors.length,0,errors.join('\n'));
}

async function tripSummary(env) {
  const {mobile,act,shot}=env;
  const errors=[];
  const check=f=>{try{f();}catch(error){errors.push(error.message);}};
  for(const neutral of ['bypassed','connected','reverse']){
    const tripped=neutral!=='connected', reverse=neutral==='reverse';
    const {page,panel,fixture}=await fixturePanel(env,{neutral});
    const actual=await page.evaluate(()=>{
      const p=LightingProjectHost.get(), s=LightingProject.panelSupply(p);
      return {live:Object.values(s.branchPower).filter(on=>on && s.returnReady).length,
        branches:p.panel.devices.filter(d=>d.kind==='branch').length,
        tripped:Object.values(s.rcdStatus).filter(r=>r.state==='tripped').length};
    });
    const expected={live:reverse?0:tripped?1:2,branches:2,tripped:tripped?1:0};
    check(()=>assert.deepEqual(actual,expected,'使用真實兩極配線與兩房負載（'+neutral+'）'));
    const panelSummary=panel.locator(mobile?'.mobile-panel-intro':'#panel-summary');
    const main=panel.locator(mobile?'[data-mobile-device="d1"]':'[data-desktop-overview] [data-select-part="d1"]');
    const expectedSupply=new RegExp(expected.live+'\\s*/\\s*'+expected.branches+'\\s*分路送電');
    const summaries=mobile?[['手機盤面摘要',panelSummary],['手機總開關卡',main]]:[['桌面盤面摘要',panelSummary]];
    for(const [name,el] of summaries){
      if(!mobile && !tripped && !await el.isVisible())continue;
      if(!await el.isVisible())errors.push(name+' 未顯示');
      if(mobile){
        const visible=await el.evaluate(n=>{
          const r=n.getBoundingClientRect();
          return r.height>0 && r.top>=0 && r.bottom<=innerHeight && n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
        if(!visible)errors.push(name+' 在清單首屏無法完整讀取');
      }
      const text=await el.innerText();
      if(!expectedSupply.test(text) || (tripped ? !/1\s*路跳脫/.test(text) : /[1-9]\d*\s*路跳脫/.test(text)))errors.push(name+'：'+text.trim());
    }
    await shot(page,reverse?'reverse':tripped?'':'normal');
    if(tripped){
      const card=panel.locator(mobile?'[data-mobile-device="'+fixture.rcd+'"]':'[data-desktop-overview] [data-select-part="'+fixture.rcd+'"]');
      const cardText=await card.innerText();
      check(()=>assert.match(cardText,/漏電斷路器/));
      if(reverse){
        const bypassCard=panel.locator(mobile?'[data-mobile-device="d2"]':'[data-desktop-overview] [data-select-part="d2"]');
        const bypassText=await bypassCard.innerText();
        check(()=>assert.match(bypassText,/L 仍帶電.*N 回路中斷/));
      }
      const wiring=await navigate(page,'simulator',act);
      const readout=wiring.locator('#circuit-rcd-readout');
      const visible=await readout.isVisible(), text=visible?await readout.innerText():'';
      if(!visible || !text.includes('漏電斷路器') || /\bRCCB\b/i.test(text))errors.push('接線圖實際顯示的跳脫原因：'+(text || '沒有跳脫提示'));
      await shot(page,reverse?'reverse-cause':'cause');
    }
  }
  assert.equal(errors.length,0,errors.join('\n'));
}

const cases=[
  {id:'R1',title:'定位顯示全部受影響分路，定位與手動放大皆保留可操作頁首',run:locatePanel},
  {id:'R11',title:'分路指派提示避開完整頁首與三個操作，八秒後自動收起',run:assignmentReceipt},
  {id:'R12',title:'真實漏電跳脫的供電計數、總開關卡與各頁用詞一致',run:tripSummary}
];
module.exports={cases};
