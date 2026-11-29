const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate, manager} = require('./verify-review-unassigned');
const {scrollToLastLamp} = require('./verify-review-wiring-drawer');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {createSite} = require('./verify-review-save-fork-ui');

async function writeEvidence(page, directory, name, data) {
  if (!directory) return;
  await page.screenshot({path:join(directory,name+'.png')});
  await writeFile(join(directory,name+'.json'),JSON.stringify(data,null,2));
}
function lampCenter(card) {
  const box=card.getBoundingClientRect(), x=box.x+box.width/2, y=box.y+box.height/2;
  return {x,y,hit:card.ownerDocument.elementFromPoint(x,y)?.closest('[data-edit-lamp]')?.dataset.editLamp};
}
async function afterScrolling(ctx, file, mobile, out) {
  const page=await ctx.newPage(),act=el=>mobile?el.tap():el.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
  const frame=await navigate(page,'simulator',act);
  const saved=()=>page.evaluate(()=>({wires:LightingProjectHost.get().layout.wires,cursor:LightingProjectHost.getHistory().cursor}));
  const before=await saved();
  const group=frame.locator('#board [data-edit-lamp=g6]'),card=group.locator('.lamp-card');
  const area=frame.locator('.phone-circuit-scroll');
  if (mobile) {
    assert.equal(await area.evaluate(n=>n.scrollTop),0);
    assert.equal(await (await scrollToLastLamp(page,frame)).getAttribute('data-edit-lamp'),'g6');
    assert.ok(await area.evaluate(n=>n.scrollTop>0),'必須經過真正手指捲動才點最後一盞');
  }
  const center=await card.evaluate(lampCenter);
  assert.equal(center.hit,'g6','最後一燈必須真正在可點畫面內');
  await act(card);
  const drawer=frame.locator('#lamp-inline-tools[data-lamp-id=g6]');
  await drawer.waitFor({timeout:4000});
  assert.equal(await drawer.getAttribute('data-mode'),'view');
  await writeEvidence(page,out,mobile?'mobile-V9-g6':'desktop-V9-last-lamp',{center,drawer:'g6',mode:'view'});
  await act(drawer.locator('#lamp-inline-dismiss'));
  await navigate(page,'layout',act);
  assert.deepEqual(await saved(),before,'捲動、單次查看及返回都不可改寫接線或歷程');
}

// Record native input and physical hits. The scrollport continues moving after
// touchEnd; the element captured by Pointer Events can differ from the actual hit.
function observeDrawing() {
  const area=document.querySelector('.phone-circuit-scroll');
  const trace=window.v9TouchTrace={scrolls:[],touches:[],clicks:[]};
  const id=n=>n?.closest?.('[data-edit-lamp]')?.dataset.editLamp||null;
  const recentOffsets=[];
  function sampleOffset() {
    recentOffsets.push(area.scrollTop);
    if(recentOffsets.length>6)recentOffsets.shift();
    requestAnimationFrame(sampleOffset);
  }
  sampleOffset();
  area.addEventListener('scroll',()=>{trace.scrolls.push({t:performance.now(),y:area.scrollTop});},{passive:true});
  for (const type of ['touchstart','touchend']) area.addEventListener(type,e=>{
    const point=e.changedTouches[0];
    trace.touches.push({type,id:id(e.target),hit:id(document.elementFromPoint(point.clientX,point.clientY)),
      x:point.clientX,y:point.clientY,t:performance.now(),offset:area.scrollTop,coasting:recentOffsets.some(y=>y!==area.scrollTop),real:e.isTrusted});
  },{capture:true,passive:true});
  area.addEventListener('click',e=>trace.clicks.push({id:id(e.target),real:e.isTrusted}),true);
}
function visibleTarget() {
  const svg=document.querySelector('#board'),area=svg.closest('.phone-circuit-scroll');
  const clip=area.getBoundingClientRect(),mid=clip.top+clip.height/2;
  const samples=window.v9TouchTrace.scrolls.slice(-2);
  const speed=samples.length<2?0:(samples[1].y-samples[0].y)/Math.max(4,samples[1].t-samples[0].t);
  const visible=[...svg.querySelectorAll('[data-edit-lamp] .lamp-card')].map(card=>{
    const r=card.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2-Math.min(r.height*.43,Math.max(0,speed)*22)};
  }).filter(p=>p.y>clip.top+8 && p.y<clip.bottom-8);
  return visible.sort((a,b)=>Math.abs(a.y-mid)-Math.abs(b.y-mid))[0];
}
async function tapWhileStopping(ctx,file,out) {
  const {LayoutModel:L,LightingProject:P}=loadProjectModels(file);
  await seedExisting(ctx,P.toStoredProject(P.fromLayout(L.setLampCount(L.demoState(),24))));
  const page=await ctx.newPage();
  await page.goto(pathToFileURL(file).href+'?view=simulator',{waitUntil:'domcontentloaded'});
  const view=page.frameLocator('#simulator-frame'),frame=page.frame({name:'simulator-frame'});
  await view.locator('#board [data-edit-lamp=g24]').waitFor();
  const before=await page.evaluate(()=>({wires:LightingProjectHost.get().layout.wires,cursor:LightingProjectHost.getHistory().cursor}));
  await frame.evaluate(observeDrawing);
  const client=await ctx.newCDPSession(page);
  const finger=(type,point)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:point?[{...point,id:6,radiusX:5,radiusY:5}]:[]});
  try {
    let confirmed=0;
    // Separate physical journeys at two swipe speeds. A failure on any real
    // same-card contact fails immediately; a moving boundary must never open a neighbour.
    for (const [index,distance] of [267,195].entries()) {
      const base=await frame.evaluate(()=>{const a=document.querySelector('.phone-circuit-scroll'),r=a.getBoundingClientRect();
        return {x:r.x+27,y:r.y+r.height*.85};});
      await finger('touchStart',base);
      // A real swipe with a finger cadence; no delay is added before the tap.
      for(let step=1;step<=7;step++) {
        await new Promise(done=>setTimeout(done,12));
        await finger('touchMove',{x:base.x,y:base.y-distance*step/7});
      }
      await finger('touchEnd');
      const point=await frame.evaluate(visibleTarget);
      await finger('touchStart',point);await finger('touchEnd');
      await frame.waitForFunction(count=>window.v9TouchTrace.touches.length>=count,4*(index+1));
      const trace=await frame.evaluate(()=>window.v9TouchTrace),[down,up]=trace.touches.slice(-2);
      assert.ok(down.real && up.real && down.x===up.x && down.y===up.y);
      const sheet=view.locator('#lamp-inline-tools');
      const name='mobile-V9-touch-while-stopping'+(index?'-gentle':'');
      if(down.id && down.hit===down.id && up.hit===down.id && up.id===down.id) {
        try {await view.locator('#lamp-inline-tools[data-lamp-id="'+down.id+'"]').waitFor({timeout:4000});}
        finally {await writeEvidence(page,out,name,{point,down,up,drawer:await sheet.getAttribute('data-lamp-id'),trace});}
        assert.equal(await sheet.getAttribute('data-mode'),'view');
        confirmed++;
        // Closing must work with a single tap even when the browser also sent a click for the opener.
        await sheet.locator('#lamp-inline-dismiss').tap();await sheet.waitFor({state:'hidden'});
      } else {
        // The list may have moved across the point before release. Opening either
        // adjacent lamp would be a mis-selection. Test the actual hit, not a prediction.
        await writeEvidence(page,out,name,{point,down,up,drawer:await sheet.getAttribute('data-lamp-id'),trace});
        assert.ok(await sheet.isHidden(),'兩端不是同一可見燈卡時應只停止捲動');
      }
    }
    assert.ok(confirmed>0,'這趟操作必須實際按下並放開同一盞燈，不能只驗到卡片滑過的空白');
    // A stroke starting on a physical lamp followed by a tap in the scrollport
    // gutter stops the list. Neither action selects a lamp or starts editing.
    const start=await frame.evaluate(visibleTarget);
    await finger('touchStart',start);
    for(let i=1;i<=6;i++)await finger('touchMove',{x:start.x,y:start.y-96*i/6});
    await finger('touchEnd');
    const blank=await frame.evaluate(()=>{const r=document.querySelector('.phone-circuit-scroll').getBoundingClientRect();return {x:r.x+2,y:r.top+r.height/2};});
    await finger('touchStart',blank);await finger('touchEnd');
    const tail=await frame.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      return window.v9TouchTrace.touches.slice(-4);
    });
    assert.ok(tail[0].id && Math.abs(tail[1].y-tail[0].y)>80,'真實滑動要從一張燈卡開始');
    assert.ok(tail.slice(-2).every(event=>!event.hit),'止滑點應在實體燈卡之外');
    assert.ok(await view.locator('#lamp-inline-tools').isHidden(),'滑動與點空白不開燈卡');
    assert.equal(await view.locator('#touch-wiring-mode').getAttribute('aria-pressed'),'false');
    assert.deepEqual(await page.evaluate(()=>({wires:LightingProjectHost.get().layout.wires,cursor:LightingProjectHost.getHistory().cursor})),before);
  } finally {await client.detach();}
}
async function leaveRoom(ctx,site,mobile,out) {
  const page=await ctx.newPage(),activate=el=>mobile?el.tap():el.click(),events=[];
  await seedLegacyWorkbench(page);
  page.on('requestfailed',r=>{if(r.isNavigationRequest())events.push({type:'failed',url:r.url(),error:r.failure()?.errorText});});
  page.on('framenavigated',f=>{if(f===page.mainFrame())events.push({type:'committed',url:f.url()});});
  await page.goto(site.url('/new.html'),{waitUntil:'domcontentloaded'});
  const rooms=await manager(page,activate);
  await page.waitForFunction(()=>history.state?.workbenchLayer?.includes('rooms'));
  const name=(mobile?'mobile':'desktop')+'-V9-navigation';
  await writeEvidence(page,out,name+'-before',events);
  await rooms.evaluate(dialog=>{
    dialog.addEventListener('click',e=>{if(e.target.closest('#room-close'))console.debug('V9-room-close');},{once:true});
  });
  const click=page.waitForEvent('console',{predicate:m=>m.text()==='V9-room-close',timeout:4000});
  const action=activate(rooms.getByRole('button',{name:'關閉',exact:true}));
  const openOld=click.then(()=>page.goto(site.url('/old.html'),{waitUntil:'domcontentloaded',timeout:5000}));
  try {
    await Promise.all([action, openOld]);
    await page.frameLocator('#layout-frame').locator('#plan').waitFor({timeout:5000});
    assert.equal(page.url(),site.url('/old.html'));
    assert.ok(!events.some(e=>e.type==='failed' && e.url===site.url('/old.html')),JSON.stringify(events));
  } finally {await writeEvidence(page,out,name+'-after',events);}
}
async function run(file,out) {
  if(out) await mkdir(out,{recursive:true});
  const site=await createSite(file),browser=await chromium.launch();let passed=0,failed=0;
  async function check(mobile,title,exercise) {
    const ctx=await browser.newContext(contextOptions(mobile));
    try {await exercise(ctx);passed++;console.log('PASS 8.18-V9',mobile?'手機':'桌面',title);}
    catch(e){failed++;console.error('FAIL 8.18-V9',mobile?'手機':'桌面',title,e.stack);}
    finally{await ctx.close();}
  }
  try{
    for(const mobile of [true,false]) {
      await check(mobile,'末燈單次查看與返回布局',ctx=>afterScrolling(ctx,file,mobile,out));
      if(mobile)await check(true,'原生慣性與短點實體燈卡',ctx=>tapWhileStopping(ctx,file,out));
      await check(mobile,'關閉房間立即開啟同來源歷史檔',ctx=>leaveRoom(ctx,site,mobile,out));
    }
  } finally {await browser.close();await site.close();}
  return {passed,failed};
}
module.exports={run};
