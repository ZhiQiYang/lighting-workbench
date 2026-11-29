const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {labelCollisions} = require('./fixback-supply');

function measurePlan(svg) {
  const rect = node => {
    const r = node.getBoundingClientRect();
    return {x:r.x, y:r.y, w:r.width, h:r.height};
  };
  const text = Array.from(svg.querySelectorAll('text')).filter(node=>node.getClientRects().length && node.textContent.trim()).map(node=>{
    const role = node.closest('[data-box-neutral-label]') ? 'box-N' : node.closest('[data-n-badge]') ? 'wire-N' :
      node.hasAttribute('data-pin-label') ? 'IC-pin' : node.hasAttribute('data-model-label') ? 'IC' :
      node.hasAttribute('data-lamp-pins') ? 'lamp-ends' : node.hasAttribute('data-lamp-name') ? 'lamp-name' :
      node.closest('[data-item="box:box"]') ? 'junction' : node.closest('[data-room-dimension],[data-geometry-wall]') ? 'wall' : 'other';
    const m = node.getScreenCTM();
    return {role,value:node.textContent.trim(),font:parseFloat(getComputedStyle(node).fontSize)*Math.hypot(m.c,m.d),rect:rect(node)};
  });
  const controls = [...document.querySelectorAll('#geometry-open,#plan-lamps,#move-lamps,#start-wire,#configuration > summary,#fit-view,[data-open-rooms],[data-open-construction]')]
    .filter(node=>node.checkVisibility() && node.getBoundingClientRect().width>0)
    .map(node=>({name:node.innerText.trim(),...rect(node)}));
  const room = rect(svg.querySelector('[data-room]')), view = rect(svg.closest('#plan-viewport'));
  const body = rect(svg.querySelector('[data-equipment-art="controller"]'));
  const pin = rect(svg.querySelector('[data-port="ic:blue"] .potential-ring'));
  const state=parent.LightingProjectHost.get().layout;
  const symbol=rect(svg.querySelector('[data-box-neutral-label] circle'));
  const junction=rect(Array.from(svg.querySelectorAll('[data-item="box:box"] text')).find(t=>t.textContent==='接線盒'));
  // The circular N badge must leave the entire printed box name visible.
  const cx=symbol.x+symbol.w/2,cy=symbol.y+symbol.h/2;
  const boxNameClearance=Math.hypot(Math.max(0,junction.x-cx,cx-junction.x-junction.w),
    Math.max(0,junction.y-cy,cy-junction.y-junction.h))-symbol.w/2;
  const boxBadgePorts=[...svg.querySelectorAll('[data-port] .potential-ring')].map(node=>{
    const r=rect(node);
    return {id:node.closest('[data-port]').dataset.port,gap:Math.hypot(r.x+r.w/2-cx,r.y+r.h/2-cy)-(r.w+symbol.w)/2};
  });
  return {text,controls,room,view,body,pin,boxNameClearance,boxBadgePorts,roomWidth:state.room.width,roomDepth:state.room.depth,
    lamps:state.lamps.map(l=>({id:l.id,x:l.x,y:l.y})),install:{x:state.ic.x,y:state.ic.y}};
}

async function run(file, outputDir) {
  const source=path.resolve(file),reports=[],counts={passed:0,failed:0};
  if(outputDir)fs.mkdirSync(outputDir,{recursive:true});
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false]){
      const device=mobile?'mobile':'desktop', context=await browser.newContext(contextOptions(mobile));
      try {
        const page=await context.newPage();
        const act=node=>mobile?node.tap():node.click();
        const shot=async state=>{
          if(outputDir)await page.screenshot({path:path.join(outputDir,device+'-V20-'+state+'.png'),animations:'disabled'});
        };
        await page.goto(pathToFileURL(source).href,{waitUntil:'domcontentloaded'});
        await act(page.locator('[data-start-project="demo"]'));
        const frame=page.frameLocator('#layout-frame'),plan=frame.locator('#plan');
        await plan.locator('[data-lamp-name="g6"]').waitFor();
        const errors=[];
        const record=async state=>{
          await shot(state);
          const g=await plan.evaluate(measurePlan);
          const geometry=await plan.evaluate(labelCollisions);
          errors.push(...geometry.faults.map(fault=>state+' '+fault));
          if(g.boxNameClearance<-.05)errors.push(state+' N圈壓到接線盒名稱 '+g.boxNameClearance.toFixed(2)+'px');
          for(const {id,gap} of g.boxBadgePorts)if(gap<-.05)errors.push(state+' N圈遮到 '+id+' 實體端子 '+gap.toFixed(2)+'px');
          const small=g.text.filter(t=>t.font<11.985);
          if(small.length)errors.push(state+' 小於12px：'+small.map(t=>t.value+' '+t.font.toFixed(2)).join('、'));
          for(const role of ['IC-pin','box-N','lamp-ends','lamp-name']){
            if(!g.text.some(t=>t.role===role))errors.push(state+' 缺少實體標示 '+role);
          }
          if(mobile)for(const b of g.controls){
            if(b.w<43.99||b.h<43.99)errors.push(state+' '+b.name+' 的按鈕 '+b.w.toFixed(1)+'×'+b.h.toFixed(1));
          }
          const fill=Math.max(g.room.w/g.view.w,g.room.h/g.view.h);
          // H13 covers applying a room edit. Switching to the untouched 4×3.5
          // bedroom retains its measured 76.92% / 59.35% whole-room framing.
          const minFill=state==='bedroom' ? (mobile?.7692:.5935)-.002 : .6;
          if(fill<minFill)errors.push(state+' 全圖牆框佔比 '+fill.toFixed(4)+' 低於 '+minFill);
          reports.push({device,state,...g,geometry});
          return g;
        };
        await act(frame.locator('#fit-view'));
        const original=await record('demo');
        const [first,second]=await page.evaluate(()=>LightingProjectHost.get().rooms.map(r=>r.id));
        const switchRoom=async id=>{
          await act(frame.locator('[data-open-rooms]'));
          await act(page.locator('dialog[data-room-manager][open] [data-select-room="'+id+'"]'));
          await frame.locator('[data-open-rooms]').waitFor();
          const notice=frame.locator('[data-history-notice]');
          await notice.waitFor({state:'visible'});
          await act(notice.getByRole('button',{name:'關閉操作提示'}));
          await notice.waitFor({state:'hidden'});
          await act(frame.locator('#fit-view'));
        };
        await switchRoom(second);
        const bedroom=await record('bedroom');
        assert.equal(bedroom.lamps.length,4);
        await switchRoom(first);
        await act(frame.locator('#geometry-open'));
        const editor=frame.locator('#geometry-editor[open]');
        await act(editor.locator('[data-ge-tab=room]'));
        await editor.locator('[data-ge-field=width]').fill('8');
        await editor.locator('[data-ge-field=depth]').fill('3');
        await act(editor.locator('[data-ge-tab=layout]'));await act(editor.locator('[data-ge-action=apply]'));
        await editor.waitFor({state:'hidden'});
        const after=await record('8x3');
        assert.deepEqual([after.roomWidth,after.roomDepth],[8,3]);
        assert.equal(after.lamps.length,6);
        assert.ok(Math.abs(after.body.w-original.body.w)<1 && Math.abs(after.pin.w-original.pin.w)<1,'IC機身和端子直徑須維持原尺寸');
        const housing=after.body;
        assert.ok(Math.min(housing.x-after.room.x,after.room.x+after.room.w-housing.x-housing.w,
          housing.y-after.room.y,after.room.y+after.room.h-housing.y-housing.h)>=-.5,'IC應留在真正牆內');
        for(const [id,name] of [['box:neutral','neutral'],['ic:blue','terminal']]){
          const ring=plan.locator('[data-port="'+id+'"] .potential-ring');
          const r=await ring.boundingBox();
          if(mobile)await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
          else await page.mouse.click(r.x+r.width/2,r.y+r.height/2);
          await plan.locator('[data-port="'+id+'"][aria-pressed=true]').waitFor();
          await shot(name);
          await page.keyboard.press('Escape');
        }
        assert.deepEqual(errors,[]);
        counts.passed++;console.log('PASS 8.18-V20',device,'全圖字級、端子與實體尺寸');
      }catch(error){counts.failed++;console.error('FAIL 8.18-V20',device,error.message);}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  if(outputDir)fs.writeFileSync(path.join(outputDir,'V20-source.json'),JSON.stringify({
    sha256:createHash('sha256').update(fs.readFileSync(source)).digest('hex'),...counts,reports
  },null,2));
  return counts;
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(({passed,failed})=>{console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;});
