// D28. Begin with an actual v6 save and use the UI to delete the middle lamp and add another.
const {selectRoom} = require('./existing-workbench');
const {activateVisible} = require('./visible-control-input');
const {constructionPage} = require('./construction-page');
const assert=require('node:assert/strict');
const {readFile,mkdtemp,unlink,rmdir}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {loadProjectModels}=require('./review-model');
const {manager,navigate,overview}=require('./verify-review-unassigned');
const {reportChecks}=require('./suite-result');
function legacyFixture() {
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(resolve(__dirname,'../app/lighting-layout-v4.29-construction.html'));
  const room=count=>{
    let layout=L.setLampCount(L.defaultState(),count);
    for(const lamp of layout.lamps) lamp.name=lamp.id==='g2'?'走道燈':'主燈';
    const edges=[['box:control','ic:red'],['box:neutral','ic:neutral'],['ic:blue','lamp:g1:a'],['box:neutral','lamp:g1:b']];
    if(count===3) edges.push(['lamp:g1:a','lamp:g3:a']);
    for(const [from,to] of edges) layout=L.connect(layout,from,to);
    return layout;
  };
  let project=P.fromLayout(room(3));
  project=P.renameRoom(project,project.activeRoomId,'臥室');
  project=P.assignRoomBranch(project,project.activeRoomId,'d3');
  project=P.addRoom(project,'客房');
  project=P.replaceLayout(project,room(1));
  project=P.assignRoomBranch(project,project.activeRoomId,'d3');
  const other=project.activeRoomId;
  project=P.switchRoom(project,project.rooms[0].id);
  project.rooms.find(r=>r.id===other).id='r2';
  project.id='v6LampNumberJourney';
  return structuredClone(P.sanitize(project));
}
async function seed(context,raw){
  await context.addInitScript(project=>{
    if(window===parent && location.protocol==='file:' && !sessionStorage.getItem('lamp-v6-seed')){
      localStorage.setItem('ws5003-lighting-project-v6',JSON.stringify(project));
      sessionStorage.setItem('lamp-v6-seed','1');
    }
  },raw);
}
async function open(page,file){
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
  await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
}
async function state(page) {
  return page.evaluate(()=>{
    const p=LightingProjectHost.get();
    return {id:p.id,rooms:p.rooms.map(room=>{
      const l=LightingProject.roomSnapshot(p,room.id).layout;
      return {id:room.id,name:room.name,next:l.nextLampNumber,lamps:l.lamps.map(x=>[x.id,x.number,x.name])};
    })};
  });
}
function expectNumbers(snapshot,expected){
  assert.equal(snapshot.id,'v6LampNumberJourney');
  assert.deepEqual(snapshot.rooms[0].lamps.map(x=>x[1]),expected);
  assert.deepEqual(snapshot.rooms[1].lamps.map(x=>x[1]),[1]);
}
async function removeMiddle(page,activate) {
  const f=page.frameLocator('#layout-frame');
  await activate(f.locator('#plan [data-item="lamp:g2"]'));
  await activate(f.locator('[data-direct-action="item-details"]:visible').first());
  const dialog=f.locator('#component-dialog[open]');
  await activate(dialog.locator('[data-remove-lamp-info] > summary'));
  await activate(dialog.locator('button[data-action="remove-lamp"]'));
  await f.locator('#plan [data-item="lamp:g2"]').waitFor({state:'detached'});
}
async function addLamp(page,mobile) {
  const editor=page.frameLocator('#layout-frame');
  const settings=editor.locator('#configuration'), popover=settings.locator('.configuration-popover');
  if(!await settings.evaluate(el=>el.open)) await activateVisible(settings.locator(':scope > summary'),mobile);
  await popover.waitFor({state:'visible'});
  const count=popover.locator('#lamp-count');
  await count.fill('3');await count.press('Enter');
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===3);
  if(await settings.evaluate(el=>el.open)) await activateVisible(popover.locator('[data-layout-more-close]'),mobile);
  await popover.waitFor({state:'hidden'});
  assert.equal(await settings.evaluate(el=>el.open),false);
}
const label=(n)=>new RegExp('(?:^|[^0-9])'+n+'\\s*號\\s*主燈');
async function panelDetail(page,activate,mobile) {
  const list=await overview(page,activate);
  const f=page.frameLocator('#panel-frame');
  const card=list.locator(mobile?'[data-mobile-device="d3"]':'[data-select-part="d3"]');
  await activate(card);
  const detail=f.locator('[data-b2-device="d3"]');
  await detail.waitFor();
  return detail;
}
async function panelNumbers(detail) {
  for(const [id,numbers] of [['r1',[1,3]],['r2',[1]]]){
    const row=detail.locator('[data-room-load="'+id+'"]');
    assert.ok(await row.isVisible());
    const dots=row.locator('[data-lamp-lit]');
    assert.equal(await dots.count(),numbers.length);
    for(const [index,number] of numbers.entries()){
      const dot=dots.nth(index);
      assert.match(await dot.innerText(),label(number));
      assert.match(await dot.getAttribute('aria-label'),label(number));
    }
  }
}
async function sheetNumbers(page,activate){
  const layout=page.frameLocator('#layout-frame'), sheet=constructionPage(page,activate);
  await activate(layout.locator('[data-open-construction]'));
  try{
    await sheet.choose('branch','d3');
    await sheet.tab('plan');
    const lamps=[['r1','g1',1],['r1','g3',3],['r2','g1',1]];
    for(const [room,id,number] of lamps){
      const marker=sheet.plan(room).locator('[data-plan-lamp="'+id+'"] [data-lamp-number]');
      assert.equal(await marker.isVisible(),true);
      assert.equal(await marker.textContent(),String(number));
    }
    await sheet.tab('lamps');
    for(const [room,id,number] of lamps){
      const row=sheet.root.locator('[data-room-id="'+room+'"][data-load-row="'+id+'"]');
      assert.equal(await row.isVisible(),true);
      assert.equal(await row.locator('[data-lamp-number]').textContent(),String(number));
      assert.match(await row.innerText(),new RegExp(number+'.*主燈','s'));
    }
    await sheet.tab('wires');
    const wire=sheet.root.locator('[data-wire-row="w5"][data-room-id="r1"]');
    assert.equal(await wire.isVisible(),true);
    assert.match(await wire.locator('[data-c-from]').innerText(),/1.*主燈.*A/s);
    assert.match(await wire.locator('[data-c-to]').innerText(),/3.*主燈.*A/s);
    assert.equal(await sheet.root.locator('[data-wire-row="w5"][data-room-id="r2"]').count(),0);
  }finally{
    await sheet.close();
  }
}
async function download(page,activate,selector,mobile) {
  const f=page.frameLocator('#layout-frame'),button=f.locator(selector);
  if (!await button.isVisible()) await activate(f.locator('#file-menu > summary'));
  // The export handler closes the menu and starts a download. Use the visible
  // button's actual hit point once and observe the browser's download event.
  const [file]=await Promise.all([page.waitForEvent('download'),activateVisible(button,mobile)]);
  return file;
}
async function runJourney({page,browser,mobile,file,check,record=async()=>{}}) {
  const activate=n=>mobile?n.tap():n.click();
  await open(page,file);
  await check('從 v6 實際儲存區開啟，舊燈按原順序 1、2、3，各房獨立',async()=>{
    expectNumbers(await state(page),[1,2,3]);
  });
  await removeMiddle(page,activate);
  await check('從布局刪除第二盞，兩盞同名主燈保留 1 與 3',async()=>{
    const result=await state(page);expectNumbers(result,[1,3]);
    assert.deepEqual(result.rooms[0].lamps.map(x=>x[2]),['主燈','主燈']);
  });
  async function switchRoom(id){
    if(await page.evaluate(id=>LightingProjectHost.get().activeRoomId===id,id)) return;
    const dialog=await manager(page,activate);
    await selectRoom(dialog,id,activate);
  }
  // The app keeps a local lamp selected on this page. Locating another room
  // navigates to its plan, where we can also verify which duplicate actually lights up.
  await switchRoom('r2');
  const detail=await panelDetail(page,activate,mobile);
  await check('配電盤同一分路的兩房同號各有歸屬，文字與可及標籤都分得出 1、3',()=>panelNumbers(detail));
  await record('branch',detail);
  await check('從配電盤在兩盞同名燈間定位第 3 號，開啟正確房間與燈位',async()=>{
    const more=detail.locator('[data-b2-disclosure="more"]');
    if(!await more.evaluate(node=>node.open)) await activate(more.locator(':scope > summary'));
    const locate=more.locator('[data-b2-disclosure="locate"]');
    if(!await locate.evaluate(node=>node.open)) await activate(locate.locator(':scope > summary'));
    const third=locate.locator('[data-locate-room="r1"][data-room-lamp="g3"]');
    assert.match(await third.getAttribute('aria-label'),/臥室.*3\s*號\s*主燈/);
    await activate(third);
    const plan=page.frameLocator('#layout-frame').locator('#plan');
    await plan.locator('[data-item="lamp:g3"][data-linked-highlight]').waitFor();
    assert.deepEqual(await plan.locator('[data-item^="lamp:"][data-linked-highlight]')
      .evaluateAll(nodes=>nodes.map(n=>n.dataset.item)),['lamp:g3']);
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),'r1');
  });
  await navigate(page,'layout',activate);
  await switchRoom('r1');
  await check('施工圖兩房的平面圖、清單與同名 A 端跨燈導線一致',()=>sheetNumbers(page,activate));
  await addLamp(page,mobile);
  await check('新增燈不補空號，取得 4 並保存下一個可用號',async()=>{
    const snapshot=await state(page);expectNumbers(snapshot,[1,3,4]);
    assert.equal(snapshot.rooms[0].next,5);
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.frameLocator('#layout-frame').locator('.studio-nav').waitFor();
  await check('重新整理仍是 1、3、4，且 v6 原稿未寫入新版欄位',async()=>{
    expectNumbers(await state(page),[1,3,4]);
    const legacy=await page.evaluate(()=>JSON.parse(localStorage.getItem('ws5003-lighting-project-v6')));
    assert.ok(legacy.layout.lamps.every(lamp=>!Object.hasOwn(lamp,'number')));
  });
  const options={viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile};
  const json=await download(page,activate,'#export-json',mobile);
  const bytes=await readFile(await json.path());
  await check('下載的 JSON 與重新匯入到另一份工作台皆保存同號、缺號及高水位',async()=>{
    const raw=JSON.parse(bytes);
    assert.deepEqual(raw.layout.lamps.map(x=>x.number),[1,3,4]);assert.equal(raw.layout.nextLampNumber,5);
    const exported=await state(page);
    for (const existing of [false,true]) {
      const destination=await browser.newContext(options);
      try {
        if (existing) await seed(destination,{...legacyFixture(),id:'otherSavedWorkbench'});
        const reopened=await destination.newPage();
        await reopened.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
        const editor=reopened.frameLocator('#layout-frame');
        const controls=existing ? editor : reopened;
        let button;
        if (existing) {
          await activate(editor.locator('#file-menu > summary'));
          button=editor.locator('#import-json');
        } else {
          button=reopened.locator('dialog[data-workbench-welcome-dialog][open] [data-welcome-import]');
        }
        const [picker]=await Promise.all([reopened.waitForEvent('filechooser'),activate(button)]);
        await picker.setFiles({name:'燈號專案.json',mimeType:'application/json',buffer:bytes});
        const preview=controls.locator('dialog.project-import-dialog[open]');
        await preview.waitFor();
        assert.notEqual((await state(reopened)).id,exported.id,'確認之前仍應保留目的工作台原有狀態');
        await activate(preview.locator('[data-import-action="confirm"]'));
        await preview.waitFor({state:'hidden'});
        const imported=await state(reopened);
        expectNumbers(imported,[1,3,4]);
        assert.deepEqual(imported,exported,'每一房的燈名、永久編號及下一個可用號都應完整保留');
        await sheetNumbers(reopened,activate);
      } finally {await destination.close();}
    }
  });
  const html=await download(page,activate,'#save-html',mobile);
  await check('下載完整工作台 HTML，離線獨立開啟仍可查正確的燈號與接線表',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'lighting-kept-numbers-'));
    const saved=join(dir,'工作台.html');
    const fresh=await browser.newContext({...options,offline:true});
    try{
      await html.saveAs(saved);
      const reopened=await fresh.newPage();await open(reopened,saved);
      const snapshot=await state(reopened);expectNumbers(snapshot,[1,3,4]);
      assert.equal(snapshot.rooms[0].next,5);
      await sheetNumbers(reopened,activate);
    }finally{await fresh.close();await unlink(saved).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
  });
}
async function run(file) {
  const browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false]){
      const identity='8.6u '+(mobile?'手機':'桌面');
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,acceptDownloads:true});
      try {
        const raw=legacyFixture();await seed(ctx,raw);
        const page=await ctx.newPage(),errors=[];
        page.setDefaultTimeout(5500);page.on('pageerror',e=>errors.push(e.message));
        await runJourney({page,browser,mobile,file,check:async(title,task)=>{
          try{await task();checks.push(true);console.log('PASS',identity,title);}
          catch(e){checks.push(false);console.error('FAIL',identity,title,'→',e.message.replace(/\s+/g,' ').slice(0,300));}
        }});
        assert.deepEqual(errors,[]);
      }catch(e){checks.push(false);console.error('FAIL',identity,'操作流程 →',e.message.replace(/\s+/g,' ').slice(0,550));}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={legacyFixture,seed,open,removeMiddle,panelDetail,panelNumbers,runJourney};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
