const assert=require('node:assert/strict');
const {navigate}=require('./verify-review-unassigned');
const {gesture,point,moveScroller}=require('./verify-review-wiring-touch-mode');
const tap=n=>n.tap();
const terminal=(frame,id)=>frame.locator('#board .terminal[data-group="'+id+'"][data-terminal="a"]');
const wires=page=>page.evaluate(()=>LightingProjectHost.get().layout.wires);
const joins=(w,a,b)=>[w.from,w.to].includes(a)&&[w.from,w.to].includes(b);
const jump=(wires,a,b)=>wires.some(w=>joins(w,'lamp:'+a+':a','lamp:'+b+':a'));

async function wiringSwipe({page,client,record,shot}) {
  const frame=await navigate(page,'simulator',tap),before=await wires(page);
  const pane=frame.locator('.phone-circuit-scroll');
  const data=await frame.locator('#board').evaluate(svg=>{
    const lamps=[...svg.querySelectorAll('.terminal[data-terminal="a"]')].map(el=>{
      const r=(el.querySelector('circle.hit-area,circle')||el).getBoundingClientRect();
      return {id:el.dataset.group,x:r.x+r.width/2,y:r.y+r.height/2};
    });
    const project=parent.LightingProjectHost.get();
    const output=id=>{
      const a='lamp:'+id+':a',wire=project.layout.wires.find(w=>w.from===a||w.to===a);
      return wire && (wire.from===a?wire.to:wire.from);
    };
    const pairs=lamps.flatMap(lower=>lamps.filter(upper=>lower.y-upper.y>35 &&
        ['ic:blue','ic:yellow'].every(color=>[output(lower.id),output(upper.id)].includes(color)))
      .map(upper=>({from:lower.id,to:upper.id,distance:Math.hypot(upper.x-lower.x,upper.y-lower.y)})));
    pairs.sort((a,b)=>a.distance-b.distance);
    return pairs[0];
  });
  assert.ok(data,'須有相鄰且實接藍、黃輸出的兩個 A 端');
  const {from,to}=data;
  const destination='.terminal[data-group="'+to+'"][data-terminal="a"]';
  await moveScroller(terminal(frame,from),destination);
  // Both pins must be hittable with unused scroll range. Centring a pair
  // near the final row can already put a six-lamp drawing at its lower stop.
  await pane.evaluate((el,id)=>{
    const node=el.querySelector('.terminal[data-group="'+id+'"][data-terminal="a"]');
    const r=node.getBoundingClientRect();
    el.scrollTop+=r.y+r.height/2-(el.getBoundingClientRect().bottom-58);
  },from);
  const a=await point(terminal(frame,from)),b=await point(terminal(frame,to));
  const scroll=()=>pane.evaluate(n=>n.scrollTop);
  const initial=await scroll(),maximum=await pane.evaluate(n=>n.scrollHeight-n.clientHeight);
  assert.ok(maximum-initial>30,'手指滑動前須留出可捲動空間 '+initial+'/'+maximum);
  const countBefore=before.length;
  assert.equal(jump(before,from,to),false);
  await gesture(client,a,b,0,14);
  await pane.evaluate(el=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
  const after=await wires(page),offset=await scroll();
  await shot('swiped');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!window.LightingProjectHost);
  const reopened=await wires(page);
  record('跨不同現場輸出滑動並重新開啟',{from,to,start:a,end:b,scrollBefore:initial,scrollAfter:offset,maximum,countBefore,
    countAfter:after.length,countReopened:reopened.length,jumperAfter:jump(after,from,to),jumperReopened:jump(reopened,from,to)});
  assert.ok(!jump(reopened,from,to),'查看滑動造成新的跨燈跳線，重新開檔後仍然存在');
  assert.deepEqual(after,before);assert.deepEqual(reopened,before);
  assert.ok(offset>initial,'由下方腳往上滑必須原生捲動畫布');
}

async function intentionalWiring({page,client,record,shot}) {
  let frame=await navigate(page,'simulator',tap);
  const before=await wires(page);
  const more=frame.locator('#wiring-tools'),notice=frame.locator('#demo-notice');
  await more.tap();await frame.locator('#sample-wiring').tap();
  const mode=frame.locator('#touch-wiring-mode');
  if(!await mode.count()){
    await shot('demo');throw Error('有示範接線，但手機沒有可明確開關的接線模式');
  }
  await notice.waitFor();
  async function connectTo(color){
    await mode.tap();assert.equal(await mode.getAttribute('aria-pressed'),'true');
    for(const pin of [terminal(frame,'g4'),frame.locator('#controller .port[data-source="'+color+'"]').first()]){
      await moveScroller(pin);await gesture(client,await point(pin));
    }
  }
  const branch=frame.locator('#board .wire-hit[data-net-tap="lamp:g4:a"],#board .wire-hit[data-wire="g4:a"]').first();
  const demoBefore=await branch.getAttribute('aria-label');
  assert.match(demoBefore,/藍/);
  await connectTo('white');
  const demoAfter=await branch.getAttribute('aria-label');
  assert.match(demoAfter,/白/,'示範圖應畫出燈具 4 A 端的新實際導線');
  assert.deepEqual(await wires(page),before,'示範操作寫到正式接線');
  await shot('demo');
  await frame.locator('#demo-undo').tap();await notice.waitFor({state:'hidden'});
  assert.deepEqual(await wires(page),before);
  if(await mode.getAttribute('aria-pressed')==='true')await mode.tap();
  await connectTo('blue');
  const after=await wires(page);
  const others=ws=>ws.filter(w=>![w.from,w.to].includes('lamp:g4:a'));
  assert.ok(before.some(w=>joins(w,'lamp:g4:a','ic:white')));
  assert.ok(after.some(w=>joins(w,'lamp:g4:a','ic:blue')));assert.deepEqual(others(after),others(before));
  await page.reload({waitUntil:'domcontentloaded'});frame=await navigate(page,'simulator',tap);
  assert.deepEqual(await wires(page),after);
  await frame.locator('[data-history-undo]').tap();
  assert.deepEqual(await wires(page),before);
  record('示範與正式接線',{demoBefore,demoAfter,realBefore:'ic:white',realAfter:'ic:blue',reopened:'ic:blue',undo:'ic:white',wireCount:after.length});
}
module.exports={wiringSwipe,intentionalWiring};
