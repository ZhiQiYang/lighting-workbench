'use strict';

const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

async function until(read, label) {
  const deadline = Date.now()+35000;
  let cause;
  while (Date.now()<deadline) {
    try { const value = await read(); if (value) return value; } catch (error) { cause=error; }
    await sleep(200);
  }
  throw Error('Timed out waiting for '+label+(cause?' ('+cause.message+')':''));
}

async function main() {
  const target = new URL(process.env.PAGE_URL);
  if (target.protocol!=='https:' && !['127.0.0.1','localhost'].includes(target.hostname)) throw Error('Expected an HTTPS Pages URL');
  target.searchParams.set('verify',process.env.GITHUB_SHA || 'local');
  const profile=mkdtempSync(join(tmpdir(),'mobile-example-'));
  const chrome=spawn(process.env.CHROME_BIN || 'google-chrome',[
    '--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking',
    '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
  ],{stdio:'ignore'});
  const done=once(chrome,'exit').catch(()=>{});
  let websocket;
  try {
    const port=await until(()=>readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0],'Chrome');
    const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    websocket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
    await once(websocket,'open');
    let next=0;
    const requests=new Map();
    websocket.addEventListener('message',({data})=>{
      const msg=JSON.parse(data), pending=requests.get(msg.id);
      if (!pending) return;
      requests.delete(msg.id);
      if (msg.error) pending.reject(Error(msg.error.message)); else pending.resolve(msg.result);
    });
    function call(method,params={}) {
      return new Promise((resolve,reject)=>{
        const id=++next;
        requests.set(id,{resolve,reject});
        websocket.send(JSON.stringify({id,method,params}));
      });
    }
    function evaluate(expression) {
      return call('Runtime.evaluate',{expression,returnByValue:true}).then(reply=>{
        if(reply.exceptionDetails) throw Error(reply.exceptionDetails.text);
        return reply.result.value;
      });
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
    await call('Emulation.setTouchEmulationEnabled',{enabled:true});
    await call('Page.navigate',{url:target.href});
    const initial = await until(()=>evaluate(`(() => {
      const f=document.querySelector('#layout-frame'), doc=f?.contentDocument;
      const lamp=doc?.querySelector('#plan [data-item^="lamp:"]');
      const nav=[...(doc?.querySelectorAll('.studio-nav a') || [])].find(a=>a.textContent.includes('接線圖') && a.getBoundingClientRect().width>0);
      if (!lamp || !nav || !f.getBoundingClientRect().width || innerWidth!==390) return false;
      nav.click();return {width:innerWidth,lamps:doc.querySelectorAll('#plan [data-item^="lamp:"]').length};
    })()`),'visible mobile layout and wiring navigation');
    const wiring = await until(()=>evaluate(`(() => {
      const frame=document.querySelector('#simulator-frame');
      const board=frame?.contentDocument?.querySelector('#board');
      if (!board || frame.hidden || !board.getBoundingClientRect().width) return false;
      const lamps=board.querySelectorAll('[data-edit-lamp]');
      return lamps.length && {lamps:lamps.length};
    })()`),'rendered wiring board');
    console.log('Mobile production app loaded at '+initial.width+'px; layout lamps '+initial.lamps+', wiring lamps '+wiring.lamps+'.');
  } finally {
    websocket?.close();
    chrome.kill();
    await done;
    rmSync(profile,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
