(function (root, factory) {
  'use strict';
  const enclosure = typeof module === 'object' && module.exports
    ? require('./enclosure-art.js') : root.PanelEnclosureArt;
  const materials = typeof module === 'object' && module.exports ? require('./materials.js') : root.PanelMaterials;
  const neutralWire = typeof module === 'object' && module.exports ? require('../shared/neutral-wire.js') : root.NeutralWire;
  const api = factory(enclosure, materials, neutralWire);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PanelTerminalArt = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (enclosure, materials, N) {
  'use strict';

  // Lighting falls from the upper left throughout the panel. The countersunk
  // holes and screwdriver recesses have the opposite bevel to a raised head.
  const defs = `<defs>
    <linearGradient id="pt-brass-top" x1="0%" y1="4%" x2="83%" y2="96%">
      <stop stop-color="#947240"/><stop offset=".15" stop-color="#f0d7a0"/><stop offset=".31" stop-color="#d9b378"/>
      <stop offset=".50" stop-color="#d0ac69"/><stop offset=".61" stop-color="#e2c88b"/><stop offset=".84" stop-color="#d1b377"/><stop offset="1" stop-color="#a58b57"/>
    </linearGradient>
    <linearGradient id="pt-brass-face" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#a6874c"/><stop offset=".25" stop-color="#c0a16b"/><stop offset=".77" stop-color="#9c7f49"/><stop offset="1" stop-color="#6f5730"/>
    </linearGradient>
    <linearGradient id="pt-neutral-base" x1="0%" y1="0%" x2="20%" y2="100%">
      <stop stop-color="#6e9caa"/><stop offset=".24" stop-color="#397487"/><stop offset=".66" stop-color="#315967"/><stop offset="1" stop-color="#183b47"/>
    </linearGradient>
    <linearGradient id="pt-steel-flat" x1="0%" y1="0%" x2="80%" y2="85%">
      <stop stop-color="#74776e"/><stop offset=".16" stop-color="#dddcd1"/><stop offset=".36" stop-color="#9b9d91"/>
      <stop offset=".56" stop-color="#c3c5b9"/><stop offset=".78" stop-color="#8b8e7f"/><stop offset="1" stop-color="#666c60"/>
    </linearGradient>
    <linearGradient id="pt-zinc-plate" x1="0%" y1="0%" x2="72%" y2="100%">
      <stop stop-color="#9f896b"/><stop offset=".17" stop-color="#d6c897"/><stop offset=".35" stop-color="#9b956a"/>
      <stop offset=".56" stop-color="#b59d89"/><stop offset=".70" stop-color="#baaa85"/><stop offset=".90" stop-color="#777453"/><stop offset="1" stop-color="#5d5748"/>
    </linearGradient>
    <radialGradient id="pt-zinc-head" cx=".31" cy=".23" r=".83">
      <stop stop-color="#f2e8ca"/><stop offset=".20" stop-color="#d2cbaa"/><stop offset=".42" stop-color="#b9ac8f"/>
      <stop offset=".62" stop-color="#b69a8c"/><stop offset=".75" stop-color="#94816c"/><stop offset=".9" stop-color="#77724e"/><stop offset="1" stop-color="#494a37"/>
    </radialGradient>
    <radialGradient id="pt-silver-head" cx=".31" cy=".23" r=".83">
      <stop stop-color="#f4f1e7"/><stop offset=".18" stop-color="#dcdbce"/><stop offset=".40" stop-color="#b9b9ab"/>
      <stop offset=".65" stop-color="#a5a69b"/><stop offset=".82" stop-color="#838777"/><stop offset="1" stop-color="#51574c"/>
    </radialGradient>
    <radialGradient id="pt-brass-head" cx=".31" cy=".23" r=".84">
      <stop stop-color="#f9e8b6"/><stop offset=".19" stop-color="#edce91"/><stop offset=".45" stop-color="#d2b276"/>
      <stop offset=".7" stop-color="#b69a61"/><stop offset=".88" stop-color="#8c7648"/><stop offset="1" stop-color="#655833"/>
    </radialGradient>
    <pattern id="pt-machine-lines" width="13" height="2.7" patternUnits="userSpaceOnUse">
      <path d="M0 .4h4.2m1.4 0H13M2 1.6h7.2" stroke="#fff1cb" stroke-width=".13" opacity=".36"/>
      <path d="M0 2.1h2.6m3.3 0H13" stroke="#6b542d" stroke-width=".15" opacity=".27"/>
    </pattern>
  </defs>`;

  function escape(value) {
    return String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
  }

  function screw(radius, finish, driver, angle) {
    // Unit design space has a radius of five. Slotted terminal screws and
    // cruciform machine screws differ even with all interaction rings hidden.
    const recess = driver === 'slot'
      ? 'M-4.45 -.76H4.45V.77H-4.45Z'
      : 'M-.60 -3.25H.66L.87 -1.36l.53 .49 1.85 .28v1.21l-1.90 .21-.53 .59-.22 1.82H-.62l-.27-1.92-.47-.49-1.87-.23V-.65l1.90-.26.53-.52Z';
    return `<g aria-hidden="true" pointer-events="none" transform="scale(${radius / 5})">
      <ellipse cx=".18" cy=".62" rx="5.05" ry="4.88" fill="#29291f" opacity=".75"/>
      <circle r="4.86" fill="url(#pt-${finish}-head)" stroke="#575547" stroke-width=".28"/>
      <path d="M-4.55 .05A4.55 4.55 0 0 1 2.54 -3.81" fill="none" stroke="#fff6da" stroke-width=".34" opacity=".72"/>
      <path d="M4.47 .15a4.5 4.5 0 0 1-5.14 4.3" fill="none" stroke="#433f32" stroke-width=".31" opacity=".82"/>
      <g transform="rotate(${angle})"><path d="${recess}" transform="translate(.13 .25)" fill="#f3e8c9"/>
      <path d="${recess}" fill="#504e40" stroke="#676552" stroke-width=".13"/>
      ${driver === 'slot'
        ? '<path d="M-4.22 -.58H4.32l-.12 .45H-4.17z" fill="#36382e"/><path d="M-3.65 .14h7.4" stroke="#85816a" stroke-width=".20"/>'
        : '<path d="M-.5-2.98l.68 1.95-.17.9-2.9-.36v-.19l1.8-.34.44-.5zM.52.15l2.46.25-.1.17-1.56.23-.62.64-.21 1.6-.16.05z" fill="#2f312a"/>'}
      </g></g>`;
  }

  function support(x, neutral) {
    const foot = neutral
      ? `<path d="M-9 1h18l2 2v18.5l-1.8 1.8H-9.1L-11 21V3Z" fill="url(#pt-neutral-base)" stroke="#29444b" stroke-width=".6"/>
         <path d="M-8.5 1.7h17L10 3.3v1.1H-10V3.3Z" fill="#829fa6"/>
         <path d="M-10 19.4h20M-9 21h4m10 0h4" fill="none" stroke="#60818b" stroke-width=".75"/> `
      : `<path d="M-8 2h16l1.5 1.3v14.2l2 1.4v3.1L10 23.2h-20l-1.5-1.2v-3.1l2-1.4V3.3Z" fill="url(#pt-steel-flat)" stroke="#696e61" stroke-width=".55"/>
         <path d="M-10.8 19.3h21.6m-19.6-2.5h17.8" stroke="#e1e1ce" stroke-width=".49"/>`;
    const mounting = neutral
      ? `<path d="M-10 6h20m-20 3h20m-20 3h20" fill="none" stroke="#315e74" stroke-width="1.5"/>`
      : `<path d="M-8.5 16.1h17l2 4.2-2.3 1.9H-9.6L-11 20.3z" fill="url(#pt-steel-flat)" stroke="#687568" stroke-width=".6"/>`;
    return `<g transform="translate(${x} 0)" data-bus-mount="${neutral ? 'insulator' : 'metal-foot'}">${foot}${mounting}
      <ellipse cx=".25" cy="20.8" rx="4" ry="2.25" fill="#28332e" opacity=".65"/>
      <g transform="translate(0 20.05) scale(1 .84)">${screw(2.65, 'silver', 'cross', -12)}</g>
      </g>`;
  }

  function bar(device, width, height) {
    const neutral = device.kind === 'neutral';
    const mark = neutral ? 'N' : 'PE';
    // The top and the narrow front face meet at y=14.7. The load conductors
    // enter the six front bores; their clamping screws lie on the top face.
    const drawing = `<g transform="scale(${width / 110} ${height / 24})">
      <path d="M4.2 7.6h101.9l3.7 2.7v10.4H6.7l-2.5-2.1Z" fill="#343a32" opacity=".37"/>
      ${support(19, neutral)}${support(91, neutral)}
      <path data-art-detail="drilled-brass" d="M2.6 6.6l2-1.7h100.9l1.9 1.8v9.7l-1.5 1.9H4.6l-2-1.5Z" fill="url(#pt-brass-top)" stroke="#82683c" stroke-width=".62"/>
      <path d="M3.1 14.6h103.8v2.7l-1.4 1.7H4.5l-1.4-1.2Z" fill="url(#pt-brass-face)"/>
      <path d="M4 7h102v7.1H4z" fill="url(#pt-machine-lines)"/>
      <path d="M4.7 5.4h100.6l1.2 1.1M3.4 7.1v6.9" fill="none" stroke="#f9e3a3" stroke-width=".52"/>
      <path d="M3.4 14.75H107" stroke="#f8dfa6" stroke-width=".49"/>
      <path d="M5.35 18.55h99.5M6 8.2h98" stroke="#624724" stroke-opacity=".55" stroke-width=".38"/>
      <path d="M105.9 7.2v6.8" stroke="#927746" stroke-width=".44"/>
      <g transform="translate(46.7 3.7)">
        <rect width="16.5" height="3.4" rx=".5" fill="${neutral ? '#427988' : '#4e7458'}" stroke="#6a7261" stroke-width=".28"/>
        <text x="8.25" y="2.70" fill="#f5f0de" text-anchor="middle" font-size="2.9" font-weight="700" font-family="Arial,sans-serif" letter-spacing=".15">${mark}</text>
      </g></g>`;
    return materials.face(device.kind,0,0,width,height,drawing);
  }

  function barContact(p) {
    const angles = [18, -29, 33, 2, -18, 46];
    const slot = Number(p.label) - 1;
    return `<g aria-hidden="true" pointer-events="none">
      <ellipse cx="0" cy="4.91" rx="3.38" ry="1.80" fill="#d5b77a"/>
      <ellipse cx="0" cy="4.65" rx="3.05" ry="1.55" fill="#574329"/>
      <ellipse cx=".20" cy="4.78" rx="2.48" ry="1.24" fill="#30271a"/>
      <path d="M-2.36 4.59q1.05-1.08 3.76-.73" stroke="#6e5432" stroke-width=".33" fill="none"/>
      <path d="M-2.15 5.31q2.1 1.1 4.35-.13" fill="none" stroke="#94794b" stroke-width=".31"/>
      <circle r="4.42" fill="#826c45"/><circle cy="-.14" r="4.12" fill="#e8d099"/>
      ${screw(3.72, 'brass', 'slot', angles[slot] || 0)}
      </g>`;
  }

  function clamp(p, bh) {
    return `<g aria-hidden="true" pointer-events="none">
      <path d="M-6.3 -3.35l.95-1.21H5.35l.9 1.12v6.92l-.99 1.16H-5.28L-6.3 3.71Z" fill="#494636"/>
      <path d="M-6.1 -3.58l.85-1.02H5.19l.89 1.02v6.42l-1.06 1.05H-5.08l-1.02-.86Z" fill="url(#${bh ? 'pt-zinc-plate' : 'pt-steel-flat'})" stroke="#5f5b46" stroke-width=".43"/>
      <path d="M-5.6 -2.92v4.81M5.52 -2.9v4.8" stroke="#e5d4ac" stroke-opacity=".63" stroke-width=".48"/>
      <path d="M-5.1 3.31H4.91" stroke="#666450" stroke-width=".53"/>
      <circle cy=".15" r="${bh ? '4.72' : '4.39'}" fill="#8b8064" stroke="#716c57" stroke-width=".41"/>
      ${screw(bh ? 4.35 : 4.02, bh ? 'zinc' : 'silver', 'cross', p.id.endsWith(':out') ? 21 : -18)}
      </g>`;
  }

  function collar(options, p, device, barPort) {
    const angle = { top:0, right:90, bottom:180, left:270 }[options?.approach];
    if (!options?.connected || angle === undefined) return '';
    const color = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(options.wireColor) ? options.wireColor : '#74796d';
    const mouth = barPort ? 4.9 : 4.05;
    const alongBarFace = angle === 0 || angle === 180;
    const bhEnd = device?.model === 'bh-1p20' && (p.id.endsWith(':in') ? angle === 0 : angle === 180);
    // Existing conductors run behind the body. Bring the last visible length
    // over the backplate mounting eye and into the BH's recessed pressure plate.
    const reach = bhEnd ? 19.7 : barPort && alongBarFace ? 12.2 : !device ? 10.9 : mouth + 4.15;
    if (options.nColor) {
      const end = mouth + 1.4, n = {color:options.nColor};
      return '<g transform="rotate('+angle+')" pointer-events="none" aria-hidden="true">'+
        N.svg('M0 -'+reach+'V-'+end,{...n,lightSurface:true,attrs:{'data-terminal-conductor':p.id}})+
        N.dot(0,-(end+3),n)+'<path d="M-1.03 -'+(mouth+1.65)+'h2.12v1.72h-2.12z" fill="#b88b60"/></g>';
    }
    return `<g transform="rotate(${angle})" pointer-events="none" aria-hidden="true">
      <path d="M0 -${reach}V-${mouth}" stroke="#484a3e" stroke-width="3.3"/>
      <path d="M0 -${reach}V-${mouth + 1.40}" stroke="${color}" stroke-width="2.52"/>
      <path d="M-1.03 -${mouth + 1.65}h2.12v1.72h-2.12z" fill="#b88b60"/>
      <path d="M-.61 -${mouth + 3.9}v2.05" stroke="#f3f1dd" opacity=".42" stroke-width=".3"/>
      </g>`;
  }

  function port(p, device, ui, options, outletContact) {
    const incoming = p.deviceId === 'supply', outgoing = p.id === 'load:N';
    const fixed = incoming || outgoing;
    const bus = device?.kind === 'earth' || device?.kind === 'neutral';
    const pressed = ui.pendingPort === p.id;
    const hit = bus ? 7.7 : 8.5;
    const title = fixed ? (outgoing ? '燈具回線 N' : '進線 ' + p.label) : device.name + '・' + p.label;
    const rcd = device?.kind === 'rcd';
    const hardware = fixed ? enclosure.fixedPortBody(p) + screw(4.12, 'silver', 'cross', incoming ? -20 : 18)
      : rcd ? '<circle r="3.9" fill="#555951"/><circle r="3.55" fill="#91938a"/>' + screw(3.13,'silver','cross',0)
      : bus ? barContact(p) : clamp(p, device.model === 'bh-1p20');
    const inlet = p.id.endsWith(':in');
    const externalCollar = outletContact && outletContact.approach !== options?.approach
      ? collar(outletContact, p, device, bus) : '';
    const embossing = device && !bus && !rcd && device.model !== 'bh-1p20'
      ? `<text x="7.4" y="${inlet ? 4 : -1.1}" fill="#c1c2b6" font-size="3.4" font-family="Arial,sans-serif" font-weight="600" pointer-events="none">${inlet ? 'IN' : 'OUT'}</text>` : '';
    return `<g data-port="${escape(p.id)}" role="button" tabindex="0" aria-label="${escape(title)}" transform="translate(${p.x} ${p.y})" aria-pressed="${pressed}">
      <title>${escape(title)}</title>${hardware}${collar(options, p, device, bus)}${externalCollar}${embossing}
      ${pressed ? '<circle r="6.95" fill="none" stroke="#008695" stroke-width="2.0" pointer-events="none"/>' : ''}
      <circle r="${hit}" fill="transparent"/>
      ${incoming ? '<rect x="-8.7" y="-15.8" width="17.4" height="17" rx=".5" fill="transparent"/>' : ''}
      ${outgoing ? '<rect x="-4" y="-5.6" width="66.5" height="11.6" rx="1" fill="transparent"/>' : ''}
      <circle class="panel-hit-light" r="6.7" stroke="#008695" stroke-width="1.75" fill="none" opacity="0" pointer-events="none"/>
      </g>`;
  }

  return Object.freeze({ defs, bar, port });
});
