// Stage 8.18 V3. Use the real demo, then import two variations of the same room.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');

function example(file, kind) {
  const {LightingProject:P,LayoutModel:L} = loadProjectModels(file);
  const project = P.createDemoProject();
  let state = project.layout;
  if (kind==='missing') {
    const wire=state.wires.find(w=>[w.from,w.to].includes('lamp:g1:b'));
    assert.ok(wire); state=L.disconnect(state,wire.id);
  } else if (kind==='dense') {
    state=L.sanitize({...state,lamps:state.lamps.map((lamp,i)=>({...lamp,x:2.4+(i%3)*.55,y:1.7+Math.floor(i/3)*.6}))});
  }
  return P.toStoredProject(P.replaceLayout(project,state));
}

// Measure the rendered SVG path, including bridges, in screen pixels. A pill
// is a rounded rectangle. Treating its empty corners as solid miscounts an
// ordinary vertical approach to the terminal at the extreme left or right.
function inspect(svg, room) {
  const matrix=svg.getScreenCTM(), ratio=matrix.a, problems=[];
  const q=s=>[...svg.querySelectorAll(s)], rect=e=>e.getBoundingClientRect();
  const center=e=>{const b=rect(e);return {x:b.x+b.width/2,y:b.y+b.height/2};};
  const base=rect(svg), lamps=q('[data-c-lamp]'), bodies=lamps.map(g=>({id:g.dataset.cLamp,r:rect(g.querySelector('[data-plan-pill]')),hit:rect(g.querySelector('[data-plan-lamp-hit]'))}));
  const ports=new Map(q('[data-sheet-equipment-pin]').map(e=>[e.dataset.sheetEquipmentPin,center(e)]));
  const checked=[];
  for (const lamp of lamps) {
    const id=lamp.dataset.cLamp, hit=rect(lamp.querySelector('[data-plan-lamp-hit]'));
    if(hit.width<99.9*ratio||hit.height<43.9*ratio)problems.push(id+' hit '+hit.width+'×'+hit.height);
    for(const text of lamp.querySelectorAll('[data-port-label]')) {
      const side=text.dataset.portLabel, pin=lamp.querySelector('[data-sheet-pin="'+side+'"]');
      ports.set('lamp:'+id+':'+side,center(pin));
      const r=rect(text), body=bodies.find(item=>item.id===id).r;
      if(r.left<body.left-.1||r.right>body.right+.1||r.left<base.left-.1||r.right>base.right+.1)problems.push(id+' clipped '+text.textContent);
      checked.push([id,side,text.textContent]);
    }
  }
  const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>.1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>.1;
  const outline=svg.querySelector('[data-plan-outline]').points;
  const o=outline.getItem(0),right=outline.getItem(1),scale=(right.x-o.x)/room.width;
  for(const [i,a] of bodies.entries()){
    for(const b of bodies.slice(i+1)){
      if(overlap(a.r,b.r)||overlap(a.hit,b.hit))problems.push(a.id+' overlaps '+b.id);
    }
    const saved=room.lamps.find(l=>l.id===a.id);
    const expected=new DOMPoint(o.x+saved.x*scale,o.y+saved.y*scale).matrixTransform(matrix);
    const leader=svg.querySelector('[data-installation-point="'+a.id+'"] path');
    if(leader) {
      const start=leader.getPointAtLength(0).matrixTransform(leader.getScreenCTM());
      if(Math.hypot(start.x-expected.x,start.y-expected.y)>1)problems.push(a.id+' 未指回實際安裝點');
    }else if(expected.x<a.r.left-.1||expected.x>a.r.right+.1||expected.y<a.r.top-.1||expected.y>a.r.bottom+.1){
      problems.push(a.id+' 無法找回實際安裝點');
    }
    for(const equip of q('[data-plan-equipment]'))if(overlap(a.r,rect(equip)))problems.push(a.id+' overlaps '+equip.dataset.planEquipment);
  }
  for (const b of q('[data-n-badge],[data-plan-wire-label]')){
    const r=rect(b);
    for(const a of bodies)if(overlap(r,a.r))problems.push('wire label covers '+a.id);
    for(const e of q('[data-plan-equipment]'))if(overlap(r,rect(e)))problems.push('wire label covers '+e.dataset.planEquipment);
  }
  if(!q('[data-sheet-marker-for]').length)problems.push('沒有在實際導線標上 N');
  const minText=Math.min(...q('text').map(e=>parseFloat(getComputedStyle(e).fontSize)*e.getScreenCTM().a));
  const lengthErrors=[], wrongEnds=[];
  function inPill(p,r) {
    const radius=Math.min(r.height/2,12*ratio),cx=Math.max(r.left+radius,Math.min(r.right-radius,p.x)),cy=(r.top+r.bottom)/2;
    return Math.hypot(p.x-cx,p.y-cy)<=radius+.002;
  }
  let longest=0, maxEndpointError=0;
  for(const e of q('path[data-plan-wire]')) {
    const id=e.dataset.planWire,w=room.wires.find(w=>w.id===id),L=e.getTotalLength(),c=e.getScreenCTM();
    const at=d=>e.getPointAtLength(d).matrixTransform(c),start=at(0),end=at(L);
    if(!w){problems.push('unknown wire '+id);continue;}
    for(const [key,p] of [[w.from,start],[w.to,end]]){
      const pin=ports.get(key);
      if(!pin){wrongEnds.push(key+' missing');continue;}
      const off=Math.hypot(pin.x-p.x,pin.y-p.y);
      maxEndpointError=Math.max(maxEndpointError,off);
      if(off>1)wrongEnds.push(id+'→'+key+' '+off.toFixed(2)+'px');
    }
    if(L*ratio<.9*Math.hypot(end.x-start.x,end.y-start.y))lengthErrors.push(id+' short');
    const steps=Math.ceil(L*ratio), run=new Array(bodies.length).fill(0), peak=new Array(bodies.length).fill(0);
    for(let n=0;n<=steps;n++) {
      const p=at(L*n/Math.max(1,steps));
      bodies.forEach((b,i)=>{run[i]=inPill(p,b.r)?run[i]+L*ratio/Math.max(1,steps):0;peak[i]=Math.max(peak[i],run[i]);});
    }
    peak.forEach((length,i)=>{longest=Math.max(longest,length);if(length>8.01)lengthErrors.push(id+'/'+bodies[i].id+' '+length.toFixed(1)+'px');});
  }
  return {viewBox:svg.viewBox.baseVal.width,ratio,minText,maxEndpointError,longest,checked,problems,wrongEnds,lengthErrors,
    pillWidth:bodies[0].r.width,rendered:q('path[data-plan-wire]').length};
}

async function run(input, outputDir) {
  const file=path.resolve(input), dir=outputDir&&path.resolve(outputDir), results=[];
  if(dir)fs.mkdirSync(dir,{recursive:true});
  const browser=await chromium.launch();
  try{
    for(const mobile of [true,false]) for(const kind of ['demo','missing','dense']) {
      const device=mobile?'mobile':'desktop',ctx=await browser.newContext(contextOptions(mobile));
      const label=device+' '+kind, record={device,kind,zoom:{},clicks:[],errors:[]};
      try{
        const page=await ctx.newPage(),act=b=>mobile?b.tap():b.click();
        await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded',timeout:45000});
        const welcome=page.locator('[data-workbench-welcome-dialog][open]');
        if(kind==='demo')await act(welcome.locator('[data-start-project="demo"]'));
        else {
          const [picker]=await Promise.all([page.waitForEvent('filechooser'),act(welcome.locator('[data-welcome-import]'))]);
          await picker.setFiles({name:kind+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(example(file,kind)))});
          await act(page.locator('dialog.project-import-dialog[open] [data-import-action=confirm]'));
        }
        await welcome.waitFor({state:'hidden'});
        const room=await page.evaluate(()=>{const p=LightingProjectHost.get();return {id:p.activeRoomId,width:p.layout.room.width,lamps:p.layout.lamps.map(l=>({id:l.id,number:l.number,x:l.x,y:l.y})),wires:p.layout.wires.map(w=>({id:w.id,from:w.from,to:w.to}))};});
        assert.equal(room.lamps.length,6);
        const gap=Math.abs(room.lamps[0].x-room.lamps[1].x);
        assert.ok(Math.abs(gap-(kind==='dense'?.55:1.5))<.001,'測資燈距 '+gap);
        record.spacing=gap;
        await act(page.frameLocator('#layout-frame').locator('[data-open-construction]'));
        const view=page.locator('[data-construction-viewer]:visible');
        await act(view.locator('[data-go-room="'+room.id+'"]'));
        const svg=view.locator('[data-vp] svg').first(),card=view.locator('[data-lamp-card]');
        const snap=async name=>{if(dir)await page.screenshot({path:path.join(dir,device+'-V3-'+kind+'-'+name+'.png'),scale:'css',animations:'disabled'});};
        for(const zoom of [100,200]) {
          if(zoom===200){const plus=view.locator('[data-c-zoom="in"]').first();await act(plus);await act(plus);}
          await snap(zoom);
          const geometry=await svg.evaluate(inspect,room);
          record.zoom[zoom]=geometry;
          if(geometry.viewBox!==358||mobile&&Math.abs(geometry.ratio-zoom/100)>.012)record.errors.push(zoom+'% viewBox='+geometry.viewBox+' CTM='+geometry.ratio);
          if(geometry.minText<12*zoom/100-.1)record.errors.push('最小字 '+geometry.minText);
          if(geometry.rendered!==room.wires.length||geometry.checked.length!==12)record.errors.push('導線或兩端標籤不足');
          record.errors.push(...geometry.problems,...geometry.wrongEnds,...geometry.lengthErrors);
          for(const [i,lamp] of room.lamps.entries()) {
            const labels=geometry.checked.filter(([id])=>id===lamp.id).map(x=>x[2]);
            for(const expected of ['A'+['藍','黃','白'][i%3],kind==='missing'&&lamp.id==='g1'?'B未接':'B N'])
              if(!labels.includes(expected))record.errors.push(lamp.id+' 缺 '+expected);
          }
          for(const lamp of room.lamps) {
            const target=svg.locator('[data-c-lamp="'+lamp.id+'"] [data-sheet-pin="b"]').first();
            await target.scrollIntoViewIfNeeded();const b=await target.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
            if(mobile)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
            const shown=await card.isVisible()?await card.getAttribute('data-lamp-number'):null;
            record.clicks.push({zoom,id:lamp.id,actual:shown});
            if(Number(shown)!==lamp.number)record.errors.push(zoom+'% '+lamp.id+' B 實際打開 '+shown);
            if(shown){if(lamp.id==='g1'&&zoom===100)await snap('g1-card');await act(card.locator('.close'));await card.waitFor({state:'hidden'});}
          }
        }
      }catch(e){record.errors.push(e.stack||e.message);}finally{await ctx.close();}
      results.push(record);console.log((record.errors.length?'FAIL':'PASS')+' 8.18-V3 '+label+(record.errors.length?' '+record.errors.slice(0,8).join('；'):' 端點、線路與燈卡'));
    }
  }finally{await browser.close();}
  if(dir)fs.writeFileSync(path.join(dir,'V3.json'),JSON.stringify({sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),results},null,2));
  const failed=results.filter(r=>r.errors.length).length;return {passed:results.length-failed,failed};
}
module.exports={run};
if(require.main===module)run(process.argv[2],process.argv[3]).then(({failed})=>{process.exitCode=failed?1:0;}).catch(e=>{console.error(e);process.exitCode=1;});
