// 8.5 UI checks use actual panel wires, two room controllers and local lamp loads.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {loadProjectModels}=require('./review-model');
const {reportChecks}=require('./suite-result');
const {overview}=require('./verify-review-unassigned');

function createFixture(file,{neutral='bypassed',missingB=false,referenceHouse=false}={}) {
  const {LightingProject:P,LayoutModel:L,PanelModel:M}=loadProjectModels(file);
  function room(skipB) {
    let layout=L.setLampCount(L.defaultState(),referenceHouse?6:2);
    layout=L.connect(layout,'box:control','ic:red');
    layout=L.connect(layout,'box:neutral','ic:neutral');
    for(const lamp of layout.lamps){
      lamp.watts=12;
      layout=L.connect(layout,'ic:blue','lamp:'+lamp.id+':a');
      if(!(skipB && lamp.id==='g2')) layout=L.connect(layout,'box:neutral','lamp:'+lamp.id+':b');
    }
    return layout;
  }
  let project=P.fromLayout(room(missingB));
  const downstream=project.activeRoomId;
  project=P.renameRoom(project,downstream,referenceHouse?'房間 1':'臥室');
  project=P.assignRoomBranch(project,downstream,'d3');
  project=P.addRoom(project,referenceHouse?'臥室':'客廳');
  const bypass=project.activeRoomId;
  project=P.replaceLayout(project,room(false));
  project=P.assignRoomBranch(project,bypass,referenceHouse?null:'d2');
  project=P.switchRoom(project,downstream);
  let panel=M.add(project.panel,'rcd');
  const rcd=panel.devices.at(-1).id;
  function insert(from,to,side) {
    const old=panel.wires.find(w=>[w.from,w.to].includes(from) && [w.from,w.to].includes(to));
    assert.ok(old,'測試的原始配線不存在 '+from+' → '+to);
    panel=M.disconnect(panel,old.id);
    panel=M.connect(panel,from,rcd+':'+side+'-in');
    panel=M.connect(panel,rcd+':'+side+'-out',to);
  }
  if(neutral==='bypassed') insert('d1:out','d3:in','l');
  if(neutral==='connected') {
    // Both rooms share the same N bus. Route both rooms' L through this RCCB as well.
    insert('supply:L','d1:in','l');
    insert('supply:N','d4:1','n');
  }
  project.panel=panel;
  return structuredClone({project:P.sanitize(project),downstream,bypass,rcd});
}

async function openPanel(page,file,fixture) {
  const url=pathToFileURL(resolve(file));
  url.searchParams.set('view','panel');
  await seedLegacyWorkbench(page);
  await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:30000});
  const frame=page.frameLocator('#panel-frame');
  await frame.locator('.studio-nav').waitFor();
  await page.evaluate(project=>LightingProjectHost.replace(project),fixture.project);
  await frame.locator('#panel-board [data-part="'+fixture.rcd+'"]').waitFor({state:'attached'});
  return frame;
}
async function inspectPower(page) {
  return page.evaluate(()=>{
    const p=LightingProjectHost.get(), P=LightingProject;
    return p.rooms.map(room=>{
      const copy=P.switchRoom(p,room.id);
      return {id:room.id,name:room.name,lights:P.evaluateLayout(copy).lamps.map(light=>light.isOn)};
    });
  });
}
async function readable(locator) {
  await locator.scrollIntoViewIfNeeded();
  const blocked=await locator.evaluate(node=>{
    const range=document.createRange();range.selectNodeContents(node);
    const lines=Array.from(range.getClientRects()).filter(r=>r.width>0 && r.height>0);
    return !lines.length || lines.some(r=>[.05,.50,.95].some(fraction=>
      !node.contains(document.elementFromPoint(r.x+r.width*fraction,r.y+r.height/2))));
  });
  assert.ok(!blocked,'原因文字被遮住或裁切');
}
async function exercise({page,file,mobile,mode,referenceHouse=false,check,save=async()=>{}}) {
  const fixture=createFixture(file,{neutral:mode,referenceHouse}),{rcd}=fixture;
  const frame=await openPanel(page,file,fixture);
  const act=loc=>mobile?loc.tap():loc.click();
  const list=await overview(page,act);
  const card=list.locator(mobile?'[data-mobile-device="'+rcd+'"]':'[data-select-part="'+rcd+'"]');
  const trip=mode==='bypassed';
  const inspector=frame.locator('#panel-inspector');
  const selected=inspector.locator('#panel-toggle-selected');
  const cause=inspector.locator('[data-rcd-cause]:visible');
  const expectReason=async node=>{
    assert.ok(await node.count(),'沒有顯示 N 極跳脫原因');
    const text=await node.innerText();
    assert.match(text,/N\s*極/);assert.match(text,/電流不平衡/);assert.match(text,/下游.*不供電/);
    await readable(node);
  };
  async function board(state,shot) {
    if(mobile) await act(frame.locator('#panel-mobile-zoom'));
    try {
      const part=frame.locator('#panel-board:visible [data-panel-device-label="'+rcd+'"] text');
      await check(state+' 時同一顆實物銘牌顯示正確狀態',async()=>{
        assert.equal(await part.count(),1);
        assert.ok(await part.isVisible());
        const text=await part.textContent();
        assert.match(text,/漏電斷路器/);
        assert.match(text,state==='跳脫'?/跳脫/:/OFF/);
      });
      if(shot) await save(shot,frame.locator('#panel-board'));
    } finally {if(mobile) await act(frame.locator('#panel-mobile-done'));}
  }
  await card.waitFor();
  await check('總覽卡片呈現 '+(trip?'跳脫':'合閘')+' 狀態',async()=>{
    const status=await card.locator('.panel-state').innerText();
    assert.match(status,trip?/跳脫/:/ON|合閘/);
    if(!trip) assert.doesNotMatch(status,/跳脫/);
  });
  await act(card);
  await selected.waitFor();
  if(!trip){
    await check('正常或閒置的 RCCB 不誤報、兩房供電正常',async()=>{
      assert.doesNotMatch(await selected.innerText(),/復歸/);
      assert.equal(await cause.count(),0);
      for(const room of await inspectPower(page)){
        const lit=!(referenceHouse && room.id===fixture.bypass);
        assert.deepEqual(room.lights,Array(referenceHouse?6:2).fill(lit));
      }
    });
    if(mode==='unwired') await save('unwired',selected);
    return;
  }
  await check('選取漏電斷路器可看清跳脫原因及復歸按鈕',async()=>{
    assert.match(await selected.innerText(),/復歸至\s*OFF/);
    await expectReason(cause);
  });
  await check('確實切斷臥室分路的兩盞燈，旁路客廳兩盞仍亮',async()=>{
    const rooms=await inspectPower(page);
    assert.deepEqual(rooms.find(r=>r.id===fixture.downstream).lights,[false,false]);
    assert.deepEqual(rooms.find(r=>r.id===fixture.bypass).lights,[true,true]);
  });
  await save('trip',selected);
  await board('跳脫','board');
  const zoom=inspector.locator('#panel-detail-open');
  if(!await zoom.isVisible()){
    const more=inspector.locator('[data-b2-disclosure="more"]:not([open]) > summary');
    await act(more);
    const toggleMore=inspector.locator('[data-b2-disclosure="more"] > summary');
    assert.ok(await inspector.locator('#panel-name').isVisible());
    assert.equal(await inspector.locator('[data-pick-port^="'+rcd+':"]:visible').count(),4);
    await act(toggleMore);
    assert.equal(await inspector.locator('#panel-name').isVisible(),false);
    await act(toggleMore);
  }
  await act(zoom);
  const detail=frame.locator('#panel-detail-dialog[open]');
  await check('元件放大仍對應同一顆的狀態、原因及復歸',async()=>{
    assert.match(await detail.locator('#panel-detail-state').innerText(),/跳脫/);
    assert.match(await detail.locator('#panel-detail-switch').innerText(),/復歸至\s*OFF/);
    await expectReason(detail.locator('[data-rcd-cause]:visible'));
  });
  await save('detail',detail);
  await act(detail.locator('#panel-detail-close'));
  await act(selected);
  await check('按復歸後停在 OFF，未擅自送電或改動旁路',async()=>{
    const states=await inspectPower(page);
    assert.deepEqual(states.map(r=>r.lights),[[false,false],[true,true]]);
    assert.equal(await cause.count(),0);
    assert.match(await selected.innerText(),/ON/);
  });
  await board('OFF');
  await act(selected);
  await check('缺少 N 仍再合閘，會再度跳脫',async()=>{
    assert.match(await selected.innerText(),/復歸至\s*OFF/);
    await expectReason(cause);
  });
  // Repair the wiring on the existing project; keep its tripped device and history.
  // This building has one shared N bus, so both rooms' L also go through the RCCB.
  await page.evaluate(id=>LightingProjectHost.update(project=>{
    const M=PanelModel;
    let p=project.panel;
    const disconnect=(a,b)=>{
      const wire=p.wires.find(w=>[w.from,w.to].includes(a) && [w.from,w.to].includes(b));
      p=M.disconnect(p,wire.id);
    };
    disconnect('d1:out',id+':l-in');disconnect(id+':l-out','d3:in');
    disconnect('supply:L','d1:in');disconnect('supply:N','d4:1');
    for(const [a,b] of [['d1:out','d3:in'],['supply:L',id+':l-in'],[id+':l-out','d1:in'],
      ['supply:N',id+':n-in'],[id+':n-out','d4:1']]) p=M.connect(p,a,b);
    project.panel=p;
  }),rcd);
  await check('接妥兩極後仍須先復歸至 OFF、再合閘才恢復兩房照明',async()=>{
    assert.match(await selected.innerText(),/復歸至\s*OFF/);
    await act(selected);
    assert.match(await selected.innerText(),/ON/);
    for(const room of await inspectPower(page)) assert.deepEqual(room.lights,[false,false]);
    await act(selected);
    for(const room of await inspectPower(page)) assert.deepEqual(room.lights,[true,true]);
    assert.equal(await cause.count(),0);
    assert.doesNotMatch(await selected.innerText(),/復歸/);
  });
}
async function run(file) {
  const browser=await chromium.launch(),results=[];
  try{
    for(const mobile of [true,false]) for(const mode of ['bypassed','connected','unwired']){
      const title='8.5u '+(mobile?'手機':'桌面')+' '+({bypassed:'N 繞過',connected:'兩極接妥',unwired:'未接負載'})[mode];
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        const page=await ctx.newPage(),errors=[];
        page.setDefaultTimeout(5000);
        page.on('pageerror',e=>errors.push(e.message));
        await exercise({page,file,mobile,mode,check:async(name,fn)=>{
          try {await fn();results.push(true);console.log('PASS',title,name);}
          catch(e){results.push(false);console.error('FAIL',title,name,'→',e.message.replace(/\s+/g,' ').slice(0,260));}
        }});
        assert.deepEqual(errors,[]);
      }catch(e){results.push(false);console.error('FAIL',title,'操作流程',e.message.replace(/\s+/g,' ').slice(0,450));}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={createFixture,exercise};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
