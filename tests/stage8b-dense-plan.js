// Q5 W5. The printed lamp number must identify the saved ceiling position.
const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {constructionPage} = require('./construction-page');

function createFixture(models, count) {
  const {LayoutModel, LightingProject} = models;
  const demo = LightingProject.createDemoProject();
  if (count === 6) return LightingProject.toStoredProject(demo);
  let layout = LayoutModel.setLampCount(demo.layout, count);
  for (const [i, lamp] of layout.lamps.entries()) {
    for (const [side, source] of [['a', 'ic:' + ['blue','yellow','white'][i % 3]], ['b', 'box:neutral']]) {
      const pin = 'lamp:' + lamp.id + ':' + side;
      if (!layout.wires.some(wire => wire.from === pin || wire.to === pin))
        layout = LayoutModel.connect(layout, source, pin);
    }
  }
  return LightingProject.toStoredProject(LightingProject.replaceLayout(demo, layout));
}

function measure(svg, state) {
  const outline = svg.querySelector('[data-plan-outline]');
  const outlineBox = outline.getBBox();
  const sx = outlineBox.width / state.width, sy = outlineBox.height / state.depth;
  const toScreen = (node, x, y) => new DOMPoint(x, y).matrixTransform(node.getScreenCTM());
  const wall = outline.getBoundingClientRect();
  const labels = [], leaders = [], issues = [];
  for (const lamp of state.lamps) {
    const group = svg.querySelector('[data-c-lamp="' + lamp.id + '"]');
    const label = group?.querySelector('[data-lamp-number]');
    if (!label || Number(label.textContent.trim()) !== lamp.number) {
      issues.push(lamp.id + ' 缺少可見的固定燈號 ' + lamp.number);
      continue;
    }
    const r = label.getBoundingClientRect();
    const m = label.getScreenCTM();
    // The text baseline is font-dependent. Use the glyph's horizontal centre
    // and the centre of its printed number badge when testing a lamp position.
    const expected = toScreen(outline, outlineBox.x + lamp.x*sx, outlineBox.y + lamp.y*sy);
    const origin = toScreen(group, 0, 0);
    const distance = Math.hypot(origin.x-expected.x, origin.y-expected.y);
    const rect = {x:r.x, y:r.y, right:r.right, bottom:r.bottom};
    labels.push({id:lamp.id, number:lamp.number, rect, distance, expected:{x:expected.x, y:expected.y}});
    if (!r.width || !r.height || getComputedStyle(label).visibility === 'hidden' ||
        parseFloat(getComputedStyle(label).fontSize)*Math.hypot(m.c,m.d) < 11.95)
      issues.push(lamp.id + ' 燈號不可讀');
    if (r.left < wall.left-.5 || r.right > wall.right+.5 || r.top < wall.top-.5 || r.bottom > wall.bottom+.5)
      issues.push(lamp.id + ' 燈號在房間外');
    if (state.lamps.length === 24 && (distance > 1 || expected.x < r.left-1 || expected.x > r.right+1 ||
        expected.y < r.top-1 || expected.y > r.bottom+1))
      issues.push(lamp.id + ' 燈號與實際燈位相距 ' + distance.toFixed(1) + 'px');
    if (state.lamps.length === 6) {
      const body = group.querySelector('[data-plan-pill]')?.getBoundingClientRect();
      if (!body || expected.x < body.left-1 || expected.x > body.right+1 || expected.y < body.top-1 || expected.y > body.bottom+1)
        issues.push(lamp.id + ' 普通 1.5 m 燈距的膠囊沒有涵蓋安裝點');
      const sides = [...group.querySelectorAll('[data-port-label]')].map(n => n.textContent.trim());
      if (!/^A[藍黃白]$/.test(sides[0]) || sides[1] !== 'B N') issues.push(lamp.id + ' 普通排燈 A/B 標示不完整');
    }
  }
  for (const [i,a] of labels.entries()) for (const b of labels.slice(i+1)) {
    if (Math.min(a.rect.right,b.rect.right) > Math.max(a.rect.x,b.rect.x)+.5 &&
        Math.min(a.rect.bottom,b.rect.bottom) > Math.max(a.rect.y,b.rect.y)+.5)
      issues.push(a.id + ' 和 ' + b.id + ' 印刷燈號相疊');
  }
  for (const part of svg.querySelectorAll('[data-installation-point]')) {
    const path = part.querySelector('path');
    if (!path) continue;
    const length = path.getTotalLength();
    const at = d => path.getPointAtLength(d).matrixTransform(path.getScreenCTM());
    const a = at(0), b = at(length);
    leaders.push({id:part.dataset.installationPoint, a:{x:a.x,y:a.y}, b:{x:b.x,y:b.y}});
  }
  const orient = (a,b,p) => (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
  let crossings = 0;
  for (const [i,one] of leaders.entries()) for (const two of leaders.slice(i+1))
    if (orient(one.a,one.b,two.a)*orient(one.a,one.b,two.b) < 0 &&
        orient(two.a,two.b,one.a)*orient(two.a,two.b,one.b) < 0) crossings++;
  if (crossings) issues.push('燈位指引線互相穿越 ' + crossings + ' 處');
  return {labels, crossings, leaderCount:leaders.length, scale:svg.getScreenCTM().a, issues};
}

async function checkRoom(page, file, stored, count, mobile, evidence, shot) {
  const act = element => mobile ? element.tap() : element.click();
  const viewer = constructionPage(page, act);
  await page.goto(pathToFileURL(file).href, {waitUntil:'domcontentloaded'});
  if (count === 6) {
    await act(page.locator('[data-start-project=demo]'));
  } else {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), act(page.locator('[data-welcome-import]'))]);
    await picker.setFiles({name:'24盞等距施工.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(stored))});
    await act(page.locator('dialog.project-import-dialog[open] [data-import-action=confirm]'));
  }
  const frame = page.frameLocator('#layout-frame');
  await frame.locator('#plan [data-item="lamp:g'+count+'"]').waitFor();
  const state = await page.evaluate(() => {
    const p = LightingProjectHost.get();
    return {id:p.activeRoomId, width:p.layout.room.width, depth:p.layout.room.depth,
      lamps:p.layout.lamps.map(({id,number,x,y}) => ({id,number,x,y})),
      wires:p.layout.wires.map(({id,from,to}) => ({id,from,to}))};
  });
  assert.equal(state.lamps.length,count);
  assert.equal(state.wires.length,2+2*count);
  if (count === 6) assert.equal(state.lamps[1].x-state.lamps[0].x,1.5);
  await act(frame.locator('[data-open-construction]'));
  await viewer.choose('room',state.id);
  const svg = viewer.plan(state.id).locator('svg').first();
  await svg.locator('[data-c-lamp="g'+count+'"]').waitFor({state:'attached'});
  evidence.geometry = await svg.evaluate(measure,state);
  await shot('plan');
  const failures = [...evidence.geometry.issues];
  if (mobile && Math.abs(evidence.geometry.scale-1) > .012) failures.push('100% 手機平面圖比例 '+evidence.geometry.scale);
  const card = viewer.root.locator('[data-lamp-card]');
  evidence.opened = [];
  for (const lamp of [state.lamps[0], state.lamps[Math.floor(count/2)], state.lamps.at(-1)]) {
    const group=svg.locator('[data-c-lamp="'+lamp.id+'"]');
    const number=group.locator('[data-lamp-number]');
    const tapSize=async()=>{
      const box=await group.locator('[data-plan-lamp-hit]').boundingBox();
      return box && box.width>=43.99 && box.height>=43.99;
    };
    // D27 / Q6 X9: keep the full-room geometry checks above. A crowded
    // printed number becomes a direct map target only at a usable scale.
    const plus=viewer.root.locator('[data-c-zoom=in]');
    while(!await tapSize() && await plus.isEnabled())await act(plus);
    let control=number;
    if(!await tapSize()){
      const picker=viewer.plan(state.id).locator('[data-plan-picker]');
      if(!await picker.evaluate(el=>el.open))await act(picker.locator('summary'));
      control=picker.locator('[data-pick-lamp="'+lamp.id+'"]');
      const target=await control.boundingBox();
      assert.ok(target && target.width>=43.99 && target.height>=43.99,'最大倍率仍密集時應有完整燈號選取鈕');
    }
    await control.scrollIntoViewIfNeeded();
    const box = await control.boundingBox();
    if (mobile) await page.touchscreen.tap(box.x+box.width/2, box.y+box.height/2);
    else await page.mouse.click(box.x+box.width/2, box.y+box.height/2);
    await card.waitFor();
    const actual = Number(await card.getAttribute('data-lamp-number'));
    evidence.opened.push({tapped:lamp.number, opened:actual, zoom:await viewer.root.locator('[data-zoom-value]').innerText(),
      via:control===number?'map':'picker'});
    assert.equal(actual,lamp.number,'點平面圖燈號應開該盞燈卡');
    if (lamp.id !== state.lamps.at(-1).id) {
      await act(card.locator('.close'));
      await card.waitFor({state:'hidden'});
    }
  }
  await shot('card');
  await act(card.locator('[data-only]'));
  const rows = viewer.root.locator('[data-wire-row]:visible');
  const attached = state.wires.filter(w => [w.from,w.to].some(pin => pin.startsWith('lamp:'+state.lamps.at(-1).id+':')));
  const drawnIds = await rows.evaluateAll(ns => ns.map(n => n.dataset.wireRow));
  assert.deepEqual(drawnIds.slice().sort(), attached.map(w => w.id).sort());
  evidence.filtered = drawnIds;
  await shot('wires');
  await act(rows.first());
  const highlighted = viewer.root.locator('[data-vp]:visible [data-c-wire][opacity="1"]');
  assert.equal(await highlighted.getAttribute('data-c-wire'), drawnIds[0]);
  assert.deepEqual(failures, [], '施工圖應把每個印刷燈號放在對應安裝位置');
}

async function run(file, out) {
  file = resolve(file);
  if (out) await mkdir(out, {recursive:true});
  const models = loadProjectModels(file);
  const dense = createFixture(models,24);
  const browser = await chromium.launch();
  let passed=0, failed=0;
  try {
    for (const mobile of [true,false]) for (const count of [24,6]) {
      const name = (mobile?'mobile':'desktop')+'-W5-'+count;
      const ctx = await browser.newContext(contextOptions(mobile));
      const page = await ctx.newPage(), evidence = {};
      const shot = async view => {
        if (out) await page.screenshot({path:join(out,name+'-'+view+'.png'),scale:'css',animations:'disabled'});
      };
      try {
        await checkRoom(page,file,dense,count,mobile,evidence,shot);
        console.log('PASS 8.19-W5',name,'燈位、燈號與接線表相符'); passed++;
      } catch (error) {
        evidence.error = error.message;
        console.error('FAIL 8.19-W5',name,error.message); failed++;
      } finally {
        if (out) await writeFile(join(out,name+'.json'),JSON.stringify(evidence,null,2));
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
  return {passed,failed};
}

module.exports = {run,createFixture};
if (require.main === module) run(...process.argv.slice(2)).then(({passed,failed}) => {
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode = failed ? 1 : 0;
}).catch(error => { console.error(error); process.exitCode=1; });
