// Read the centre of the visible paint, including every containing iframe.
// Return null while a dialog, another control or a page transition covers it.
function hitPoint(element, selector) {
  const painted = selector ? element.querySelector(selector) : element;
  if (!painted || !element.isConnected || element.matches(':disabled,[aria-disabled="true"]')) return null;
  const box = painted.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  let x = box.left + box.width / 2, y = box.top + box.height / 2;
  let doc = element.ownerDocument;
  if (!element.contains(doc.elementFromPoint(x, y))) return null;
  for (let frame = doc.defaultView.frameElement; frame; frame = doc.defaultView.frameElement) {
    const outer = frame.getBoundingClientRect();
    x += outer.left + frame.clientLeft;
    y += outer.top + frame.clientTop;
    doc = frame.ownerDocument;
    if (doc.elementFromPoint(x, y) !== frame) return null;
  }
  return {x,y};
}

async function activateVisible(control, mobile, paintedPart) {
  const page = control.page();
  // Four seconds is the smallest existing interaction deadline in these
  // suites. Sampling may repeat during a redraw; the device input never does.
  const deadline = Date.now() + 4000;
  // Navigation can start from a branch card deep in a scrolling panel.
  // Captions and terminals, by contrast, must accept a tap where they are drawn.
  if (!paintedPart) await control.scrollIntoViewIfNeeded({timeout:4000});
  let previous = null;
  while (Date.now() < deadline) {
    const current = await control.evaluate(hitPoint, paintedPart, {timeout:Math.max(1,deadline-Date.now())});
    if (current && previous && Math.abs(current.x-previous.x) <= 0.5 && Math.abs(current.y-previous.y) <= 0.5) {
      if (mobile) await page.touchscreen.tap(current.x,current.y);
      else await page.mouse.click(current.x,current.y);
      return;
    }
    previous = current;
    await page.evaluate(remaining=>new Promise(resolve=>{
      const limit=setTimeout(resolve,remaining);
      requestAnimationFrame(()=>{clearTimeout(limit);resolve();});
    }),Math.max(1,deadline-Date.now()));
  }
  const blocked=await control.evaluate((element, selector)=>{
    const node=selector?element.querySelector(selector):element;
    if (!node) return '畫面部位不存在';
    const r=node.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
    const hit=node.ownerDocument.elementFromPoint(x,y);
    return JSON.stringify({x:Math.round(x),y:Math.round(y),hit:hit?.outerHTML.slice(0,150)});
  },paintedPart,{timeout:250});
  throw Error('控制項未在可見位置穩定接收輸入：' + control + ' ' + blocked);
}

module.exports = {activateVisible};
