(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpaceDepthOrder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // SVG has no depth buffer. A BSP divides intersecting planes into convex
  // pieces, so every piece can be painted back to front at any camera angle.
  const EPS = 1e-8;
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const cross2 = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  function planeOf(points) {
    const normal = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      normal.x += (a.y - b.y) * (a.z + b.z);
      normal.y += (a.z - b.z) * (a.x + b.x);
      normal.z += (a.x - b.x) * (a.y + b.y);
    }
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length <= EPS * EPS) return null;
    for (const axis of ['x', 'y', 'z']) normal[axis] /= length;
    return { normal, offset: dot(normal, points[0]) };
  }
  function projected(points, normal) {
    const axis = ['x', 'y', 'z'].reduce((best, key) => Math.abs(normal[key]) > Math.abs(normal[best]) ? key : best, 'x');
    return points.map(p => axis === 'x' ? { x: p.y, y: p.z } : axis === 'y' ? { x: p.z, y: p.x } : { x: p.x, y: p.y });
  }
  function clean(points, edges) {
    const vertices = [], incoming = [];
    for (let i = 0; i < points.length; i++) {
      if (vertices.length && distance(vertices[vertices.length - 1], points[i]) <= EPS) continue;
      vertices.push(points[i]); incoming.push(edges[(i + points.length - 1) % points.length]);
    }
    if (vertices.length > 1 && distance(vertices[0], vertices[vertices.length - 1]) <= EPS) {
      incoming[0] = incoming.pop(); vertices.pop();
    }
    return { points: vertices, edges: vertices.map((_, i) => incoming[(i + 1) % vertices.length]) };
  }
  function prepare(face, source) {
    const polygon = clean(face.points, face.edges || face.points.map(() => true)), plane = planeOf(polygon.points);
    if (!plane || polygon.points.length < 3) return [];
    const points2 = projected(polygon.points, plane.normal), signed = points2.reduce((sum, a, i) => {
      const b = points2[(i + 1) % points2.length]; return sum + a.x * b.y - b.x * a.y;
    }, 0), winding = Math.sign(signed);
    const turn = (a, b, c) => cross2(points2[a], points2[b], points2[c]) * winding;
    const indices = points2.map((_, index) => index), base = { ...face, ...polygon, plane, source };
    if (indices.every((i, k) => turn(indices[(k + indices.length - 1) % indices.length], i, indices[(k + 1) % indices.length]) >= -EPS)) return [base];

    // Ear clipping is needed only for concave floor/ceiling outlines. Keep
    // original-edge flags so triangulation never draws a diagonal seam.
    const result = [], count = indices.length;
    const triangle = ids => ({ ...base, points: ids.map(i => polygon.points[i]),
      edges: ids.map((i, k) => ids[(k + 1) % ids.length] === (i + 1) % count ? polygon.edges[i] : false) });
    while (indices.length > 3) {
      let ear = -1;
      for (let k = 0; k < indices.length; k++) {
        const a = indices[(k + indices.length - 1) % indices.length], b = indices[k], c = indices[(k + 1) % indices.length];
        if (turn(a, b, c) <= 0) continue;
        if (indices.some(i => i !== a && i !== b && i !== c && turn(a, b, i) >= 0 && turn(b, c, i) >= 0 && turn(c, a, i) >= 0)) continue;
        result.push(triangle([a, b, c])); ear = k; break;
      }
      if (ear < 0) {
        // A collinear vertex can prevent an otherwise valid ear. Removing it
        // changes neither the filled outline nor its original boundary.
        const flat = indices.findIndex((b, k) => Math.abs(turn(indices[(k + indices.length - 1) % indices.length], b, indices[(k + 1) % indices.length])) <= EPS);
        if (flat < 0) throw new TypeError('Unable to triangulate a planar room surface.');
        indices.splice(flat, 1);
      } else indices.splice(ear, 1);
    }
    if (indices.length === 3) result.push(triangle(indices));
    return result;
  }
  function side(face, plane) {
    let front = false, back = false;
    for (const point of face.points) {
      const d = dot(plane.normal, point) - plane.offset;
      if (d > EPS) front = true;
      if (d < -EPS) back = true;
    }
    return front ? back ? 2 : 1 : back ? -1 : 0;
  }
  function clip(face, plane, sign) {
    const points = [], incoming = [], append = (point, edge) => {
      if (points.length && distance(points[points.length - 1], point) <= EPS) return;
      points.push(point); incoming.push(edge);
    };
    for (let i = 0; i < face.points.length; i++) {
      const a = face.points[i], b = face.points[(i + 1) % face.points.length], edge = face.edges[i];
      const da = dot(plane.normal, a) - plane.offset, db = dot(plane.normal, b) - plane.offset;
      const insideA = sign * da >= -EPS, insideB = sign * db >= -EPS;
      if (insideA !== insideB) {
        const t = da / (da - db), intersection = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
        append(intersection, insideA ? edge : false);
      }
      if (insideB) append(b, edge);
    }
    if (points.length > 1 && distance(points[0], points[points.length - 1]) <= EPS) {
      incoming[0] = incoming.pop(); points.pop();
    }
    if (points.length < 3 || !planeOf(points)) return null;
    return { ...face, points, edges: points.map((_, i) => incoming[(i + 1) % points.length]) };
  }
  function planeKey(plane) {
    const values = [plane.normal.x, plane.normal.y, plane.normal.z, plane.offset], sign = values.find(value => Math.abs(value) > EPS) < 0 ? -1 : 1;
    return values.map(value => Math.round(value * sign / EPS)).join(':');
  }
  function splitter(faces) {
    // Structural planes first keep a complete coplanar wall in one batch.
    // Sample unique candidates to avoid quadratic searches across opening cells.
    const walls = faces.filter(face => face.kind === 'wall' || face.kind === 'wall-exterior');
    const unique = [...new Map((walls.length ? walls : faces).map(face => [planeKey(face.plane), face.plane])).values()];
    const candidates = unique.length <= 12 ? unique : Array.from({ length: 12 }, (_, i) => unique[Math.floor(i * (unique.length - 1) / 11)]);
    let best = candidates[0], score = Infinity;
    for (const plane of candidates) {
      let front = 0, back = 0, split = 0;
      for (const face of faces) {
        const position = side(face, plane);
        if (position === 2) split++;
        else if (position === 1) front++;
        else if (position === -1) back++;
      }
      const cost = split * 8 + Math.abs(front - back);
      if (cost < score) { score = cost; best = plane; }
    }
    return best;
  }
  function tree(faces) {
    if (!faces.length) return null;
    const plane = splitter(faces), same = [], front = [], back = [];
    for (const face of faces) {
      const position = side(face, plane);
      if (position === 0) same.push(face);
      else if (position === 1) front.push(face);
      else if (position === -1) back.push(face);
      else {
        const a = clip(face, plane, 1), b = clip(face, plane, -1);
        if (a) front.push(a);
        if (b) back.push(b);
      }
    }
    return { plane, same, front: tree(front), back: tree(back) };
  }
  function order(faces, direction) {
    const root = tree(faces.flatMap(prepare)), ordered = [];
    let batch = 0;
    function visit(node) {
      if (!node) return;
      const front = dot(node.plane.normal, direction) >= 0;
      visit(front ? node.back : node.front);
      const group = batch++;
      for (const face of node.same) ordered.push({ ...face, batch: group });
      visit(front ? node.front : node.back);
    }
    visit(root);
    return ordered;
  }
  return { order };
});
