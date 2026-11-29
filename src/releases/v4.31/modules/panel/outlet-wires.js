(function (root, factory) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./model.js') : root.PanelModel,
    common ? require('../shared/neutral-wire.js') : root.NeutralWire);
  if (common) module.exports = api;
  if (root) root.PanelOutletWires = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (model, N) {
  'use strict';

  function rounded(points) {
    const clean=[points[0]];
    for (const p of points.slice(1)) if(p[0]!==clean.at(-1)[0] || p[1]!==clean.at(-1)[1]) clean.push(p);
    let d='M'+clean[0].join(' ');
    for (let i=1;i<clean.length-1;i++) {
      const a=clean[i-1], b=clean[i], c=clean[i+1];
      const ab=Math.hypot(b[0]-a[0],b[1]-a[1]), bc=Math.hypot(c[0]-b[0],c[1]-b[1]);
      const rr=Math.min(4,ab/2,bc/2);
      if ((b[0]-a[0])*(c[1]-b[1])===(b[1]-a[1])*(c[0]-b[0])) d+='L'+b.join(' ');
      else d+='L'+[b[0]-(b[0]-a[0])*rr/ab,b[1]-(b[1]-a[1])*rr/ab].join(' ')+'Q'+b.join(' ')+' '+[b[0]+(c[0]-b[0])*rr/bc,b[1]+(c[1]-b[1])*rr/bc].join(' ');
    }
    return d+'L'+clean.at(-1).join(' ');
  }

  function obstacles(panel, neutral) {
    const boxes = panel.devices.map(device => {
      const size = model.size(device);
      const ears = device.model === 'bh-1p20' ? 8 : 0;
      return {id:device.id, left:device.x - 3, right:device.x + size.width + 3,
        top:device.y - ears - 3, bottom:device.y + size.height + ears + 3};
    });
    // Keep the bottom return terminal and its engraved nameplate visible.
    boxes.push({id:'load', left:neutral.x - 12, right:neutral.x + 64,
      top:neutral.y - 11, bottom:neutral.y + 10});
    return boxes;
  }

  function overlap(a, b, low, high) {
    return Math.max(0, Math.min(Math.max(a, b), high) - Math.max(Math.min(a, b), low));
  }

  function crossingCost(lane, portX, depart, shelf, boxes) {
    let cost = 0;
    for (const box of boxes) {
      const vertical = box.left < lane && lane < box.right ? overlap(depart, shelf, box.top, box.bottom) : 0;
      const horizontal = box.top < depart && depart < box.bottom ? overlap(portX, lane, box.left, box.right) : 0;
      if (vertical || horizontal) cost += 1000 + vertical + horizontal;
    }
    return cost;
  }

  // The service chase runs below the devices. Each lead takes a clear vertical
  // lane down to it; scoring both turns also handles a rearranged, crowded box.
  function branchRoute(panel, device, port, finish, index, boxes, usedLanes) {
    const shelf = panel.height - 8 + .7 * (index % 4);
    const depart = Math.min(shelf - 3, device.y + model.size(device).height +
      (device.model === 'bh-1p20' ? 25 : 18) + 1.4 * (index % 4));
    const relevant = boxes.filter(box => box.id !== device.id && box.bottom >= depart && box.top <= shelf);
    const gap = 2.8 + 2.5 * (index % 4);
    const candidates = new Set([port.x, finish, 6, panel.width - 6]);
    for (const box of relevant) {
      candidates.add(Math.max(6, box.left - gap));
      candidates.add(Math.min(panel.width - 6, box.right + gap));
    }
    let best = port.x, bestScore = Infinity;
    for (const x of candidates) {
      let cost = Math.abs(port.x-x) * 1.06 + Math.abs(x-finish) + crossingCost(x, port.x, depart, shelf, relevant);
      for (const used of usedLanes) {
        if (Math.abs(used-x) < 3) cost += 22;
      }
      if (cost < bestScore) { bestScore = cost; best = x; }
    }
    usedLanes.push(best);
    return [[port.x,port.y], [port.x,depart], [best,depart], [best,shelf], [finish,shelf], [finish,panel.height-2]];
  }

  function neutralRoute(panel, port, finish) {
    const bend = panel.height - 8.5;
    return [[port.x,port.y], [port.x,bend], [finish,bend], [finish,panel.height-2]];
  }

  function conductorArt(port, points, color, nColor, selected, returnId) {
    const path = rounded(points);
    if (nColor) {
      // The centre knockout is just below the return clamp, leaving no room
      // for a badge between them. Keep the clamp and its nameplate clear.
      const finish = points.at(-1)[0];
      const longRun = Math.abs(finish-port.x)>48;
      const shelf=points.at(-2),lane=points.at(-3);
      const marker=returnId && returnId!=='load:N' ? {x:(shelf[0]+lane[0])/2,y:shelf[1]-10} :
        {x:longRun?(finish+port.x)/2:port.x-38, y:points[1][1]-(longRun?13:6)};
      return '<g data-outlet-conductor="'+(returnId||'load:N')+'">'+N.svg(path,{color:nColor,lightSurface:true,marker})+'</g>';
    }
    return `<g data-outlet-conductor="${port.id}" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="${path}" transform="translate(.6 .8)" stroke="#4c5148" stroke-opacity=".34" stroke-width="3.5"/>
      ${selected ? '<path d="'+path+'" stroke="#097d88" stroke-width="5.6"/>' : ''}
      <path d="${path}" stroke="#623d31" stroke-width="3.25"/>
      <path d="${path}" stroke="${color}" stroke-width="2.45"/>
      <path d="${path}" transform="translate(-.3 -.3)" stroke="#efb896" stroke-opacity=".78" stroke-width=".48"/>
    </g>`;
  }

  function jacket(x, y, width) {
    const r = width / 2;
    return `<g data-outlet-jacket="" transform="translate(${x} ${y})" aria-hidden="true" pointer-events="none">
      <path d="M${-r} -2.6Q0 -4 ${r} -2.6V10q0 5 1.8 11.7q${-r} 1.4 ${-width} .7Q${-r} 15 ${-r} 10Z" fill="#33373a" stroke="#222528" stroke-width=".85"/>
      <path d="M${-r+.95} -2.2V10q0 6 1.65 11.6" fill="none" stroke="#727575" stroke-width="1.15"/>
      <path d="M${-r+2.3} -2.3V10q0 6 1.65 11.5" fill="none" stroke="#505455" stroke-width=".95"/>
      <path d="M${r-.85} -2.3V10q0 6 1.65 11.5" fill="none" stroke="#25282b" stroke-width="1.05"/>
      <path d="M${-r+.3} -2.7Q0 -4.3 ${r-.3} -2.7" fill="none" stroke="#686c6b" stroke-width=".65"/>
    </g>`;
  }

  function render(panel, ports, outletX, selectedPart, branchQuantities, nColor='white') {
    const assigned = branchQuantities || new Set(Object.values(panel.assignments));
    const leads = panel.devices.filter(d => d.kind === 'branch' && assigned.has(d.id))
      .map(device => ({device, port:ports.get(device.id + ':out')}));
    const contacts = new Map();
    if (!leads.length) return {inside:'', outside:'', hasCable:false, contacts};

    const neutral = ports.get('load:N');
    const returns=new Set(leads.map(({device}) => model.branchReturn(panel,device.id)).filter(Boolean));
    for (const returnId of returns) {
      const port=ports.get(returnId);
      if (port) leads.push({port,returnId});
    }
    leads.sort((a,b) => a.port.x-b.port.x || a.port.y-b.port.y || a.port.id.localeCompare(b.port.id));
    const boxes = obstacles(panel, neutral), usedLanes = [];
    const width = Math.min(12, 2.6 * leads.length + 1.8);
    const spread = width - 3.2;
    const art = leads.map(({device, port, returnId}, index) => {
      const finish = outletX + spread * (leads.length===1 ? 0 : index / (leads.length-1) - .5);
      const owner=device || panel.devices.find(d=>port.id.startsWith(d.id+':'));
      const points = owner ? branchRoute(panel, owner, port, finish, index, boxes, usedLanes) : neutralRoute(panel, port, finish);
      const color = device ? '#a85840' : N.style(nColor).outline;
      contacts.set(port.id, {connected:true, approach:'bottom', wireColor:color, nColor:device?undefined:nColor});
      const selected = Boolean(device && device.id === selectedPart);
      return {selected, svg:conductorArt(port, points, color, device?undefined:nColor, selected, returnId)};
    });
    // Keep the highlighted conductor readable where several leads enter a sleeve.
    art.sort((a,b) => Number(a.selected) - Number(b.selected));
    return {hasCable:true, contacts, outside:jacket(outletX, panel.height, width),
      inside:'<g aria-hidden="true" pointer-events="none">' + art.map(item => item.svg).join('') + '</g>'};
  }

  return Object.freeze({render, rounded});
});
