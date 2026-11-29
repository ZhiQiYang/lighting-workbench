// B1 / D31: a real branch and an unassigned room share the same panel and lamp ID.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {activateVisible} = require('./visible-control-input');

const selectors = {
  layout: '#plan [data-item="lamp:g1"]',
  simulator: '#board [data-edit-lamp="g1"]',
  space: '#space-scene [data-space-lamp="g1"][data-lamp-state]',
  panel: '#panel-mobile-list:visible, #panel-overview:visible'
};
const names = {layout:'燈具布局', simulator:'接線圖', space:'房間建模', panel:'配電盤'};

function installFixture() {
  const P = window.LightingProject, L = window.LayoutModel;
  function wired(name) {
    let layout = L.defaultState();
    layout.lamps = [{...layout.lamps[0], name}];
    for (const [a,b] of [['box:control','ic:red'], ['box:neutral','ic:neutral'], ['ic:blue','lamp:g1:a'], ['box:neutral','lamp:g1:b']]) {
      layout = L.connect(layout,a,b);
    }
    return layout;
  }
  let project = P.fromLayout(wired('客廳燈'));
  const assigned = project.activeRoomId;
  project = P.renameRoom(project, assigned, '客廳');
  project = P.addRoom(project, '書房');
  const unassigned = project.activeRoomId;
  project = P.replaceLayout(project,wired('書房燈'),project.layout);
  project = P.switchRoom(project,assigned);
  // A room saved before the panel existed legitimately has an empty assignments map.
  project = P.assignRoomBranch(project,assigned,'d2');
  if (Object.values(P.roomSnapshot(project,unassigned).assignments).some(Boolean)) {
    throw Error('測試房已有分路');
  }
  window.LightingProjectHost.replace(project);
  return {assigned,unassigned};
}

async function navigate(page,view,activate) {
  const current = page.locator('iframe:visible').first();
  if (await current.getAttribute('id') !== view+'-frame') {
    await activate(current.contentFrame().locator('.studio-nav a:visible').filter({hasText:names[view]}).first());
  }
  const frame = page.frameLocator('#'+view+'-frame');
  await frame.locator(selectors[view]).first().waitFor();
  return frame;
}

async function manager(page,activate) {
  let opener = page.locator('iframe:visible').first().contentFrame().locator('[data-open-rooms]').first();
  if (!await opener.count()) opener = page.locator('[data-open-rooms]').first();
  const closedMenu = opener.locator('xpath=ancestor::details[not(@open)]/summary');
  if (await closedMenu.count()) await activate(closedMenu.first());
  await activate(opener);
  const dialog = page.locator('[data-room-manager]:visible');
  await dialog.waitFor();
  return dialog;
}

async function showRoom(page,roomId,mainOn) {
  await page.evaluate(({roomId,mainOn}) => LightingProjectHost.update(current => {
    const next = LightingProject.switchRoom(current,roomId);
    const main = next.panel.devices.find(device => device.kind === 'main');
    if (main.on !== mainOn) next.panel = PanelModel.toggle(next.panel,main.id);
    return next;
  }), {roomId,mainOn});
}

async function inspectLamp(frame,view) {
  return frame.locator(selectors[view]).first().evaluate((node,view) => {
    const lit = view === 'layout' ? !!node.querySelector('[data-lamp-light="halo"]')
      : view === 'simulator' ? node.classList.contains('lit') : node.dataset.lampState === 'on';
    return {lit, description: [node.getAttribute('aria-label'),node.textContent].filter(Boolean).join(' ')};
  },view);
}

async function overview(page,activate,tab=activate) {
  const frame = await navigate(page,'panel',tab);
  const phoneList=frame.locator('#panel-mobile-list:visible');
  if (await phoneList.count()) return phoneList;
  const trigger = frame.locator('#panel-overview');
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await activate(trigger);
  const drawer = frame.locator('#panel-drawer:visible');
  await drawer.waitFor();
  return drawer;
}

async function exercise(page,mobile,check) {
  const activate = locator => mobile ? locator.tap() : locator.click();
  const tab = link => activateVisible(link,mobile);
  await page.frameLocator('#layout-frame').locator(selectors.layout).waitFor();
  await page.evaluate(() => LightingProjectHost.replace(LightingProject.fromLayout(LayoutModel.defaultState())));
  const empty = await manager(page,activate);
  await check('建盤前房間的分路選單',async () => {
    assert.match(await empty.locator('#room-branch option:checked').innerText(),/未指派/);
    assert.equal(await empty.locator('#room-branch').inputValue(),'');
  });
  await activate(empty.getByRole('button',{name:'關閉',exact:true}));
  const rooms = await page.evaluate(installFixture);
  for (const mainOn of [true,false]) {
    for (const [key,roomId] of Object.entries(rooms)) {
      const expectedLit = key === 'assigned' && mainOn;
      const label = (key === 'assigned' ? '已指派' : '未指派') + '／總開關' + (mainOn ? '開' : '關');
      await showRoom(page,roomId,mainOn);
      for (const view of ['layout','simulator','space']) {
        const frame = await navigate(page,view,tab);
        await check(label+'／'+names[view],async () => {
          const drawing = await inspectLamp(frame,view);
          assert.equal(drawing.lit,expectedLit,'燈具實際繪製狀態／'+drawing.description);
          if (key === 'unassigned') assert.match(drawing.description,/未指派/);
        });
      }
      const drawer = await overview(page,activate,tab);
      await check(label+'／配電盤',async () => {
        const card = drawer.locator('[data-unassigned-controllers]');
        assert.ok(await card.isVisible(),'未列出未指派的房間');
        assert.match(await card.innerText(),/未指派[・·．、\s]*不亮/);
        assert.match(await card.locator('[data-unassigned-room="'+rooms.unassigned+'"]').innerText(),/書房燈/);
        assert.equal(await card.locator('[data-unassigned-room="'+rooms.assigned+'"]').count(),0);
        const branchStatus = drawer.locator('[data-select-part="d2"] [data-on]').first();
        assert.equal(await branchStatus.getAttribute('data-on'),String(mainOn),'分路顯示的供電狀態');
      });
    }
  }
  await check('在配電盤將書房接到另一分路，保留客廳的原分路',async () => {
    const drawer = await overview(page,activate,tab);
    const row = drawer.locator('[data-unassigned-room="'+rooms.unassigned+'"]');
    assert.ok(await row.isVisible(),'找不到書房指派控制');
    await activate(row.locator('summary'));
    await row.locator('select[name=branch]').selectOption('d3');
    await activate(row.locator('button[type=submit]'));
    await row.waitFor({state:'detached'});
    const circuit = await page.evaluate(({assigned,unassigned}) => {
      const p = LightingProjectHost.get();
      return [assigned,unassigned].map(id => LightingProject.roomSnapshot(p,id).assignments.g1);
    },rooms);
    assert.deepEqual(circuit,['d2','d3']);
    await showRoom(page,rooms.unassigned,true);
    const frame = await navigate(page,'layout',tab);
    assert.equal((await inspectLamp(frame,'layout')).lit,true,'新指派的分路實際送電');
  });
}

async function run(file) {
  const browser = await chromium.launch();
  const checks = [];
  try {
    for (const [device,mobile] of [['桌面',false],['手機',true]]) {
      const context = await browser.newContext({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
        await exercise(page,mobile, async (label,fn) => {
          try { await fn(); checks.push(true); console.log('PASS 8.2h',device,label); }
          catch(error) { checks.push(false); console.log('FAIL 8.2h',device,label,'→',error.message.split('\n').slice(0,3).join(' ')); }
        });
      } catch(error) {checks.push(false); console.log('FAIL 8.2h',device,'操作流程 →',error.message);}
      finally {await context.close();}
    }
  } finally {await browser.close();}
  return reportChecks(checks);
}

module.exports = {installFixture,navigate,manager,showRoom,overview};
if (require.main === module) run(process.argv[2]).then(code => {process.exitCode=code;}).catch(error => {console.error(error);process.exitCode=1;});
