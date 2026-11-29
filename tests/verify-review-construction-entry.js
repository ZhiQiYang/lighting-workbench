// The drawing always reads the current project, including edits made outside the layout page.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');

async function exercise(browser, file, mobile) {
  const context = await browser.newContext({
    viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
    isMobile:mobile, hasTouch:mobile
  });
  try {
    const page = await context.newPage();
    const activate = element => mobile ? element.tap() : element.click();
    await page.goto(pathToFileURL(resolve(file)).href, {waitUntil:'domcontentloaded'});
    await activate(page.locator('[data-start-project="demo"]'));
    const layout = page.frameLocator('#layout-frame');
    await activate(layout.locator('[data-workbench-header] [data-open-construction]'));
    const home = page.locator('[data-construction-viewer][data-view="home"]');
    await home.waitFor({timeout:3500});
    const room = home.locator('[data-c-room]').first();
    const id = await room.getAttribute('data-c-room');
    await activate(room);
    const drawing = page.locator('[data-construction-viewer] [data-sheet-room]').first();
    await drawing.locator('[data-plan-lamp]').first().waitFor();
    const initialCount = await drawing.locator('[data-plan-lamp]').count();
    await page.keyboard.press('Escape');
    await home.waitFor();
    await page.keyboard.press('Escape');
    await home.waitFor({state:'hidden'});
    const result = await page.evaluate(id => {
      const P = LightingProject, host = LightingProjectHost;
      let project = P.switchRoom(host.get(), id);
      project = P.renameRoom(project, id, '東側更衣室');
      project.layout = LayoutModel.setLampCount(project.layout, project.layout.lamps.length + 1);
      host.replace(project);
      return host.get().layout.lamps.length;
    }, id);
    await activate(layout.locator('[data-workbench-header] [data-open-construction]'));
    await home.waitFor();
    assert.equal(await home.locator('[data-c-room="'+id+'"] [data-c-name]').innerText(),'東側更衣室');
    await activate(home.locator('[data-c-room="'+id+'"]'));
    await drawing.locator('[data-plan-lamp]').first().waitFor();
    assert.equal(result,initialCount+1);
    assert.equal(await drawing.locator('[data-plan-lamp]').count(),result,'重開施工圖應包含新增的燈');
  } finally {
    await context.close();
  }
}
(async () => {
  const checks = [], browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      const label = '8.15 ' + (mobile ? '手機' : '桌面') + ' 從頁首重新打開施工圖能讀到新房名與新燈位';
      try { await exercise(browser,process.argv[2],mobile); console.log('PASS',label); checks.push(true); }
      catch (error) { console.error('FAIL',label,error.message); checks.push(false); }
    }
  } finally { await browser.close(); }
  process.exitCode = reportChecks(checks);
})().catch(error => { console.error(error); process.exitCode = 1; });
