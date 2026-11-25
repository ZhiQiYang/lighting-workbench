const assert = require('node:assert/strict');
const {mkdtemp, unlink, rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {legacyFixture} = require('./verify-review-neutral-ui');
const {seed,open} = require('./verify-review-number-ui');
const {reportChecks} = require('./suite-result');

async function run(input) {
  const browser = await chromium.launch();
  const editor = await browser.newContext({acceptDownloads:true});
  const offline = await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const tmp = await mkdtemp(join(tmpdir(),'lighting-neutral-preview-'));
  const result = [];
  try {
    await seed(editor, legacyFixture(false));
    const page = await editor.newPage(), preview = await offline.newPage();
    page.setDefaultTimeout(12000);
    await open(page, resolve(input));
    await preview.goto(pathToFileURL(resolve(input)).href);
    const layoutDocument = JSON.parse(await preview.locator('#layout-document').textContent());
    for (const selector of ['#project-preview', '#static-preview']) {
      try {
        if (selector === '#static-preview') await preview.setContent(layoutDocument);
        const drawings = preview.locator(selector+' > svg');
        assert.equal(await drawings.count(), 2, '應分別提供手機與桌面原始預覽');
        for (const drawing of await drawings.all()) {
          assert.equal(await drawing.locator('[data-neutral-wire]').count(), 0, '空房不能出現捏造的線');
          const label = drawing.locator('[data-box-neutral-label][data-n-badge]');
          assert.equal(await label.count(), 1, '接線盒應標示一個有背景的 N');
          assert.equal(await label.locator('text').textContent(), 'N');
          const ink = await label.locator('text').evaluate(node => getComputedStyle(node).fill);
          const background = await label.locator('circle').evaluate(node => getComputedStyle(node).fill);
          assert.deepEqual([ink, background], ['rgb(248, 250, 252)', 'rgb(7, 17, 30)']);
          const dot = drawing.locator('[data-neutral-dot]').first();
          assert.deepEqual(await dot.locator('circle').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).fill)),
            ['rgb(248, 250, 252)', 'rgb(7, 17, 30)'], '預設接線盒的 N 端子必須可辨識');
        }
        result.push(true); console.log('PASS 8.8 出廠無腳本預覽',selector);
      } catch (error) {
        result.push(false); console.error('FAIL 8.8 出廠無腳本預覽',selector,error.message);
      }
    }
    for (const view of ['layout','simulator','panel','space']) {
      const file = join(tmp,view+'.html');
      try {
        const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(view => {
          const project = LightingProjectHost.get();
          return LightingProjectDownload({...project,nColor:'black'}, view);
        }, view)]);
        await download.saveAs(file);
        await preview.goto(pathToFileURL(file).href);
        const fallback = preview.locator('#host-fallback');
        assert.equal(await fallback.isVisible(), true);
        const initial = JSON.parse(await preview.locator('#project-initial-state').textContent());
        assert.equal(initial.nColor, 'black');
        const group = fallback.locator('#project-preview [data-neutral-wire]');
        if (view === 'space') {
          assert.equal(await group.count(), 0, '空間3D模型不應捏造房內電線');
          assert.ok(await fallback.locator('#project-preview svg').count());
        } else {
          assert.ok(await group.count() > 0, '離線圖面缺少已接的 N 線');
          const colours = await group.evaluateAll(elements => elements.map(g => {
            const line = g.querySelector('[data-neutral-outline]'), core = g.querySelector('[data-neutral-core]');
            return [g.dataset.neutralWire,line && getComputedStyle(line).stroke,core && getComputedStyle(core).stroke];
          }));
          for (const colour of colours) assert.deepEqual(colour,['black','rgb(168, 181, 196)','rgb(5, 8, 13)']);
          assert.ok(await fallback.locator('#project-preview [data-n-badge]').count() >= 1);
        }
        result.push(true); console.log('PASS 8.8 HTML 無腳本預覽',view);
      } catch (error) {
        result.push(false); console.error('FAIL 8.8 HTML 無腳本預覽',view,error.message);
      } finally {
        await preview.goto('about:blank');
        await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    }
  } finally {
    await offline.close(); await editor.close(); await browser.close();
    await rmdir(tmp);
  }
  return reportChecks(result);
}
run(process.argv[2]).then(code => {process.exitCode=code;}).catch(error => {console.error(error);process.exitCode=1;});
