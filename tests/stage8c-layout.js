const assert=require('node:assert/strict');
const {mkdir,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {contextOptions}=require('./verify-header');
const {measureCards,auditCards}=require('./stage8c-layout-geometry');
const {nameStrokes}=require('./stage8c-layout-strokes');
const {touchSelection}=require('./stage8c-layout-tap');

async function dragWall(f,editor,index,target) {
  const vertex=i=>editor.locator('[data-ge-vertex="'+i+'"]');
  await vertex(index).scrollIntoViewIfNeeded();
  const corners=await Promise.all([0,1,2,3].map(i=>vertex(i).boundingBox()));
  const at=r=>({x:r.x+r.width/2,y:r.y+r.height/2});
  const points=corners.map(at),start=points[index];
  const end={x:points[0].x+(points[1].x-points[0].x)*target.x/6,
    y:points[0].y+(points[3].y-points[0].y)*target.y/4};
  if(f.mobile){
    const client=await f.page.context().newCDPSession(f.page);
    const touch=(type,point)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:point?[{...point,id:1,radiusX:2,radiusY:2}]:[]});
    try{
      await touch('touchStart',start);
      for(let i=1;i<=8;i++)await touch('touchMove',{x:start.x+(end.x-start.x)*i/8,y:start.y+(end.y-start.y)*i/8});
      await touch('touchEnd');
    }finally{await client.detach();}
  }else{
    await f.page.mouse.move(start.x,start.y);await f.page.mouse.down();
    await f.page.mouse.move(end.x,end.y,{steps:8});await f.page.mouse.up();
  }
}
const walls={
  'lower-right':{vertex:2,target:{x:6,y:2.2}},
  'upper-right':{vertex:1,target:{x:4.3,y:0}},
  'lower-left':{vertex:3,target:{x:1.1,y:3.6}}
};
async function arrange(f,scenario) {
  await f.act(f.layout.locator('#geometry-open'));
  const editor=f.layout.locator('#geometry-editor[open]');
  await f.act(editor.locator('[data-ge-tab=room]'));
  if(scenario==='8x3'){
    await editor.locator('[data-ge-field=width]').fill('8');
    await editor.locator('[data-ge-field=depth]').fill('3');
  }else if(walls[scenario]){
    await f.act(editor.locator('[data-ge-action=shape-custom]'));
    await dragWall(f,editor,walls[scenario].vertex,walls[scenario].target);
  }
  await f.act(editor.locator('[data-ge-tab=layout]'));
  if(scenario==='24'){
    await editor.locator('[data-ge-field="x.count"]').fill('6');
    await editor.locator('[data-ge-field="y.count"]').fill('4');
    await editor.locator('[data-ge-field="y.count"]').press('Tab');
  }
  const review=editor.locator('[data-ge-action=review-removal]');
  if(await review.isVisible())await f.act(review);
  await f.act(editor.locator('[data-ge-action=apply]'));
  await editor.waitFor({state:'hidden'});
  const state=await f.page.evaluate(()=>LightingProjectHost.get().layout);
  if(scenario==='8x3')assert.deepEqual([state.room.width,state.room.depth],[8,3]);
  if(scenario==='24')assert.equal(state.lamps.length,24);
  if(walls[scenario]){
    const spec=walls[scenario],point=state.room.outline[spec.vertex];
    assert.ok(Math.abs(point.x-spec.target.x)<.16 && Math.abs(point.y-spec.target.y)<.16,
      '拖曳後的角點應為 '+JSON.stringify(spec.target)+'，實際 '+JSON.stringify(point));
    assert.ok(state.lamps.length>=3,'保留足以比較歸屬的燈具');
  }
  return state;
}

async function capture(f,state,options) {
  const svg=f.plan;
  await svg.evaluate(async node=>{
    await node.ownerDocument.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const drawing=await svg.evaluate(measureCards);
  const result=auditCards(drawing,{...options,mobile:f.mobile});
  const full={...drawing,...result};
  if(options.strokes){
    full.strokePixels=await nameStrokes(f.page,drawing);
    for(const g of full.strokePixels){
      // Require every visible character to retain its substantial coloured
      // pixels; up to two pixels allow a change in antialiasing on an edge.
      if(!g.painted || g.available-g.painted>Math.max(2,g.available*.025))result.faults.push(
        g.id+'「'+g.ch+'」可見 '+g.painted+'/'+g.available+' 個筆畫像素');
    }
  }
  if(f.out){
    full.view=await svg.evaluate(s=>({camera:s.querySelector('#plan-scene')?.getAttribute('transform'),
      box:s.getAttribute('viewBox'),bounds:s.getBoundingClientRect().toJSON(),layout:parent.LightingProjectHost.get().layout}));
    await writeFile(join(f.out,f.prefix+'-'+state+'.json'),JSON.stringify(full));
    await f.page.screenshot({path:join(f.out,f.prefix+'-'+state+'.png'),scale:'css',animations:'disabled'});
  }
  return result.faults.map(fault=>state+' '+fault);
}

async function exercise(f,id,scenario) {
  await f.page.goto(f.url,{waitUntil:'domcontentloaded'});
  await f.act(f.page.locator('[data-start-project=demo]')); await f.plan.locator('[data-lamp-name=g6]').waitFor();
  if(scenario==='slow-tap')return touchSelection(f);
  let faults=[];
  if(id==='X6'){
    await f.act(f.plan.locator('[data-item="lamp:g2"] [data-fixture=lens]'));
    const drawer=f.layout.locator('#direct-context:visible');
    assert.equal((await drawer.locator('.context-heading > strong').innerText()).trim(),'燈具 2');
    faults.push(...await capture(f,'selected',{selected:'g2'}));
    await f.act(drawer.getByRole('button',{name:'改接線',exact:true}));
    const blue=drawer.locator('[data-direct-lamp=g2][data-direct-source=blue]');
    await f.act(blue);
    assert.equal(await blue.getAttribute('aria-pressed'),'true');
    faults.push(...await capture(f,'draft',{draft:true,selected:'g2'}));
  }else{
    await arrange(f,scenario);
    faults=await capture(f,scenario,{dense:id==='X12',strokes:id==='X11',wide:id==='X11'});
    if(id==='X12' && f.mobile){
      // A 24-light mobile overview may use an installation number. Its own
      // unwired state must be available on the first tap from that overview.
      for(const n of [11,16,17,23]){
        await f.act(f.plan.locator('[data-item="lamp:g'+n+'"] [data-fixture=lens]'));
        const drawer=f.layout.locator('#layout-drawer[data-lamp-context]');
        const title=drawer.locator('.context-heading > strong:visible');
        assert.equal((await title.innerText()).trim(),'燈具 '+n);
        const text=await drawer.locator('.context-heading').innerText();
        assert.match(text,/未接|未連|A：.*(?:空|無)/);
        await f.act(drawer.locator('#layout-drawer-close'));
        await drawer.waitFor({state:'hidden'});
      }
    }
  }
  assert.ok(!faults.length,faults.slice(0,10).join('、')+(faults.length>10?'；共 '+faults.length+' 處':''));
}
const scenarios={X6:['g2','slow-tap'],X7:Object.keys(walls),X11:['8x3'],X12:['24']};
async function run(file,out,only,onlyScenario){
  if(out)await mkdir(out,{recursive:true});
  const browser=await chromium.launch(),url=pathToFileURL(resolve(file)).href;
  let passed=0,failed=0;
  try{
    for(const [id,items] of Object.entries(scenarios)){
      if(only && only!==id)continue;
      for(const mobile of [true,false])for(const scenario of items){
        if((onlyScenario && scenario!==onlyScenario) || (scenario==='slow-tap' && !mobile))continue;
        const prefix=(mobile?'mobile':'desktop')+'-'+id+'-'+scenario;
        const context=await browser.newContext(contextOptions(mobile));
        try{
          const page=await context.newPage(),layout=page.frameLocator('#layout-frame'),plan=layout.locator('#plan');
          await exercise({page,url,layout,plan,mobile,prefix,out,act:n=>mobile?n.tap():n.click()},id,scenario);
          console.log('PASS 8.20-'+id,prefix);passed++;
        }catch(err){console.error('FAIL 8.20-'+id,prefix,err.message);failed++;}
        finally{await context.close();}
      }
    }
  }finally{await browser.close();}
  return {passed,failed};
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;
}).catch(err=>{console.error(err);process.exitCode=1;});
