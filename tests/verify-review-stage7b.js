// Q10：Q8 回修驗收的剩餘問題（reports/審查-回修Q8.md，決策 D35）。
const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const file = resolve(process.argv[2]);
const output = process.argv[3];
const {LightingProject} = loadProjectModels(file);
const raw = structuredClone(LightingProject.toStoredProject(LightingProject.createDemoProject()));
const results = [];
const requested = new Set((process.env.Q10_CASES || '').split(',').filter(Boolean));
const deviceOf = kind => raw.panel.devices.find(device => device.kind === kind).id;

async function check(browser, mobile, id, exercise) {
  if (requested.size && !requested.has(id)) return;
  const context = await browser.newContext({...contextOptions(mobile), offline:true});
  const mode = mobile ? 'mobile' : 'desktop';
  const act = target => mobile ? target.tap() : target.click();
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  const screenshot = state => output && page.screenshot({path:join(output, mode+'-'+id+(state?'-'+state:'')+'.png'), animations:'disabled'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await seedExisting(context, raw);
    await page.goto(pathToFileURL(file).href+'?view=panel');
    const frame = await navigate(page, 'panel', act);
    await exercise(page, frame, act, screenshot, mobile);
    await screenshot();
    assert.deepEqual(errors, []);
    results.push(true); console.log('PASS 7.2b-'+id, mode);
  } catch (error) {
    await screenshot('fail');
    results.push(false); console.error('FAIL 7.2b-'+id, mode, error.stack);
  } finally { await context.close(); }
}

async function openBoard(frame, act, mobile) {
  if (mobile) await act(frame.locator('#panel-mobile-zoom'));
  const board = frame.locator('#panel-board');
  await board.locator('[data-component-face="main"]').waitFor();
  return board;
}
const closeBoard = (frame, act, mobile) => mobile ? act(frame.locator('#panel-mobile-done')) : null;

// 每條導線畫成哪一種線：火線、N 或接地。
const conductors = board => board.locator('[data-wire]').evaluateAll(nodes =>
  Object.fromEntries(nodes.map(node => [node.dataset.wire, {kind:node.dataset.conductor, neutralArt:Boolean(node.querySelector('[data-neutral-id]'))}])));

async function sameConductors(board, before) {
  const after = await conductors(board);
  for (const [id, was] of Object.entries(before)) {
    assert.equal(after[id].kind, was.kind, '導線 '+id+' 的線種不因跳脫改變');
    assert.equal(after[id].neutralArt, was.neutralArt, '導線 '+id+' 不因跳脫改畫成 N 線或火線');
  }
  return after;
}

async function wire(page, frame, board, act, from, to, expect) {
  await act(board.locator('[data-port="'+from+'"]'));
  await act(board.locator('[data-port="'+to+'"]'));
  const dialog = frame.locator('#panel-confirm[open]');
  const warning = await dialog.innerText();
  assert.match(warning, expect);
  const before = await page.evaluate(() => LightingProjectHost.get().panel.wires.length);
  await act(dialog.getByRole('button',{name:'確認接線',exact:true}));
  assert.equal(await page.evaluate(() => LightingProjectHost.get().panel.wires.length), before+1);
  return warning;
}

const state = page => page.evaluate(() => {
  const project = LightingProjectHost.get();
  return {devices:Object.fromEntries(project.panel.devices.map(d => [d.id,d])),
    supply:LightingProject.panelSupply(project,project.panel).branchSupply,
    message:LightingProject.evaluateLayout(project).panelMessage};
});

async function protectLiving(page) {
  return page.evaluate(() => {
    const host = LightingProjectHost, p = host.get(), M = PanelModel;
    let panel = M.add(p.panel,'rcd');
    const {id} = panel.devices.at(-1);
    const direct = panel.wires.find(w => [w.from,w.to].includes('d1:out') && [w.from,w.to].includes('d2:in'));
    panel = M.disconnect(panel,direct.id);
    panel = M.connect(panel,'d4:2',id+':n-in');
    panel = M.connect(panel,'d1:out',id+':l-in');
    panel = M.connect(panel,id+':l-out','d2:in');
    panel = M.setBranchReturn(panel,'d2',id+':n-out');
    host.replace({...p,panel});
    return id;
  });
}

async function run() {
  if (output) mkdirSync(output,{recursive:true});
  const browser = await chromium.launch();
  const neutral = deviceOf('neutral'), earth = deviceOf('earth');
  try {
    for (const mobile of [true,false]) {
      // A1：按 T 鍵跳脫後，配電盤頁照實寫原因，不說成接線錯誤。
      await check(browser,mobile,'A1',async(page,frame,act,shot)=>{
        const id = await protectLiving(page);
        const board = await openBoard(frame,act,mobile);
        assert.ok((await state(page)).supply.d2.powered);
        await act(board.locator('[data-rcd-test="'+id+'"]'));
        const after = await state(page);
        assert.equal(after.devices[id].tripReason,'rcd-test');
        assert.equal(after.supply.d2.powered,false);
        await shot('board');
        await closeBoard(frame,act,mobile);
        const summary = await frame.locator('#panel-summary').textContent();
        assert.match(summary,/1 路跳脫（漏電斷路器/);
        assert.match(summary,/T 測試鍵/);
        assert.doesNotMatch(summary,/N 未接通/);
        const again = await openBoard(frame,act,mobile);
        await act(again.locator('[data-part="d2"] [data-panel-device-label]'));
        const text = await frame.locator('#panel-inspector').textContent();
        await shot('branch');
        assert.match(text,/T 測試鍵/);
        assert.doesNotMatch(text,/電流不平衡/);
        assert.doesNotMatch(text,/N 回路仍未接通/);
        await closeBoard(frame,act,mobile);
        for (const [view,selector] of Object.entries({simulator:'#circuit-rcd-readout',layout:'#wall-switch-hint'})) {
          const current = await navigate(page,view,act);
          assert.match(await current.locator(selector).textContent(),/T 測試鍵/);
        }
      });
      // A2：總開關跳脫後，每條導線仍是原本的線種（D35③）。
      await check(browser,mobile,'A2',async(page,frame,act,shot)=>{
        const board = await openBoard(frame,act,mobile);
        const before = await conductors(board);
        const feeders = await page.evaluate(() => LightingProjectHost.get().panel.wires
          .filter(w => [w.from,w.to].includes('d1:out')).map(w => w.id));
        assert.ok(feeders.length >= 2);
        for (const id of feeders) assert.equal(before[id].kind,'live');
        await wire(page,frame,board,act,'d1:out',neutral+':3',/總開關.*N 短路.*跳脫/s);
        assert.equal((await state(page)).devices.d1.tripReason,'panel-main-neutral-short');
        await shot('tripped');
        const after = await sameConductors(board,before);
        for (const id of feeders) assert.equal(after[id].neutralArt,false,'火線不畫成 N 雙線');
      });
      // A3：火線碰到接地排是接地故障，上游最近的斷路器跳脫（D35①）。
      await check(browser,mobile,'A3-main',async(page,frame,act,shot)=>{
        const board = await openBoard(frame,act,mobile);
        const before = await conductors(board);
        const warning = await wire(page,frame,board,act,'d1:out',earth+':3',/接地/);
        assert.match(warning,/總開關.*跳脫/s);
        const after = await state(page);
        assert.equal(after.devices.d1.tripped,true);
        assert.equal(after.devices.d1.tripReason,'panel-main-earth-fault');
        assert.ok(Object.values(after.supply).every(feed => !feed.powered));
        assert.match(after.message,/接地/);
        assert.match(after.message,/總開關.*跳脫/);
        assert.match(await board.locator('[data-part="d1"] [data-panel-device-label]').textContent(),/跳脫/);
        await shot('tripped');
        await sameConductors(board,before);
        await closeBoard(frame,act,mobile);
        const summary = await frame.locator('#panel-summary').textContent();
        assert.match(summary,/總開關已跳脫/);
        assert.doesNotMatch(summary,/N 未接通/);
        for (const [view,selector] of Object.entries({simulator:'#circuit-rcd-readout',layout:'#fault-message',space:'#space-switch-supply'})) {
          const current = await navigate(page,view,act);
          assert.match(await current.locator(selector).textContent(),/總開關.*跳脫/);
        }
      });
      await check(browser,mobile,'A3-branch',async(page,frame,act,shot)=>{
        await page.evaluate(() => {
          const host = LightingProjectHost, P = LightingProject, L = LayoutModel;
          let p = P.addRoom(host.get(),'回修測試臥室');
          p = P.replaceLayout(p,L.setLampCount(L.demoState(),4),p.layout);
          p = P.assignRoomBranch(p,p.activeRoomId,'d3');
          host.replace(p);
        });
        const board = await openBoard(frame,act,mobile);
        const before = await conductors(board);
        const warning = await wire(page,frame,board,act,'d3:out',earth+':3',/接地/);
        assert.match(warning,/房間照明.*跳脫/s);
        const after = await state(page);
        assert.equal(after.devices.d3.tripReason,'panel-earth-fault');
        assert.equal(after.devices.d1.on,true);
        assert.equal(after.devices.d1.tripped,undefined);
        assert.equal(after.supply.d2.powered,true,'沒碰到故障的分路照常供電');
        assert.equal(after.supply.d3.powered,false);
        assert.match(after.message,/接地/);
        assert.match(await board.locator('[data-part="d3"] [data-panel-device-label]').textContent(),/跳脫/);
        await shot('tripped');
        await sameConductors(board,before);
        // 短路還在時扳回 ON 會再跳；移除故障線後才能復歸送電。
        await page.evaluate(() => {
          const host = LightingProjectHost, p = host.get(), M = PanelModel;
          const fault = p.panel.devices.find(d => d.id === 'd3').tripWireIds;
          host.replace({...p,panel:M.disconnect(p.panel,fault[0])});
        });
        const cleared = await state(page);
        assert.equal(cleared.devices.d3.tripped,true,'移除故障線後仍要手動復歸');
      });
    }
  } finally { await browser.close(); }
  return reportChecks(results);
}

run().then(code=>{process.exitCode=code;}).catch(error=>{console.error('FAIL Q10',error.stack);process.exitCode=1;});
