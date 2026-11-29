// Wait for this scrollport to stop moving after the native finger is lifted.
// Some Chromium builds defer scrollend until the next touch.
async function swipeToRest(scroller, client, {x, from, to, steps}) {
  const gesture = await scroller.evaluateHandle(node => {
    const start = [node.scrollLeft, node.scrollTop];
    let lifted = false;
    const lift = event => { if (event.isTrusted) lifted = true; };
    node.addEventListener('touchend', lift, {capture:true, passive:true});
    return {
      waitForRest() {
        return new Promise((resolve, reject) => {
          let left = start[0], top = start[1], stableFrames = 0, frame;
          let moved = false;
          const timer = setTimeout(() => {
            cancelAnimationFrame(frame);
            reject(Error('手勢後捲動區未穩定：' + JSON.stringify({start,left,top,moved,lifted,stableFrames})));
          }, 4000);
          function sample() {
            const nextLeft = node.scrollLeft, nextTop = node.scrollTop;
            if (nextLeft !== left || nextTop !== top) {
              moved = true;
              stableFrames = 0;
              left = nextLeft;
              top = nextTop;
            } else if (lifted && moved) {
              stableFrames++;
            }
            if (stableFrames >= 6) {
              clearTimeout(timer);
              resolve();
            } else {
              frame = requestAnimationFrame(sample);
            }
          }
          frame = requestAnimationFrame(sample);
        });
      },
      dispose() { node.removeEventListener('touchend', lift, true); }
    };
  });
  const dispatch = (type,y) => client.send('Input.dispatchTouchEvent',{
    type,touchPoints:type === 'touchEnd' ? [] : [{x,y,radiusX:4,radiusY:4,force:1}]
  });
  try {
    await dispatch('touchStart', from);
    for (let i=1;i<=steps;i++) await dispatch('touchMove', from + (to-from)*i/steps);
    await dispatch('touchEnd');
    await gesture.evaluate(observer => observer.waitForRest());
  } finally {
    await gesture.evaluate(observer => observer.dispose());
    await gesture.dispose();
  }
}
module.exports={swipeToRest};
