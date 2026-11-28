const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {desktopLampGeometry, wheelToDesktopLamp} = require('./verify-review-wiring-drawer');
const {swipeToRest} = require('./touch-scroll');

async function mobileLamp(page, frame, withholdEvent, evidence) {
  const scroller = frame.locator('.phone-circuit-scroll');
  const start = await scroller.evaluate((node, withhold) => {
    const trace = window.w3Gesture = {lifts:0, nativeScrollEnds:0};
    node.addEventListener('touchend', event => {
      if (event.isTrusted) trace.lifts++;
    }, {capture:true, passive:true});
    node.ownerDocument.addEventListener('scrollend', event => {
      if (event.target !== node) return;
      trace.nativeScrollEnds++;
      // Exercise a browser that never delivers scrollend to the scrollport.
      if (withhold) event.stopPropagation();
    }, {capture:true, passive:true});
    return node.scrollTop;
  }, withholdEvent);
  const clip = await scroller.boundingBox();
  const client = await page.context().newCDPSession(page);
  try {
    await swipeToRest(scroller, client, {
      x:Math.round(clip.x+clip.width*.4), from:Math.round(clip.y+clip.height*.8),
      to:Math.round(clip.y+clip.height*.4), steps:6
    });
  } finally {
    await client.detach();
    evidence.gesture = await scroller.evaluate(node => ({...window.w3Gesture, end:node.scrollTop}));
  }
  assert.equal(evidence.gesture.lifts, 1, '只放開一次手指，無需再觸碰畫面');
  assert.ok(evidence.gesture.end > start, '必須捲動這一個接線圖捲動區');

  // Independently sample the frames following the helper's return, before the next input.
  const sample = await scroller.evaluate(async node => {
    const left = node.scrollLeft, top = node.scrollTop;
    const offsets = [];
    for (let i=0; i<6; i++) {
      await new Promise(requestAnimationFrame);
      offsets.push([node.scrollLeft,node.scrollTop]);
    }
    return {left,top,offsets};
  });
  evidence.framesAfterRest = sample.offsets;
  for (const offset of sample.offsets) assert.deepEqual(offset, [sample.left,sample.top]);
  const id = await scroller.evaluate(node => {
    const clip = node.getBoundingClientRect();
    for (const card of node.querySelectorAll('[data-edit-lamp] .lamp-card')) {
      const box = card.getBoundingClientRect(), group = card.closest('[data-edit-lamp]');
      const hit = document.elementFromPoint(box.x+box.width/2, box.y+box.height/2);
      if (box.top >= clip.top && box.bottom <= clip.bottom && group.contains(hit)) return group.dataset.editLamp;
    }
  });
  assert.ok(id, '捲完必須有可見且可點的燈卡');
  return id;
}

// Observe the actual drawer before dispatching the input. Looking up the frame
// again after the tap measures an extra automation round trip on this large file.
function watchDrawer(drawer, expected) {
  const doc = drawer.ownerDocument, events = [];
  const lampId = node => node?.closest?.('[data-edit-lamp]')?.dataset.editLamp;
  function record(event) {
    const point = event.changedTouches?.[0] || event;
    events.push({type:event.type, t:performance.now(), trusted:event.isTrusted,
      target:lampId(event.composedPath()[0]), hit:lampId(doc.elementFromPoint(point.clientX,point.clientY))});
  }
  for (const type of ['touchstart','touchend','click']) doc.addEventListener(type,record,true);
  let firstOpen;
  function sample() {
    const box = drawer.getBoundingClientRect();
    if (drawer.dataset.lampId === expected && !drawer.hidden && box.width && box.height) {
      firstOpen ??= performance.now();
      return true;
    }
    return false;
  }
  const observer = new MutationObserver(sample);
  observer.observe(drawer,{attributes:true});
  return async () => {
    // Record both the selected lamp and its visible drawer on a rendered frame.
    const ready = await new Promise(resolve => {
      let frame;
      const timer = setTimeout(() => {cancelAnimationFrame(frame); resolve(false);},4000);
      function paint() {
        if (sample()) { clearTimeout(timer); resolve(true); }
        else frame = requestAnimationFrame(paint);
      }
      frame = requestAnimationFrame(paint);
    });
    for (const type of ['touchstart','touchend','click']) doc.removeEventListener(type,record,true);
    observer.disconnect();
    return {ready,firstOpen,observedAt:performance.now(),events,id:drawer.dataset.lampId,mode:drawer.dataset.mode};
  };
}

async function tabGestures(page, frame, mobile, evidence) {
  const tab=frame.locator('html[data-app-state="ready"] #open-layout');
  await tab.waitFor();
  await page.evaluate(()=>{
    const show=window.LightingProjectShow;
    window.tabRoutes=[];
    window.LightingProjectShow=function(view,...args) {
      window.tabRoutes.push(view);
      return show.call(this,view,...args);
    };
  });
  const state=()=>page.evaluate(()=>({
    active:document.querySelector('iframe:not([hidden])')?.id,routes:[...window.tabRoutes]
  }));
  if (!mobile) {
    await tab.click();
    const back=page.locator('#layout-frame:visible').contentFrame().locator('html[data-ready="live"] #circuit-link');
    await back.focus();
    await page.keyboard.press('Enter');
    await page.locator('#simulator-frame:visible').waitFor();
    evidence.navigation=await state();
    assert.deepEqual(evidence.navigation,{active:'simulator-frame',routes:['layout','simulator']});
    return;
  }
  const area=frame.locator('.phone-circuit-scroll'), clip=await area.boundingBox();
  const client=await page.context().newCDPSession(page);
  evidence.gestures=[];
  try {
    await swipeToRest(area,client,{x:clip.x+20,from:clip.y+clip.height-25,to:clip.y+30,steps:8});
    const box=await tab.boundingBox();
    const finger=(id,offset=0)=>({
      id,x:box.x+box.width/2+offset,y:box.y+box.height/2,radiusX:3,radiusY:3,force:1
    });
    const touch=(type,touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
    for (const gesture of ['drag','hold','two-fingers','tap']) {
      const first=finger(1);
      await touch('touchStart',[first]);
      if (gesture==='drag') await touch('touchMove',[finger(1,22)]);
      // Hold the real finger past the mobile long-press threshold.
      if (gesture==='hold') await new Promise(resolve=>setTimeout(resolve,650));
      if (gesture==='two-fingers') {
        await touch('touchStart',[first,finger(2,12)]);
        await touch('touchEnd',[first]);
      }
      await touch('touchEnd',[]);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const result=await state();
      evidence.gestures.push({gesture,...result});
      const expected=gesture==='tap' ? {active:'layout-frame',routes:['layout']} : {active:'simulator-frame',routes:[]};
      assert.deepEqual(result,expected,gesture+' 後工作頁籤與真正導覽次數');
    }
  } finally {await client.detach();}
}

async function run(file, outputDir) {
  file = resolve(file);
  const {LayoutModel:L, LightingProject:P} = loadProjectModels(file);
  const project = P.toStoredProject(P.fromLayout(L.setLampCount(L.demoState(), 24)));
  if (outputDir) await mkdir(outputDir, {recursive:true});
  const browser = await chromium.launch();
  let passed = 0, failed = 0;
  try {
    for (const name of ['mobile', 'mobile-no-scrollend', 'desktop', 'mobile-tabs', 'desktop-tabs']) {
      const mobile = name.startsWith('mobile');
      const context = await browser.newContext(contextOptions(mobile));
      const evidence = {};
      let page;
      try {
        await seedExisting(context, project);
        page = await context.newPage();
        await page.goto(pathToFileURL(file).href+'?view=simulator', {waitUntil:'domcontentloaded'});
        const frame = page.frameLocator('#simulator-frame');
        const last = frame.locator('#board [data-edit-lamp="g24"]');
        await last.waitFor({state:'attached'});
        if (name.endsWith('-tabs')) {
          await tabGestures(page,frame,mobile,evidence);
          passed++;
          console.log('PASS 8.19-W3', mobile?'手機捲圖後滑動、長按、雙指留在本頁，單指點頁籤只切一次':'桌面滑鼠點頁籤、鍵盤 Enter 返回，各切換一次');
          continue;
        }
        const projectState = () => page.evaluate(() => ({
          wires:LightingProjectHost.get().layout.wires, cursor:LightingProjectHost.getHistory().cursor
        }));
        const before = await projectState();
        let id;
        if (mobile) {
          id = await mobileLamp(page, frame, name === 'mobile-no-scrollend', evidence);
        } else {
          assert.ok((await last.evaluate(desktopLampGeometry)).below);
          evidence.wheel = await wheelToDesktopLamp(page, last);
          id = 'g24';
        }
        const card = frame.locator('#board [data-edit-lamp="'+id+'"] .lamp-card');
        const box = await card.boundingBox();
        const point = [box.x+box.width/2, box.y+box.height/2];
        const receipt = await frame.locator('#lamp-inline-tools').evaluateHandle(watchDrawer,id);
        if (mobile) await page.touchscreen.tap(...point);
        else await page.mouse.click(...point);
        evidence.drawer = await receipt.evaluate(finish => finish());
        await receipt.dispose();
        const {events,ready,mode} = evidence.drawer;
        const input = events.filter(e => e.type === (mobile?'touchend':'click'));
        assert.equal(input.length,1);
        assert.ok(input[0].trusted && input[0].hit === id);
        assert.ok(ready,'首次點擊後應顯示該燈卡：'+JSON.stringify(evidence.drawer));
        assert.ok(evidence.drawer.firstOpen-input[0].t<=4000,'抽屜必須在真實輸入後 4 秒內可見');
        assert.equal(mode,'view');
        assert.deepEqual(await projectState(), before, '捲動與查看同一盞燈應保留實線與歷程');
        passed++;
        console.log('PASS 8.19-W3', name, '捲動後首次點擊命中燈卡', id);
      } catch (error) {
        evidence.error = error.message;
        failed++;
        console.error('FAIL 8.19-W3', name, error.message);
      } finally {
        if (outputDir && page) {
          await page.screenshot({path:join(outputDir,name+'-W3.png'),animations:'disabled'});
          await writeFile(join(outputDir,name+'-W3.json'), JSON.stringify(evidence,null,2));
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return {passed,failed};
}
module.exports = {run};
if (require.main === module) run(...process.argv.slice(2)).then(({passed,failed}) => {
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode = failed ? 1 : 0;
}).catch(error => { console.error(error); process.exitCode = 1; });
