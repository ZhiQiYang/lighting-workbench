const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {seedLegacyWorkbench}=require('./existing-workbench');
const {contextOptions}=require('./verify-header');
const {fixture}=require('./verify-construction');
const {reportChecks}=require('./suite-result');

async function run(file) {
  const browser=await chromium.launch(), checks=[];
  try {
    for(const mobile of [true,false]) {
      const name=mobile?'手機':'桌面', ctx=await browser.newContext(contextOptions(mobile));
      try {
        const page=await ctx.newPage(), act=node=>mobile?node.tap():node.click();
        page.setDefaultTimeout(5500);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
        const layout=page.frameLocator('#layout-frame');
        await layout.locator('#plan [data-item="lamp:g1"]').waitFor();
        const rooms=await fixture(page);
        const enter=layout.locator('[data-open-construction]');
        await act(enter);
        const view=page.locator('[data-construction-viewer]');
        await view.locator('[data-go-room]').first().waitFor();
        assert.equal(await view.locator('[data-go-room]').count(),2);
        await act(view.locator('[data-go-branch="d3"]'));
        const vp=view.locator('[data-vp][data-room-id="'+rooms.first+'"]');
        await vp.waitFor();
        assert.equal(await view.locator('[data-vp]').count(),2,'依房間分段');
        const viewport=()=>vp.evaluate(el=>({w:el.clientWidth,h:el.clientHeight,
          sw:el.scrollWidth,sh:el.scrollHeight,x:el.scrollLeft,y:el.scrollTop,scale:el.querySelector('svg').getScreenCTM().a}));
        const base=await viewport();
        if(mobile) {
          assert.equal(await view.evaluate(el=>el.scrollWidth),390);
          await act(view.locator('[data-z="1"]').first());
          await act(view.locator('[data-z="1"]').first());
          const z=await viewport();
          assert.ok(z.sw>z.w && z.sh>z.h && Math.abs(z.scale/base.scale-2)<.03,JSON.stringify(z));
          assert.ok(z.h>base.h+35 && z.x===0,'按放大保留左側起點並利用可用高度');
          const cdp=await ctx.newCDPSession(page);
          try {
            await vp.scrollIntoViewIfNeeded();
            let r=await vp.boundingBox(), x=Math.round(r.x+r.width/2),y=Math.round(Math.max(100,r.y+90));
            for(const [dx,dy] of [[1,0],[0,1]]) {
              await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+45,y:y+50,id:1}]});
              for(let d=10;d<=80;d+=10)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+45-d*dx,y:y+50-d*dy,id:1}]});
              await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
            }
            await page.waitForFunction(el=>el.scrollLeft>10 && el.scrollTop>0,await vp.elementHandle());
            await act(view.locator('[data-z="0"]').first());
            await vp.scrollIntoViewIfNeeded();
            r=await vp.boundingBox();x=Math.round(r.x+r.width/2);y=Math.round(Math.max(100,r.y+65));
            for(const [i,d] of [27,36,47,60].entries()) await cdp.send('Input.dispatchTouchEvent',{
              type:i?'touchMove':'touchStart',touchPoints:[{x:x-d,y,id:1},{x:x+d,y,id:2}]
            });
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          } finally {await cdp.detach();}
          assert.ok((await viewport()).scale>base.scale*1.3,'雙指只放大圖面');
          await act(view.locator('[data-z="0"]').first());
        } else {
          const side=await view.locator('.side-scroll').boundingBox(), left=await vp.boundingBox();
          assert.ok(Math.abs(side.width-440)<=1 && side.x>=left.x+left.width);
        }
        await act(vp.locator('[data-c-lamp="g2"]'));
        const card=view.locator('[data-lamp-card]');
        assert.match(await card.innerText(),/A 端/);
        assert.match(await card.innerText(),/B 端/);
        await act(card.locator('[data-only]'));
        const wires=view.locator('[data-wire-row]:visible');
        await wires.first().waitFor();
        assert.equal(await wires.count(),1,'只能列出東側房此燈的直接接線');
        assert.equal(await wires.first().getAttribute('data-room-id'),rooms.first);
        const wire=await wires.first().getAttribute('data-wire-row');
        await act(wires.first());
        assert.ok(await view.locator('[data-clear-hl]').isVisible());
        assert.equal(await vp.locator('[data-c-wire="'+wire+'"]').count()>0,true);
        await page.goBack();
        await view.locator('[data-go-room]').first().waitFor();
        await act(view.locator('[data-go-room="'+rooms.first+'"]'));
        const physical=view.locator('[data-vp] [data-c-lamp="g1"]').first();
        if(mobile)await act(physical);else{await physical.focus();await page.keyboard.press('Enter');}
        await card.waitFor();
        await page.keyboard.press('Escape'); await card.waitFor({state:'detached'});
        await page.goBack(); await view.locator('[data-go-room]').first().waitFor();
        await page.goBack(); await view.waitFor({state:'hidden'}); await enter.waitFor();
        checks.push(true);console.log('PASS 8.15v',name,'分路跨房、縮放、燈線互選與真實返回');
      } catch(err){checks.push(false);console.error('FAIL 8.15v',name,err.message);}
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
  return reportChecks(checks);
}
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;})
  .catch(err=>{console.error(err);process.exitCode=1;});
