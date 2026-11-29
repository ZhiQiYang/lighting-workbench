const assert = require('node:assert/strict');
const {mkdirSync, readFileSync} = require('node:fs');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const file = resolve(process.argv[2]);
const output = process.argv[3];
const {LightingProject, PanelModel} = loadProjectModels(file);
const raw = structuredClone(LightingProject.toStoredProject(LightingProject.createDemoProject()));
const results = [];
const requested = new Set((process.env.Q8_CASES || '').split(',').filter(Boolean));

function contrast(a,b) {
  const luminance=rgb=>{
    const channels=rgb.match(/\d+/g).slice(0,3).map(value=>Number(value)/255);
    const linear=channels.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
  };
  const sorted=[luminance(a),luminance(b)].sort((a,b)=>b-a);
  return (sorted[0]+.05)/(sorted[1]+.05);
}

async function addRcd(page,powered) {
  return page.evaluate(powered=>{
    const host=LightingProjectHost, p=host.get(), M=PanelModel;
    let panel=M.add(p.panel,'rcd');
    const {id}=panel.devices.at(-1);
    panel=M.connect(panel,'d4:2',id+':n-in');
    if(powered) panel=M.connect(panel,'d1:out',id+':l-in');
    host.replace({...p,panel});
    return id;
  },powered);
}

async function check(browser, mobile, id, view, exercise) {
  if (requested.size && !requested.has(id)) return;
  const context = await browser.newContext({...contextOptions(mobile), offline:true});
  const mode = mobile ? 'mobile' : 'desktop';
  const act = target => mobile ? target.tap() : target.click();
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  const screenshot = (state) => output && page.screenshot({path:join(output, mode+'-'+id+(state?'-'+state:'')+'.png'), animations:'disabled'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await seedExisting(context, raw);
    await page.goto(pathToFileURL(file).href+'?view='+view);
    const frame = await navigate(page, view, act);
    await exercise(page, frame, act, screenshot);
    await screenshot();
    assert.deepEqual(errors, []);
    results.push(true); console.log('PASS 7.2-'+id, mode);
  } catch (error) {
    await screenshot();
    results.push(false); console.error('FAIL 7.2-'+id, mode, error.stack);
  } finally { await context.close(); }
}

async function boardCheck(frame, act, mobile) {
  if (mobile) await act(frame.locator('#panel-mobile-zoom'));
  const board = frame.locator('#panel-board');
  await board.locator('[data-component-face="main"]').waitFor();
  return board;
}

async function labelFitsBoard(label) {
  assert.ok(await label.evaluate(node=>{
    const tag=node.getBoundingClientRect();
    const clip=node.ownerSVGElement.parentElement.getBoundingClientRect();
    return tag.left>=clip.left && tag.right<=clip.right &&
      tag.top>=clip.top && tag.bottom<=clip.bottom;
  }), '跳脫標籤完整留在盤面可視區');
}

async function closeBoard(frame, act, mobile) {
  if (mobile) await act(frame.locator('#panel-mobile-done'));
}

async function addBoardShort(page, frame, board, act, id) {
  const neutral = raw.panel.devices.find(device => device.kind === 'neutral').id;
  await act(board.locator('[data-port="'+id+':out"]'));
  await act(board.locator('[data-port="'+neutral+':3"]'));
  const dialog = frame.locator('#panel-confirm[open]');
  const warning = await dialog.innerText();
  assert.match(warning,/短路/);
  const before = await page.evaluate(() => LightingProjectHost.get().panel.wires.length);
  await act(dialog.getByRole('button',{name:'確認接線',exact:true}));
  const after = await page.evaluate(() => LightingProjectHost.get().panel.wires.length);
  assert.equal(after,before+1);
  return warning;
}

async function run() {
  if (output) mkdirSync(output,{recursive:true});
  const browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      await check(browser,mobile,'Y1','panel',async(page,frame,act,shot)=>{
        await page.evaluate(()=>{
          const host=LightingProjectHost, P=LightingProject, L=LayoutModel;
          let p=P.addRoom(host.get(),'回修測試臥室');
          p=P.replaceLayout(p,L.setLampCount(L.demoState(),4),p.layout);
          p=P.assignRoomBranch(p,p.activeRoomId,'d3');
          host.replace(p);
        });
        const board=await boardCheck(frame,act,mobile);
        await addBoardShort(page,frame,board,act,'d3');
        await shot();
        const part=board.locator('[data-part="d3"]');
        const label=part.locator('[data-panel-device-label]');
        assert.match(await label.textContent(), /跳脫/);
        await labelFitsBoard(label);
        assert.match(await frame.locator('[data-board-short-outcome]:visible').innerText(),/房間照明.*跳脫/);
        assert.equal(await part.locator('[data-handle-state]').getAttribute('data-handle-state'),'tripped');
        assert.equal(await part.locator('[data-mechanical-state]').getAttribute('data-mechanical-state'),'tripped');
      });
      await check(browser,mobile,'Y2','panel',async(page,frame,act,shot)=>{
        const board=await boardCheck(frame,act,mobile);
        const warning=await addBoardShort(page,frame,board,act,'d1');
        await shot('panel');
        assert.match(warning,/總開關.*跳脫/s);
        const label=board.locator('[data-part="d1"] [data-panel-device-label]');
        assert.match(await label.textContent(), /跳脫/);
        await labelFitsBoard(label);
        assert.match(await frame.locator('[data-board-short-outcome]:visible').innerText(),/總開關.*跳脫.*所有分路未供電/);
        const supplied=await page.evaluate(()=>{
          const project=LightingProjectHost.get();
          return {main:project.panel.devices.find(d=>d.kind==='main'),
            analysis:LightingProject.panelSupply(project,project.panel).branchSupply};
        });
        assert.equal(supplied.main.tripped,true);
        assert.ok(Object.values(supplied.analysis).every(feed=>!feed.powered));
        await closeBoard(frame,act,mobile);
        const indicators={simulator:'#circuit-rcd-readout',layout:'#fault-message',space:'#space-switch-supply'};
        for(const [view,selector] of Object.entries(indicators)){
          const current=await navigate(page,view,act);
          const result=await page.evaluate(()=>LightingProject.evaluateLayout(LightingProjectHost.get()));
          assert.match(result.panelMessage,/總開關.*跳脫/);
          assert.match(await current.locator(selector).textContent(),/總開關.*跳脫/);
        }
      });
      await check(browser,mobile,'Y3','panel',async(page,frame,act)=>{
        const board=await boardCheck(frame,act,mobile);
        const rate=board.locator('[data-part="d2"] text').filter({hasText:/^20A$/});
        assert.ok(await rate.isVisible());
        const rgb=await rate.evaluate(text=>getComputedStyle(text).fill);
        assert.ok(contrast(rgb,'rgb(69, 65, 73)')>=4.5, rgb);
      });
      await check(browser,mobile,'Y4','simulator',async(page,frame)=>{
        const board=frame.locator('#board');
        const labels=await board.locator('[data-controller-output-label]').evaluateAll(nodes=>nodes.map(n=>({
          text:n.textContent,fill:getComputedStyle(n).fill,outline:getComputedStyle(n).stroke,
          clearance:n.ownerSVGElement.querySelector('#controller [data-equipment-art="controller"]').getBoundingClientRect().bottom-
            n.getBoundingClientRect().bottom
        })));
        assert.deepEqual(labels.map(n=>n.text).sort(),['白','藍','黃'].sort());
        for (const label of labels) assert.ok(label.clearance>=12 && contrast(label.fill,label.outline)>=4.5,JSON.stringify(label));
      });
      await check(browser,mobile,'Y5','panel',async(page,frame,act)=>{
        const id=await addRcd(page,true);
        const board=await boardCheck(frame,act,mobile);
        await act(board.locator('[data-port="'+id+':n-in"]'));
        assert.equal(await board.locator('[data-port="'+id+':n-in"]').getAttribute('data-contact-approach'),'top');
      });
      await check(browser,mobile,'Y6','panel',async(page,frame,act)=>{
        await page.evaluate(()=>{
          const host=LightingProjectHost, p=host.get(), M=PanelModel;
          let panel=M.add(p.panel,'rcd');
          for(const kind of ['branch','branch','bh','bh']) panel=M.add(panel,kind);
          panel=M.rename(panel,panel.devices.at(-1).id,'餐廳照明備用分路');
          host.replace({...p,panel});
        });
        const board=await boardCheck(frame,act,mobile);
        const issues=await board.evaluate(svg=>{
          const labels=[...svg.querySelectorAll('[data-panel-device-label]')];
          const parts=[...svg.querySelectorAll('[data-part] [data-component-face], [data-port^="supply:"], [data-port="load:N"]')];
          const area=n=>n.getBoundingClientRect(), clip=area(svg);
          const overlap=(a,b)=>
            Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
            Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
          const bad=[];
          for(const [i,g] of labels.entries()){
            const r=area(g.querySelector('rect'));
            if(parts.some(part=>overlap(r,area(part))) || labels.slice(0,i).some(l=>overlap(r,area(l.querySelector('rect'))))) bad.push(g.textContent);
            if(r.left<clip.left || r.right>clip.right || r.top<clip.top || r.bottom>clip.bottom) bad.push('盤面裁切 '+g.textContent);
            for(const line of g.querySelectorAll('tspan')) if (area(line).right>r.right+1 || area(line).left<r.left-1) bad.push('截字 '+line.textContent);
          }
          return bad;
        });
        assert.deepEqual(issues,[]);
        const names=board.locator('[data-part] [data-panel-device-label]');
        assert.equal(await names.count(),10);
        assert.match(await names.allTextContents().then(names=>names.join(' ')),/餐廳照明備用分路/);
      });
      await check(browser,mobile,'Y7','simulator',async(page,frame)=>{
        await page.evaluate(()=>{
          const host=LightingProjectHost,p=host.get();
          const layout=LayoutModel.connect(p.layout,'ic:yellow','box:neutral');
          host.replace(LightingProject.replaceLayout(p,layout,p.layout));
        });
        const board=frame.locator('#board');
        await board.locator('[data-net="yellow"] [data-wire-role="yellow"]').first().waitFor();
        const colors = await board.locator('[data-net="yellow"] :is(.wire-core,.power-rail)[data-wire-role="yellow"]').evaluateAll(
          nodes=>nodes.map(n=>getComputedStyle(n).stroke));
        assert.ok(colors.length>0 && colors.every(rgb=>rgb==='rgb(250, 204, 21)'),JSON.stringify(colors));
        assert.ok(await page.evaluate(()=>LightingProject.evaluateLayout(LightingProjectHost.get()).panelShortTrip));
      });
      await check(browser,mobile,'Y8','simulator',async(page,frame,act,shot)=>{
        const status=frame.locator('#board [data-controller-stage-state]');
        const bg=async tone=>{
          const item=status.and(frame.locator('[data-controller-stage-state="'+tone+'"]'));
          await item.waitFor();
          return item.evaluate(n=>getComputedStyle(n).fill);
        };
        const on=await bg('on');
        await shot('on');
        await act(frame.locator('#board [data-wall-switch]'));
        const off=await bg('off');
        await shot('off');
        await act(frame.locator('#board [data-wall-switch]'));
        await page.evaluate(()=>{
          const host=LightingProjectHost,p=host.get();
          const layout={...p.layout,wires:p.layout.wires.filter(w=>w.from!=='ic:red' && w.to!=='ic:red')};
          host.replace(LightingProject.replaceLayout(p,layout,p.layout));
        });
        const unpowered=await bg('unpowered');
        await shot();
        assert.equal(new Set([on,off,unpowered]).size,3);
      });
      await check(browser,mobile,'Y9','layout',async(page,frame,act)=>{
        await page.evaluate(()=>{
          const host=LightingProjectHost,p=host.get(),L=LayoutModel;
          let layout=L.addJunction(p.layout,{x:1.2,y:1.1},'備料共接點');
          layout=L.connect(layout,layout.junctions.at(-1).id.replace(/^/,'junction:'),'ic:white');
          host.replace(LightingProject.replaceLayout(p,layout,p.layout));
        });
        if (!await frame.locator('#open-materials').isVisible()) await act(frame.locator('#configuration > summary'));
        await act(frame.locator('#open-materials'));
        const labels=frame.locator('#materials-dialog[open] figcaption');
        assert.match(await labels.nth(1).innerText(),/壓接端子.*[1-9]\d* 顆/);
        assert.match(await labels.nth(2).innerText(),/快速接頭.*1 組/);
      });
      await check(browser,mobile,'Y10','panel',async(page,frame,act)=>{
        const id=await addRcd(page,true);
        const board=await boardCheck(frame,act,mobile);
        const port=board.locator('[data-port="'+id+':n-in"]');
        if (mobile) {
          for(const label of ['fit','in']){
            const control=frame.locator('[data-panel-zoom="'+label+'"]');
            if(await control.isVisible() && await control.isEnabled()) await act(control);
            const sizes=await board.locator('[data-port-hit]').evaluateAll(nodes=>nodes.map(n=>{
              const r=n.getBoundingClientRect();return [r.width,r.height];
            }));
            assert.ok(sizes.length>=22 && sizes.every(([w,h])=>w>=43.9 && h>=43.9),JSON.stringify(sizes));
          }
        }
        await act(port);
        assert.equal(await port.getAttribute('aria-pressed'),'true');
      });
      await check(browser,mobile,'Y11','panel',async(page,frame,act,shot)=>{
        const id=await addRcd(page,false);
        const board=await boardCheck(frame,act,mobile);
        const test=board.locator('[data-rcd-test="'+id+'"]');
        if (!await test.count()) {
          await shot();
          assert.fail('漏電斷路器 T 鍵沒有操作區');
        }
        await act(test);
        assert.match(await frame.locator('#panel-live').innerText(),/未送電/);
        await page.evaluate(id=>{
          const host=LightingProjectHost,p=host.get(),M=PanelModel;
          const direct=p.panel.wires.find(w=>[w.from,w.to].includes('d1:out') && [w.from,w.to].includes('d2:in'));
          let panel=M.disconnect(p.panel,direct.id);
          panel=M.connect(panel,'d1:out',id+':l-in');
          panel=M.connect(panel,id+':l-out','d2:in');
          panel=M.setBranchReturn(panel,'d2',id+':n-out');
          host.replace({...p,panel});
        },id);
        assert.ok(await page.evaluate(()=>LightingProject.panelSupply(LightingProjectHost.get()).branchSupply.d2.powered));
        await act(test);
        const tested=await page.evaluate(id=>LightingProjectHost.get().panel.devices.find(d=>d.id===id),id);
        assert.equal(tested.tripReason,'rcd-test');
        assert.equal(tested.on,false);
        assert.equal(await page.evaluate(()=>LightingProject.panelSupply(LightingProjectHost.get()).branchSupply.d2.powered),false);
        assert.equal(await board.locator('[data-part="'+id+'"] [data-handle-state]').getAttribute('data-handle-state'),'tripped');
      });
      await check(browser,mobile,'Y12','panel',async(page,frame,act)=>{
        const board=await boardCheck(frame,act,mobile);
        const main=board.locator('[data-part="d1"]');
        const result=await main.evaluate(node=>{
          const plate=node.querySelector('[fill="url(#br-face-label)"]');
          const indicator=node.querySelector('[data-mechanical-state]');
          const a=plate.getBoundingClientRect(),b=indicator.getBoundingClientRect();
          const labels=[...node.parentElement.querySelectorAll('[data-port^="d1:"] text')]
            .filter(n=>/^(IN|OUT)$/.test(n.textContent)).map(n=>getComputedStyle(n).fill);
          return {free:a.bottom<=b.top || a.right<=b.left,labels};
        });
        assert.equal(result.free,true);
        assert.ok(result.labels.length===2 && result.labels.every(color=>contrast(color,'rgb(220, 221, 213)')>=4.5));
      });
      await check(browser,mobile,'Y13','panel',async(page,frame,act)=>{
        const id=await addRcd(page,false);
        const board=await boardCheck(frame,act,mobile);
        const part=board.locator('[data-part="'+id+'"]');
        const metrics=await part.evaluate(node=>{
          const mark=[...node.querySelectorAll('text')].find(n=>n.textContent==='Type B').getBoundingClientRect();
          const handle=node.querySelector('path[d^="M3.8 42.65"]').getBoundingClientRect();
          return {mark:mark.left,handle:handle.right};
        });
        assert.ok(metrics.mark>=metrics.handle,JSON.stringify(metrics));
      });
      await check(browser,mobile,'Y14','panel',async(page,frame,act,shot)=>{
        const raw=readFileSync(file,'utf8').match(/<script id="panel-document" type="application\/json">([\s\S]*?)<\/script>/)[1];
        const context=await browser.newContext({...contextOptions(mobile),offline:true,javaScriptEnabled:false});
        try {
          const fallback=await context.newPage();
          await fallback.setContent(JSON.parse(raw));
          const staticBoard=fallback.locator('.panel-static svg');
          await staticBoard.waitFor();
          if(output) await fallback.screenshot({path:join(output,(mobile?'mobile':'desktop')+'-Y14-static.png')});
          assert.equal(await staticBoard.locator('text').filter({hasText:/^20A$/}).getAttribute('fill'),'#F8FAFC');
          assert.equal(await staticBoard.locator('[role="button"],[tabindex]').count(),0);
          return false;
        } finally {await context.close();}
      });
    }
  } finally { await browser.close(); }
  return reportChecks(results);
}

run().then(code=>{process.exitCode=code;}).catch(error=>{console.error('FAIL Q8',error.stack);process.exitCode=1;});
