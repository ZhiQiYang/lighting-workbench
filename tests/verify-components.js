// 元件外觀、位置和操作驗收。第一個參數為單檔應用程式的路徑。
const {seedLegacyWorkbench} = require('./existing-workbench');
const { chromium } = require('playwright');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const panelChecks = require('./components-panel');
const wiringChecks = require('./components-wiring');

async function main() {
  if (!process.argv[2]) throw Error('請指定 app HTML 檔');
  const url = pathToFileURL(resolve(process.argv[2])).href;
  const browser = await chromium.launch();
  const outcomes = [];
  const names = {layout: '燈具布局', simulator: '接線圖', panel: '配電盤', space: '房間建模'};
  async function openView(view, viewport = {width: 1440, height: 900}) {
    const context = await browser.newContext({viewport});
    const page = await context.newPage();
    try {
      await seedLegacyWorkbench(page);
      await page.goto(url);
      const layout = page.frameLocator('#layout-frame');
      await layout.locator('.studio-nav').waitFor();
      if (view !== 'layout') {
        await layout.locator('.studio-nav a').filter({hasText: names[view]}).first().click();
      }
      await page.frameLocator('#' + view + '-frame').locator('.studio-nav').waitFor();
      return {page, context, frame: page.frame({name: view + '-frame'})};
    } catch (error) {
      await context.close();
      throw error;
    }
  }
  async function check(id, name, fn) {
    try {
      await fn();
      outcomes.push(true);
      console.log('PASS', id, name);
    } catch (error) {
      outcomes.push(false);
      console.log('FAIL', id, name, '→', error.message.replace(/\s+/g, ' ').slice(0, 240));
    }
  }
  try {
    await panelChecks({openView, check});
    await wiringChecks({openView, check});
  } finally {
    await browser.close();
  }
  const good = outcomes.filter(Boolean).length;
  console.log(good + ' 項通過，' + (outcomes.length - good) + ' 項未通過');
  process.exitCode = outcomes.length > 0 && good === outcomes.length ? 0 : 1;
}
main().catch(error => { console.error('FAIL RUN', error.message); process.exitCode = 1; });
