// W3. Count real replacements of the layout SVG without intercepting its renderer.
const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {seedLegacyWorkbench} = require('./existing-workbench');

function watchPlan(plan) {
  let changes = 0;
  const observer = new MutationObserver(records => { changes += records.length; });
  observer.observe(plan,{childList:true});
  function snapshot() {
    const scene = plan.querySelector('#plan-scene');
    const transform = plan.getScreenCTM().inverse().multiply(scene.getScreenCTM());
    return {changes, viewport:[innerWidth,innerHeight], canvas:[plan.clientWidth,plan.clientHeight],
      viewBox:plan.getAttribute('viewBox'), zoom:document.getElementById('zoom-value').textContent,
      sceneScale:Number(transform.a.toFixed(5))};
  }
  async function settled() {
    // ResizeObserver delivers after layout. Wait across separate animation
    // frames so a following resize handler and its DOM mutation both count.
    let previous = changes, quiet = 0;
    for (let frame=0; frame<60; frame++) {
      await new Promise(requestAnimationFrame);
      quiet = changes === previous ? quiet+1 : 0;
      if (quiet === 4) return snapshot();
      previous = changes;
    }
    throw new Error('畫布連續 60 幀仍在重畫');
  }
  return {settled,disconnect:()=>observer.disconnect()};
}

async function exercise(page,file,mobile,log) {
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
  const frame = page.frameLocator('#layout-frame'), plan = frame.locator('html[data-ready=live] #plan');
  await plan.locator('#plan-scene [data-item="lamp:g6"]').waitFor({state:'attached'});
  await plan.evaluate(node=>node.ownerDocument.fonts.ready.then(()=>true));
  const monitor = await plan.evaluateHandle(watchPlan);
  const settle = () => monitor.evaluate(m=>m.settled());
  try {
    log.initial = await settle();
    for (const target of ['window','visualViewport']) {
      log[target] = await monitor.evaluate(async (m,name)=>{
        const source = name==='window' ? window : window.visualViewport;
        source.dispatchEvent(new Event('resize'));
        return m.settled();
      },target);
    }

    const zoom = frame.locator('#zoom-in');
    await zoom.scrollIntoViewIfNeeded();
    log.beforeZoom = await settle();
    const box = await zoom.boundingBox();
    assert.ok(box?.width>0 && box.height>0,'應能從螢幕點選放大');
    const x=box.x+box.width/2, y=box.y+box.height/2;
    if (mobile) await page.touchscreen.tap(x,y);
    else await page.mouse.click(x,y);
    log.zoomed = await settle();

    log.requested = mobile ? {width:844,height:390} : {width:1280,height:800};
    await page.setViewportSize(log.requested);
    await page.waitForFunction(({width,height})=>innerWidth===width && innerHeight===height,log.requested);
    log.resized = await settle();
    assert.equal(log.window.changes,log.initial.changes,'同尺寸的 window.resize 重建了平面圖');
    assert.equal(log.visualViewport.changes,log.window.changes,'同尺寸的 visualViewport.resize 重建了平面圖');
    assert.ok(log.zoomed.changes>log.beforeZoom.changes,'實際點選放大應重繪 SVG');
    assert.equal(log.zoomed.zoom,'150%');
    assert.equal(log.zoomed.sceneScale,1.5,'畫布本身的縮放應與按鈕數值一致');
    assert.ok(log.resized.changes>log.zoomed.changes,'真實改變視窗後應重繪 SVG');
    assert.notDeepEqual(log.resized.canvas,log.zoomed.canvas,'畫布應改用新尺寸');
    assert.notEqual(log.resized.viewBox,log.zoomed.viewBox,'新尺寸應產生對應取景');
    assert.equal(log.resized.sceneScale,log.zoomed.sceneScale,'改變視窗應保留使用者的縮放');
  } finally {
    try {await monitor.evaluate(m=>m.disconnect());}
    finally {await monitor.dispose();}
  }
}

async function run(file,out) {
  if (out) await mkdir(out,{recursive:true});
  const browser = await chromium.launch();
  let passed=0, failed=0;
  try {
    for (const mobile of [true,false]) {
      const name = (mobile?'mobile':'desktop')+'-W3-redraw', log = {};
      const context = await browser.newContext(contextOptions(mobile));
      try {
        await exercise(await context.newPage(),file,mobile,log);
        console.log('PASS 8.19-W3',name,'略過重複通知，縮放與調整視窗均會重畫'); passed++;
      } catch (error) {
        log.error = error.message;
        console.error('FAIL 8.19-W3',name,error.message); failed++;
      } finally {
        await context.close();
        if (out) await writeFile(join(out,name+'.json'),JSON.stringify(log,null,2));
      }
    }
  } finally {await browser.close();}
  return {passed,failed};
}

module.exports = {run};
if (require.main===module) run(...process.argv.slice(2)).then(({failed})=>{
  process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
