// A zero-lamp room is a real project the user can reopen and edit on all four pages.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
async function navigate(page, view, activate) {
  const names={layout:'燈具布局',simulator:'接線圖',space:'房間建模',panel:'配電盤'};
  const current=page.locator('iframe:visible').first().contentFrame();
  await activate(current.locator('.studio-nav a').filter({hasText:names[view]}));
  const frame=page.frameLocator('#'+view+'-frame');
  await frame.locator('#workbench-header').waitFor();
  return frame;
}
const {reportChecks} = require('./suite-result');

async function exercise(browser, app, mobile) {
  const context = await browser.newContext(contextOptions(mobile));
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror',err=>errors.push(err.message));
    const activate = node=>mobile?node.tap():node.click();
    await page.goto(pathToFileURL(resolve(app)).href);
    await activate(page.locator('[data-start-project="blank"]'));
    await page.waitForFunction(()=>window.LightingProjectHost.get().layout.lamps.length===0);
    await page.reload();
    const layout = page.frameLocator('#layout-frame');
    await layout.locator('#plan').waitFor();
    assert.equal(await layout.locator('#plan [data-item^="lamp:"]').count(),0);
    const wiring = await navigate(page,'simulator',activate);
    await wiring.locator('#board').waitFor().catch(async err=>{
      const startup=await wiring.locator('#startup-title').textContent();
      const detail=await wiring.locator('#startup-error').textContent({timeout:1000}).catch(()=>'');
      throw Error([startup,detail,...errors,err.message].filter(Boolean).join(' / '));
    });
    assert.equal(await wiring.locator('#board [data-edit-lamp]').count(),0);
    assert.equal(await wiring.locator('#group-count').inputValue(),'0');
    const space = await navigate(page,'space',activate);
    await space.locator('#space-scene svg').first().waitFor();
    assert.equal(await space.locator('#space-scene [data-space-lamp]').count(),0);
    const panel = await navigate(page,'panel',activate);
    await panel.locator('.studio-nav').waitFor();
    assert.equal(await page.evaluate(()=>LightingProject.panelRoomLoads(LightingProjectHost.get())[0].quantity),0);
    await navigate(page,'layout',activate);
    const input=layout.locator('#lamp-count');
    if(!await input.isVisible())await activate(layout.locator('#configuration > summary'));
    assert.equal(await input.inputValue(),'0');
    await input.fill('1');
    await input.press('Enter');
    await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps[0]?.number===1);
    if(mobile) await activate(layout.locator('[data-layout-more-close]'));
    await activate(layout.locator('[data-history-undo]'));
    await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===0);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
(async()=>{
  const browser=await chromium.launch(), checks=[];
  try {
    for(const mobile of [true,false]) {
      const label=mobile?'390×844 觸控':'1440×900';
      try {await exercise(browser,process.argv[2],mobile);checks.push(true);console.log('PASS 8.10z',label,'零燈重開四頁、加入第一盞再復原');}
      catch(error){checks.push(false);console.error('FAIL 8.10z',label,error.message);}
    }
  } finally {await browser.close();}
  process.exitCode=reportChecks(checks);
})().catch(e=>{console.error(e);process.exitCode=1;});
