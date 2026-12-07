// CAD 도면(.dxf) → 평면 읽기용 3D 장면
// 2D 선을 레이어 성격대로 세워서(벽 2.4m · 집기 0.9m · 높은 집기 1.8m) 기존 3D 평면 추출(analyze)에 그대로 넣는다.
// .dwg는 Autodesk 고유 바이너리라 브라우저가 못 읽는다 → CAD에서 DXF로 저장해 넣는다.
import * as THREE from 'three';

const UNITS = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 14: 0.1 }; // $INSUNITS → m
const UNIT_KO = { 1: 'inch', 0.0254: 'inch', 0.3048: 'ft', 0.001: 'mm', 0.01: 'cm', 1: 'm', 0.1: 'dm' };
const SKIP_TYPES = new Set(['TEXT', 'MTEXT', 'DIMENSION', 'HATCH', 'LEADER', 'MLEADER', 'MULTILEADER', 'POINT', 'SOLID', 'ATTDEF', 'ATTRIB', 'VIEWPORT', 'IMAGE', 'WIPEOUT', 'TABLE', 'TOLERANCE', 'RAY', 'XLINE', 'REGION', '3DSOLID', 'OLE2FRAME']);
const RE = {
  skip: /dim|치수|text|txt|문자|글자|hatch|해치|패턴|pattern|grid|그리드|축선|center|중심|anno|주석|title|도곽|표제|defpoints|symbol|기호|tag|태그|elec|전기|light|조명|ceil|천장|mech|설비|plumb|hvac|vport|viewport|frame|0-?txt/i,
  door: /door|(^|[^a-z])dr([^a-z]|$)|문|출입|entrance|입구|출구|exit|gate|셔터|shutter/i,
  window: /window|(^|[^a-z])win([^a-z]|$)|창호|창문|유리|glaz|glass|curtain|커튼월/i,
  column: /(^|[^a-z])cols?([^a-z]|$)|column|pillar|기둥/i,
  room: /창고|storage|stock|백룸|backroom|계단|stair|elev|승강|화장실|toilet|core|코어/i, // 손님이 못 들어가는 실 → 막힘 (벽 아님)
  wall: /wall|벽|구조|struct|a-wal|partition|칸막이|가벽/i,
  tallFix: /shelf|선반|rack|랙|행거|hanger|가벽|partition|fitting|피팅|탈의|쇼케이스|showcase|cabinet|수납장|진열장|장식장|wardrobe|곤돌라|gondola/i,
  fix: /furn|가구|fixture|집기|매대|진열|display|counter|카운터|계산|table|테이블|좌대|plinth|island|아일랜드|bench|벤치|소파|sofa|chair|의자|mannequin|마네킹|stage|스테이지|(^|[^a-z])(vp|pp|ip|pos)([^a-z]|$)/i,
};

/* ---------- DXF 읽기 ---------- */
function decode(buf) {
  const u8 = new Uint8Array(buf);
  if (new TextDecoder('latin1').decode(u8.slice(0, 22)).startsWith('AutoCAD Binary DXF')) throw new Error('바이너리 DXF는 못 읽어요 — CAD에서 ASCII DXF로 다시 저장해 주세요');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('euc-kr').decode(u8); } // 한글 AutoCAD 옛 버전은 ANSI_949
}
function pairsOf(text) {
  const L = text.split(/\r\n|\r|\n/), P = [];
  for (let i = 0; i + 1 < L.length; i += 2) { const c = parseInt(L[i].trim(), 10); if (Number.isNaN(c)) { i--; continue; } P.push([c, L[i + 1].replace(/\s+$/, '')]); }
  return P;
}
// 엔티티 목록: { type, layer, g: [[code, value]...] }, POLYLINE은 VERTEX를 모아 둔다
function entitiesFrom(P, i0, stop) {
  const out = []; let cur = null, poly = null;
  for (let i = i0; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 0) {
      if (stop(v)) { if (cur) out.push(cur); return { list: out, end: i }; }
      if (v === 'VERTEX' && poly) { cur = { type: 'VERTEX', g: [] }; poly.verts.push(cur); continue; }
      if (v === 'SEQEND') { poly = null; cur = null; continue; }
      if (cur && cur.type !== 'VERTEX') out.push(cur);
      cur = { type: v, g: [] }; if (v === 'POLYLINE') { cur.verts = []; poly = cur; } else poly = null;
      continue;
    }
    if (cur) cur.g.push([c, v]);
  }
  if (cur && cur.type !== 'VERTEX') out.push(cur);
  return { list: out, end: P.length };
}
export function parseDxf(buf) {
  const P = pairsOf(decode(buf));
  let ins = 0; const blocks = new Map(); let ents = [];
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'SECTION' || !P[i + 1]) continue;
    const name = P[i + 1][1];
    if (name === 'HEADER') { for (let k = i + 2; k < P.length && !(P[k][0] === 0 && P[k][1] === 'ENDSEC'); k++) if (P[k][0] === 9 && P[k][1] === '$INSUNITS' && P[k + 1]) ins = +P[k + 1][1]; }
    if (name === 'BLOCKS') {
      let k = i + 2;
      while (k < P.length && !(P[k][0] === 0 && P[k][1] === 'ENDSEC')) {
        if (P[k][0] === 0 && P[k][1] === 'BLOCK') {
          const head = []; k++; while (k < P.length && P[k][0] !== 0) head.push(P[k++]);
          const r = entitiesFrom(P, k, (v) => v === 'ENDBLK'); k = r.end + 1;
          const nm = (head.find((p) => p[0] === 2) || [, ''])[1];
          blocks.set(nm, { name: nm, bx: num(head, 10), by: num(head, 20), ents: r.list });
        } else k++;
      }
    }
    if (name === 'ENTITIES') ents = entitiesFrom(P, i + 2, (v) => v === 'ENDSEC').list;
  }
  if (!ents.length) throw new Error('DXF 안에 도형(ENTITIES)이 없어요');
  return { ins, blocks, ents };
}
const num = (g, c, d = 0) => { const p = g.find((q) => q[0] === c); return p ? parseFloat(p[1]) : d; };
const all = (g, c) => g.filter((q) => q[0] === c).map((q) => parseFloat(q[1]));
const str = (g, c) => (g.find((q) => q[0] === c) || [, ''])[1];

/* ---------- 엔티티 → 2D 선 (pts, closed) ---------- */
function arcPts(cx, cy, r, a0, a1, seg = 24) { // 도 단위, 반시계
  let sweep = a1 - a0; while (sweep <= 0) sweep += 360;
  const n = Math.max(4, Math.ceil(seg * sweep / 360)), out = [];
  for (let k = 0; k <= n; k++) { const t = (a0 + sweep * k / n) * Math.PI / 180; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return out;
}
function bulgePts(vs, bulges, closed) { // LWPOLYLINE 호 구간 (bulge = tan(θ/4))
  const out = []; const n = vs.length;
  for (let i = 0; i < n; i++) {
    const a = vs[i], b = vs[(i + 1) % n], bu = bulges[i] || 0; out.push(a);
    if (i === n - 1 && !closed) break;
    if (Math.abs(bu) < 1e-6) continue;
    const th = 4 * Math.atan(bu), dx = b[0] - a[0], dy = b[1] - a[1], ch = Math.hypot(dx, dy); if (ch < 1e-9) continue;
    const r = ch / (2 * Math.sin(th / 2)), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = r * Math.cos(th / 2);
    const cx = mx - h * dy / ch, cy = my + h * dx / ch, s = Math.ceil(Math.abs(th) / (Math.PI / 12));
    const t0 = Math.atan2(a[1] - cy, a[0] - cx);
    for (let k = 1; k < s; k++) { const t = t0 + th * k / s; out.push([cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t)]); }
  }
  return out;
}
function primsOf(e) {
  const g = e.g, ocsFlip = num(g, 230, 1) < 0, fx = (p) => (ocsFlip ? [-p[0], p[1]] : p);
  switch (e.type) {
    case 'LINE': return [{ pts: [[num(g, 10), num(g, 20)], [num(g, 11), num(g, 21)]], closed: false }];
    case 'LWPOLYLINE': {
      const xs = [], ys = [], bs = []; let vi = -1;
      for (const [c, v] of g) { if (c === 10) { xs.push(+v); vi++; bs[vi] = 0; } else if (c === 20) ys.push(+v); else if (c === 42 && vi >= 0) bs[vi] = +v; }
      const closed = (num(g, 70) & 1) === 1, vs = xs.map((x, k) => [x, ys[k] ?? 0]);
      return vs.length >= 2 ? [{ pts: bulgePts(vs, bs, closed).map(fx), closed }] : [];
    }
    case 'POLYLINE': {
      const fl = num(g, 70); if (fl & (16 | 64)) return []; // 3D 메시 · 폴리페이스는 건너뜀
      const vs = e.verts.map((v) => [num(v.g, 10), num(v.g, 20)]), bs = e.verts.map((v) => num(v.g, 42)), closed = (fl & 1) === 1;
      return vs.length >= 2 ? [{ pts: bulgePts(vs, bs, closed).map(fx), closed }] : [];
    }
    case 'CIRCLE': { const p = arcPts(num(g, 10), num(g, 20), num(g, 40), 0, 360, 32); p.pop(); return [{ pts: p.map(fx), closed: true }]; }
    case 'ARC': return [{ pts: arcPts(num(g, 10), num(g, 20), num(g, 40), num(g, 50), num(g, 51)).map(fx), closed: false }];
    case 'ELLIPSE': {
      const cx = num(g, 10), cy = num(g, 20), mx = num(g, 11), my = num(g, 21), ra = num(g, 40, 1);
      let t0 = num(g, 41, 0), t1 = num(g, 42, Math.PI * 2); if (t1 <= t0) t1 += Math.PI * 2;
      const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-3, n = 32, out = [], ma = Math.hypot(mx, my), ang = Math.atan2(my, mx);
      for (let k = 0; k <= n; k++) { const t = t0 + (t1 - t0) * k / n, x = ma * Math.cos(t), y = ma * ra * Math.sin(t); out.push([cx + x * Math.cos(ang) - y * Math.sin(ang), cy + x * Math.sin(ang) + y * Math.cos(ang)]); }
      if (full) out.pop();
      return [{ pts: out, closed: full }];
    }
    case 'SPLINE': {
      const fitX = all(g, 11), fitY = all(g, 21), cX = all(g, 10), cY = all(g, 20);
      const xs = fitX.length >= 2 ? fitX : cX, ys = fitX.length >= 2 ? fitY : cY;
      const pts = xs.map((x, k) => [x, ys[k] ?? 0]);
      return pts.length >= 2 ? [{ pts, closed: (num(g, 70) & 1) === 1 }] : [];
    }
    default: return [];
  }
}

/* ---------- 레이어 / 블록 이름 → 성격 ---------- */
function classify(name) {
  if (RE.door.test(name)) return 'door';
  if (RE.column.test(name)) return 'column';
  if (RE.room.test(name)) return 'room';
  if (RE.tallFix.test(name)) return 'tallFix';
  if (RE.fix.test(name)) return 'fix';
  if (RE.window.test(name)) return 'window';
  if (RE.wall.test(name)) return 'wall';
  return null;
}
const H_OF = { room: 2.4, wall: 2.4, window: 2.4, column: 2.4, tallFix: 1.8, fix: 0.9, door: 2.0 };
const PREFIX = { wall: '벽체', window: '유리창', column: '기둥', door: '문' };

/* ---------- 장면 만들기 ---------- */
export function dxfToScene(buf, unitOpt = 'auto') {
  const D = parseDxf(buf);
  // 블록을 펼친 선 목록: { pts, closed, layer, block }
  const flat = []; let inst = 0;
  const walk = (list, M, inheritLayer, block, depth) => {
    for (const e of list) {
      if (SKIP_TYPES.has(e.type)) continue;
      let layer = str(e.g, 8) || '0'; if (layer === '0' && inheritLayer) layer = inheritLayer; // 블록 안 0 레이어는 삽입 레이어를 따른다
      if (e.type === 'INSERT') {
        const B = D.blocks.get(str(e.g, 2)); if (!B || depth > 6 || /^\*(model|paper)_space/i.test(B.name)) continue;
        const sx = num(e.g, 41, 1), sy = num(e.g, 42, sx), rot = num(e.g, 50) * Math.PI / 180, flip = num(e.g, 230, 1) < 0;
        const ix = num(e.g, 10) * (flip ? -1 : 1), iy = num(e.g, 20), c = Math.cos(rot), s = Math.sin(rot);
        const cols = Math.max(1, num(e.g, 70, 1)), rows = Math.max(1, num(e.g, 71, 1)), cdx = num(e.g, 44), rdy = num(e.g, 45);
        for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
          const ox = q * cdx, oy = r * rdy;
          const L = (p) => { const x = (p[0] - B.bx) * sx * (flip ? -1 : 1), y = (p[1] - B.by) * sy; const xr = x * c - y * s + ox * c - oy * s, yr = x * s + y * c + ox * s + oy * c; return [ix + xr, iy + yr]; };
          walk(B.ents, (p) => M(L(p)), layer, block || { name: B.name, id: ++inst }, depth + 1);
        }
        continue;
      }
      for (const pr of primsOf(e)) flat.push({ pts: pr.pts.map(M), closed: pr.closed, layer, block });
    }
  };
  walk(D.ents, (p) => p, null, null, 0);
  const keep = flat.filter((f) => !RE.skip.test(f.layer) && !(f.block && RE.skip.test(f.block.name)) && f.pts.length >= 2);
  if (!keep.length) throw new Error('읽을 수 있는 선이 없어요 (치수 · 문자 · 해치 레이어만 있어요)');
  // 단위: 지정 > $INSUNITS > 크기로 추정
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const f of keep) for (const [x, y] of f.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const ext = Math.max(x1 - x0, y1 - y0);
  let unit, unitNote = null;
  if (unitOpt !== 'auto') unit = +unitOpt;
  else if (UNITS[D.ins]) unit = UNITS[D.ins];
  else { unit = ext > 1500 ? 0.001 : ext > 150 ? 0.01 : 1; unitNote = `도면 단위가 적혀 있지 않아 <b>${UNIT_KO[unit]}</b>로 추정했어요. 크기가 이상하면 ‘파일 단위’를 바꾸세요.`; }
  // 묶기: 블록 하나 = 물체 하나(블록 이름), 나머지는 레이어 하나 = 물체 묶음 (analyze가 붙어 있는 덩어리로 나눈다)
  const groups = new Map();
  for (const f of keep) {
    const nm = f.block ? f.block.name : f.layer;
    let cls = (f.block && classify(f.block.name)) || classify(f.layer);
    const key = f.block ? `B:${f.block.id}` : `L:${f.layer}:${cls || (f.closed ? 'c' : 'o')}`;
    if (!cls) cls = f.closed ? 'fix' : 'wall'; // 이름으로 모르면: 닫힌 도형 = 집기, 열린 선 = 벽
    if (!groups.has(key)) groups.set(key, { name: nm, cls, prims: [] });
    groups.get(key).prims.push(f);
  }
  const root = new THREE.Group(); root.name = 'CAD';
  const toV = (x, y, h) => [(x - x0) * unit, h, -(y - y0) * unit];
  const wallPrims = [];
  for (const G of groups.values()) {
    const h = H_OF[G.cls] || 0.9, pos = [];
    for (const f of G.prims) {
      const P = f.pts, n = P.length, segs = f.closed ? n : n - 1;
      for (let k = 0; k < segs; k++) {
        const a = P[k], b = P[(k + 1) % n]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) * unit < 0.005) continue;
        pos.push(...toV(a[0], a[1], 0), ...toV(b[0], b[1], 0), ...toV(b[0], b[1], h), ...toV(a[0], a[1], 0), ...toV(b[0], b[1], h), ...toV(a[0], a[1], h));
      }
      if (f.closed && n >= 3 && G.cls !== 'door') { // 닫힌 도형은 윗면을 덮어 속까지 집기로
        const sh = new THREE.Shape(P.map(([x, y]) => new THREE.Vector2(x, y)));
        const geo = new THREE.ShapeGeometry(sh), p = geo.attributes.position, idx = geo.index;
        const tri = idx ? idx.count : p.count;
        for (let k = 0; k < tri; k++) { const i = idx ? idx.getX(k) : k; pos.push(...toV(p.getX(i), p.getY(i), h)); }
        geo.dispose();
      }
      if (G.cls === 'wall' || G.cls === 'window' || G.cls === 'column') wallPrims.push(f);
    }
    if (!pos.length) continue;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.Mesh(geo); m.name = PREFIX[G.cls] ? `${PREFIX[G.cls]} ${G.name}` : G.name; root.add(m);
  }
  // 바닥: 벽 레이어에서 가장 큰 닫힌 도형(외곽선)이 벽 범위의 60% 이상이면 그 모양, 아니면 벽(없으면 전체) 범위 사각형
  const area = (P) => { let s = 0; for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s / 2); };
  const src = wallPrims.length ? wallPrims : keep;
  let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (const f of src) for (const [x, y] of f.pts) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  const gapOk = (f) => { const a = f.pts[0], z = f.pts[f.pts.length - 1]; return Math.hypot(a[0] - z[0], a[1] - z[1]) < 0.5 * Math.max(bx1 - bx0, by1 - by0); }; // 입구 자리에서 끊긴 외곽선도 닫아서 쓴다
  // 끝점이 맞닿은 열린 벽선은 이어 붙인다 (외곽을 여러 폴리라인으로 그린 경우)
  const tol = 0.01 * Math.max(bx1 - bx0, by1 - by0), same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
  const chains = wallPrims.filter((f) => !f.closed).map((f) => ({ pts: f.pts.slice(), closed: false }));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < chains.length && !merged; i++) for (let j = 0; j < chains.length && !merged; j++) {
      if (i === j) continue; const A = chains[i].pts, B = chains[j].pts;
      let C = null;
      if (same(A[A.length - 1], B[0])) C = A.concat(B.slice(1)); else if (same(A[A.length - 1], B[B.length - 1])) C = A.concat(B.slice(0, -1).reverse());
      if (C) { chains[i].pts = C; chains.splice(j, 1); merged = true; }
    }
  }
  const big = wallPrims.filter((f) => f.closed && f.pts.length >= 3).concat(chains.filter((f) => f.pts.length >= 3 && gapOk(f))).sort((a, b) => area(b.pts) - area(a.pts))[0];
  const outline = big && area(big.pts) >= 0.6 * (bx1 - bx0) * (by1 - by0) ? big.pts : [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]];
  {
    const geo = new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)))), p = geo.attributes.position, idx = geo.index, pos = [];
    const tri = idx ? idx.count : p.count;
    for (let k = 0; k < tri; k += 3) { // 위를 향하게 감기 순서를 맞춘다
      const v = [0, 1, 2].map((q) => { const i = idx ? idx.getX(k + q) : k + q; return toV(p.getX(i), p.getY(i), 0); });
      pos.push(...v[0], ...v[2], ...v[1]);
    }
    geo.dispose();
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.Mesh(g2); m.name = '바닥'; root.add(m);
  }
  const freeShape = outline.length > 4 && area(outline) < 0.97 * (bx1 - bx0) * (by1 - by0); // 곡면 · ㄱ자 외곽 → 바닥 모양 그대로 읽기
  root.userData.cad = { unit, unitNote, freeShape, layers: [...new Set(keep.map((f) => f.layer))], blocks: D.blocks.size, groups: groups.size };
  return root;
}
