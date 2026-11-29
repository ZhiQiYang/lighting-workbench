const assert = require('node:assert/strict');
const {mkdir} = require('node:fs/promises');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function run(file, shots) {
  const browser = await chromium.launch();
  const results = [];
  if (shots) await mkdir(shots, {recursive:true});
  try {
    for (const mobile of [true, false]) {
      const device = mobile ? 'mobile' : 'desktop';
      const context = await browser.newContext({...contextOptions(mobile), deviceScaleFactor:1});
      await context.setOffline(true);
      const page = await context.newPage();
      const act = locator => mobile ? locator.tap() : locator.click();
      const shot = name => shots && page.screenshot({path:join(shots, device+'-'+name+'.png'), scale:'css', animations:'disabled'});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const state = () => page.evaluate(() => {
        const {panel, layout} = LightingProjectHost.get();
        return {panel, power:layout.powerOn, stage:layout.stageIndex};
      });
      async function check(id, name, exercise) {
        try {
          await exercise();
          results.push(true);
          console.log('PASS 7.1-'+id, device, name);
        } catch (error) {
          results.push(false);
          console.error('FAIL 7.1-'+id, device, name, error.stack);
        }
      }
      try {
        await page.goto(pathToFileURL(resolve(file)).href, {waitUntil:'domcontentloaded'});
        await act(page.locator('dialog[open] [data-start-project="demo"]'));
        const layout = await navigate(page, 'layout', act);
        const ic = layout.locator('#plan [data-item="ic:ic"]');
        await ic.waitFor();
        await shot('layout');
        await check('A', '布局的控制器外殼保留六個圖面端點與型號', async () => {
          const ports = layout.locator('#plan [data-port^="ic:"]');
          assert.deepEqual((await ports.evaluateAll(nodes => nodes.map(n => n.dataset.port))).sort(),
            ['ic:blue','ic:common','ic:neutral','ic:red','ic:white','ic:yellow']);
          assert.match(await ic.getAttribute('aria-label'), /WS-5003/);
          assert.equal(await ic.locator('[data-art-detail="controller-shell"]').count(), 1);
        });
        const materials = layout.locator('#materials-dialog[open]');
        if (!await layout.locator('#open-materials').isVisible())
          await act(layout.locator('#configuration > summary'));
        await act(layout.locator('#open-materials'));
        await materials.waitFor();
        await shot('materials');
        await check('B', '離線顯示銅芯、環端子和三桿快接頭', async () => {
          for (const id of ['cable','crimp','lever']) {
            const graphic = materials.locator('img[data-equipment-art="'+id+'"]');
            assert.ok(await graphic.isVisible());
            const parts = await graphic.evaluate(async el => {
              await el.decode();
              const source = decodeURIComponent(el.src.slice(el.src.indexOf(',')+1));
              const doc = new DOMParser().parseFromString(source,'image/svg+xml');
              return [...doc.querySelectorAll('[data-art-detail]')].map(node => node.getAttribute('data-art-detail'));
            });
            const required = {cable:['copper-strands'], crimp:['crimp-barrel','ring-tongue'], lever:['inspection-face','lever-1','lever-2','lever-3']};
            assert.deepEqual(parts, required[id]);
          }
        });
        await act(materials.locator('#close-materials'));
        const circuit = await navigate(page, 'simulator', act);
        const rocker = circuit.locator('#board [data-wall-switch]');
        const rockerFace = rocker.locator('[data-equipment-art="wall-switch"]');
        const controllerFace = circuit.locator('#board .controller-body [data-equipment-art="controller"]');
        await shot('circuit');
        await check('C', '接線圖的翹板可操作，兩種外觀保持同一位置', async () => {
          const initial = await state();
          const before = await rockerFace.getAttribute('href');
          const bounds = await rockerFace.boundingBox();
          await act(rocker);
          assert.notEqual((await state()).power, initial.power);
          const after = await rockerFace.getAttribute('href');
          assert.notEqual(after, before);
          assert.deepEqual(await rockerFace.boundingBox(), bounds);
          await shot('circuit-switch');
          assert.ok(decodeURIComponent(before).includes('data-art-detail="rocker"'));
          assert.ok(decodeURIComponent(after).includes('data-art-detail="rocker"'));
          assert.ok(decodeURIComponent(await controllerFace.getAttribute('href')).includes('data-art-detail="controller-shell"'));
        });
        const panel = await navigate(page, 'panel', act);
        if (mobile) await act(panel.locator('#panel-mobile-zoom'));
        const board = panel.locator('#panel-board');
        await board.locator('[data-component-face="main"]').waitFor();
        await shot('panel');
        await check('D', '盤面各器材的辨識部位與模型端子座標', async () => {
          const expected = {main:'molded-shoulder', 'bh-1p20':'bh-marking', branch:'molded-shoulder',
            neutral:'drilled-brass', earth:'drilled-brass', 'terminal-block':'barrier-fin', 'din-rail':'formed-flange'};
          const rendered = await board.evaluate((svg, features) => {
            const issues = [];
            for (const [key, art] of Object.entries(features)) {
              const face = svg.querySelector('[data-component-face="'+key+'"]');
              if (!face && key === 'branch') continue;
              if (!face?.querySelector('[data-art-detail="'+art+'"]')) issues.push(key);
            }
            const panelModel = parent.LightingProjectHost.get().panel;
            for (const port of PanelModel.ports(panelModel)) {
              const element = svg.querySelector('[data-port="'+port.id+'"]');
              const matrix = element?.transform.baseVal.consolidate().matrix;
              if (matrix?.e !== port.x || matrix?.f !== port.y) issues.push(port.id);
            }
            return issues;
          }, expected);
          assert.deepEqual(rendered, []);
        });
        await check('E', '漏電斷路器使用同一組四端、T 鍵外觀與操作手柄', async () => {
          const setup = await page.evaluate(() => {
            const host = LightingProjectHost, project = host.get(), model = PanelModel;
            const position = model.findSpace(project.panel, 'rcd');
            const panel = model.add(project.panel, 'rcd', position.x, position.y);
            const device = panel.devices.at(-1);
            host.replace({...project, panel});
            return device;
          });
          const part = board.locator('[data-part="'+setup.id+'"]');
          await part.waitFor();
          const ports = board.locator('[data-port^="'+setup.id+':"]');
          assert.equal(await ports.count(), 4);
          if (shots) await shot('panel-rcd');
          const face = part.locator('[data-component-face="rcd"]');
          assert.equal(await face.locator('[data-rcd-case]').count(), 1);
          assert.equal(await face.locator('[data-art-detail="test-key"]').count(), 1);
          assert.equal(await part.locator('[data-handle-state="on"]').count(), 1);
          assert.ok(!errors.length, errors.join('\n'));
        });
      } catch (error) {
        results.push(false);
        console.error('FAIL 7.1-run', device, error.stack);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  return reportChecks(results);
}

if (require.main === module) run(process.argv[2], process.argv[3]).then(code => {
  process.exitCode = code;
}).catch(error => { console.error(error); process.exitCode = 1; });
