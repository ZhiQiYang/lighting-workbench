(function (root, factory) {
  'use strict';
  const materials = typeof module === 'object' && module.exports ? require('./materials.js') : root.PanelMaterials;
  const api = factory(materials);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PanelEnclosureArt = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (materials) {
  'use strict';

  const railHeight = 35;
  const escape = value => String(value).replace(/[&<>"']/g, character => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[character]);
  const definitions = `<defs>
    <linearGradient id="pe-paint" x1=".06" y1="0" x2=".82" y2="1"><stop stop-color="#f6f4eb"/><stop offset=".24" stop-color="#e6e3d9"/><stop offset=".66" stop-color="#c9c6bb"/><stop offset="1" stop-color="#b7b5ad"/></linearGradient>
    <linearGradient id="pe-tray" x2=".65" y2="1"><stop stop-color="#aeaea5"/><stop offset=".16" stop-color="#e5e3d8"/><stop offset=".55" stop-color="#d5d4cb"/><stop offset="1" stop-color="#b3b5ad"/></linearGradient>
    <linearGradient id="pe-plate" x1=".04" y1=".02" x2=".93" y2="1"><stop stop-color="#deded5"/><stop offset=".22" stop-color="#dadbd3"/><stop offset=".56" stop-color="#cccfc8"/><stop offset=".8" stop-color="#d5d7cf"/><stop offset="1" stop-color="#c3c6bd"/></linearGradient>
    <linearGradient id="pe-zinc" x1=".02" y1="0" x2="1" y2=".63"><stop stop-color="#faf9ef"/><stop offset=".16" stop-color="#c5c7c3"/><stop offset=".35" stop-color="#e2e4e1"/><stop offset=".55" stop-color="#afb5b6"/><stop offset=".75" stop-color="#e4e6e3"/><stop offset="1" stop-color="#afb3ae"/></linearGradient>
    <linearGradient id="pe-channel" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#e7eae7"/><stop offset=".07" stop-color="#aeb5b5"/><stop offset=".13" stop-color="#fbfcf5"/><stop offset=".19" stop-color="#8e989b"/><stop offset=".25" stop-color="#656f74"/><stop offset=".33" stop-color="#a5acae"/><stop offset=".54" stop-color="#d6d9d8"/><stop offset=".72" stop-color="#bfc5c6"/><stop offset=".81" stop-color="#eff1ec"/><stop offset=".86" stop-color="#949d9f"/><stop offset=".91" stop-color="#fafbf5"/><stop offset="1" stop-color="#9ba1a1"/></linearGradient>
    <linearGradient id="pe-stamped" x1=".15" y1="0" x2=".8" y2="1"><stop stop-color="#727a76"/><stop offset=".4" stop-color="#aeb4ac"/><stop offset="1" stop-color="#f1f1e6"/></linearGradient>
    <linearGradient id="pe-outlet-rubber" x1=".1" y1="0" x2=".83" y2="1"><stop stop-color="#88918f"/><stop offset=".16" stop-color="#5a6261"/><stop offset=".38" stop-color="#333b3c"/><stop offset=".72" stop-color="#202626"/><stop offset="1" stop-color="#424a49"/></linearGradient>
    <linearGradient id="pe-darken-top" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#363731" stop-opacity=".52"/><stop offset=".36" stop-color="#363731" stop-opacity=".19"/><stop offset="1" stop-color="#363731" stop-opacity="0"/></linearGradient>
    <linearGradient id="pe-darken-left" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#3f403a" stop-opacity=".42"/><stop offset=".4" stop-color="#3f403a" stop-opacity=".15"/><stop offset="1" stop-color="#3f403a" stop-opacity="0"/></linearGradient>
    <linearGradient id="pe-insulator" x2=".74" y2="1"><stop stop-color="#5d5c57"/><stop offset=".18" stop-color="#4a4843"/><stop offset=".55" stop-color="#393735"/><stop offset=".84" stop-color="#292827"/><stop offset="1" stop-color="#181918"/></linearGradient>
    <linearGradient id="pe-cage" x1="0" y1="0" x2=".77" y2="1"><stop stop-color="#c7ae75"/><stop offset=".22" stop-color="#f1dfae"/><stop offset=".45" stop-color="#b49d6f"/><stop offset=".68" stop-color="#cfb985"/><stop offset="1" stop-color="#8e7852"/></linearGradient>
    <radialGradient id="pe-bolt" cx=".32" cy=".2" r=".86"><stop stop-color="#fcfaf1"/><stop offset=".4" stop-color="#d9dcd7"/><stop offset=".68" stop-color="#b2b8b6"/><stop offset=".88" stop-color="#747c7b"/><stop offset="1" stop-color="#aeb6b3"/></radialGradient>
  </defs>`;

  function fastener(x, y, radius, angle) {
    return `<g transform="translate(${x} ${y}) scale(${radius})">
      <ellipse cx=".18" cy=".33" rx="1.13" ry="1.04" fill="#40443f" opacity=".38"/>
      <circle r="1.11" fill="url(#pe-zinc)" stroke="#737974" stroke-width=".1"/>
      <circle r=".86" fill="url(#pe-bolt)" stroke="#757d7b" stroke-width=".09"/>
      <path d="M-.61 -.4Q-.39 -.77 .19 -.69" fill="none" stroke="#fffef4" stroke-width=".09"/>
      <g transform="rotate(${angle})"><path d="M-.15 -.59H.14L.2 -.19 .57 -.15V.13L.17 .2 .13 .58H-.14L-.19 .17 -.59 .13V-.14L-.19 -.19Z" fill="#555953" stroke="#73776d" stroke-width=".045"/><path d="M-.54 .105H-.17L-.11 .52M.12 -.52V-.16L.53 -.105" fill="none" stroke="#e3e5da" stroke-width=".055"/></g>
    </g>`;
  }

  // Pressed cable knockouts stay attached to the back wall by two small bridges.
  function knockout(x, y, r) {
    return `<g transform="translate(${x} ${y})"><circle cy=".48" r="${r}" fill="none" stroke="#f9f9ee" stroke-width=".93" opacity=".83"/>
      <circle r="${r}" fill="none" stroke="#8c948a" stroke-width=".86" stroke-dasharray="${r * Math.PI - 3} 3" transform="rotate(36)"/>
      <path d="M${-r + 1.2} 0a${r - 1.2} ${r - 1.2} 0 0 1 ${r-1.2} ${-r+1.2}" fill="none" stroke="#8d948b" stroke-opacity=".32" stroke-width="1.05"/>
    </g>`;
  }

  // The pressed discs sit on the bottom wall, seen obliquely from the front.
  // Two bridges interrupt the stamped seam while the disc is still in place.
  function bottomKnockout() {
    return `<ellipse cy=".8" rx="12.9" ry="4.45" fill="#f7f6eb"/>
      <ellipse rx="12.8" ry="4.4" fill="#919589"/>
      <ellipse cy="-.12" rx="11.8" ry="3.5" fill="url(#pe-tray)"/>
      <path d="M-9.9 -.9a10.5 2.7 0 0 1 16.6-1.35" fill="none" stroke="#faefe1" stroke-width=".6"/>
      <path d="M-11.8 1.15l2 1.13m18.6-4.9 2.3 .88" fill="none" stroke="#d9dbcc" stroke-width="1.7"/>`;
  }

  function outletBack(panel, centers, active) {
    return Object.entries(centers).map(([position, x]) => {
      const open = position === active;
      const hardware = open ? `<ellipse cx=".7" cy="1.65" rx="17.9" ry="8.35" fill="#424840" opacity=".4"/>
        <ellipse cy=".3" rx="17" ry="8" fill="url(#pe-zinc)" stroke="#74796e" stroke-width=".65"/>
        <ellipse rx="15.9" ry="7.7" fill="url(#pe-outlet-rubber)" stroke="#232a29" stroke-width=".75"/>
        <path d="M-14 -.9c.9-4.65 14.6-8.55 25.5-3.18" fill="none" stroke="#a2a7a0" stroke-width=".85" stroke-linecap="round"/>
        <ellipse cy=".2" rx="12.25" ry="5.4" fill="#101516" stroke="#232a29" stroke-width=".65"/>
        <path d="M-11.3 1.4c1.4-4.75 15.9-6.65 22.3-1.06" fill="none" stroke="#080d0e" stroke-width="1.1"/>` : bottomKnockout();
      return `<g aria-hidden="true" pointer-events="none" data-outlet-hardware="${open ? 'grommet' : 'knockout'}" transform="translate(${x} ${panel.height})">${hardware}</g>`;
    }).join('');
  }

  function outletFront(panel, centers, active, hasCable) {
    // Leave the cable in front of the near edge when it emerges on the outside.
    const lip = hasCable
      ? 'M-15.8 .15c1.1 2.7 3.75 4.28 7.95 5.36l-.35 2.04C-12.85 6.4-15.7 4.18-15.8 .15ZM15.8 .15c-1.1 2.7-3.75 4.28-7.95 5.36l.35 2.04C12.85 6.4 15.7 4.18 15.8 .15Z'
      : 'M-15.8 .15c1.04 3.3 7.9 6.1 15.8 6.1S14.7 3.4 15.8 .15c.04 4.5-7.05 8.22-15.8 8.22S-15.84 4.65-15.8 .15Z';
    // Engraving goes toward the cabinet centre at the rightmost position.
    const labelX = active === 'right' ? -28.5 : 28.5;
    return `<g aria-hidden="true" pointer-events="none" data-panel-hardware="outlet-lip" transform="translate(${centers[active]} ${panel.height})">
      <path d="${lip}" fill="url(#pe-outlet-rubber)" stroke="#292e2c" stroke-width=".4"/>
      <path d="M-14.2 2.4q2.05 2.4 5.65 3.35M10.2 5.3l2-.99" fill="none" stroke="#858e87" stroke-width=".65" stroke-linecap="round"/>
      <text x="${labelX}" y="3.1" text-anchor="middle" font-size="8.8" font-family="Microsoft JhengHei,sans-serif" font-weight="700" fill="#565d56" stroke="#eeecdf" stroke-width="1.45" paint-order="stroke">出線</text>
    </g>`;
  }

  function foldedRim(w, h) {
    // Four surfaces slope from the plane of the projecting front lip into the tray.
    return `<rect x="-9.5" y="-8.5" width="${w+20}" height="${h+19}" rx="3.3" fill="#252923"/>
      <rect x="-9.3" y="-9.3" width="${w+18.6}" height="${h+18.6}" rx="2.6" fill="url(#pe-paint)" stroke="#686b63" stroke-width=".9"/>
      <path d="M-8.1 ${h+6}V-7.9H${w+7.2}" fill="none" stroke="#f7f6ee" stroke-width="1.05"/>
      <path d="M-3.2 -3.2H${w+3.2}L${w-5} 5H5Z" fill="#77776d"/>
      <path d="M-3.2 -3.2L5 5V${h-5}L-3.2 ${h+3.2}Z" fill="#8e8e83"/>
      <path d="M${w+3.2} -3.2V${h+3.2}L${w-5} ${h-5}V5Z" fill="#e5e4d8"/>
      <path d="M-3.2 ${h+3.2}L5 ${h-5}H${w-5}L${w+3.2} ${h+3.2}Z" fill="#ecebe0"/>
      <path d="M-3.6 ${h+3.6}V-3.6H${w+3.6}" fill="none" stroke="#64645c" stroke-width=".85"/>
      <path d="M-4.8 ${h+3.2}V-4.8H${w+3}" fill="none" stroke="#eeeee3" stroke-width=".7"/>
      <path d="M-3.5 ${h+3.5}H${w+3.5}V-3.5" fill="none" stroke="#b5b6ab" stroke-width=".85"/>
      <path d="M-8 -8L-3.3 -3.3M${w+8} -8l-4.6 4.6M-8 ${h+8}l4.6 -4.6M${w+8} ${h+8}l-4.6 -4.6" opacity=".67" stroke="#8e9187" stroke-width=".55"/>`;
  }

  function box(panel) {
    const w = panel.width, h = panel.height;
    const screws = [[17,18,-17],[w-17,18,8],[17,h-16,14],[w-17,h-16,-35]]
      .map(([x,y,a]) => fastener(x,y,3.7,a)).join('');
    return `<g aria-hidden="true" pointer-events="none" data-panel-hardware="enclosure">
      <rect x="-5" y="-2" width="${w+18}" height="${h+15}" rx="4.5" fill="#05080b" opacity=".65"/>
      ${foldedRim(w,h)}
      <rect x="4.5" y="4.5" width="${w-9}" height="${h-9}" fill="url(#pe-tray)" stroke="#b3b5a9" stroke-width=".9"/>
      <rect x="11.3" y="12.1" width="${w-20}" height="${h-21}" rx="2.6" fill="#71766c" opacity=".54"/>
      <rect x="9.8" y="9.8" width="${w-19.6}" height="${h-19.6}" rx="2.2" fill="url(#pe-plate)" stroke="#92998e" stroke-width=".95"/>
      <rect x="10.3" y="10.3" width="${w-20.6}" height="${h-20.6}" rx="1.7" fill="url(#panel-zinc-grain)" opacity=".26"/>
      <path d="M10.5 ${h-12}V12q0 -1.5 1.6 -1.5H${w-12}" fill="none" stroke="#f4f4e7" stroke-opacity=".82" stroke-width=".75"/>
      ${knockout(w*.17,33,12.5)}${knockout(w*.83,33,12.5)}
      ${screws}
      <rect x="4.7" y="4.5" width="${w-9.4}" height="14" fill="url(#pe-darken-top)"/>
      <rect x="4.7" y="4.5" width="11" height="${h-9}" fill="url(#pe-darken-left)"/>
      ${supplyBase(w/2,22)}
      </g>`;
  }

  function supplyBase(cx, y) {
    const drawing = `<rect x="-52" y="-14.5" width="106" height="32" rx="2.4" fill="#6b6b62" opacity=".47"/>
      <path d="M-53 -8h4v-6l1.3-1.3h95.4L49 -14v6h4v17h-4v5l-1.3 1.3h-95.4L-49 14V9h-4Z" fill="url(#pe-insulator)" stroke="#353532" stroke-width=".8"/>
      <path d="M-47 -13.9h94M-47 13.8h94" stroke="#85837a" stroke-width=".8"/>
      ${[-42,-14,14,42].map(x => `<g data-art-detail="barrier-fin"><path d="M${x-1.8} -12.65l2-1.45 2 .85v25.9l-2 1.45-2-.55z" fill="#171c1d" stroke="#676a62" stroke-width=".45"/>
        <path d="M${x-1.8} -12.65l2-1.45v26.1l-2 1.55z" fill="#4a4b44"/><path d="M${x+.2} -13.85v25.7" stroke="#787970" stroke-width=".35"/></g>`).join('')}
      <path d="M-43 -9v18m28-20v23m28-23v23m28-21v18" stroke="#a29d8e" stroke-opacity=".72" stroke-width=".75"/>
      ${fastener(-49,0,2.75,15)}${fastener(49,0,2.75,-21)}`;
    return `<g transform="translate(${cx} ${y})">${materials.face('terminal-block',-53,-16,106,33,drawing)}</g>`;
  }

  function fixedPortBody(port) {
    const incoming = port.deviceId === 'supply';
    const tag = incoming ? escape(port.label) : '燈具回線 N';
    const color = port.id === 'supply:L' ? '#aa5147' : port.id === 'supply:PE' ? '#57785a' : '#53738b';
    const topTag = incoming
      ? `<rect x="-8.4" y="-15.5" width="16.8" height="7.6" rx=".45" fill="#eee9d9" stroke="#8c8b7a" stroke-width=".35"/><path d="M-8 -15.1h2.1v6.8H-8Z" fill="${color}"/><text x=".9" y="-9.1" text-anchor="middle" fill="#252926" font-family="Consolas,monospace" font-size="7" font-weight="700">${tag}</text>`
      : `<rect x="13" y="-5.2" width="49" height="10.8" rx=".7" fill="#eeede3" stroke="#a4a69a" stroke-width=".55"/><path d="M13.6 -4.6h2.3v9.4h-2.3Z" fill="${color}"/><text x="18" y="3.15" fill="#2f3632" font-size="7.4" font-weight="650">${tag}</text>`;
    return `<g aria-hidden="true" pointer-events="none" data-panel-hardware="fixed-terminal">
      ${incoming ? '' : '<rect x="-10.2" y="-8.7" width="21.3" height="19.3" rx="1.6" fill="#697069" opacity=".48"/>'}
      <rect x="-10.4" y="-8.65" width="20.8" height="18.5" rx="1.3" fill="url(#pe-insulator)" stroke="#363936" stroke-width=".55"/>
      <path d="M-9.6 8.7V-7.8h18.8" fill="none" stroke="#96958a" stroke-opacity=".76" stroke-width=".75"/>
      <path d="M-7.5 -6.1h15v12.2h-15Z" fill="#171b19" stroke="#77776d" stroke-width=".65"/>
      <path d="M-5.9 -4.9l1-1h9.7l1.1 1V5.6H-5.9Z" fill="url(#pe-cage)" stroke="#71644e" stroke-width=".55"/>
      <path d="M-5.5 -4.6h10.9M-5.1 4.9h10.1" stroke="#f0dfb4" stroke-width=".5"/>
      <path d="M-3.8 7.2h7.6l1.1 2.8h-9.8Z" fill="#171a17"/><path d="M-3.4 7.6h6.8" stroke="#c1a16e" stroke-width=".8"/>
      ${topTag}</g>`;
  }

  function visualRailHeight(rail, panel) {
    if (!panel) return railHeight;
    let half = Math.min(railHeight/2, panel.height - rail.y - 1);
    for (const other of panel.rails || []) {
      if (rail.id === other.id || rail.x >= other.x + other.length || other.x >= rail.x + rail.length) continue;
      half = Math.min(half, Math.abs(other.y - rail.y)/2 - .4);
    }
    for (const d of panel.devices || []) {
      if (d.model !== 'bh-1p20' || rail.x >= d.x + 25 || d.x >= rail.x + rail.length) continue;
      const gap = Math.max(d.y - 8 - rail.y, rail.y - d.y - 103);
      half = Math.min(half, gap);
    }
    return Math.max(8, 2 * half);
  }

  // Reference geometry: Phoenix Contact NS 35/7,5 PERF, item 0801733.
  // Top-hat profile, 35 × 7.5 mm, with 15 × 6.2 mm slots on a 25 mm pitch.
  function rail(r, ui, panel) {
    const l = r.length, h = visualRailHeight(r, panel);
    const count = Math.max(1, Math.floor((l-20)/25) + 1);
    const first = (l - (count-1)*25) / 2;
    let slots = '';
    for (let i=0; i<count; i++) {
      const x = first + 25*i;
      slots += `<rect data-mounting-slot="" x="${x-7.5}" y="14.4" width="15" height="6.2" rx="3.1" fill="#78807c" stroke="#e8ede7" stroke-width=".7"/>
        <rect x="${x-7.2}" y="15.2" width="14.4" height="5.1" rx="2.45" fill="#a2a69c"/>`;
      if (i===0 || i===count-1) slots += fastener(x,17.5,4,i===0?24:-12);
    }
    const selected = ui?.selectedRail === r.id;
    const title = '安裝導軌，' + l + ' mm';
    const profile = `
        <path d="M1 2.2h${l}v35H1Z" fill="#777c72" opacity=".38"/>
        <path d="M0 0h${l}v35H0Z" fill="url(#pe-channel)" stroke="#899190" stroke-width=".65"/>
        <rect x=".5" y=".65" width="${l-1}" height="33.5" fill="url(#panel-zinc-grain)" opacity=".25"/>
        <path d="M0 .7h${l}M0 4h${l}M0 28.7h${l}M0 31.2h${l}" fill="none" stroke="#f6f8f1" stroke-width=".63"/>
        <path d="M0 5h${l}M0 7.7h${l}M0 27.5h${l}M0 34.5h${l}" fill="none" stroke="#727b7f" stroke-width=".6"/>
        <g data-art-detail="formed-flange">
          <path d="M0 3.7h${l}v2.8H0zM0 28.7h${l}v2H0z" fill="#65747a" opacity=".69"/>
          <path d="M0 6.6h${l}M0 26.85h${l}" fill="none" stroke="#f0f3eb" stroke-opacity=".91" stroke-width=".68"/>
          <path d="M0 8.55h${l}M0 26.15h${l}" fill="none" stroke="#707c7d" stroke-opacity=".76" stroke-width=".52"/>
        </g>
        ${slots}
        <path d="M.5 .6v3.6l1.5 3.9v19l-1.5 4v3M${l-.45} .45v3.7l-1.3 3.9v19l1.3 4.2v3.2" fill="none" stroke="#f5f5ed" stroke-width=".8"/>`;
    return `<g data-rail="${escape(r.id)}" role="button" tabindex="0" aria-label="${title}" transform="translate(${r.x} ${r.y-h/2})"><title>${title}</title>
      <g transform="scale(1 ${h/railHeight})">
        ${materials.face('din-rail',0,0,l,railHeight,profile)}
      </g>
      <rect x="-1" y="-.7" width="${l+2}" height="${h+1.4}" rx="1" fill="transparent"/>
      ${selected ? `<rect x="-1" y="-.7" width="${l+2}" height="${h+1.4}" rx="1.5" fill="none" stroke="#087581" stroke-width="2" pointer-events="none"/>` : ''}
      <rect class="panel-hit-light" x="-1" y="-.7" width="${l+2}" height="${h+1.4}" rx="1.5" fill="none" stroke="#087581" stroke-width="2" opacity="0" pointer-events="none"/>
    </g>`;
  }

  return Object.freeze({definitions,box,outletBack,outletFront,rail,railHeight,visualRailHeight,fixedPortBody});
});
