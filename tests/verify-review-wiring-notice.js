const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate} = require('./verify-review-unassigned');
const {contextOptions} = require('./verify-header');
const {reportChecks} = require('./suite-result');

function missingReturn() {
  const project = LightingProject.createDemoProject();
  const wire = project.layout.wires.find(w => [w.from,w.to].includes('lamp:g5:b'));
  if (!wire) throw Error('示範專案缺少燈具 5 的回線');
  LightingProjectHost.replace(LightingProject.replaceLayout(project, LayoutModel.disconnect(project.layout,wire.id)));
}

function measure(notice,mobile) {
  const rect = node => {
    const {left,top,right,bottom,width,height} = node.getBoundingClientRect();
    return {left,top,right,bottom,width,height};
  };
  const box = rect(notice), drawer = document.querySelector('#lamp-inline-tools');
  const selected = document.querySelector('#board [data-edit-lamp="g5"]');
  const header = rect(document.querySelector('[data-workbench-header]'));
  const shell = rect(document.querySelector('#board-shell'));
  const tools = [...document.querySelectorAll('#board-shell .circuit-tool-rail,#touch-wire-notice')].map(rect)
    .filter(b => b.height && b.width);
  const edge = mobile ? Math.max(...tools.map(b=>b.bottom)) : header.bottom;
  const freeRight = Math.min(shell.right, drawer && !drawer.hidden ? rect(drawer).left - 16 : shell.right);
  const hits = [];
  const obstacles = [...document.querySelectorAll('#switch-dock,#stage-buttons button,#open-comparison,#lamp-inline-tools,#touch-wire-notice,#linked-selection')];
  if (selected) obstacles.push(selected);
  for (const el of obstacles) {
    const r = rect(el);
    if (r.width && r.height && Math.min(box.right,r.right)-Math.max(box.left,r.left)>1 &&
      Math.min(box.bottom,r.bottom)-Math.max(box.top,r.top)>1) {
      hits.push(el.id || el.getAttribute('aria-label') || el.textContent.trim());
    }
  }
  return {box,width:innerWidth,edge,gap:box.top-edge,buttons:[...notice.querySelectorAll('button')].map(rect),
    centerOffset:(box.left+box.right-shell.left-freeRight)/2,hits};
}

async function scenario({browser,file,mobile,out}) {
  const results = [], name = mobile ? '手機' : '桌面';
  const ctx = await browser.newContext(contextOptions(mobile));
  const act = node => mobile ? node.tap() : node.click();
  async function check(label,fn) {
    try { await fn(); results.push(true); console.log('PASS 8.12n',name,label); }
    catch (error) { results.push(false); console.error('FAIL 8.12n',name,label,error.message); }
  }
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(path.resolve(file)).href,{waitUntil:'domcontentloaded'});
    await page.frameLocator('#layout-frame').locator('#plan').waitFor();
    await page.evaluate(missingReturn);
    const frame = await navigate(page,'simulator',act);
    const note = frame.locator('[data-history-notice]');
    const lamp = frame.locator('#board [data-edit-lamp="g5"]').first();
    const wire = () => page.evaluate(()=>LightingProjectHost.get().layout.wires.find(w=>[w.from,w.to].includes('lamp:g5:b')));
    await act(lamp);
    await act(frame.locator('#lamp-repair-b'));
    await note.waitFor();
    const before = await wire();
    assert.ok(before);
    assert.match(await note.innerText(),/燈具\s*5.*B.*N/);
    async function placement(label) {
      const state=await note.evaluate(measure,mobile), hint=JSON.stringify(state);
      if(out){
        fs.mkdirSync(out,{recursive:true});
        await page.screenshot({path:path.join(out,(mobile?'mobile':'desktop')+'-'+label+'.png')});
      }
      await check(label+' 上緣與側距',()=>{
        if(mobile){
          assert.ok(Math.abs(state.gap-8)<=2,hint);
          assert.ok(Math.abs(state.box.left-8)<=2 && Math.abs(state.width-state.box.right-8)<=2,hint);
        }else{
          assert.ok(Math.abs(state.gap-66)<=3,hint);
          assert.ok(Math.abs(state.centerOffset)<=8,hint);
        }
      });
      await check(label+' 避開選燈、抽屜、模式說明及段位列',()=>{
        assert.deepEqual(state.hits,[],hint);
        assert.ok(state.box.height>=44 && state.buttons.length===2,hint);
        assert.ok(state.buttons.every(b=>b.height>=(mobile?36:32)),hint);
      });
    }
    await placement('快修');
    await check('同一筆補線可復原與重做',async()=>{
      await act(note.locator('[data-history-action="undo"]'));
      assert.equal(await wire(),undefined);
      await act(note.locator('[data-history-action="redo"]'));
      assert.deepEqual(await wire(),before);
    });
    await check('關閉提示保留實際回線',async()=>{
      await act(note.getByRole('button',{name:'關閉操作提示'}));
      await note.waitFor({state:'hidden'});
      assert.deepEqual(await wire(),before);
    });
    if(mobile) {
      const close = frame.locator('#lamp-inline-dismiss');
      if(await close.isVisible())await act(close);
      await check('接線模式中的操作提示',async()=>{
        await act(frame.locator('#touch-wiring-mode'));
        await frame.locator('#touch-wire-notice:visible').waitFor();
        await act(frame.locator('#board .terminal[data-group="g4"][data-terminal="a"]'));
        await act(frame.locator('#board .port[data-source="yellow"]').first());
        await note.locator('[data-history-action="undo"]').waitFor();
        assert.ok(await page.evaluate(()=>LightingProjectHost.get().layout.wires.some(w=>
          [w.from,w.to].includes('lamp:g4:a') && [w.from,w.to].includes('ic:yellow'))));
        await placement('接線模式');
      });
    }
    await check('無操作約六秒自動收起',async()=>{
      const simulator=page.frame({name:'simulator-frame'});
      await simulator.evaluate(()=>{
        const previous=document.querySelector('[data-history-notice]')?.dataset.noticeId;
        window.redoReceiptLifetime=new Promise(resolve=>{
          let card, start=performance.now();
          let timer=setTimeout(()=>finish('未出現重做提示'),6500);
          function finish(reason) {
            observer.disconnect(); clearTimeout(timer);
            resolve({reason,elapsed:performance.now()-start,serial:card?.dataset.noticeId,
              focus:document.activeElement?.outerHTML?.slice(0,120),hover:card?.matches(':hover')});
          }
          const observer=new MutationObserver(()=>{
            if (!card) {
              const next=document.querySelector('[data-wiring-receipt]:has([data-history-action="redo"])');
              if (!next || next.dataset.noticeId===previous) return;
              clearTimeout(timer); card=next; start=performance.now();
              timer=setTimeout(()=>finish('仍在畫面'),6500);
            } else if (!card.isConnected) finish('已移除');
          });
          observer.observe(document.body,{childList:true,subtree:true});
        });
      });
      await act(frame.locator('#undo'));
      await note.locator('[data-history-action="redo"]').waitFor();
      const observed=await simulator.evaluate(()=>window.redoReceiptLifetime);
      assert.equal(observed.reason,'已移除',JSON.stringify(observed));
      assert.ok(observed.elapsed>=5000 && observed.elapsed<=7000,'自動收起耗時 '+observed.elapsed+' ms');
      assert.equal(await note.isVisible(),false);
    });
    if(mobile) await check('更多內可連續選黑、白，兩顆按鍵都避開操作提示',async()=>{
      if(await frame.locator('#touch-wire-done').isVisible())await act(frame.locator('#touch-wire-done'));
      await act(frame.locator('#wiring-tools'));
      const more=frame.locator('#circuit-more-dialog[open]');
      for(const color of ['black','white']){
        await act(more.locator('[data-ncolor="'+color+'"]'));
        const receipt=more.locator('[data-history-notice]');
        await receipt.waitFor();
        assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),color);
        const clear=await receipt.evaluate(n=>{
          const card=n.getBoundingClientRect();
          return [...n.parentElement.querySelectorAll('[data-ncolor]')].every(button=>{
            const r=button.getBoundingClientRect();
            const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            return button.contains(hit) && (r.bottom<=card.top || r.top>=card.bottom || r.right<=card.left || r.left>=card.right);
          });
        });
        assert.ok(clear,color+' 收據擋住現場線色按鍵');
        if(out)await page.screenshot({path:path.join(out,'mobile-更多-'+color+'.png')});
      }
      await act(more.getByRole('button',{name:'關閉',exact:true}));
      await act(frame.locator('#wiring-tools'));
      await act(more.locator('[data-ncolor="black"]'));
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),'black');
      await act(more.getByRole('button',{name:'關閉',exact:true}));
    });
    if(mobile) await check('跨頁選燈後短暫關開，定位可直接點',async()=>{
      const layout=await navigate(page,'layout',act);
      await act(layout.locator('#plan [data-item="lamp:g2"] [data-fixture="trim"]').first());
      await navigate(page,'simulator',act);
      const locate=frame.locator('#linked-selection [data-linked-locate]');
      await locate.waitFor();
      const power=frame.locator('#power-toggle');
      if(await power.getAttribute('aria-pressed')!=='true')await act(power);
      await act(power);
      await act(power);
      const message=frame.locator('#toast.visible').filter({hasText:'短暫關開'});
      await message.waitFor();
      const bounds=await message.evaluate(el=>{
        const note=el.getBoundingClientRect(), panel=document.getElementById('linked-selection');
        const control=panel.querySelector('[data-linked-locate]'), button=control.getBoundingClientRect();
        return {margin:note.top-panel.getBoundingClientRect().bottom,
          hit:control.contains(document.elementFromPoint(button.x+button.width/2,button.y+button.height/2))};
      });
      if(out)await page.screenshot({path:path.join(out,'mobile-短暫關開與定位.png')});
      assert.ok(bounds.hit && bounds.margin>=0,JSON.stringify(bounds));
      await act(locate);
      await frame.locator('#lamp-inline-tools:not([hidden])').waitFor();
    });
  } catch(error) {
    results.push(false); console.error('FAIL 8.12n',name,'使用者操作',error.message);
  } finally {await ctx.close();}
  return results;
}

async function run(file,out) {
  const browser = await chromium.launch(), results=[];
  try { for(const mobile of [true,false])results.push(...await scenario({browser,file,mobile,out})); }
  finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module)run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
