const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const vm = require('node:vm');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function fixture(L){
  let layout=L.demoState();
  const pin=(a,b)=>layout.wires.find(w=>[w.from,w.to].includes(a)&&[w.from,w.to].includes(b));
  layout=L.disconnect(layout,pin('box:neutral','lamp:g2:b').id);
  layout=L.connect(layout,'lamp:g1:b','lamp:g2:b');
  pin('ic:yellow','lamp:g2:a').color='black';
  return {layout,ids:{
    neutral:pin('box:neutral','lamp:g1:b').id,jumper:pin('lamp:g1:b','lamp:g2:b').id,
    com:pin('ic:neutral','box:neutral').id,white:pin('ic:white','lamp:g3:a').id,
    custom:pin('ic:yellow','lamp:g2:a').id
  }};
}

function modelCheck(file){
  const c=loadProjectModels(file);
  const html=readFileSync(file,'utf8');
  const dict=JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  vm.runInContext(dict['layout/planning.js'],c);
  const {layout,ids}=fixture(c.LayoutModel), Planning=c.LayoutPlanning;
  for(const nColor of ['white','black']){
    const colors=Planning.wireColors(layout,nColor);
    for(const id of [ids.neutral,ids.jumper]){
      assert.equal(colors[id].kind,'neutral','N 的身份取決於導線實際接法');
      assert.equal(colors[id].color,nColor);
    }
    assert.equal(colors[ids.com].kind,'com'); assert.equal(colors[ids.com].color,'black');
    assert.equal(colors[ids.white].kind,'white-output');assert.equal(colors[ids.white].color,'white');
    assert.notEqual(colors[ids.custom].kind,'neutral');assert.equal(colors[ids.custom].color,'black');
    const report=Planning.materials(layout,{},nColor);
    assert.equal(report.wires.find(w=>w.id===ids.jumper).color,nColor);
    assert.equal(report.wires.find(w=>w.id===ids.com).color,'black');
  }
}

async function viewCheck({page,file,mobile,nColor,save=async()=>{}}){
  const activate=button=>mobile?button.tap():button.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href);
  const frame=page.frameLocator('#layout-frame');
  await frame.locator('#plan').waitFor();
  const c=loadProjectModels(file),{layout,ids}=fixture(c.LayoutModel);
  let p=c.LightingProject.fromLayout(layout);
  p=c.LightingProject.assignRoomBranch(p,p.activeRoomId,'d2');
  p.nColor=nColor;
  await page.evaluate(p=>LightingProjectHost.replace(p),structuredClone(p));
  const plan=frame.locator('#plan');
  const wire=id=>plan.locator('[data-wire-group="'+id+'"]');
  const style=nColor==='black'?['#A8B5C4','#05080D']:['#F8FAFC','#07111E'];
  for(const id of [ids.neutral,ids.jumper]){
    const group=wire(id).locator('[data-neutral-wire="'+nColor+'"]').first();
    await group.waitFor({state:'attached'});
    const paths=await group.locator('path').evaluateAll(paths=>paths.map(p=>p.getAttribute('stroke')?.toUpperCase()));
    assert.ok(style.every(s=>paths.includes(s)),paths.join(','));
    assert.equal(await group.locator('path[stroke-dasharray]').count(),0);
    assert.equal(await group.locator('[data-neutral-outline]').getAttribute('stroke-width'),'6');
    assert.equal(await group.locator('[data-neutral-core]').getAttribute('stroke-width'),'1.6');
  }
  assert.ok(await plan.locator('.wire-labels [data-neutral-label-for][data-n-badge]').count()>0);
  assert.equal(await plan.locator('[data-box-neutral-label][data-n-badge] text').textContent(),'N');
  assert.equal(await plan.locator('.wire-bridges ~ .wire-labels').count(),1);
  for(const [kind,id] of [['com',ids.com],['white-output',ids.white]]) {
    assert.equal(await wire(id).getAttribute('data-wire-kind'),kind);
    assert.equal(await wire(id).locator('[data-neutral-wire]').count(),0);
  }
  assert.equal(await wire(ids.custom).locator('[data-neutral-wire]').count(),0);
  assert.match(await plan.locator('[data-lamp-pins="g1"]').textContent(),/A藍 · B N/);
  assert.match(await plan.locator('[data-lamp-pins="g2"]').textContent(),/A黃 · B N/);
  const draft=await plan.evaluate((_,{state,nColor})=>{
    // The downloadable preview renders with LayoutView alone, outside the editor.
    const layout=LayoutView.measure(600,state), result=LayoutModel.evaluate(state);
    const body=LayoutView.render({state,layout,result,nColor,selectedPort:'box:neutral',pendingPoints:[{x:1,y:1}]});
    const doc=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg">'+body+'</svg>','image/svg+xml');
    const trace=doc.querySelector('.pending-wire path');
    return {color:trace.getAttribute('stroke'),dash:trace.getAttribute('stroke-dasharray'),
      pins:doc.querySelector('[data-lamp-pins="g2"]').textContent};
  },{state:structuredClone(layout),nColor});
  assert.equal(draft.color.toUpperCase(),style[0]);
  assert.ok(draft.dash);
  assert.match(draft.pins,/A黃 · B N/);
  await save(page,'layout');
  const legend=frame.locator('[data-plan-neutral-legend]');
  if(!await legend.isVisible()){
    const toggle=frame.locator('.canvas-legend [data-legend-toggle]');
    await activate(toggle);
  }
  assert.ok(await legend.isVisible());
  assert.ok((await legend.innerText()).includes(nColor==='black'?'N 線（黑）':'N 線（白）'));
  assert.equal(await legend.locator('[data-n-badge]').count(),1);
  await save(page,'layout-legend');
  const space=await navigate(page,'space',activate);
  const legendContainer=space.locator(mobile?'#space-display-panel':'.space-legend-menu');
  const spaceLegend=legendContainer.locator('[data-space-neutral-legend]');
  assert.ok(!await spaceLegend.isVisible(),'建模圖例預設收起');
  await activate(mobile?space.locator('#space-display-toggle'):legendContainer.locator('[data-legend-toggle]'));
  assert.ok(await spaceLegend.isVisible());
  assert.match(await spaceLegend.innerText(),nColor==='black'?/N 線（黑）/:/N 線（白）/);
  assert.equal(await spaceLegend.locator('[data-neutral-wire="'+nColor+'"] [data-n-badge]').count(),1);
  assert.equal(await space.locator('#space-scene [data-neutral-wire]').count(),0);
  await save(page,'space-legend');
}

async function run(file){
  const results=[];
  try{modelCheck(file);results.push(true);console.log('PASS 8.8l 物理線網與備料');}
  catch(error){results.push(false);console.error('FAIL 8.8l 物理線網與備料',error.message);}
  if(process.argv[3]==='--model') return reportChecks(results);
  const browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        for(const nColor of ['white','black']){
          const page=await ctx.newPage();page.setDefaultTimeout(4500);
          try{await viewCheck({page,file,mobile,nColor});results.push(true);console.log('PASS 8.8l',mobile?'手機':'桌面',nColor);}
          catch(error){results.push(false);console.error('FAIL 8.8l',mobile?'手機':'桌面',nColor,error.message);}
          finally{await page.close();}
        }
      }finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={fixture,viewCheck};
if(require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
