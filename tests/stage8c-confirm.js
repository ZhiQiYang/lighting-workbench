const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate} = require('./verify-review-unassigned');
const {point} = require('./verify-review-wiring-touch-mode');

async function snapshot(page) {
  return page.evaluate(() => {
    const p = LightingProjectHost.get();
    return {layout:p.layout.wires, panel:p.panel.wires, devices:p.panel.devices.map(d => ({
      id:d.id, kind:d.kind, on:d.on, tripped:d.tripped
    })), cursor:LightingProjectHost.getHistory().cursor};
  });
}

async function makeAttempt(view, ctx, first) {
  const {page, frame, mobile, act, branch, neutral} = ctx;
  if (view === 'layout') {
    if (first) await act(frame.locator('#start-wire'));
    async function pin(id) {
      const ring = frame.locator('#plan [data-port="'+id+'"] .potential-ring');
      const box = await ring.boundingBox();
      assert.ok(box);
      const x=box.x+box.width/2, y=box.y+box.height/2;
      if (mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
      const picker=frame.locator('#component-dialog[open] [data-pick-port="'+id+'"]');
      if (await picker.isVisible() && await picker.isEnabled()) await act(picker);
    }
    const source = frame.locator('#plan [data-port="box:control"]');
    if (await source.getAttribute('aria-pressed') !== 'true') await pin('box:control');
    assert.equal(await source.getAttribute('aria-pressed'),'true');
    const target=frame.locator('#plan [data-port="box:neutral"]');
    assert.equal(await target.getAttribute('data-wire-target'), null, '疑似短路的終點不得推薦');
    await pin('box:neutral');
    return ['box:control','box:neutral'];
  }
  if (view === 'simulator') {
    const lamp=(id,side) => frame.locator('#board .terminal[data-group="'+id+'"][data-terminal="'+side+'"]');
    const source=lamp('g1','b'), target=lamp('g2','a');
    if (mobile) {
      const toggle=frame.locator('#touch-wiring-mode');
      if (await toggle.getAttribute('aria-pressed') !== 'true') await act(toggle);
      if (!await source.evaluate(node => node.classList.contains('wire-target-selected'))) {
        await source.scrollIntoViewIfNeeded();
        const start=await point(source); await page.touchscreen.tap(start.x,start.y);
      }
      await target.scrollIntoViewIfNeeded();
      assert.equal(await target.evaluate(node => node.classList.contains('wire-target-available')),false);
      const end=await point(target); await page.touchscreen.tap(end.x,end.y);
    } else {
      const start=await point(source),end=await point(target);
      await page.mouse.move(start.x,start.y); await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:12}); await page.mouse.up();
    }
    return ['lamp:g1:b','lamp:g2:a'];
  }
  const board=frame.locator('#panel-board');
  if (mobile && first) await act(frame.locator('#panel-mobile-zoom'));
  const from=(ctx.sourceDevice || branch)+':out', to=neutral+':3';
  const pending=frame.locator('#panel-prompt:visible');
  if (first || !await pending.isVisible()) await act(board.locator('[data-port="'+from+'"]'));
  await act(board.locator('[data-port="'+to+'"]'));
  return [from,to];
}

async function scenario(browser, file, view, mobile, output, raw, cold, upstream = false) {
  const context = await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(context,raw);
    const page=await context.newPage(), errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',error=>errors.push(error.message));
    const url=pathToFileURL(resolve(file)); url.searchParams.set('view',view);
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const act=control=>mobile ? control.tap() : control.click();
    const frame=await navigate(page,view,act);
    if (view==='panel') await frame.locator('html[data-ready="interactive"]').waitFor({state:'attached'});
    const room=raw.rooms.find(r=>r.id===raw.activeRoomId);
    const branch=raw.panel.devices.find(d=>d.id===room.branchId);
    const neutral=raw.panel.devices.find(d=>d.kind==='neutral');
    const ctx={page,frame,mobile,act,branch:branch.id,neutral:neutral.id};
    if (upstream) ctx.sourceDevice=raw.panel.devices.find(d=>d.kind==='main').id;
    const shot=async name=>{if(output) await page.screenshot({path:join(output,
      (mobile?'mobile':'desktop')+'-X8-'+view+'-'+(upstream?'upstream-off-':cold?'cold-':'')+name+'.png'),animations:'disabled'});};
    const before=await snapshot(page);
    const ends=await makeAttempt(view,ctx,true);
    const dialog=frame.locator('dialog[open]').filter({has:frame.getByRole('button',{name:'確認接線',exact:true})});
    await shot('review');
    assert.deepEqual(await snapshot(page),before,'確認前導線、分路與復原歷史須相同');
    assert.ok(await dialog.isVisible(),'看得見確認接線按鈕及短路預警');
    const warning=await dialog.innerText();
    assert.match(warning,/短路/); assert.match(warning,/通電/);
    if (upstream) {
      assert.match(warning,/分路之前/);
      assert.doesNotMatch(warning,/分路.*會跳脫/,'進線側故障無法靠開啟一條照明分路隔離');
    } else {
      assert.match(warning,/跳脫/);
      assert.ok(warning.includes(branch.name),'指出所屬分路「'+branch.name+'」');
    }
    const cancel=dialog.getByRole('button',{name:'取消',exact:true});
    await act(cancel);
    assert.deepEqual(await snapshot(page),before,'取消須保留完整接線與復原歷史');

    await makeAttempt(view,ctx,false);
    await act(dialog.getByRole('button',{name:'確認接線',exact:true}));
    await page.waitForFunction(cursor=>LightingProjectHost.getHistory().cursor===cursor+1,before.cursor);
    const changed=await snapshot(page);
    const bank=view==='panel'?'panel':'layout';
    const newWires=changed[bank].filter(w=>!before[bank].some(old=>old.id===w.id));
    assert.equal(newWires.length,1);
    assert.deepEqual([newWires[0].from,newWires[0].to].sort(),ends.sort());
    assert.equal(changed.devices.find(d=>d.id===branch.id).tripped,!cold);
    assert.deepEqual(changed.devices.filter(d=>d.id!==branch.id),before.devices.filter(d=>d.id!==branch.id));
    if (upstream) {
      const feed=await page.evaluate(()=>{
        const p=LightingProjectHost.get(),main=p.panel.devices.find(d=>d.kind==='main');
        const energised=PanelModel.toggle(p.panel,main.id);
        return {now:PanelModel.evaluate(p.panel).fault,whenOn:PanelModel.evaluate(energised).fault};
      });
      assert.deepEqual(feed,{now:false,whenOn:true},'確認只畫線，保持總開關 OFF，送電才形成故障');
    }
    await shot('confirmed');
    await act(frame.locator('[data-workbench-header] [data-history-undo]'));
    await page.waitForFunction(cursor=>LightingProjectHost.getHistory().cursor===cursor,before.cursor);
    assert.deepEqual(await snapshot(page),before,'一次復原要同時還原錯線與斷路器');
    if (!mobile && !cold) {
      await makeAttempt(view,ctx,true);
      const confirm=dialog.getByRole('button',{name:'確認接線',exact:true});
      await confirm.evaluate(button=>{
        // Another editor commits between review and the click's own handler.
        button.addEventListener('click',()=>{
          const host=parent, P=host.LightingProject;
          const writer=P.open({isHost:true,storage:host.localStorage,environment:{}});
          try {
            writer.edit({view:'rooms',label:'另一頁更改房名'},p=>P.renameRoom(p,p.activeRoomId,'另一頁剛修改的房間'));
          } finally { writer.destroy?.(); }
        },{capture:true,once:true});
      });
      await act(confirm);
      const latest=await page.evaluate(()=>{
        const p=JSON.parse(localStorage.getItem(LightingProject.STORAGE));
        return {name:p.rooms.find(r=>r.id===p.activeRoomId).name,layout:p.layout.wires,panel:p.panel.wires};
      });
      assert.equal(latest.name,'另一頁剛修改的房間');
      assert.deepEqual(latest.layout,before.layout,'過時的確認不可寫入新的專案狀態');
      assert.deepEqual(latest.panel,before.panel);
    }
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}

async function checkManualJumper(browser,file,mobile,output,raw) {
  const ctx=await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(ctx,raw);
    const page=await ctx.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(resolve(file)).href+'?view=simulator',{waitUntil:'domcontentloaded'});
    const act=el=>mobile?el.tap():el.click();
    const f=await navigate(page,'simulator',act);
    if(mobile) await act(f.locator('#touch-wiring-mode'));
    const terminal=(id,side)=>f.locator('#board .terminal[data-group="'+id+'"][data-terminal="'+side+'"]');
    const start=terminal('g1','b'), safe=terminal('g2','b'), hazardous=terminal('g2','a'), own=terminal('g1','a');
    const tapPort=async node=>{
      await node.scrollIntoViewIfNeeded();
      const at=await point(node);
      if(mobile) await page.touchscreen.tap(at.x,at.y); else await page.mouse.click(at.x,at.y);
    };
    const before=await snapshot(page);
    await tapPort(start);
    const suggested=node=>node.evaluate((el,touch)=>touch?el.classList.contains('wire-target-available'):
      el.matches('[data-wire-candidate]') || !!el.querySelector('[data-wire-candidate]'),mobile);
    const flags={safe:await suggested(safe),short:await suggested(hazardous)};
    const shot=async name=>{
      if(output) await page.screenshot({path:join(output,(mobile?'mobile':'desktop')+'-X8-'+name+'.png'),animations:'disabled'});
    };
    await shot('jumper-targets');
    await tapPort(own);
    await shot('same-lamp-review');
    assert.deepEqual(flags,{safe:true,short:false},'普通跳線可建議，短路端點不可顯示為建議目標');
    const warning=f.locator('#confirm-dialog[open]');
    assert.ok(await warning.isVisible(),'同一盞燈 A、B 兩端直接以實線短接，也須可確認');
    assert.deepEqual(await snapshot(page),before);
    await act(warning.getByRole('button',{name:'確認接線',exact:true}));
    const after=await snapshot(page);
    assert.equal(after.cursor,before.cursor+1);
    const wire=after.layout.find(w=>!before.layout.some(prev=>prev.id===w.id));
    assert.ok(wire && [wire.from,wire.to].sort().join(',')==='lamp:g1:a,lamp:g1:b');
    assert.ok(after.devices.find(d=>d.id===raw.rooms.find(r=>r.id===raw.activeRoomId).branchId).tripped);
    assert.ok(await f.locator('[data-direct-wire="'+wire.id+'"]').count()>0,'接線圖須保留實體跳線可選取');
    await shot('same-lamp-confirmed');
    await act(f.locator('[data-workbench-header] [data-history-undo]'));
    assert.deepEqual(await snapshot(page),before);
    assert.deepEqual(errors,[]);
  } finally {await ctx.close();}
}

async function checkPanelAlternatives(browser,file,mobile,raw) {
  const context=await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(context,raw);
    const page=await context.newPage(); const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(pathToFileURL(resolve(file)).href+'?view=panel',{waitUntil:'domcontentloaded'});
    const act=el=>mobile?el.tap():el.click();
    const frame=await navigate(page,'panel',act);
    await frame.locator('html[data-ready="interactive"]').waitFor({state:'attached'});
    const branches=raw.panel.devices.filter(d=>d.kind==='branch'),neutral=raw.panel.devices.find(d=>d.kind==='neutral');
    const parallel=[branches[0].id+':in',branches[1].id+':in'];
    const floating=[branches.at(-1).id+':out',neutral.id+':3'];
    for(const pair of [parallel,floating]) {
      if(mobile && !await frame.locator('body.mobile-panel-zoom').count()) await act(frame.locator('#panel-mobile-zoom'));
      const before=await snapshot(page);
      for(const port of pair) await act(frame.locator('#panel-board [data-port="'+port+'"]'));
      assert.equal(await frame.locator('#panel-confirm[open]').count(),0,'等電位並接和無供電的浮接端應能直接連接');
      const after=await snapshot(page);
      const added=after.panel.filter(w=>!before.panel.some(old=>old.id===w.id));
      assert.equal(added.length,1);
      assert.deepEqual([added[0].from,added[0].to].sort(),pair.slice().sort());
      assert.deepEqual(after.devices,before.devices);
      await act(frame.locator('[data-workbench-header] [data-history-undo]'));
      assert.deepEqual(await snapshot(page),before);
    }
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}

async function run(file,output,only) {
  if(output) mkdirSync(output,{recursive:true});
  const {LightingProject:P,PanelModel:M}=loadProjectModels(resolve(file));
  const raw=structuredClone(P.toStoredProject(P.createDemoProject()));
  const browser=await chromium.launch();
  const totals={passed:0,failed:0};
  try {
    for (const mobile of [true,false]) {
      if (only!=='targets') {
        const cold=structuredClone(raw),main=cold.panel.devices.find(d=>d.kind==='main');
        cold.panel=M.toggle(cold.panel,main.id);
        const incoming='8.20-X8 '+(mobile?'手機':'桌面')+' 總開關 OFF 的盤內進線短路須確認，故障位於分路之前';
        try {await scenario(browser,file,'panel',mobile,output,cold,true,true);totals.passed++;console.log('PASS '+incoming);}
        catch(error){totals.failed++;console.error('FAIL '+incoming,error.stack);}
      }
      if(only!=='targets') {
        const benign=structuredClone(raw),main=benign.panel.devices.find(d=>d.kind==='main');
        benign.panel=M.add(M.toggle(benign.panel,main.id),'branch');
        const normal='8.20-X8 '+(mobile?'手機':'桌面')+' 等電位並接及浮接分路可直接接線';
        try {await checkPanelAlternatives(browser,file,mobile,benign);totals.passed++;console.log('PASS '+normal);}
        catch(error){totals.failed++;console.error('FAIL '+normal,error.stack);}
      }
      if(only==='upstream') continue;
      const jumper='8.20-X8 '+(mobile?'手機':'桌面')+' 建議燈端排除短路，手動跨接同燈 A/B 可確認及復原';
      try { await checkManualJumper(browser,file,mobile,output,raw); totals.passed++; console.log('PASS '+jumper); }
      catch(error){totals.failed++;console.error('FAIL '+jumper,error.stack);}
      if (only==='targets') continue;
      for(const view of ['layout','simulator','panel']) {
        const label='8.20-X8 '+(mobile?'手機':'桌面')+' '+view+' 警告、取消、確認接線與一次復原';
        try { await scenario(browser,file,view,mobile,output,raw,false); totals.passed++; console.log('PASS '+label); }
        catch(error){ totals.failed++; console.error('FAIL '+label,error.stack); }
      }
    }
    if(only) return totals;
    const off=structuredClone(raw); off.layout.powerOn=false;
    const label='8.20-X8 開關 OFF 時可確認錯線，尚無短路電流';
    try { await scenario(browser,file,'layout',true,output,off,true); totals.passed++; console.log('PASS '+label); }
    catch(error){totals.failed++; console.error('FAIL '+label,error.stack);}
  } finally { await browser.close(); }
  return totals;
}
module.exports={run};
if(require.main===module) run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過'); process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
