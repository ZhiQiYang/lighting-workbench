(() => {
  const svg = (width, height, markup) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${markup}</svg>`
  );

  // WTGF5152CW's wide ceramic-white rocker and narrow locator lens.
  // The two poses use the same mounting outline and independent lens.
  function wallSwitch(on) {
    const top = on ? 8.5 : 12.5;
    const bottom = on ? 39.5 : 43.5;
    return svg(64,54,`
    <defs>
      <linearGradient id="plate" x2=".3" y2="1"><stop stop-color="#fcfcf9"/><stop offset=".53" stop-color="#e4e6e1"/><stop offset="1" stop-color="#a1a8a0"/></linearGradient>
      <linearGradient id="rocker" x1="0" y1="${on ? 0 : 1}" x2="0" y2="${on ? 1 : 0}">
        <stop stop-color="#fffefa"/><stop offset=".61" stop-color="#ebece7"/><stop offset="1" stop-color="#b4bab1"/>
      </linearGradient>
    </defs>
    <rect x="2" y="3.4" width="60" height="48.6" rx="4.8" fill="#7a827c"/>
    <rect x="2" y="2" width="60" height="48" rx="4.6" fill="url(#plate)" stroke="#f1f1eb"/>
    <rect x="6.8" y="6.8" width="50.4" height="39" rx="2" fill="#757f77" stroke="#d3d7d0"/>
    <path d="M8 9v34m48-34v34" fill="none" stroke="#424942" stroke-width=".72"/>
    <g data-art-detail="rocker">
      <path d="M10 7.8 54 8l1.1 35.4H9z" fill="#363f38"/>
      <path d="M10 ${top}H54l-.5 ${bottom-top}H10.5Z" fill="url(#rocker)" stroke="#c4c8bf" stroke-width=".8"/>
      <path d="M11.5 ${on?top+1:bottom-1}h41" stroke="#fffdf7" stroke-opacity=".87" stroke-width="1.2"/>
      <rect x="30.6" y="${top+3}" width="2.8" height="7.8" rx="1.05" fill="#697675" stroke="#d0d4ca" stroke-width=".52"/>
      <path d="M31.6 ${top+4.3}v3.3" stroke="#b0bbad" stroke-width=".69"/>
    </g>`);
  }

  const cable = svg(168,72,`
    <defs>
      <linearGradient id="sheath" x2="0" y2="1"><stop stop-color="#183a65"/><stop offset=".23" stop-color="#6ca8d6"/>
        <stop offset=".44" stop-color="#3e7ab0"/><stop offset="1" stop-color="#14355a"/></linearGradient>
      <linearGradient id="copper" x2="0" y2="1"><stop stop-color="#e4a16a"/><stop offset=".43" stop-color="#ba7447"/><stop offset="1" stop-color="#754124"/></linearGradient>
    </defs>
    <g fill="none" stroke-linecap="round">
      <path d="M15 49C47 51 59 34 105 32" stroke="#172331" stroke-width="18" opacity=".65"/>
      <path d="M15 47C47 49 59 32 105 30" stroke="url(#sheath)" stroke-width="15.4"/>
      <path d="M17 44.2C55 44 68 28.8 102 27.5" stroke="#bbdaf0" stroke-width=".9" opacity=".64"/>
    </g>
    <ellipse cx="105.5" cy="30.15" rx="4" ry="7.45" fill="#142d49" stroke="#7ab4d7"/>
    <g data-art-detail="copper-strands" fill="none" stroke-linecap="round">
      <path d="M106 28q22-3 49-6m-49 7.4q21-1.3 50-2.1m-50 4q25 .5 48 1.3m-48 .2q25 .6 45 4" stroke="url(#copper)" stroke-width="2.8"/>
      <path d="M107 27.4q23-2.6 47-6m-47 7.3q26-1.6 48-2m-48 4q26 .2 46 1.4m-46 .2q22 .9 43 3.6" stroke="#f0b185" stroke-width=".64"/>
    </g>`);

  const crimp = svg(168,72,`
    <defs>
      <linearGradient id="metal" x2=".35" y2="1"><stop stop-color="#f6f2db"/><stop offset=".28" stop-color="#c3c6be"/><stop offset=".51" stop-color="#f7f5e9"/><stop offset="1" stop-color="#727c81"/></linearGradient>
      <linearGradient id="sleeve" x2="0" y2="1"><stop stop-color="#79302c"/><stop offset=".30" stop-color="#ef735e"/><stop offset=".57" stop-color="#c94035"/><stop offset="1" stop-color="#79292b"/></linearGradient>
    </defs>
    <path d="M15 39c21 0 27-3 46-3" fill="none" stroke="#467aa7" stroke-width="9" stroke-linecap="round"/>
    <path data-art-detail="crimp-barrel" d="M48 24q3-2 9-2h27l9 6v16l-9 6H57q-6 0-9-2z" fill="url(#sleeve)" stroke="#843634"/>
    <path d="M52 25h29l9 4m-12-4q-6 9-2 22m3-19q-4 7-1 17" stroke="#f18d78" fill="none" stroke-width="1"/>
    <ellipse cx="49" cy="36" rx="3.3" ry="9.2" fill="#69282c"/><path d="M42 36h9.5" stroke="#467aa7" stroke-width="8"/>
    <path data-art-detail="ring-tongue" fill-rule="evenodd"
      d="M90 29h9q6 0 11-8a19 19 0 1 1 0 30q-6-8-11-8h-9z M120 36a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0"
      fill="url(#metal)" stroke="#818881" stroke-width="1.15"/>
    <path d="M112 28q4-7 11-8m15 27q5-2 8-8" fill="none" stroke="#faf8eb" stroke-width="1.1"/>`);

  const lever = svg(168,72,`
    <defs>
      <linearGradient id="clear" x2=".4" y2="1"><stop stop-color="#e2f5f5" stop-opacity=".92"/><stop offset=".65" stop-color="#9daeb1" stop-opacity=".72"/><stop offset="1" stop-color="#74868c" stop-opacity=".75"/></linearGradient>
      <linearGradient id="orange" x2="0" y2="1"><stop stop-color="#ffc084"/><stop offset=".45" stop-color="#f7953a"/><stop offset="1" stop-color="#bd581b"/></linearGradient>
    </defs>
    <path d="M18 61q23-1 36-12m6 19q18-5 20-18m48 15q-10-2-17-14" stroke-linecap="round" fill="none" stroke="#537ea3" stroke-width="5.8"/>
    <path d="M43 23 55 12h52l14 10v28l-8 7H48l-5-5z" fill="url(#clear)" stroke="#daeded" stroke-width="1.15"/>
    <path data-art-detail="inspection-face" d="M45 38h74v12l-7 5H49l-4-4z" fill="#d1e1df" fill-opacity=".48" stroke="#aec7c8" stroke-width=".87"/>
    ${[0,1,2].map(i => `<g transform="translate(${23*i} 0)">
      <path d="M51 38h16v12H51z" fill="#82918f" stroke="#dce5df" stroke-width=".6"/>
      <circle cx="59" cy="45" r="3.45" fill="#404b50" stroke="#b7c5c2" stroke-width="1.1"/>
      <path data-art-detail="lever-${i+1}" d="M50 25l6-12h13l-2 15v7H50z" fill="url(#orange)" stroke="#9d511d" stroke-width=".86"/>
      <path d="M54 23l4-8h8m-9 14h6" fill="none" stroke="#ffd79f" stroke-opacity=".88" stroke-width="1.05"/>
    </g>`).join('')}
    <path d="M48 23 57 14h48m12 9v13m-68 18h62" fill="none" stroke="#f1fafa" stroke-width=".82" opacity=".75"/>`);

  const controller = svg(300,108,`
    <defs>
      <linearGradient id="shell" x2=".38" y2="1"><stop stop-color="#5d6062"/><stop offset=".21" stop-color="#292c31"/><stop offset="1" stop-color="#151a23"/></linearGradient>
      <linearGradient id="label" x2=".27" y2="1"><stop stop-color="#303946"/><stop offset=".31" stop-color="#263143"/><stop offset="1" stop-color="#172535"/></linearGradient>
      <linearGradient id="fold" x2="0" y2="1"><stop stop-color="#d4d7d9"/><stop offset=".48" stop-color="#9aa0a1"/><stop offset="1" stop-color="#555d61"/></linearGradient>
    </defs>
    <g data-art-detail="controller-shell">
      <rect x="1" y="1" width="298" height="106" rx="8" fill="url(#shell)" stroke="#8a969a" stroke-width="1.2"/>
      <rect x="7" y="6" width="286" height="96" rx="2" fill="#25303c" stroke="#131b26" stroke-width="2"/>
      <path d="M8 7h284v5H8zM8 96h284v5H8z" fill="url(#fold)" opacity=".82"/>
      <path d="M9 14v78m5-78v78m272-78v78m4-78v78" stroke="#b9c4c4" stroke-opacity=".46" stroke-width="1.7"/>
      <rect x="41" y="8" width="218" height="72" rx="2" fill="url(#label)" stroke="#8a979d" stroke-opacity=".59" stroke-width=".9"/>
    </g>`);

  globalThis.WiringComponentArt = Object.freeze({
    cable, crimp, lever, wallOn:wallSwitch(true), wallOff:wallSwitch(false), controller
  });
})();
