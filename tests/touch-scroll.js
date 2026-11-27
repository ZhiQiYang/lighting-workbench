// Track the scroll started by this finger. A visible lamp can still be moving
// under the finger after touchEnd; waiting one paint does not settle a fling.
async function swipeToRest(scroller, client, {x, from, to, steps}) {
  const monitor = await scroller.evaluateHandle(node => {
    const original = node.scrollTop;
    let lifted = false, resolve;
    const finished = new Promise(done => { resolve = done; });
    const lift = () => { lifted = true; };
    const end = event => {
      if (lifted && event.target === node && node.scrollTop !== original) resolve(true);
    };
    node.addEventListener('touchend', lift, {capture:true, once:true, passive:true});
    node.addEventListener('scrollend', end, {passive:true});
    return {finished, dispose() {
      node.removeEventListener('touchend', lift, true);
      node.removeEventListener('scrollend', end);
    }};
  });
  const dispatch = (type,y) => client.send('Input.dispatchTouchEvent',{
    type,touchPoints:type === 'touchEnd' ? [] : [{x,y,radiusX:4,radiusY:4,force:1}]
  });
  try {
    await dispatch('touchStart', from);
    for (let i=1;i<=steps;i++) await dispatch('touchMove', from + (to-from)*i/steps);
    await dispatch('touchEnd');
    await monitor.evaluate(async observer => {
      let timer;
      try {
        await Promise.race([observer.finished,new Promise((_,reject) => {
          timer=setTimeout(()=>reject(Error('手指已放開，捲動區未回報本次移動的 scrollend')),4000);
        })]);
      } finally {clearTimeout(timer);}
    });
  } finally {
    await monitor.evaluate(observer=>observer.dispose());
    await monitor.dispose();
  }
}
module.exports={swipeToRest};
