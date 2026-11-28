const assert = require('node:assert/strict');
const {mkdir} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate, overview} = require('./verify-review-unassigned');
const {constructionPage} = require('./construction-page');

function fixture(file) {
  const {LightingProject:P} = loadProjectModels(file);
  const raw = structuredClone(P.toStoredProject(P.createDemoProject()));
  const {panel} = raw;
  const branch = raw.rooms.find(r=>r.id===raw.activeRoomId).branchId;
  const main = panel.devices.find(d=>d.kind==='main').id;
  const neutral = panel.devices.find(d=>d.kind==='neutral').id;
  const other = panel.devices.find(d=>d.kind==='branch' && d.id!==branch).id;
  // Deliberately use a physical ID different from its displayed schedule number.
  const bad = {id:'w311',from:branch+':out',to:neutral+':3'};
  panel.wires.push(bad);
  panel.nextId=312;
  return {raw, branch, main, other, bad, number:panel.wires.length};
}

async function snapshot(page, branch, other) {
  return page.evaluate(([a,b])=>{
    const p=LightingProjectHost.get(), supply=LightingProject.panelSupply(p,p.panel);
    const breaker=id=>p.panel.devices.find(d=>d.id===id);
    return {
      tripped:Boolean(breaker(a).tripped), on:breaker(a).on,
      powered:supply.branchSupply[a].powered, otherPowered:supply.branchSupply[b].powered,
      wires:p.panel.wires.map(({id,from,to})=>({id,from,to}))
    };
  },[branch,other]);
}

async function exercise(browser,file,mobile,output,check) {
  const {raw,branch,main,other,bad,number}=fixture(file);
  const mode=mobile?'mobile':'desktop', context=await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(context,raw);
    const page=await context.newPage();
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const url=pathToFileURL(file);
    url.searchParams.set('view','panel');
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const act=locator=>mobile?locator.tap():locator.click();
    const frame=await navigate(page,'panel',act);
    const shot=name=>output && page.screenshot({path:join(output,mode+'-X2-'+name+'.png'),animations:'disabled'});
    const show=async id=>{
      const list=await overview(page,act);
      const pick=list.locator((mobile?'[data-mobile-device="':'[data-select-part="')+id+'"]').first();
      if (!mobile || await pick.getAttribute('aria-expanded')!=='true') await act(pick);
      return frame.locator('#panel-inspector');
    };
    const initial=await snapshot(page,branch,other);
    assert.ok(initial.tripped && !initial.powered && initial.otherPowered);
    const mainInfo=await show(main);
    await shot('main');
    const summary=mobile?await frame.locator('[data-mobile-device="'+main+'"]').innerText():await mainInfo.innerText();
    await check(mode+' 總開關列對應實際下游，分辨跳脫與供電',async()=>{
      assert.doesNotMatch(summary,/下游未判定/);
      assert.match(summary,/1\s*路跳脫/);
      assert.match(summary,/1\s*路送電/);
      assert.deepEqual((await mainInfo.locator('[data-downstream-branch]').evaluateAll(ns=>ns.map(n=>n.dataset.downstreamBranch))).sort(),[branch,other].sort());
    });
    if(mobile)await act(frame.locator('#panel-mobile-zoom'));
    const board=frame.locator('#panel-board');
    await board.waitFor();
    await shot('wire');
    await check(mode+' 盤面只有致因實線有紅色線身與短路名稱',async()=>{
      const wire=board.locator('[data-wire="'+bad.id+'"]');
      const highlighted=await board.locator('[data-wire]').evaluateAll(items=>items.flatMap(w=>{
        const red=Array.from(w.querySelectorAll('path')).some(p=>{
          const style=getComputedStyle(p), rgb=style.stroke.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
          return rgb && +rgb[1]>=180 && +rgb[2]<=110 && +rgb[3]<=120 &&
            +style.opacity>0 && Number.parseFloat(style.strokeWidth)>=3 && p.getTotalLength()>0;
        });
        return red && /短路/.test(w.getAttribute('aria-label')||'')?[w.dataset.wire]:[];
      }));
      assert.deepEqual(highlighted,[bad.id]);
      assert.match(await wire.getAttribute('aria-label'),new RegExp('第\\s*'+number+'\\s*條'));
    });
    await check(mode+' 點圖上故障線可讀兩端、施工圖線號及移除操作',async()=>{
      const wire=board.locator('[data-wire="'+bad.id+'"]');
      const point=await wire.evaluate(group=>{
        const path=group.querySelector('path'), doc=group.ownerDocument;
        for(const i of [50,40,60,30,70,20,80,10,90]){
          const p=path.getPointAtLength(path.getTotalLength()*i/100).matrixTransform(path.getScreenCTM());
          if([[0,0],[0,1],[0,-1],[1,0],[-1,0]].every(([dx,dy])=>
            doc.elementFromPoint(p.x+dx,p.y+dy)?.closest('[data-wire]')===group))return {x:p.x,y:p.y};
        }
        return null;
      });
      assert.ok(point,'盤上至少要有一段實際能命中的導線');
      const bounds=await page.locator('#panel-frame').boundingBox();
      if(mobile)await page.touchscreen.tap(bounds.x+point.x,bounds.y+point.y);
      else await page.mouse.click(bounds.x+point.x,bounds.y+point.y);
      const details=frame.locator('#panel-inspector');
      await details.waitFor();
      await shot('wire-detail');
      const text=await details.innerText();
      assert.match(text,/出線端/);assert.match(text,/中性排/);
      assert.match(text,new RegExp('移除短路導線.*施工圖第\\s*'+number+'\\s*條'));
    });
    if(mobile)await act(frame.locator('#panel-mobile-done'));
    const inspection=await show(branch);
    const repair=inspection.getByRole('button',{name:/移除短路導線/});
    await shot('breaker');
    await check(mode+' 分路詳情列出可移除的同一條施工圖編號',async()=>{
      assert.equal(await repair.count(),1);
      assert.match(await repair.innerText(),new RegExp('施工圖第\\s*'+number+'\\s*條'));
    });
    const layout=await navigate(page,'layout',act);
    await act(layout.locator('[data-open-construction]'));
    const sh=constructionPage(page,act);
    await shot('construction-home');
    await check(mode+' 施工首頁指出房間供電分路的盤內短路，其他分路維持正常',async()=>{
      const room=sh.home.locator('[data-c-room="'+raw.activeRoomId+'"]');
      assert.match(await room.innerText(),/供電分路.*盤內短路/);
      assert.match(await sh.home.locator('[data-c-branch="'+branch+'"]').innerText(),/盤內短路/);
      assert.doesNotMatch(await sh.home.locator('[data-c-branch="'+other+'"]').innerText(),/短路/);
      for(const otherRoom of raw.rooms.filter(r=>r.branchId!==branch)){
        assert.doesNotMatch(await sh.home.locator('[data-c-room="'+otherRoom.id+'"]').innerText(),/盤內短路/);
      }
    });
    await sh.choose('branch',branch);
    await sh.tab('wires');
    await shot('drawing');
    await check(mode+' 施工圖分路可找到同一盤內線的線號及兩端',async()=>{
      const row=sh.root.locator('[data-panel-short-wire="'+bad.id+'"]');
      assert.equal(await row.count(),1);
      assert.match(await row.innerText(),new RegExp('第\\s*'+number+'\\s*條'));
      assert.match(await row.innerText(),/出線/);
      assert.match(await row.innerText(),/中性排/);
      assert.match(await row.innerText(),/短路/);
    });
    await act(sh.root.locator('button.back'));await sh.home.waitFor();
    await act(sh.root.locator('button.back'));await sh.root.waitFor({state:'hidden'});
    await show(branch);
    await check(mode+' 單次操作僅拔除故障線，復歸後停 OFF，合閘恢復供電',async()=>{
      assert.equal(await repair.count(),1);
      await act(repair);
      const wires=initial.wires.filter(w=>w.id!==bad.id);
      const repaired=await snapshot(page,branch,other);
      assert.deepEqual(repaired,{wires,tripped:true,on:false,powered:false,otherPowered:true});
      assert.equal(await repair.count(),0,'已移除的故障線不再提供移除鈕');
      const toggle=inspection.locator('#panel-toggle-selected');
      await act(toggle);
      assert.deepEqual(await snapshot(page,branch,other),{wires,tripped:false,on:false,powered:false,otherPowered:true});
      await act(toggle);
      assert.deepEqual(await snapshot(page,branch,other),{wires,tripped:false,on:true,powered:true,otherPowered:true});
      await shot('reclosed');
    });
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}

async function run(file,output) {
  if(output)await mkdir(output,{recursive:true});
  const total={passed:0,failed:0};
  async function check(label,body) {
    try {await body();total.passed++;console.log('PASS 8.20-X2 '+label);}
    catch(error){total.failed++;console.error('FAIL 8.20-X2 '+label,error.stack);}
  }
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false]) {
      await exercise(browser,resolve(file),mobile,output,check).catch(error=>{
        total.failed++;
        console.error('FAIL 8.20-X2 '+(mobile?'mobile':'desktop')+' 配電盤操作',error.stack);
      });
    }
  } finally {await browser.close();}
  return total;
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
