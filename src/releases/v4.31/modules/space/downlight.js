(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpaceDownlight = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Illustrative fixture dimensions in metres. These are not product data,
  // a cut-out specification, or values inferred from the electrical model.
  const SPEC = Object.freeze({
    label: '崁燈示例', segments: 32, detailSegments: 128, outerDiameter: .12, bodyDiameter: .10,
    bodyTopDiameter: .088, bodyHeight: .06, trimThickness: .004,
    apertureDiameter: .09, emitterDiameter: .08, emitterRecess: .012
  });
  const COLORS = Object.freeze({ trim: '#f0f3f5', body: '#899ba6', reflector: '#bac6ce',
    unknown: '#dce5e9', off: '#b6c2c9', on: '#fff1b2' });
  const LIGHT = Object.freeze({ x: -.4364357805, y: -.2182178902, z: .8728715609 });
  const validLamp = lamp => lamp && typeof lamp.id === 'string' && lamp.id.length > 0 && Number.isFinite(lamp.x) && Number.isFinite(lamp.y);
  const stateOf = options => ['on', 'off', 'unknown'].includes(options?.state) ? options.state : 'unknown';
  function segmentCount(requested) {
    return Number.isFinite(requested) ? Math.max(16, Math.min(SPEC.detailSegments, Math.round(requested / 4) * 4)) : SPEC.segments;
  }
  function segmentsForRadius(radiusPx) {
    if (!Number.isFinite(radiusPx) || radiusPx < 0) return SPEC.segments;
    // Bound the distance between a circle and its straight chords to about
    // 0.15 screen pixels, without paying for detail invisible at room scale.
    const angle = Math.acos(1 - .15 / Math.max(.15, radiusPx));
    return segmentCount(Math.min(SPEC.detailSegments, Math.ceil(Math.PI / angle / 8) * 8));
  }
  function metadata(lamp, options) {
    return { lampId: lamp.id, lampName: typeof lamp.name === 'string' && lamp.name.trim() ? lamp.name : '燈具',
      fixture: 'downlight-example', example: true, lampState: stateOf(options), opacity: 1 };
  }
  function circle(lamp, diameter, z, segments) {
    return Array.from({ length: segments }, (_, i) => {
      const angle = i * Math.PI * 2 / segments;
      return { x: lamp.x + diameter / 2 * Math.cos(angle), y: lamp.y + diameter / 2 * Math.sin(angle), z };
    });
  }
  function normalOf(points) {
    const a = points[0], b = points[1], c = points[2];
    const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
    const normal = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
    const length = Math.hypot(normal.x, normal.y, normal.z);
    return { x: normal.x / length, y: normal.y / length, z: normal.z / length };
  }
  function shade(color, normal) {
    const amount = .78 + .22 * Math.max(0, normal.x * LIGHT.x + normal.y * LIGHT.y + normal.z * LIGHT.z);
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * amount).toString(16).padStart(2, '0')).join('');
  }

  // ceilingHeight is the ceiling's lower face. The flange projects 4 mm
  // below it, the housing extends upwards, and the recessed diffuser faces
  // down into the room. All faces are world-space, opaque and consistently
  // wound, so they can join the room's global BSP (or be back-face culled).
  function geometry(lamp, ceilingHeight, options = {}) {
    if (!validLamp(lamp) || !Number.isFinite(ceilingHeight)) return [];
    const data = metadata(lamp, options), faces = [], frontZ = ceilingHeight - SPEC.trimThickness, segments = segmentCount(options?.segments);
    const outerFront = circle(lamp, SPEC.outerDiameter, frontZ, segments), outerBack = circle(lamp, SPEC.outerDiameter, ceilingHeight, segments);
    const bodyBase = circle(lamp, SPEC.bodyDiameter, ceilingHeight, segments), bodyTop = circle(lamp, SPEC.bodyTopDiameter, ceilingHeight + SPEC.bodyHeight, segments);
    const aperture = circle(lamp, SPEC.apertureDiameter, frontZ, segments), emitter = circle(lamp, SPEC.emitterDiameter, ceilingHeight + SPEC.emitterRecess, segments);
    function face(kind, points, edges, color, material, lit = false) {
      const normal = normalOf(points);
      faces.push({ ...data, kind, points, edges, normal, oneSided: true, material,
        color: lit || material === 'diffuser' ? color : shade(color, normal),
        ...(material === 'diffuser' ? { emissive: lit, emissionDirection: { x: 0, y: 0, z: -1 } } : {}) });
    }
    function annulus(kind, outer, inner, down) {
      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments, points = [outer[i], outer[j], inner[j], inner[i]];
        // Only the two circular boundaries are outlines. Radial mesh seams
        // remain un-stroked when the renderer combines coplanar ring cells.
        face(kind, down ? points.reverse() : points, [true, false, true, false], COLORS.trim, 'trim');
      }
    }
    function band(kind, lower, upper, color, material, inward = false) {
      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments, points = [lower[i], lower[j], upper[j], upper[i]];
        face(kind, inward ? points.reverse() : points, [true, false, true, false], color, material);
      }
    }
    annulus('lamp-trim-front', outerFront, aperture, true);
    annulus('lamp-trim-back', outerBack, bodyBase, false);
    band('lamp-trim-edge', outerFront, outerBack, COLORS.trim, 'trim');
    band('lamp-body', bodyBase, bodyTop, COLORS.body, 'housing');
    face('lamp-body-top', bodyTop, bodyTop.map(() => true), COLORS.body, 'housing');
    band('lamp-reflector', aperture, emitter, COLORS.reflector, 'reflector', true);
    face('lamp-emitter', emitter.slice().reverse(), emitter.map(() => true), COLORS[data.lampState], 'diffuser', data.lampState === 'on');
    return faces;
  }

  // During camera motion keep the true flange, housing silhouette and height.
  // These convex faces still participate in the room's normal occlusion pass.
  function motionGeometry(lamp, height, { yaw, state }) {
    if (!validLamp(lamp)) return [];
    const data = metadata(lamp, { state });
    const top = height + SPEC.bodyHeight;
    const x = Math.cos(yaw), y = -Math.sin(yaw);
    const side = (radius, z) => ({ x: lamp.x + x * radius, y: lamp.y + y * radius, z });
    const face = (kind, color, points) => ({
      ...data, kind, color, points, edges: points.map(() => false)
    });
    return [
      face('lamp-trim-back', COLORS.trim, circle(lamp, SPEC.outerDiameter, height, 12)),
      face('lamp-body', shade(COLORS.body, { x: -y, y: x, z: 0 }), [
        side(-SPEC.bodyDiameter / 2, height), side(SPEC.bodyDiameter / 2, height),
        side(SPEC.bodyTopDiameter / 2, top), side(-SPEC.bodyTopDiameter / 2, top)
      ]),
      face('lamp-body-top', COLORS.body, circle(lamp, SPEC.bodyTopDiameter, top, 12))
    ];
  }

  // Reflected-ceiling-plan contours use the same XY dimensions as the 3D
  // fixture. Consumers choose screen scaling; these are never pixel circles.
  function plan(lamp, options = {}) {
    if (!validLamp(lamp)) return null;
    const data = metadata(lamp, options), segments = segmentCount(options?.segments), outline = diameter => circle(lamp, diameter, 0, segments).map(({ x, y }) => ({ x, y }));
    return { ...data, kind: 'lamp-plan', outer: outline(SPEC.outerDiameter), aperture: outline(SPEC.apertureDiameter),
      emitter: outline(SPEC.emitterDiameter), colors: { trim: COLORS.trim, reflector: COLORS.reflector, emitter: COLORS[data.lampState] } };
  }
  return { SPEC, geometry, motionGeometry, plan, segmentsForRadius };
});
