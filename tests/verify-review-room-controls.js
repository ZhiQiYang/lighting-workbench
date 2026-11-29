// D3: three controllers with identical local lamp IDs on three separately wired breakers.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdirSync,readFileSync,writeFileSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {contextOptions} = require('./verify-header');
const {manager,navigate,overview} = require('./verify-review-unassigned');
const {selectRoom} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');

const rooms = [
  {name:'客廳',profile:'ws5003-c',wall:true,stage:0,stages:3,quantities:[1,2,3],lit:['g1','g2']},
  {name:'臥室',profile:'ws5004',wall:false,stage:1,stages:4,quantities:[3,1,2],lit:[]},
  {name:'書房',profile:'ws5003-a',wall:true,stage:2,stages:3,quantities:[2,3,1],lit:['g3']}
];
const lampIds = ['g1','g2','g3'];
const outputs = ['blue','yellow','white'];

function fixture(file) {
  const {LightingProject:P,LayoutModel:L,PanelModel:M}=loadProjectModels(file);
  function wiredRoom(room) {
    let layout=L.setLampCount(L.defaultState(),3);
    layout.profileId=room.profile;
    layout.powerOn=room.wall;
    layout.stageIndex=room.stage;
    layout=L.connect(L.connect(layout,'box:control','ic:red'),'box:neutral','ic:neutral');
    for(const [i,id] of lampIds.entries()) {
      const lamp=layout.lamps.find(l=>l.id===id);
      lamp.quantity=room.quantities[i];
      lamp.name=room.name+'燈 '+(i+1);
      layout=L.connect(L.connect(layout,'ic:'+outputs[i],'lamp:'+id+':a'),'box:neutral','lamp:'+id+':b');
    }
    return layout;
  }
  let project=P.fromLayout(wiredRoom(rooms[0]));
  project.panel=M.add(M.createDefault([]),'branch');
  const branches=project.panel.devices.filter(d=>d.kind==='branch').map(d=>d.id);
  assert.equal(new Set(branches).size,3);
  project.panel=M.connect(project.panel,'d1:out',branches[2]+':in');
  const plan=rooms.map((room,i)=>{
    if(i) {
      project=P.addRoom(project,room.name);
      project=P.replaceLayout(project,wiredRoom(room));
    } else project=P.renameRoom(project,project.activeRoomId,room.name);
    const id=project.activeRoomId,branch=branches[i];
    project.panel=M.rename(project.panel,branch,room.name+'照明');
    project=P.assignRoomBranch(project,id,branch);
    return {...room,id,branch,branchOn:true,feeds:[...outputs]};
  });
  project=P.switchRoom(project,plan[0].id);
  assert.throws(()=>M.assign(project.panel,'g1',branches[1]),/IC|控制器/,'單獨改燈不能拆分同一房的 IC');
  return {project:P.toStoredProject(project),plan};
}

function readHouse() {
  const p=LightingProjectHost.get(),P=LightingProject,M=PanelModel;
  return p.rooms.map(r=>{
    const rp=P.switchRoom(p,r.id),layout=rp.layout,result=P.evaluateLayout(rp);
    const lamps=layout.lamps.map(l=>l.id);
    const feeds=lamps.map(id=>{
      const pin='lamp:'+id+':a',wire=layout.wires.find(w=>w.from===pin || w.to===pin);
      return (wire.from===pin?wire.to:wire.from).replace('ic:','');
    });
    const lit=result.lamps.filter(l=>l.isOn===true).map(l=>l.id);
    const assigned=P.panelRoomLoads(p,r.branchId);
    return {id:r.id,name:r.name,profile:layout.profileId,wall:layout.powerOn,stage:layout.stageIndex,
      stages:LayoutModel.stagesFor(layout).length,quantities:layout.lamps.map(l=>l.quantity),lit,feeds,
      branch:r.branchId,branchOn:M.evaluate(p.panel).branchPower[r.branchId],
      assigned:assigned.map(group=>[group.roomId,group.lamps.map(l=>l.id),group.quantity]),
      lampBranches:lamps.map(id=>rp.panel.assignments[id]),controller:result.controllerPowered,
      litQuantity:layout.lamps.filter(l=>lit.includes(l.id)).reduce((sum,l)=>sum+l.quantity,0)};
  });
}

function expectedHouse(plan) {
  return plan.map(r=>({...r,controller:r.wall&&r.branchOn,lampBranches:lampIds.map(()=>r.branch),
    assigned:[[r.id,lampIds,r.quantities.reduce((sum,n)=>sum+n,0)]],
    litQuantity:r.lit.reduce((n,id)=>n+r.quantities[lampIds.indexOf(id)],0)}));
}

async function run(file,out) {
  const seeded=fixture(file);
  const expectedBytes=readFileSync(file),hash=createHash('sha256').update(expectedBytes).digest('hex');
  const shots=[],results=[],browser=await chromium.launch();
  if(out)mkdirSync(out,{recursive:true});
  try {
    for(const mobile of [true,false]) {
      const mode=mobile?'mobile':'desktop',ctx=await browser.newContext(contextOptions(mobile));
      const act=control=>mobile?control.tap():control.click(),plan=structuredClone(seeded.plan);
      try {
        await seedExisting(ctx,structuredClone(seeded.project));
        let page=await ctx.newPage();
        const errors=[];
        const bind=p=>{p.setDefaultTimeout(6000);p.on('pageerror',err=>errors.push(err.message));};
        bind(page);
        const url=pathToFileURL(resolve(file));url.searchParams.set('view','simulator');
        const open=p=>p.goto(url.href,{waitUntil:'domcontentloaded',timeout:35000});
        await open(page);
        let frame=await navigate(page,'simulator',act);
        async function show(room) {
          if(await page.evaluate(()=>LightingProjectHost.get().activeRoomId)!==room.id){
            const dialog=await manager(page,act);
            await selectRoom(dialog,room.id,act);
          }
          await frame.locator('[data-room-name]').filter({hasText:room.name}).first().waitFor();
          await frame.locator('#board [data-edit-lamp=g1]').first().waitFor();
        }
        async function verify(room,phase) {
          assert.deepEqual(await page.evaluate(readHouse),expectedHouse(plan),phase+' 全屋實際供電／分路／接線');
          assert.equal(await frame.locator('#stage-buttons [data-stage]').count(),room.stages);
          const marked=frame.locator('#stage-buttons [aria-pressed=true]');
          assert.equal(await marked.getAttribute('data-stage'),String(room.stage));
          const rocker=frame.locator('#power-toggle');
          const stateAttr=await rocker.getAttribute('role')==='switch'?'aria-checked':'aria-pressed';
          assert.equal(await rocker.getAttribute(stateAttr),String(room.wall));
          const bulbs=await frame.locator('#board [data-edit-lamp].lit').evaluateAll(ns=>[...new Set(ns.map(n=>n.dataset.editLamp))].sort());
          assert.deepEqual(bulbs,room.lit,phase+' 圖上實際亮的燈號');
          assert.match(await frame.locator('#lamp-count').innerText(),new RegExp(room.lit.length+'\\s*[/／]\\s*3\\s*組亮'));
          if(out) {
            const output=mode+'-D3-'+phase+'.png';
            await page.screenshot({path:join(out,output),animations:'disabled'});
            shots.push({output,mode,phase,current:room.id,rooms:await page.evaluate(readHouse)});
          }
        }
        for(const room of plan){await show(room);await verify(room,room.name+'-起始');}

        // Edit just the third room's first lamp. The other rooms use the same lamp IDs.
        const [living,bed,study]=plan;
        await act(frame.locator('#board [data-edit-lamp=g1]').first());
        const drawer=frame.locator('#lamp-inline-tools');
        await act(drawer.locator('#lamp-start-rewire'));
        await act(drawer.locator('[data-inline-output=white]'));
        await act(drawer.locator('#lamp-apply-rewire'));
        await act(drawer.locator('#lamp-inline-dismiss'));
        study.feeds[0]='white';study.lit=['g1','g3'];
        await verify(study,'書房-白輸出');
        await show(living);
        await act(frame.locator('#stage-buttons [data-stage="1"]'));
        living.stage=1;living.lit=['g2'];
        await verify(living,'客廳-第二段');
        await show(bed);await act(frame.locator('#power-toggle'));
        bed.wall=true;bed.lit=['g3'];
        await verify(bed,'臥室-開牆壁開關');
        await act(frame.locator('#stage-buttons [data-stage="3"]'));
        bed.stage=3;bed.lit=['g2','g3'];
        await verify(bed,'臥室-第四段');

        const panel=await navigate(page,'panel',act),list=await overview(page,act);
        const select=(mobile?'[data-mobile-device="':'[data-select-part="')+bed.branch+'"]';
        await act(list.locator(select).first());
        const toggle=panel.locator('#panel-inspector #panel-toggle-selected');
        assert.match(await toggle.innerText(),/OFF/);await act(toggle);
        bed.branchOn=false;bed.lit=[];
        frame=await navigate(page,'simulator',act);
        await show(bed);await verify(bed,'臥室-分路關閉');
        assert.match(await frame.locator('#lamp-count').innerText(),/分路已關閉/);

        // A separate tab reads the persisted archive. Record a distinct reload of every controller.
        await page.close();page=await ctx.newPage();bind(page);await open(page);
        frame=await navigate(page,'simulator',act);
        assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),bed.id);
        for(const room of [bed,study,living]){await show(room);await verify(room,room.name+'-重開');}
        assert.deepEqual(errors,[]);
        results.push(true);
        console.log('PASS 8.16d3',mode,'三房三分路、不同 IC 與開關、改接一燈與單路斷電、重開');
      } catch(e) {results.push(false);console.error('FAIL 8.16d3',mode,e.stack);}
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
  if(out) {
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),hash,'受測單檔中途改變');
    writeFileSync(join(out,'capture.json'),JSON.stringify({appSha256:hash,fixture:seeded.plan,shots},null,2));
  }
  return reportChecks(results);
}
if(require.main===module)run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;})
  .catch(e=>{console.error(e);process.exitCode=1;});
