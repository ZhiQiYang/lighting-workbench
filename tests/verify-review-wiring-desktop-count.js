const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {contextOptions} = require('./verify-header');
const {reportChecks} = require('./suite-result');

async function withProject(browser,file,mobile,run) {
  const {LightingProject:P,LayoutModel:L} = loadProjectModels(file);
  const project = P.fromLayout(L.setLampCount(L.demoState(),6));
  const context = await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(context,structuredClone(P.toStoredProject(project)));
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const url = pathToFileURL(file);
    url.searchParams.set('view','simulator');
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const frame = page.frameLocator('#simulator-frame');
    await frame.locator('body.wide-workspace #board [data-edit-lamp]').first().waitFor();
    await run(page,frame);
  } finally {await context.close();}
}

async function desktop(page,frame) {
  const stages = await frame.locator('#stage-buttons [data-stage]').evaluateAll(buttons => buttons.map(button =>
    [...button.querySelectorAll('.stage-output-dots .source-dot')].filter(dot => dot.getBoundingClientRect().width >= 8)
      .map(dot => [...dot.classList].find(name => /^source-(blue|yellow|white)$/.test(name))?.slice(7))
  ));
  assert.deepEqual(stages,[['blue','yellow'],['yellow'],['white']],'桌面段位應顯示各段真實輸出線色');
  const model = frame.locator('[data-canvas-config]');
  const strip = frame.locator('.circuit-model-strip');
  const add = strip.locator('#more-groups');
  const remove = strip.locator('#fewer-groups');
  const count = strip.locator('#group-count');
  const snapshot = () => page.evaluate(()=>structuredClone({
    lamps:LightingProjectHost.get().layout.lamps,
    wires:LightingProjectHost.get().layout.wires
  }));
  const original = await snapshot();
  const cursor = await page.evaluate(()=>LightingProjectHost.getHistory().cursor);
  assert.equal(await model.evaluate(n=>n.open),false);
  assert.ok(await add.isVisible() && await remove.isVisible(),'型號收合時，桌面應可直接增減燈組');
  assert.equal(await count.inputValue(),'6');
  await add.focus();
  await add.press('Enter');
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===7);
  assert.equal(await count.inputValue(),'7');
  await remove.click();
  const confirm = frame.locator('#confirm-dialog[open]');
  await confirm.locator('#confirm-cancel').click();
  assert.equal((await snapshot()).lamps.length,7);
  assert.equal(await page.evaluate(()=>LightingProjectHost.getHistory().cursor),cursor+1);
  await remove.click();
  await confirm.locator('#confirm-ok').click();
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===6);
  assert.deepEqual((await snapshot()).wires,original.wires);
  await frame.locator('[data-history-undo]').first().click();
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===7);
  await frame.locator('[data-history-undo]').first().click();
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===6);
  assert.deepEqual(await snapshot(),original);
  await model.locator(':scope > summary').click();
  assert.ok(await frame.locator('#controller-settings select').isVisible());
}

async function switchViews(page,frame) {
  await frame.locator('#board [data-edit-lamp="g4"] .lamp-card').click();
  await frame.locator('#lamp-inline-tools[data-lamp-id="g4"]').waitFor();
  await frame.locator('#linked-selection').waitFor({state:'hidden'});
  await frame.locator('.studio-nav a').filter({hasText:'燈具布局'}).click();
  const layout=page.frameLocator('#layout-frame');
  await layout.locator('#plan [data-item="lamp:g4"][data-linked-highlight]').waitFor();
  await layout.locator('.studio-nav a').filter({hasText:'接線圖'}).click();
  await frame.locator('#linked-selection [data-linked-locate]').click();
  assert.ok(await frame.locator('#lamp-inline-tools[data-lamp-id="g4"]').isVisible());
}

async function phone(page,frame) {
  assert.equal(await frame.locator('.circuit-model-strip #more-groups:visible').count(),0);
  const disclosure = frame.locator('[data-canvas-config] > summary');
  await disclosure.tap();
  assert.equal(await frame.locator('#group-count').inputValue(),'6');
  await frame.locator('#more-groups').tap();
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===7);
}

(async()=>{
  const file=resolve(process.argv[2]),browser=await chromium.launch(),results=[];
  try {
    for(const [mobile,run,label] of [[false,desktop,'桌面收合可調組數、刪除確認與完整復原'],[true,phone,'手機型號設定仍可觸控調整'],[false,switchViews,'桌面同頁點燈只開查看，從布局返回可定位同一盞']]){
      try {await withProject(browser,file,mobile,run);results.push(true);console.log('PASS 8.13c',label);}
      catch(error){results.push(false);console.error('FAIL 8.13c',label,error.message);}
    }
  } finally {await browser.close();}
  process.exitCode=reportChecks(results);
})();
