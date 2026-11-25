// node tests/verify-rooms.js app/<version>.html
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');

const names = ['客廳', '臥室', '書房'];
const colors = ['blue', 'yellow', 'white'];

function inspectRoom(project, id) {
  const entry = project.rooms.find(room => room.id === id);
  assert.ok(entry, '找不到房間 ' + id);
  const current = id === project.activeRoomId;
  const fields = current ? project : entry.saved;
  const wires = fields.layout.wires;
  const wireAt = (a, b) => wires.some(w => (w.from === a && w.to === b) || (w.to === a && w.from === b));
  const feed = colors.filter(color => wireAt('lamp:g1:a', 'ic:'+color));
  return {name:entry.name, feed, neutral:wireAt('lamp:g1:b','box:neutral'),
    branch: (current ? project.panel?.assignments : fields.assignments)?.g1 ?? null};
}

async function run(filename) {
  const html = await readFile(filename,'utf8');
  const embedded = JSON.parse(html.match(/<script id="project-initial-state"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const url = pathToFileURL(resolve(filename)).href;
  const browser = await chromium.launch();
  const results = [];
  async function scenario(id, title, task, fixture) {
    const ctx = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
    try {
      if (fixture) await ctx.addInitScript(initial => {
        if (window === parent && location.protocol === 'file:' && !sessionStorage.getItem('room-test-seeded')) {
          localStorage.setItem('ws5003-lighting-project-v5',JSON.stringify(initial));
          sessionStorage.setItem('room-test-seeded','1');
        }
      },fixture);
      const page = await ctx.newPage();
      page.setDefaultTimeout(3500);
      page.on('dialog',dialog => dialog.accept());
      const scriptErrors = [];
      page.on('pageerror', e => scriptErrors.push(String(e)));
      await page.goto(url);
      const layout = () => page.frame({name:'layout-frame'});
      const state = () => page.evaluate(() => window.LightingProjectHost.get());
      await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
      async function manager() {
        for (const owner of [page,layout()]) {
          const visible = owner.locator('[data-room-manager]:visible');
          if (await visible.count()) return visible.first();
        }
        let button = layout().locator('[data-open-rooms]').first();
        if (!await button.count()) button = page.locator('[data-open-rooms]').first();
        assert.ok(await button.count(), '缺少可開啟房間管理的按鈕');
        const closed = button.locator('xpath=ancestor::details[not(@open)]/summary');
        if (await closed.count()) await closed.first().click();
        await button.click();
        for (const owner of [page,layout()]) {
          const m=owner.locator('[data-room-manager]:visible');
          if (await m.count()) return m.first();
        }
        throw Error('按下房間按鈕後未顯示管理對話框');
      }
      async function create(name) {
        const m=await manager();
        await m.locator('#room-name').fill(name);
        await m.locator('#room-create').click();
        const p = await state();
        assert.equal(p.rooms.find(r => r.id === p.activeRoomId)?.name,name);
        return p.activeRoomId;
      }
      async function switchRoom(id) {
        const m=await manager();
        await m.locator('#room-choice').selectOption(id);
        assert.equal((await state()).activeRoomId, id);
      }
      async function paint(color) {
        const m = await manager();
        await page.keyboard.press('Escape');
        await m.waitFor({state:'hidden'});
        const f = layout(), tools = f.locator('#paint-tools');
        if (!await tools.isVisible()) await f.locator('#plan-lamps').click();
        await tools.locator('[data-paint-source="'+color+'"]').click();
        await f.locator('#plan [data-item="lamp:g1"]').click();
        await page.waitForFunction(expected => window.LightingProjectHost.get().layout.wires.some(w =>
          [w.from,w.to].includes('lamp:g1:a') && [w.from,w.to].includes('ic:'+expected)), color);
        if (await tools.isVisible()) await f.locator('#plan-lamps').click();
      }
      async function rename(name) {
        const m=await manager();
        await m.locator('#room-name').fill(name);
        await m.locator('#room-rename').click();
      }
      async function assign(value) {
        const m=await manager();
        await m.locator('#room-branch').selectOption(value);
        await m.locator('#room-assign').click();
      }
      await task({page,layout,state,manager,create,rename,switchRoom,paint,assign});
      assert.deepEqual(scriptErrors,[]);
      results.push(true); console.log('PASS',id,title);
    } catch(e) {
      results.push(false); console.log('FAIL',id,title,'→',e.message.replace(/\s+/g,' ').slice(0,240));
    } finally { await ctx.close(); }
  }
  try {
    // Version 5 stored a single layout directly on the project and had no rooms array.
    const old = {...embedded,id:'room-legacy-v5',schemaVersion:5,revision:9};
    delete old.activeRoomId; delete old.rooms;
    old.layout.lamps[0].name='舊書房主燈';
    old.materials.lampDropM = 1.25;
    old.layout.wires=[{id:'w1',from:'ic:blue',to:'lamp:g1:a',bends:[],color:null,routeOrigin:'manual'}];
    old.layout.nextWireId = 2;
    await scenario('R1','開啟既有單房存檔時保留燈名與接線並建立第一個房間', async ({state,manager}) => {
      const p=await state();
      assert.equal(p.id,old.id);
      assert.ok(Array.isArray(p.rooms) && p.rooms.length===1,'舊專案未移轉為單一房間');
      assert.equal(p.activeRoomId,p.rooms[0].id);
      assert.equal(p.layout.lamps[0].name,'舊書房主燈');
      assert.equal(p.materials.lampDropM,1.25);
      assert.deepEqual(inspectRoom(p,p.activeRoomId).feed,['blue']);
      const m=await manager();
      assert.equal(await m.locator('#room-choice').inputValue(),p.activeRoomId);
    },old);

    await scenario('R2','三間房各自快接同 ID 燈具、對應分路，重開和匯出保留每一條線', async ({page,layout,state,manager,create,rename,switchRoom,paint,assign}) => {
      const ids=[], branches=[];
      await rename(names[0]);
      for (const [i,name] of names.entries()) {
        const roomId = i===0 ? (await state()).activeRoomId : await create(name);
        ids.push(roomId);
        const p=await state();
        assert.equal(p.layout.lamps[0].id,'g1');
        assert.equal(p.layout.lamps[0].name,'燈具 1');
        assert.equal(p.layout.wires.length,0,'新房應有獨立的接線資料');
        await paint(colors[i]);
        const m=await manager();
        // Select actual branch IDs from the user's panel, avoiding placeholder choices.
        const panelIds=(await state()).panel?.devices.filter(d=>d.kind==='branch').map(d=>d.id) || [];
        const available=await m.locator('#room-branch option:not(:disabled)').evaluateAll(options=>options.map(o=>o.value).filter(Boolean));
        const choices=panelIds.length ? available.filter(id=>panelIds.includes(id)) : available;
        assert.ok(choices.length>=2,'預設配電盤的兩條照明分路應可指派');
        const branch=choices[i%2]; branches.push(branch);
        await assign(branch);
        assert.equal(inspectRoom(await state(),roomId).branch,branch);
      }
      assert.equal(new Set(ids).size,3);
      function verify(p) {
        assert.equal(p.rooms.length,3);
        for (const [i,id] of ids.entries()) {
          assert.deepEqual(inspectRoom(p,id),{name:names[i],feed:[colors[i]],neutral:true,branch:branches[i]});
        }
      }
      for (const id of [ids[1],ids[0],ids[2]]) {await switchRoom(id); verify(await state());}
      await page.reload();
      await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
      verify(await state());
      assert.equal((await state()).activeRoomId,ids[2]);
      const f=layout(), file=f.locator('#file-menu');
      if (!await f.locator('#export-json').isVisible()) await file.locator('summary').first().click();
      const downloadPromise=page.waitForEvent('download');
      await f.locator('#export-json').click();
      const download=await downloadPromise;
      const exported=JSON.parse(await readFile(await download.path(),'utf8'));
      for (const [i, id] of ids.entries()) {
        const room=exported.rooms.find(r=>r.id===id);
        assert.equal(room.branchId,branches[i]);
        if (room.saved) assert.ok(!Object.hasOwn(room.saved,'assignments'));
      }
      assert.ok(!Object.hasOwn(exported.panel,'assignments'));
      verify(await page.evaluate(raw=>LightingProject.sanitize(raw),exported));
    });

    await scenario('R3','房間改名及新增能復原與重做，保留同一房間識別與接線', async ({state,manager,create,rename,paint}) => {
      const first=(await state()).activeRoomId;
      await rename('餐廳');
      await paint('blue');
      const second=await create('客房');
      const m=await manager();
      await m.locator('#room-undo').click();
      let p=await state();assert.equal(p.activeRoomId,first);assert.equal(p.rooms.length,1);
      assert.deepEqual(inspectRoom(p,first).feed,['blue']);
      await (await manager()).locator('#room-redo').click();
      p=await state();assert.equal(p.activeRoomId,second);assert.equal(p.rooms.length,2);
      await rename('臨時書房');
      await (await manager()).locator('#room-undo').click();
      assert.equal(inspectRoom(await state(),second).name,'客房');
      await (await manager()).locator('#room-redo').click();
      assert.equal(inspectRoom(await state(),second).name,'臨時書房');
    });
    await scenario('R4','回到各房可復原與重做自己燈具的接線，其他房相同 ID 的燈不變', async ({page,state,manager,create,switchRoom,paint}) => {
      const a=(await state()).activeRoomId;
      await paint('blue');
      const b=await create('乙房');
      async function board() {
        const m=await manager();
        const p=await state(), label=p.rooms.find(r=>r.id===p.activeRoomId).name;
        await page.keyboard.press('Escape');
        await m.waitFor({state:'hidden'});
        const f=page.frameLocator('#layout-frame');
        await f.locator('[data-open-rooms]').filter({hasText:label}).waitFor();
        return f;
      }
      assert.ok(await (await board()).locator('#undo').isDisabled(),'新房不能復原上一房的接線');
      await paint('yellow');
      const c=await create('丙房');
      assert.ok(await (await board()).locator('#undo').isDisabled());
      async function replay(id, action, feeds) {
        await switchRoom(id);
        const target=(await board()).locator('#'+action);
        assert.ok(await target.isEnabled(),action+'：回到原房後應保留原本編輯歷程');
        await target.click();
        const p=await state();
        assert.deepEqual([a,b,c].map(id=>inspectRoom(p,id).feed),feeds);
      }
      await replay(a,'undo',[[],['yellow'],[]]);
      await replay(b,'undo',[[],[],[]]);
      await replay(a,'redo',[['blue'],[],[]]);
      await replay(b,'redo',[['blue'],['yellow'],[]]);
    });
  } finally { await browser.close(); }
  process.exitCode = reportChecks(results);
}
run(process.argv[2]).catch(e=>{ console.error('FAIL RUN',e.message); process.exitCode=1; });
