const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function install() {
  const P = LightingProject, L = LayoutModel;
  let layout = L.setLampCount(L.defaultState(),6);
  layout.wires = []; layout.box.hasLive = true;
  const connect = (a,b) => { layout = L.connect(layout,a,b); };
  connect('box:control','ic:red');
  connect('box:neutral','ic:neutral');
  ['white','blue','yellow','white','blue','yellow'].forEach((id,index) => {
    connect('ic:' + id, 'lamp:g' + (index+1) + ':a');
    connect(index===0?'ic:common':'box:neutral', 'lamp:g' + (index+1) + ':b');
  });
  let p = P.fromLayout(layout);
  p = P.assignRoomBranch(p,p.activeRoomId,'d2');
  LightingProjectHost.replace(p);
}

async function wiringNeutral({page,mobile,file,check,save = async()=>{}}) {
  const activate = target => mobile ? target.tap() : target.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await page.evaluate(install);
  await page.reload();
  const frame = await navigate(page,'simulator',activate), board = frame.locator('#board');
  const tidy = frame.locator('#tidy-circuit');
  if (await tidy.getAttribute('aria-pressed') !== 'true' && await tidy.isVisible()) await activate(tidy);

  for (const color of ['white','black']) {
    await check(color + '：實接 N 主幹、燈的回線、接點及 N 圓標均照 01；IC 白輸出與 COM 各為單線', async()=>{
      if (color === 'black') {
        await activate(frame.locator('#wiring-tools'));
        const more = frame.locator('#circuit-more-dialog[open]');
        const option = more.locator('[data-ncolor="black"]');
        assert.equal(await option.count(),1,'更多中缺少可操作的黑線設定');
        await activate(option);
        await save('more');
        if (await more.isVisible()) await activate(more.getByRole('button',{name:'關閉',exact:true}));
      }
      const result = await board.evaluate((svg,{color,mobile})=>{
        const group = node=>node && [node,...node.querySelectorAll('*')];
        const paint = node=>[getComputedStyle(node).stroke,Number.parseFloat(getComputedStyle(node).strokeWidth)];
        const wires = [...svg.querySelectorAll('g[data-neutral-wire]')].filter(n=>n.querySelector('path'));
        const outside = color==='white'?'rgb(248, 250, 252)':'rgb(168, 181, 196)';
        const core = color==='white'?'rgb(7, 17, 30)':'rgb(5, 8, 13)';
        const checks = {};
        checks.realN = wires.length > 1 && wires.every(n=>n.dataset.neutralWire===color && [...n.querySelectorAll('path')].some(p=>paint(p)[0]===outside && paint(p)[1]===6.5) && [...n.querySelectorAll('path')].some(p=>paint(p)[0]===core && paint(p)[1]===2.5));
        const badge = svg.querySelector('[data-n-badge]');
        checks.badge = !!badge && badge.querySelector('text')?.textContent==='N' && Number(badge.querySelector('circle')?.getAttribute('r'))===10;
        checks.branch = !!svg.querySelector('.network-core-layer [data-net="neutral"] [data-neutral-wire]');
        checks.trunk = !!svg.querySelector('.network-rail-core-layer [data-net="neutral"] [data-neutral-wire]');
        const dots = [...svg.querySelectorAll('[data-junction="neutral"] circle')];
        checks.dots = dots.some(n=>n.getAttribute('r')==='5.5' && getComputedStyle(n).fill===outside) && dots.some(n=>n.getAttribute('r')==='2.2' && getComputedStyle(n).fill===core);
        const lead = svg.querySelector('[data-wire-role="ic-common"]'), white = svg.querySelector('[data-wire-role="white"]');
        checks.common = !!group(lead)?.some(n=>n.tagName==='path' && paint(n)[0]==='rgb(100, 116, 139)' && paint(n)[1]===(mobile?2.5:3));
        checks.output = !!group(white)?.some(n=>n.tagName==='path' && paint(n)[0]==='rgb(248, 250, 252)') && !white.querySelector('[data-neutral-wire]');
        checks.noGreen = ![...svg.querySelectorAll('[stroke],[fill]')].some(n=>[getComputedStyle(n).stroke,getComputedStyle(n).fill].includes('rgb(52, 211, 153)'));
        const titles=[...svg.querySelectorAll('#controller text')];
        const rect=label=>titles.find(n=>n.textContent===label)?.getBoundingClientRect();
        const com=rect(mobile?'IC 黑線（COM）':'COM'), secondLanding=rect('同一 COM'), type=titles.find(n=>/型/.test(n.textContent))?.getBoundingClientRect();
        const overlap=(a,b)=>a && b && Math.min(a.right,b.right)>Math.max(a.left,b.left) && Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
        checks.pinLabels = !!com && !!secondLanding && !!type && !overlap(com,type) && !overlap(secondLanding,type) && !overlap(com,secondLanding);
        return checks;
      },{color,mobile});
      assert.deepEqual(Object.entries(result).filter(([,passed])=>!passed).map(([name])=>name),[]);
      await save(color);
      const opener=frame.locator('[data-legend-toggle]:visible');
      await activate(opener);
      const legend=frame.locator('#circuit-legend-popover:visible');
      const swatch=legend.locator('[data-neutral-legend]:visible').first();
      assert.equal(await swatch.count(),1,'點「圖例」應可看見 N 雙線圖例');
      assert.equal(await swatch.locator('[data-neutral-wire]').getAttribute('data-neutral-wire'),color);
      assert.match(await legend.innerText(),/IC 白色輸出線/);
      assert.match(await legend.innerText(),/COM/);
      for (const [kind,stroke] of [['white','rgb(248, 250, 252)'],['ic-common','rgb(100, 116, 139)']]) {
        const sample=legend.locator('[data-legend-wire="'+kind+'"]:visible path');
        assert.equal(await sample.count(),1);
        assert.equal(await sample.evaluate(node=>getComputedStyle(node).stroke),stroke);
      }
      if(color==='white') await save('legend');
      await activate(opener);
      const projectWires=()=>page.evaluate(()=>JSON.stringify(LightingProjectHost.get().layout.wires));
      const before=await projectWires();
      await activate(frame.locator('#stage-buttons [data-stage="2"]'));
      assert.ok(await board.locator('.network-flow-layer [data-net="white"] .current-flow').count()>0,'白輸出啟用時保留自己的流動路徑');
      if(color==='white') await save('white-active');
      const power=frame.locator('#power-toggle');
      await activate(power);
      assert.equal(await power.getAttribute('aria-pressed'),'false');
      const idle=board.locator('.network-rail-core-layer [data-net="neutral"] [data-neutral-wire]');
      assert.ok(await idle.evaluate(n=>Number(getComputedStyle(n).opacity)<=.28),'關閉電源後保留淡色 N 雙線');
      await activate(power);
      await activate(frame.locator('#stage-buttons [data-stage="0"]'));
      assert.equal(await projectWires(),before,'切換線色／段位和開關不能改接導線');
    });
  }
  await check('B 端錯接 L 與 B 未接仍呈現原接法，沒有新增回 N 的實線', async()=>{
    await page.evaluate(()=>{
      LightingProjectHost.update(p=>{
        let l=p.layout;
        for(const id of ['g5','g6']) for(const w of l.wires.filter(w=>[w.from,w.to].includes('lamp:'+id+':b'))) {
          l=LayoutModel.disconnect(l,w.id);
        }
        const a=l.wires.find(w=>[w.from,w.to].includes('lamp:g3:a'));
        l=LayoutModel.disconnect(l,a.id);
        l=LayoutModel.connect(l,'box:neutral','lamp:g3:a');
        l=LayoutModel.connect(l,'box:live','lamp:g5:b');
        return LightingProject.replaceLayout(p,l);
      });
    });
    const wrong=board.locator('[data-lamp="g5"] [data-terminal="b"]');
    await wrong.locator('title').waitFor({state:'attached'});
    assert.match(await wrong.getAttribute('aria-label'),/火線/);
    assert.match(await board.locator('[data-lamp="g6"] [data-terminal="b"]').getAttribute('aria-label'),/未接/);
    const live=board.locator('path.wire-hit[data-wire="g5:b"]');
    assert.match(await live.getAttribute('aria-label'),/火線/);
    assert.equal(await board.locator('path.wire-hit[data-wire="g6:b"]').count(),0);
    const dashed=await board.locator('.network-core-layer .wire-core, .network-rail-core-layer .power-rail').evaluateAll(nodes=>nodes.filter(n=>getComputedStyle(n).strokeDasharray!=='none').map(n=>n.getAttribute('d')));
    assert.deepEqual(dashed,[],'錯接與可能回送都是實體導線，警示狀態不該將它畫成待補線');
    const route=await live.getAttribute('d');
    const returns=await board.locator('.network-core-layer [data-net="neutral"] [data-neutral-outline]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('d')));
    assert.ok(returns.length && returns.every(d=>!d.includes(route)));
    const neutralA=board.locator('path.wire-hit[data-wire="g3:a"]');
    assert.match(await neutralA.getAttribute('aria-label'),/中性線/);
    const wronglyConnectedA=await neutralA.getAttribute('d');
    assert.ok(returns.some(d=>d.includes(wronglyConnectedA)),'A 端真的接到 N，也必須畫成實接的雙線');
    const pending=board.locator('[data-pending-neutral="g6"]');
    assert.equal(await pending.count(),1);
    assert.match(await pending.getAttribute('stroke-dasharray'),/\d/);
    assert.equal(await board.locator('[data-pending-neutral="g5"]').count(),0);
    await save('fault');
    await activate(board.locator('[data-edit-lamp="g6"]'));
    const fix=frame.locator('#lamp-inline-tools').getByRole('button',{name:/把\s*B\s*端接到\s*N/});
    await activate(fix);
    assert.equal(await board.locator('[data-pending-neutral="g6"]').count(),0);
    const fixed=board.locator('path.wire-hit[data-wire="g6:b"]');
    assert.match(await fixed.getAttribute('aria-label'),/中性線/);
    const fixedRoute=await fixed.getAttribute('d');
    assert.ok(await board.locator('.network-core-layer [data-net="neutral"] [data-neutral-outline]').evaluateAll((paths,d)=>paths.some(path=>path.getAttribute('d').includes(d)),fixedRoute));
    await save('repaired');
  });
}

async function run(file) {
  const results=[], browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
      try{
        const page=await ctx.newPage();
        const device=mobile?'手機':'桌面';
        const check=async(label,test)=>{try{await test();results.push(true);console.log('PASS',device,label);}catch(error){results.push(false);console.error('FAIL',device,label,error.message);}};
        await wiringNeutral({page,file,mobile,check});
      }finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={wiringNeutral};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
