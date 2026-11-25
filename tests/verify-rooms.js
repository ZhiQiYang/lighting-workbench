// node tests/verify-rooms.js app/<version>.html
const {seedLegacyWorkbench, legacyWorkbenchProject, currentRow, selectRoom, editRoomName} = require('./existing-workbench');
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
  const embedded = legacyWorkbenchProject();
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
      if (!fixture) await seedLegacyWorkbench(page);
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
        await m.locator('#room-create').click();
        await m.locator('#room-name').fill(name);
        await m.locator('#room-rename').click();
        const p = await state();
        assert.equal(p.rooms.find(r => r.id === p.activeRoomId)?.name,name);
        return p.activeRoomId;
      }
      async function switchRoom(id) {
        const m=await manager();
        await selectRoom(m,id,control=>control.click());
        assert.equal((await state()).activeRoomId, id);
      }
      async function installLampsInNewRoom() {
        const p=await state();
        assert.deepEqual([p.layout.lamps.length,p.layout.wires.length],[0,0],'新增的空房不應有燈具或接線');
        const m=await manager();
        await m.locator('#room-close').click();
        await m.waitFor({state:'hidden'});
        const f=layout(),count=f.locator('#lamp-count');
        if (!await count.isVisible()) await f.locator('#configuration > summary').click();
        await count.fill('6');
        await count.press('Enter');
        await page.waitForFunction(id=>{
          const p=LightingProjectHost.get();
          return p.activeRoomId===id && p.layout.lamps.length===6;
        },p.activeRoomId);
      }
      async function paint(color, checkRenameNotice=false) {
        const m = await manager();
        await page.keyboard.press('Escape');
        await m.waitFor({state:'hidden'});
        const f = layout(), tools = f.locator('#paint-tools');
        if (!await tools.isVisible()) await f.locator('#plan-lamps').click();
        if (checkRenameNotice) {
          const receipt=f.locator('[data-history-notice]:visible').filter({hasText:'改名為「客廳」'});
          await receipt.waitFor();
          const problems=await receipt.evaluate(note=>{
            const doc=note.ownerDocument,box=note.getBoundingClientRect();
            const row=doc.querySelector('#paint-tools'),hint=doc.querySelector('#layout-mode-hint');
            const errors=[];
            for (const [node,name] of [[row,'快接列'],[hint,'快接操作說明']]) {
              const r=node.getBoundingClientRect();
              if (!r.width || !r.height) errors.push(name+'未顯示');
              if (Math.min(r.right,box.right)>Math.max(r.left,box.left) &&
                  Math.min(r.bottom,box.bottom)>Math.max(r.top,box.top)) errors.push(name+'與改名提示重疊');
            }
            for (const button of [row,hint,note].flatMap(node=>[...node.querySelectorAll('button')])) {
              const r=button.getBoundingClientRect();
              const name=button.getAttribute('aria-label') || button.textContent.trim();
              if (!r.width || !r.height) errors.push(name+'未顯示');
              else if (!button.contains(doc.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) errors.push(name+'中心無法點擊');
            }
            return errors;
          });
          assert.deepEqual(problems,[],'房間改名提示必須與快接列、說明及結束按鈕同時可用');
        }
        await tools.locator('[data-paint-source="'+color+'"]').click();
        await f.locator('#plan [data-item="lamp:g1"]').click();
        await page.waitForFunction(expected => window.LightingProjectHost.get().layout.wires.some(w =>
          [w.from,w.to].includes('lamp:g1:a') && [w.from,w.to].includes('ic:'+expected)), color);
        if (await tools.isVisible()) await f.locator('#plan-lamps').click();
      }
      async function rename(name) {
        const m=await manager(), input=await editRoomName(m,control=>control.click());
        await input.fill(name);
        await m.locator('#room-rename').click();
      }
      async function assign(value) {
        const m=await manager();
        await m.locator('#room-branch').selectOption(value);
      }
      await task({page,layout,state,manager,create,rename,switchRoom,paint,assign,installLampsInNewRoom});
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
      assert.equal(await currentRow(m).getAttribute('data-room-row'),p.activeRoomId);
    },old);

    await scenario('R2','三間房各自快接同 ID 燈具、對應分路，重開和匯出保留每一條線', async ({page,layout,state,manager,create,rename,switchRoom,paint,assign,installLampsInNewRoom}) => {
      const ids=[], branches=[];
      await rename(names[0]);
      for (const [i,name] of names.entries()) {
        const roomId = i===0 ? (await state()).activeRoomId : await create(name);
        ids.push(roomId);
        if (i>0) await installLampsInNewRoom();
        const p=await state();
        assert.equal(p.layout.lamps[0].id,'g1');
        assert.equal(p.layout.lamps[0].name,'燈具 1');
        assert.equal(p.layout.wires.length,0,'新房應有獨立的接線資料');
        await paint(colors[i],i===0);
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

    async function headerReplay(page, direction) {
      const manager = page.locator('[data-room-manager][open]');
      if (await manager.count()) {
        await page.keyboard.press('Escape');
        await manager.waitFor({state:'hidden'});
      }
      const header = page.locator('iframe:visible').contentFrame();
      const button = header.locator('[data-history-'+direction+']');
      await button.waitFor();
      assert.ok(await button.isEnabled(), '共用頁首應可'+(direction==='undo'?'復原':'重做'));
      await button.click();
    }
    await scenario('R3','房間改名及新增能復原與重做，保留同一房間識別與接線', async ({page,state,create,rename,paint}) => {
      const first=(await state()).activeRoomId;
      await rename('餐廳');
      await paint('blue');
      const second=await create('客房');
      await headerReplay(page,'undo');
      const defaultName=inspectRoom(await state(),second).name;
      assert.match(defaultName,/^房間 [1-9]\d*$/);
      await headerReplay(page,'undo');
      let p=await state();assert.equal(p.activeRoomId,first);assert.equal(p.rooms.length,1);
      assert.deepEqual(inspectRoom(p,first).feed,['blue']);
      await headerReplay(page,'redo');
      p=await state();assert.equal(p.activeRoomId,second);assert.equal(p.rooms.length,2);
      assert.equal(inspectRoom(p,second).name,defaultName);
      await headerReplay(page,'redo');
      assert.equal(inspectRoom(await state(),second).name,'客房');
      await rename('臨時書房');
      await headerReplay(page,'undo');
      assert.equal(inspectRoom(await state(),second).name,'客房');
      await headerReplay(page,'redo');
      assert.equal(inspectRoom(await state(),second).name,'臨時書房');
    });
    await scenario('R4','跨房依時間復原與重做接線，其他房相同 ID 的燈不變', async ({page,state,create,switchRoom,paint,installLampsInNewRoom}) => {
      const a=(await state()).activeRoomId;
      const b=await create('乙房');
      await installLampsInNewRoom();
      const c=await create('丙房');
      await switchRoom(a); await paint('blue');
      await switchRoom(b); await paint('yellow');
      await switchRoom(c);
      async function replay(action,id,feeds) {
        await headerReplay(page,action);
        const p=await state();
        assert.equal(p.activeRoomId,id, '應回到該筆接線修改的房間');
        assert.deepEqual([a,b,c].map(room=>inspectRoom(p,room).feed),feeds);
      }
      await replay('undo',b,[['blue'],[],[]]);
      await replay('undo',a,[[],[],[]]);
      await replay('redo',a,[['blue'],[],[]]);
      await replay('redo',b,[['blue'],['yellow'],[]]);
    });
  } finally { await browser.close(); }
  process.exitCode = reportChecks(results);
}
run(process.argv[2]).catch(e=>{ console.error('FAIL RUN',e.message); process.exitCode=1; });
