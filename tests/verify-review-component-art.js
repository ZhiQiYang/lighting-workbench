// D2. Repackage one real workbench art asset and exercise the normal renderers.
const assert = require('node:assert/strict');
const {readFile,writeFile,mkdir,mkdtemp,unlink,rmdir} = require('node:fs/promises');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');
const {seed} = require('./verify-review-number-ui');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const art = '[data-equipment-art="controller"]';

async function openWorkbench(page,file){
  try {
    await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
    await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor({timeout:20000});
  }
  catch(error){
    const diag=await page.evaluate(()=>({view:document.documentElement.dataset.initialView,host:document.getElementById('host-error')?.innerText,
      layout:document.getElementById('layout-frame')?.contentDocument?.getElementById('startup-error')?.innerText,
      lamps:window.LightingProjectHost?.get().layout.lamps.map(l=>l.id)}));
    throw Error(error.message+' '+JSON.stringify(diag)+' '+(await page.pageErrors()).map(e=>e.stack).join('\n'));
  }
}

// This raster is a test material, based on the existing shell with a contrasting
// label and two registration bars. Its native dimensions differ from the SVG.
async function replacement(el) {
  const img = new Image(); img.src=el.href.baseVal; await img.decode();
  const c = document.createElement('canvas'); c.width=480; c.height=192;
  const ctx=c.getContext('2d'); ctx.drawImage(img,0,0,c.width,c.height);
  ctx.fillStyle='#af41aa'; ctx.fillRect(16,9,22,174);ctx.fillRect(442,9,22,174);
  ctx.fillStyle='#7a516a';ctx.fillRect(70,16,340,114);
  return c.toDataURL('image/png');
}

// Count the registration colour in an actual Chromium screenshot, including
// every overlay above the component. Decoding the href alone cannot prove this.
async function rasterPixels(page, bytes) {
  return page.evaluate(async url => {
    const image=new Image();image.src=url;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const g=canvas.getContext('2d');g.drawImage(image,0,0);
    const {data}=g.getImageData(0,0,image.width,image.height);let ink=0,dark=0;
    for(let i=0;i<data.length;i+=4){
      if(Math.abs(data[i]-175)<=5 && Math.abs(data[i+1]-65)<=5 && Math.abs(data[i+2]-170)<=5)ink++;
      if(Math.max(data[i],data[i+1],data[i+2])<80)dark++;
    }
    return {ink,darkShare:dark/(image.width*image.height)};
  }, 'data:image/png;base64,'+bytes.toString('base64'));
}

async function visibleWallSwitch(image) {
  const bounds = await image.boundingBox();
  const page = image.page(), viewport = page.viewportSize();
  const clip = {x:Math.floor(bounds.x), y:Math.floor(bounds.y),
    right:Math.ceil(bounds.x+bounds.width), bottom:Math.ceil(bounds.y+bounds.height)};
  assert.ok(clip.x>=0 && clip.y>=0 && clip.right<=viewport.width && clip.bottom<=viewport.height,
    '開關本體應完整出現在可見畫面');
  // Capture the composited viewport. An element-sized Chromium capture can
  // rasterize the same SVG gradient differently even at identical coordinates.
  const screenshot = await page.screenshot();
  assert.deepEqual(await image.boundingBox(),bounds,'實拍時開關不可移動');
  const sample = await image.evaluate(async (el, {screenshotUrl,clip,viewport}) => {
    async function decode(url) {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    }
    const full = await decode(screenshotUrl);
    if (full.width!==viewport.width || full.height!==viewport.height) throw Error('截圖畫素與驗收視窗不一致');
    const shot = {width:clip.right-clip.x, height:clip.bottom-clip.y};
    const canvas = document.createElement('canvas');
    canvas.width = full.width;
    canvas.height = full.height;
    const g = canvas.getContext('2d');
    g.drawImage(full, 0, 0);
    const screen = g.getImageData(clip.x, clip.y, shot.width, shot.height).data;
    canvas.width = shot.width;
    canvas.height = shot.height;

    // Let SVG apply the renderer's actual image fitting, including preserveAspectRatio.
    // The transparent perimeter shows the independently animated live wire behind it.
    const stencil = document.createElementNS(el.namespaceURI, 'svg');
    const w = el.width.baseVal.value, h = el.height.baseVal.value;
    stencil.setAttribute('width', shot.width);
    stencil.setAttribute('height', shot.height);
    stencil.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    stencil.setAttribute('preserveAspectRatio', 'none');
    const material = el.cloneNode(false);
    material.setAttribute('x', '0');
    material.setAttribute('y', '0');
    stencil.append(material);
    const stencilUrl = 'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(new XMLSerializer().serializeToString(stencil));
    g.clearRect(0, 0, shot.width, shot.height);
    g.drawImage(await decode(stencilUrl), 0, 0);
    const source = g.getImageData(0, 0, shot.width, shot.height).data;
    const pixels = [], mask = [], shaded = [];
    let light = 0, dark = 0;
    for (let i = 0; i < screen.length; i += 4) {
      if (source[i + 3] !== 255) continue;
      mask.push(i / 4);
      pixels.push(screen[i], screen[i + 1], screen[i + 2]);
      const x = (i / 4) % shot.width, y = Math.floor(i / 4 / shot.width);
      shaded.push([[x-1,y],[x+1,y],[x,y-1],[x,y+1]].some(([nx,ny]) => {
        if (nx < 0 || ny < 0 || nx >= shot.width || ny >= shot.height) return false;
        const n = 4 * (ny * shot.width + nx);
        return source[n+3] === 255 && [0,1,2].some(c => source[n+c] !== source[i+c]);
      }));
      if (Math.min(screen[i], screen[i + 1], screen[i + 2]) > 175) light++;
      if (Math.max(screen[i], screen[i + 1], screen[i + 2]) < 150) dark++;
    }
    return {href:el.href.baseVal, size:[shot.width,shot.height], mask, pixels, shaded, light, dark};
  }, {screenshotUrl:'data:image/png;base64,' + screenshot.toString('base64'),clip,viewport});
  const area = sample.size[0] * sample.size[1];
  assert.ok(sample.mask.length > area * .55 && sample.light > area * .2 && sample.dark > 8,
    '螢幕須看得到開關本體、淺色搖板與深色框線');
  return {...sample, bounds};
}

function verifyUnchangedSwitch(before, after) {
  assert.equal(before.href, after.href, '換 IC 不應改動牆壁開關的完整圖材');
  assert.deepEqual(before.bounds, after.bounds, '換 IC 不應移動或縮放牆壁開關');
  assert.deepEqual(before.size, after.size);
  assert.deepEqual(before.mask, after.mask, '兩次實拍的開關輪廓必須相同');
  let maxChannelDelta = 0, roundedPixels = 0;
  for (let i = 0; i < before.mask.length; i++) {
    const offset = i * 3;
    const delta = Math.max(...[0,1,2].map(c => Math.abs(before.pixels[offset+c] - after.pixels[offset+c])));
    maxChannelDelta = Math.max(maxChannelDelta, delta);
    if (delta) roundedPixels++;
    // A compositor repaint of the identical rocker rounds its indicator's
    // anti-aliased edge by one RGB level. Flat material must match exactly.
    assert.ok(!delta || (delta === 1 && before.shaded[i] && after.shaded[i]),
      '開關本體像素 ' + before.mask[i] + ' 的 RGB 最大差異 ' + delta);
  }
  return {size:before.size, opaquePixels:before.mask.length, roundedPixels, maxChannelDelta};
}

async function materialFeatures(panel) {
  return panel.evaluate(async dialog=>{
    async function sample(name) {
      const image=dialog.querySelector('[data-equipment-art="'+name+'"]');await image.decode();
      const canvas=document.createElement('canvas');canvas.width=168;canvas.height=72;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,168,72);
      const pixels=ctx.getImageData(0,0,168,72).data;
      return (x,y)=>Array.from(pixels.slice(4*(y*168+x),4*(y*168+x)+4));
    }
    const cable=await sample('cable'),crimp=await sample('crimp'),lever=await sample('lever');
    const blue=([r,g,b,a])=>a>150 && b>r+20;
    const warm=([r,g,b,a])=>a>150 && r>g+26 && r>b+40;
    return {insulatedCable:blue(cable(21,47)) && [24,25,26,27,28,29,30,31,32].filter(y=>warm(cable(133,y))).length>=3,
      crimpSleeve:warm(crimp(62,33)),ringHole:crimp(131,36)[3]<40 && crimp(131,22)[3]>180,
      separateLevers:[58,82,101].every(x=>warm(lever(x,23))) && [70,92].every(x=>!warm(lever(x,23)))};
  });
}

function icGeometry(el) {
  const svg=el.ownerSVGElement, b=el.getBoundingClientRect(),matrix=svg.getScreenCTM();
  const start=path=>{const p=path.getPointAtLength(0).matrixTransform(path.getScreenCTM());return [p.x-b.left,p.y-b.bottom];};
  const phonePins=['white','blue','yellow'].map(key=>svg.querySelector('[data-source="'+key+'"] circle[data-port-hit]'));
  const outputs=phonePins.every(Boolean)?phonePins.map(circle=>{
    const p=new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM());return [p.x-b.left,p.y-b.bottom];
  }):[...svg.querySelectorAll('[data-part="output"] .wire-core')].map(start);
  return {width:b.width,height:b.height,scale:Math.hypot(matrix.a,matrix.b),
    outputs};
}

async function exercise(browser, file, project, mobile, png, makeCopy, capture) {
  const context=await browser.newContext({...contextOptions(mobile),offline:true,reducedMotion:'reduce'});
  const activate=element=>mobile?element.tap():element.click();
  try {
    await seed(context,project);const page=await context.newPage();page.setDefaultTimeout(12000);
    await openWorkbench(page,file);
    const layout=page.frameLocator('#layout-frame');
    const materials=layout.locator('#materials-dialog');
    if (!await layout.locator('#open-materials').isVisible()) await activate(layout.locator('#configuration > summary'));
    await activate(layout.locator('#open-materials'));
    assert.deepEqual(await materialFeatures(materials),{insulatedCable:true,crimpSleeve:true,ringHole:true,separateLevers:true});
    const materialImages=await materials.locator('figure img').evaluateAll(els=>els.map(e=>e.currentSrc));
    await activate(materials.locator('#close-materials'));
    await materials.waitFor({state:'hidden'});
    // The plan replaces its SVG children in the resize frame. Read the live
    // controller after layout delivery, instead of a node from the first render.
    const layoutBounds = await layout.locator('html[data-ready="live"] #plan-viewport').evaluate((viewport,selector) =>
      new Promise((done,reject) => {
        const observer=new ResizeObserver(()=>{
          observer.disconnect();
          requestAnimationFrame(()=>{
            const el=viewport.querySelector('#plan '+selector);
            if (!el) {reject(Error('布局更新後找不到 IC 機身'));return;}
            const box=el.getBBox();
            done([el.localName,box.x,box.y,box.width,box.height]);
          });
        });
        observer.observe(viewport);
      }), art);
    assert.ok(layoutBounds[3]>0 && layoutBounds[4]>0,'布局的實體尺寸 IC 外框必須存在');
    const frame=await navigate(page,'simulator',activate),face=frame.locator('#board '+art);
    await face.waitFor();const originalHref=await face.getAttribute('href');
    if(png)assert.equal(originalHref,png);else assert.match(originalHref,/^data:image\/svg\+xml/);
    if(makeCopy)await makeCopy(await face.evaluate(replacement));
    const shot=await face.screenshot(),{ink}=await rasterPixels(page,shot);
    assert.ok(png ? ink>50 : ink===0,'接線圖 IC 上的 PNG 標記像素 '+ink);
    if(capture)await capture(page);
    const rocker=await visibleWallSwitch(frame.locator('#board [data-wall-switch] image'));
    const geometry=()=>face.evaluate(icGeometry);
    const bounds=await geometry();
    const verifyPins=b=>{
      assert.equal(b.outputs.length,3);
      assert.ok(b.outputs.every(([x,y])=>x>0&&x<b.width&&Math.abs(y)<1),JSON.stringify(b));
    };
    verifyPins(bounds);
    if(!mobile){
      await activate(frame.locator('#circuit-zoom-in'));await page.waitForFunction(()=>document.getElementById('simulator-frame').contentDocument.querySelector('#circuit-zoom-value').textContent==='110%');
      const bigger=await geometry();assert.ok(Math.abs(bigger.width/bounds.width-1.1)<.02);verifyPins(bigger);
      await activate(frame.locator('#circuit-fit-view'));
    } else assert.ok(Math.abs(bounds.scale-1)<.01,'手機圖面維持實際大小');
    const switchOn=()=>page.evaluate(()=>LightingProjectHost.get().layout.powerOn);
    const before=await switchOn(), wires=await page.evaluate(()=>LightingProjectHost.get().layout.wires);
    const toggle=frame.locator('#board [data-wall-switch]');
    await activate(toggle);assert.equal(await switchOn(),!before);
    await activate(toggle);assert.equal(await switchOn(),before);
    assert.equal(await face.getAttribute('href'),originalHref,'重新繪製後圖材應保留');
    await activate(frame.locator('#board [data-context-controller]'));
    await frame.locator('#controller-dialog[open]').waitFor();
    assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.wires),wires);
    return {bounds,layoutBounds,materials:materialImages.map(digest),rocker,ink};
  } finally {await context.close();}
}

async function panelArt(browser,file,project,mobile,atlas,jpeg,makeCopy,capture) {
  const ctx=await browser.newContext({...contextOptions(mobile),offline:true});
  const act=el=>mobile?el.tap():el.click();
  try {
    await seed(ctx,project);const page=await ctx.newPage();page.setDefaultTimeout(12000);
    await openWorkbench(page,file);
    await act(page.frameLocator('#layout-frame').locator('.studio-nav a').filter({hasText:'配電盤'}));
    const frame=page.frameLocator('#panel-frame');
    const board=frame.locator('#panel-board');
    await frame.locator(mobile?'[data-mobile-device="d2"]':'#panel-board [data-part="d2"]').waitFor();
    const panelAtlas=board.locator('image[id$="material-atlas"]').first();
    const current=await panelAtlas.evaluate(el=>el.href.baseVal);
    assert.equal(digest(current),digest(atlas),'盤面沒有使用 02 目標稿的 WebP 圖材');
    const alternate=await panelAtlas.evaluate(async el=>{
      const img=new Image();img.src=el.href.baseVal;await img.decode();
      const c=document.createElement('canvas');c.width=88;c.height=252;const g=c.getContext('2d');
      g.drawImage(img,0,0,img.width/2,img.height,0,0,88,252);
      const sampled=g.getImageData(0,0,88,252).data;const levels=new Set();
      for(let i=0;i<sampled.length;i+=16)if(sampled[i+3]>200)levels.add(sampled[i]);
      if(levels.size<10)throw Error('盤面圖材沒有可見的紋理');
      g.fillStyle='#af41aa';g.fillRect(3,8,82,24);g.fillRect(3,220,82,24);
      g.fillStyle='#f3ebcf';g.fillRect(8,146,72,43);g.fillStyle='#242124';g.font='bold 26px sans-serif';g.fillText('20A',15,177);
      return c.toDataURL('image/jpeg',.98);
    });
    if(makeCopy)await makeCopy(alternate);
    const shell=mobile?frame.locator('[data-mobile-device="d2"]'):board.locator('[data-part="d2"]');
    const face=shell.locator('[data-component-face="bh-1p20"]');
    const source=face.locator(':scope > image');
    if(jpeg)assert.equal(await source.evaluate(el=>el.href.baseVal),jpeg);else assert.equal(await source.count(),0);
    const {ink,darkShare}=await rasterPixels(page,await face.screenshot());assert.ok(jpeg ? ink>10 : ink===0,'BH 正面螢幕色標像素 '+ink);
    if(!jpeg){
      const b=await face.boundingBox();assert.ok(b.height>b.width*2 && darkShare>.25,'BH 應有黑色窄殼');
      assert.match(await face.textContent(),/20\s*A/i,'應顯示定稿 BH 額定標記');
    }
    if(capture)await capture(page);
    const positions=await board.locator('[data-port^="d2:"]').evaluateAll(els=>els.map(el=>[el.dataset.port,el.getAttribute('transform')]));
    assert.ok(positions.length>=2);
    const main=mobile?frame.locator('[data-mobile-device="d1"]'):board.locator('[data-part="d1"]');
    const mainFace=main.locator('[data-component-face="main"]');
    assert.match(await mainFace.textContent(),/MAIN SWITCH/i);
    const on=()=>page.evaluate(()=>LightingProjectHost.get().panel.devices.find(d=>d.id==='d2').on);
    const before=await on();await act(shell);await frame.locator('[data-b2-device="d2"]:visible').first().waitFor();
    assert.equal(await on(),before);return {positions, mainText:await mainFace.textContent(),ink};
  } finally {await ctx.close();}
}

async function run(file, shots) {
  const html=await readFile(file,'utf8');const workspace=resolve(__dirname,'../work');await mkdir(workspace,{recursive:true});
  const temporary=await mkdtemp(join(workspace,'component-art-')),copy=join(temporary,'replacement.html'),panelCopy=join(temporary,'breaker-face.html');
  if(shots)await mkdir(shots,{recursive:true});
  const browser=await chromium.launch(), checks=[];
  const {LightingProject:P}=loadProjectModels(file),project=structuredClone(P.toStoredProject(P.createDemoProject()));
  const prototype=await readFile(resolve(__dirname,'../references/design/修正稿/02-配電盤/目標稿.html'),'utf8');
  const atlas=prototype.match(/id="panel-material-atlas" href="(data:image\/webp;base64,[^"]+)"/)[1];
  let png,jpeg;const evidence={app:digest(html),assets:{},copies:{},checks:[]};
  async function makeCopy(value){
    png=value;
    const module=/<script\b[^>]*data-project-module="shared\/wiring-component-art\.js"[^>]*>[\s\S]*?(?=<\/script>)/g;
    assert.equal([...html.matchAll(module)].length,1);
    const update='\nglobalThis.WiringComponentArt = Object.freeze({...globalThis.WiringComponentArt, controller:'+JSON.stringify(png)+'});\n';
    const source=html.replace(module,match=>match+update);await writeFile(copy,source);
    evidence.copies.controller=digest(source);evidence.assets.controller=digest(Buffer.from(png.split(',')[1],'base64'));
    if(shots)await writeFile(join(shots,'controller-raster-sample.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  async function makePanelCopy(value){
    jpeg=value;const slot=/(const frontPhotos\s*=\s*Object\.freeze\()(\{[\s\S]*?\})(\);)/g;
    assert.equal([...html.matchAll(slot)].length,1);
    const source=html.replace(slot,(_,start,existing,end)=>start+'{...'+existing+',"bh-1p20":'+JSON.stringify(jpeg)+'}'+end);
    await writeFile(panelCopy,source);const bytes=Buffer.from(jpeg.split(',')[1],'base64');
    evidence.copies.breaker=digest(source);evidence.assets.breaker=digest(bytes);
    if(shots)await writeFile(join(shots,'breaker-raster-sample.jpg'),bytes);
  }
  try {
    for(const mobile of [true,false]){
      const label=mobile?'mobile':'desktop';
      const capture=state=>shots?(page=>page.screenshot({path:join(shots,label+'-'+state+'.png')})):null;
      try{
        const original=await exercise(browser,file,project,mobile,null,png?null:makeCopy,capture('original'));
        const replaced=await exercise(browser,copy,project,mobile,png,null,capture('raster'));
        assert.deepEqual(replaced.bounds,original.bounds,'換圖不應移動端子及圖框');
        assert.deepEqual(replaced.layoutBounds,original.layoutBounds,'實體尺寸布局的 IC 外框不應改動');
        assert.deepEqual(replaced.materials,original.materials);
        const rocker=verifyUnchangedSwitch(original.rocker,replaced.rocker);
        evidence.checks.push({device:label,part:'controller',visibleRasterPixels:replaced.ink,geometry:replaced.bounds,rocker});
        console.log('PASS 8.16-D2',label,'原 SVG／單一 PNG，亮出 '+replaced.ink+' 個色標像素，三端仍對齊，IC 及開關仍能操作',rocker);checks.push(true);
      } catch(error){console.error('FAIL 8.16-D2',label,error.stack);checks.push(false);}
      try{
        const orig=await panelArt(browser,file,project,mobile,atlas,null,jpeg?null:makePanelCopy,capture('panel-original'));
        const swapped=await panelArt(browser,panelCopy,project,mobile,atlas,jpeg,null,capture('panel-raster'));
        assert.deepEqual(swapped.positions,orig.positions);assert.equal(swapped.mainText,orig.mainText);
        evidence.checks.push({device:label,part:'bh-1p20',visibleRasterPixels:swapped.ink,ports:swapped.positions});
        console.log('PASS 8.16-D2',label,'02 WebP 材質與士林 BH 正面 JPEG，端子不移，真實選取未切電');checks.push(true);
      } catch(error){console.error('FAIL 8.16-D2',label,error.stack);checks.push(false);}
    }
  } finally {
    await browser.close();for(const path of [copy,panelCopy])await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error;});await rmdir(temporary);
  }
  if(shots)await writeFile(join(shots,'source.json'),JSON.stringify(evidence,null,2)+'\n');
  return reportChecks(checks);
}

if(require.main===module)run(resolve(process.argv[2]),process.argv[3]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
