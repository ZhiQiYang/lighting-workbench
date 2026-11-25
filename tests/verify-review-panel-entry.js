const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {checkLampTouchTargets} = require('./lamp-touch-targets');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function run(file) {
  const results = [];
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(5000);
    await seedLegacyWorkbench(page);
    await page.addInitScript(() => {
      if (window.frameElement?.id !== 'panel-frame') return;
      // Observe the first published card, including the interval before the
      // next inline script is parsed. A later wait would miss an initial flip.
      const observer = new MutationObserver(() => {
        const card = document.querySelector('[data-mobile-device="d2"]');
        if (!card) return;
        window.firstLinkedBranchState = card.getAttribute('aria-expanded');
        observer.disconnect();
      });
      observer.observe(document,{childList:true,subtree:true});
    });
    await page.goto(pathToFileURL(resolve(file)).href);
    const layout = page.frameLocator('#layout-frame');
    await layout.locator('#plan [data-item="lamp:g1"]').waitFor();
    await page.evaluate(() => {
      const p = LightingProject.fromLayout(LayoutModel.demoState());
      LightingProjectHost.replace(LightingProject.assignRoomBranch(p,p.activeRoomId,'d2'));
    });
    const tap = el => el.tap();
    async function selectLamp(id) {
      await layout.locator('#plan [data-item="lamp:'+id+'"] [data-fixture="trim"]').tap();
      await layout.locator('#layout-drawer-close').tap();
    }
    function check(found,expected,label) {
      try { assert.equal(found,expected); results.push(true); console.log('PASS P4.M2',label); }
      catch (e) { results.push(false); console.error('FAIL P4.M2',label,e.message); }
    }
    await selectLamp('g1');
    const panel = await navigate(page,'panel',tap);
    const card = panel.locator('[data-mobile-device="d2"]');
    const first = await card.evaluate(() => window.firstLinkedBranchState);
    check(first,'true','首次出現的分路卡已反映來源房間選燈');
    // Close manually and leave the frame mounted. Switching to another lamp
    // while it is hidden gives the cached frame a new, unconsumed selection.
    if (await card.getAttribute('aria-expanded') === 'true') await card.tap();
    await navigate(page,'layout',tap);
    await selectLamp('g3');
    const immediate = await page.evaluate(() => {
      LightingProjectShow('panel');
      const doc = document.getElementById('panel-frame').contentDocument;
      return doc.querySelector('[data-mobile-device="d2"]').getAttribute('aria-expanded');
    });
    check(immediate,'true','切回已載入配電盤的同一事件已套用新選取');
    await card.tap();
    await card.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    check(await card.getAttribute('aria-expanded'),'false','第一下收合後，延後繪圖保留使用者的決定');
    check(await panel.locator('#panel-drawer').isVisible(),false,'抽屜與按鈕的收合狀態一致');
    await navigate(page,'layout',tap);
    await checkLampTouchTargets(page,layout,'g1');
    results.push(true);
    console.log('PASS P4.M2 示範案的燈名和接法可選取，兩個端子仍可各自拉線');
  } finally { await browser.close(); }
  return reportChecks(results);
}
run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
