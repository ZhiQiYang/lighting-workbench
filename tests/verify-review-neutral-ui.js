const {constructionPage} = require('./construction-page');
const {activateVisible} = require('./visible-control-input');
// D25 / D29. Change only the on-site N conductor colour on an actual saved project.
const assert=require('node:assert/strict');
const {readFile,mkdtemp,writeFile,unlink,rmdir}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {resolve,join}=require('node:path');
const {chromium}=require('playwright');
const {loadProjectModels}=require('./review-model');
const {navigate}=require('./verify-review-unassigned');
const {seed,open}=require('./verify-review-number-ui');
const {reportChecks}=require('./suite-result');

const mobileOptions=mobile=>({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,acceptDownloads:true});
const rgb={white:['rgb(248, 250, 252)','rgb(7, 17, 30)'],black:['rgb(168, 181, 196)','rgb(5, 8, 13)']};
function legacyFixture(missing=true){
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(resolve(__dirname,'../app/lighting-layout-v4.29-construction.html'));
  let layout=L.demoState();
  if(missing){
    const b=layout.wires.find(w=>[w.from,w.to].includes('lamp:g2:b'));
    layout=L.disconnect(layout,b.id);
  }
  let project=P.fromLayout(layout);
  project=P.assignRoomBranch(project,project.activeRoomId,'d3');
  project.id='legacy-before-project-neutral';
  assert.ok(!Object.hasOwn(project,'nColor'));
  return structuredClone(P.sanitize(project));
}
// Navigation changes which iframe is visible. Hit-test the shared header
// before sending one real device event; ordinary controls use their locators.
async function switchView(page,view){
  const mobile=await page.evaluate(()=>navigator.maxTouchPoints>0);
  return navigate(page,view,tab=>activateVisible(tab,mobile));
}
async function openMore(page,activate){
  const sim=await switchView(page,'simulator');
  const dialog=sim.locator('#circuit-more-dialog[open]');
  if(!await dialog.isVisible()) await activate(sim.locator('#wiring-tools'));
  await dialog.waitFor({state:'visible'});
  for(const color of ['white','black']) assert.ok(await dialog.locator('[data-ncolor="'+color+'"]').isVisible(),'缺少可見 '+color+' 選擇');
  return dialog;
}
async function closeMore(page,dialog,activate){
  const close=dialog.getByRole('button',{name:/關閉|完成/}).first();
  await activate(close);await dialog.waitFor({state:'hidden'});
}
async function colourControls(dialog,colour,mobile){
  for(const c of ['white','black']){
    const b=dialog.locator('[data-ncolor="'+c+'"]');
    assert.equal(await b.getAttribute('aria-pressed'),String(c===colour));
    assert.match(await b.innerText(),c==='white'?/白.*預設/:/黑/);
    const bounds=await b.evaluate(e=>{
      const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {reachable:e.contains(h),inside:r.left>=0&&r.right<=innerWidth,w:r.width,h:r.height};
    });
    assert.ok(bounds.reachable&&bounds.inside&&(!mobile||bounds.w>=44&&bounds.h>=44),'線色按鈕被遮、超出寬度或觸控區不足');
  }
}
async function drawn(root,colour){
  const groups=root.locator('[data-neutral-wire="'+colour+'"]');
  assert.ok(await groups.count()>0,'沒有符合現場配色的實際中性導線');
  assert.equal(await root.locator('[data-neutral-wire]').count(),await groups.count(),'同一頁有部分 N 線仍是另一種配色');
  const results=await groups.evaluateAll(groups=>groups.map(g=>{
    const paths=[...g.querySelectorAll('path,polyline,line')].filter(p=>
      !p.closest('[data-n-badge]')&&p.getTotalLength()>0&&getComputedStyle(p).strokeWidth!=='0px');
    return paths.map(p=>{const s=getComputedStyle(p);return {stroke:s.stroke,width:parseFloat(s.strokeWidth),dash:s.strokeDasharray,
      d:p.getAttribute('d')||p.getAttribute('points')||[p.getAttribute('x1'),p.getAttribute('y1'),p.getAttribute('x2'),p.getAttribute('y2')].join('|')};});
  }));
  assert.ok(results.every(pairs=>pairs.some(outer=>outer.stroke===rgb[colour][0]&&outer.dash==='none'&&
    pairs.some(inner=>inner.stroke===rgb[colour][1]&&inner.d===outer.d&&inner.width<outer.width&&inner.dash==='none'))),
  '現場 N 應由同一路徑兩道實線繪製，外框比實芯寬');
  const badges=await root.locator('[data-n-badge]').evaluateAll(nodes=>nodes.map(b=>({
    text:b.textContent.trim(),circle:!!b.querySelector('circle'),bounds:b.getBBox().width,
    ink:getComputedStyle(b.querySelector('text')).fill
  })));
  assert.ok(badges.length&&badges.every(b=>b.circle&&b.text==='N'&&b.bounds>0&&
    b.ink===(colour==='black'?'rgb(203, 213, 225)':rgb.white[0])),'N 必須有實際圓圈與足夠對比的可見字母');
}
async function electrical(page){
  return page.evaluate(()=>{
    const p=LightingProjectHost.get();
    return {room:p.activeRoomId,wires:p.layout.wires,panel:p.panel,groups:p.layout.lamps,
      stage:p.layout.stageIndex,power:p.layout.powerOn};
  });
}
async function settings(page,activate,colour,mobile){
  const dialog=await openMore(page,activate);
  await activate(dialog.locator('[data-ncolor="'+colour+'"]'));
  await colourControls(dialog,colour,mobile);
  assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),colour);
  await closeMore(page,dialog,activate);
}
async function moreActions(page,activate){
  const before=await electrical(page);
  const box=await openMore(page,activate),sim=page.frameLocator('#simulator-frame');
  const advanced=box.locator('#circuit-extra-tools');
  assert.equal(await box.evaluate(n=>getComputedStyle(n,'::backdrop').backdropFilter),'none');
  assert.equal(await box.locator('#common-demo').isVisible(),false);
  await activate(advanced);
  assert.ok(await box.locator('#common-demo').isVisible()&&await box.locator('#clear-wires').isVisible());
  await activate(advanced);await box.locator('#common-demo').waitFor({state:'hidden'});
  await activate(box.locator('#switch-settings'));
  const switching=sim.locator('#switch-dialog[open]');
  await switching.waitFor();await activate(switching.locator('#switch-settings-close'));
  await switching.waitFor({state:'hidden'});
  const reopened=await openMore(page,activate);
  await activate(reopened.getByRole('button',{name:'試用示範接線'}));
  await reopened.waitFor({state:'hidden'});
  await sim.locator('#demo-notice').waitFor();await activate(sim.locator('#demo-undo'));
  await sim.locator('#demo-notice').waitFor({state:'hidden'});
  assert.deepEqual(await electrical(page),before,'試用示範後應能返回原本接線');
}
async function viewChecks(page,activate,mobile,colour,check){
  await check('接線圖 '+colour+' N 雙線與圓標；白輸出、灰 COM、缺 B 與完整燈實際可區別',async()=>{
    const sim=await switchView(page,'simulator');
    const board=sim.locator('#board');
    await drawn(board,colour);
    const outline=board.locator('[data-neutral-wire] [data-neutral-outline]').first();
    const core=board.locator('[data-neutral-wire] [data-neutral-core]').first();
    assert.equal(await outline.evaluate(p=>parseFloat(getComputedStyle(p).strokeWidth)),6.5);
    assert.equal(await core.evaluate(p=>parseFloat(getComputedStyle(p).strokeWidth)),2.5);
    // The v4.29 demo has one factory COM cable, w2 from box:neutral to ic:neutral.
    const factoryLead=board.locator('[data-wire-role="ic-black"]');
    assert.equal(await factoryLead.count(),1);
    assert.equal(await factoryLead.getAttribute('data-destination'),'neutral');
    assert.equal(await board.locator('[data-wire-role="ic-common"]').count(),0,'不能替空的舊落點多畫一根 COM 引線');
    for(const [kind,expected] of [['white','rgb(248, 250, 252)'],['ic-black','rgb(100, 116, 139)']]){
      const evidence=await board.locator('[data-wire-role="'+kind+'"]').evaluateAll((nodes,expected)=>nodes.some(node=>{
        const pieces=node.matches('path,line,polyline')?[node]:[...node.querySelectorAll('path,line,polyline')];
        return pieces.some(p=>p.getTotalLength()>0&&getComputedStyle(p).stroke===expected&&
          getComputedStyle(p).strokeDasharray==='none'&&!p.closest('[data-neutral-wire]'));
      }),expected);
      assert.ok(evidence,kind+' 原廠單線顏色或角色不正確');
    }
    assert.ok(await board.locator('[data-edit-lamp="g1"].lit').count());
    assert.equal(await board.locator('[data-edit-lamp="g2"].lit').count(),0);
    const pending=board.locator('[data-pending-neutral="g2"]');
    assert.ok(await pending.count(),'缺 B 端未標示待補');
    assert.ok(await pending.evaluateAll(nodes=>nodes.some(n=>{
      const parts=n.matches('line,path,polyline')?[n]:[...n.querySelectorAll('line,path,polyline')];
      return parts.some(p=>p.getTotalLength()>0&&getComputedStyle(p).strokeDasharray!=='none'&&!p.closest('[data-neutral-wire]'));
    })),'未接的 B 端應使用待補虛線');
    assert.equal(await board.locator('[data-pending-neutral="g1"]').count(),0);
    assert.ok(!await board.locator('[stroke],[fill]').evaluateAll(nodes=>nodes.some(n=>
      [getComputedStyle(n).stroke,getComputedStyle(n).fill].includes('rgb(52, 211, 153)'))),'接線圖仍繪有綠色 N');
  });
  await check('布局 '+colour+' 以同一專案配色繪製實際 N，實接燈與未接齊燈的亮滅維持',async()=>{
    const layout=await switchView(page,'layout');
    const plan=layout.locator('#plan');await drawn(plan,colour);
    assert.ok(await plan.locator('[data-item="lamp:g1"] [data-lamp-light="halo"]').count());
    assert.equal(await plan.locator('[data-item="lamp:g2"] [data-lamp-light="halo"]').count(),0);
  });
  await check('房間建模 '+colour+' 仍有同一房的亮燈與未接燈，不額外畫一套施工配線',async()=>{
    const space=await switchView(page,'space');
    const scene=space.locator('#space-scene');
    assert.ok(await scene.locator('[data-space-lamp="g1"][data-lamp-state="on"]').count());
    assert.equal(await scene.locator('[data-space-lamp="g2"][data-lamp-state="on"]').count(),0);
    assert.equal(await scene.locator('[data-neutral-wire]').count(),0);
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),colour);
  });
  await check('配電盤 '+colour+' N 有實際導線及圓標，放大也能辨認',async()=>{
    const panel=await switchView(page,'panel');
    if(mobile) await activate(panel.locator('#panel-mobile-zoom'));
    try{await drawn(panel.locator('#panel-board'),colour);}
    finally{if(mobile) await activate(panel.locator('#panel-mobile-done'));}
  });
  await check('施工圖 '+colour+' N 實線與端點接線表一致，缺少 B 的燈仍待補',async()=>{
    const layout=await switchView(page,'layout');
    const viewer=constructionPage(page,activate),sheet=viewer.root;
    await activate(layout.locator('[data-workbench-header] [data-open-construction]'));
    await viewer.choose('room',await page.evaluate(()=>LightingProjectHost.get().activeRoomId));
    try{
      const room=sheet.locator('[data-sheet-room]').first();await drawn(room,colour);
      const missing=room.locator('[data-plan-lamp="g2"] [data-missing-pin="b"]');
      assert.ok(await missing.count(),'缺少 B 接腳的待補線');
      assert.notEqual(await missing.evaluate(p=>getComputedStyle(p).strokeDasharray),'none');
      assert.match(await room.locator('[data-plan-lamp="g2"] [data-port-label="b"]').textContent(),/未接/);
      await viewer.tab('wires');
      const rows=(await sheet.locator('[data-wire-row]').allInnerTexts()).join('\n');
      assert.match(rows,colour==='white'?/N\s*線[（(]\s*白/:/N\s*線[（(]\s*黑/);
      assert.match(rows,/白.*輸出|輸出.*白/s);
    }finally{await viewer.close();}
  });
}
async function download(page,activate,id){
  const layout=await switchView(page,'layout'),b=layout.locator(id);
  if(!await b.isVisible()) await activate(layout.locator('#file-menu > summary'));
  const [result]=await Promise.all([page.waitForEvent('download'),activate(b)]);
  return readFile(await result.path());
}
async function portable(browser,page,activate,mobile){
  const json=JSON.parse(await download(page,activate,'#export-json'));
  assert.equal(json.nColor,'black');assert.equal(json.id,'legacy-before-project-neutral');
  const bytes=await download(page,activate,'#save-html');
  const dir=await mkdtemp(join(tmpdir(),'lighting-neutral-')),file=join(dir,'黑色中性線.html');
  const independent=await browser.newContext({...mobileOptions(mobile),offline:true});
  try{
    await writeFile(file,bytes);
    const fresh=await independent.newPage();await open(fresh,file);
    const action=n=>mobile?n.tap():n.click();
    const d=await openMore(fresh,action);await colourControls(d,'black',mobile);
    await closeMore(fresh,d,action);await drawn(fresh.frameLocator('#simulator-frame').locator('#board'),'black');
  }finally{await independent.close();await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
  return json;
}
async function importAndReadColour(page,activate,project,colour,mobile){
  const target=await switchView(page,'layout'),button=target.locator('#import-json');
  if(!await button.isVisible()) await activate(target.locator('#file-menu > summary'));
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),activate(button)]);
  await picker.setFiles({name:'現場線色.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  const preview=target.locator('dialog.project-import-dialog[open]');
  await activate(preview.locator('[data-import-action="confirm"]'));
  await preview.waitFor({state:'hidden'});
  const current=await page.evaluate(()=>{const p=LightingProjectHost.get();return [p.id,p.nColor];});
  assert.deepEqual(current,[project.id,colour]);
  const d=await openMore(page,activate);await colourControls(d,colour,mobile);await closeMore(page,d,activate);
  await drawn(page.frameLocator('#simulator-frame').locator('#board'),colour);
}
async function run(file){
  const browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext(mobileOptions(mobile)),device=mobile?'手機':'桌面';
      const check=async(title,fn)=>{
        try{await fn();checks.push(true);console.log('PASS 8.8u',device,title);}
        catch(e){checks.push(false);console.error('FAIL 8.8u',device,title,'→',e.message.replace(/\s+/g,' ').slice(0,260));}
      };
      try{
        await seed(ctx,legacyFixture());
        const page=await ctx.newPage(),activate=n=>mobile?n.tap():n.click();
        page.setDefaultTimeout(4500);await open(page,file);
        const before=await electrical(page);
        await check('從真實 v6 存檔開啟，更多有白色預設與黑色選擇且可點',async()=>{
          const dialog=await openMore(page,activate);await colourControls(dialog,'white',mobile);
          await closeMore(page,dialog,activate);
          assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),'white');
        });
        if(await page.frameLocator('#simulator-frame').locator('#circuit-more-dialog[open]').count()) await page.keyboard.press('Escape');
        await check('更多的進階工具可開合，換段設定可用，試用示範能返回原案',()=>moreActions(page,activate));
        if(await page.frameLocator('#simulator-frame').locator('#circuit-more-dialog[open]').count()) await page.keyboard.press('Escape');
        await viewChecks(page,activate,mobile,'white',check);
        await check('在更多切黑再切白、最後選黑，不改接線資料',async()=>{
          for(const colour of ['black','white','black']) await settings(page,activate,colour,mobile);
          assert.deepEqual(await electrical(page),before);
        });
        if(await page.frameLocator('#simulator-frame').locator('#circuit-more-dialog[open]').count()) await page.keyboard.press('Escape');
        await viewChecks(page,activate,mobile,'black',check);
        await check('重開仍是黑色且 v6 舊稿未被加入新欄位',async()=>{
          await page.reload({waitUntil:'domcontentloaded',timeout:30000});await page.frameLocator('#layout-frame').locator('#plan').waitFor();
          assert.deepEqual(await electrical(page),before);
          assert.ok(await page.evaluate(()=>!Object.hasOwn(JSON.parse(localStorage.getItem('ws5003-lighting-project-v6')),'nColor')));
          const d=await openMore(page,activate);await colourControls(d,'black',mobile);await closeMore(page,d,activate);
        });
        if(await page.frameLocator('#simulator-frame').locator('#circuit-more-dialog[open]').count()) await page.keyboard.press('Escape');
        let exported;
        await check('匯出 JSON 與另存可離線開啟的 HTML 均保留黑色專案設定',async()=>{exported=await portable(browser,page,activate,mobile);});
        await check('匯入另一個無顏色的舊案顯示白色，重新匯入原本的 JSON 取回黑色',async()=>{
          assert.ok(exported,'上一份專案的 JSON 應可由使用者取得');
          const separate=legacyFixture(false);separate.id='independent-neutral-project';
          await importAndReadColour(page,activate,separate,'white',mobile);
          await importAndReadColour(page,activate,exported,'black',mobile);
        });
      }catch(e){await check('雙尺寸跨頁操作流程',()=>{throw e;});}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={legacyFixture,openMore,closeMore,colourControls,mobileOptions,moreActions};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
