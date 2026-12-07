// VMA 웹사이트 — CAD 도면(.dxf) → 평면 추출 → 가치 기반 집기 배치 (3D 모델 읽기 코드는 DXF를 세운 장면에도 그대로 쓴다)
import * as THREE from 'three';

const $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CELL = 0.1;                 // 평면 격자 (m) — 엔진과 같은 크기
const BAND = [0.1, 1.7];          // 바닥 위 이 높이 사이에 걸리는 물체 = 사람이 부딪히는 장애물
const TALL_H = 1.5;               // 이보다 높으면 눈높이 시선을 가린다
const TYPE_KO = { table: '매대', wall: '벽 선반', counter: '계산대', fitting: '피팅룸', block: '막힘', partition: '가벽', ignore: '무시' };
const TYPE_COLOR = { table: '#e4e4e7', wall: '#9ca3af', counter: '#f59e0b', fitting: '#a78bfa', block: '#3f3f46', partition: '#ffffff', ignore: '#27272a' };
const ROLE_COLOR = { VP: '#ff4d8d', PP: '#ffb020', IP: '#5b8cff' };
const BROWSE = new Set(['table', 'wall']);
const LTYPE_KO = { free: '자유형 · 부티크', loop: '순환형 (루프)', grid: '격자형', spine: '스파인형', linear: '복도형' };

const ST = { name: '', ext: '', root: null, plan: null, sel: -1, mode: null, layout: null, dirty: true, running: false, lastRes: null, fromJson: false, rateTouched: false };

/* ============================== 탭 ============================== */
const TABS = ['brand', 'concept', 'layout', 'mp']; // 1 브랜드 · 2 콘셉트 · 3 공간 · 배치(도면 넣기 + 추천) · 4 MP (예산 계산 함수는 남겨 둠)
function showTab(id, push = true) {
  if (!TABS.includes(id)) id = 'brand';
  // 탭마다 보는 평면: 공간 탭 = 불러온 공간, 배치 · MP 탭 = 지금 고른 배치안
  const want = id === 'layout' && ST.space && !ST.spaceOk ? ST.space : (id === 'layout' || id === 'mp') && ST.variants ? ST.variants[ST.cur].plan : ST.plan;
  if (want && want !== ST.plan) { ST.plan = want; ST.dirty = true; ST.lastRes = null; }
  for (const t of TABS) { $('#' + t).hidden = t !== id; $('#t-' + t).setAttribute('aria-selected', String(t === id)); $('#t-' + t).tabIndex = t === id ? 0 : -1; }
  if (push) history.replaceState(null, '', '#' + id);
  window.scrollTo({ top: 0 });
  if (id === 'layout') onLayoutShown(); else v3Stop();
  if (id === 'mp') onMPShown();
  if (id === 'concept') { $('#ccEmpty').hidden = !!ST.brand; $('#ccMain').hidden = !ST.brand; if (ST.brand) { $('#brConcept').value = ST.brand.concept || ''; onConceptShown(); renderMat(); } }
}
document.querySelectorAll('nav [role=tab]').forEach((b) => {
  b.addEventListener('click', () => showTab(b.getAttribute('aria-controls')));
  b.addEventListener('keydown', (e) => {
    const i = TABS.indexOf(b.getAttribute('aria-controls'));
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]; showTab(n); $('#t-' + n).focus(); }
  });
});
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.goto)));

/* ============================== 파일 열기 ============================== */
const drop = $('#drop'), fileIn = $('#file');
const msg = (t) => ($('#loadMsg').textContent = t);
drop.addEventListener('click', () => fileIn.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } });
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) openFile(f); });
fileIn.addEventListener('change', () => { const f = fileIn.files[0]; if (f) openFile(f); fileIn.value = ''; });
$('#btnSample').addEventListener('click', () => openSample());

async function openSample() {
  msg('예시 모델을 불러오는 중…');
  try {
    const res = await fetch('samples/sample_store.dxf');
    if (!res.ok) throw new Error('예시 파일이 없어요');
    await openBuffer(await res.arrayBuffer(), 'sample_store.dxf');
  } catch (e) { fail(e); }
}
async function openFile(file) {
  $('#skpNote').innerHTML = '';
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'dwg') {
    $('#skpNote').innerHTML = '<div class="warn" style="margin-top:18px">.dwg는 Autodesk 고유 바이너리 형식이라 브라우저가 직접 읽을 수 없어요. AutoCAD에서 <b>다른 이름으로 저장 → 파일 형식 “AutoCAD DXF (*.dxf)”</b>로 저장한 뒤 그 파일을 넣어 주세요. (AutoCAD가 없다면 무료 ODA File Converter로 DWG → DXF 변환)</div>';
    return;
  }
  msg('읽는 중…');
  try { await openBuffer(await file.arrayBuffer(), file.name); } catch (e) { fail(e); }
}
function fail(e) { console.error(e); msg(''); $('#skpNote').innerHTML = `<div class="warn" style="margin-top:18px">파일을 읽지 못했어요 — ${esc(e.message || e)}</div>`; }

async function openBuffer(buf, name) {
  const ext = name.split('.').pop().toLowerCase();
  ST.name = name; ST.ext = ext; ST.fromJson = ext === 'json'; ST.rateTouched = false;
  if (ext === 'json') {
    const L = JSON.parse(new TextDecoder().decode(buf));
    if (!L.W || !L.H || !L.doorIn || !Array.isArray(L.fixtures)) throw new Error('VMA 도면 JSON이 아니에요');
    ST.root = null; ST.plan = planFromLayout(L);
  } else {
    ST.buf = ext === 'dxf' ? buf : null;
    ST.root = await parseModel(buf, ext);
    ST.plan = analyzeRoot();
  }
  enterEditor();
}

function analyzeRoot() { // DXF는 cad.js가 이미 m · Y-위 장면으로 만들었다
  if (ST.ext !== 'dxf') return analyze(ST.root, ST.ext, { unit: $('#optUnit').value, up: 'auto' });
  const C = ST.root.userData.cad, P = analyze(ST.root, 'dxf', { unit: '1', up: 'Y', shape: C.freeShape ? 'free' : 'auto' });
  if (C.unitNote) P.warnings.unshift(C.unitNote);
  P.info = { ...P.info, cad: C };
  return P;
}
async function parseModel(buf, ext) {
  if (ext === 'dxf') { const { dxfToScene } = await import('./cad.js?v=20261207a'); return dxfToScene(buf, $('#optUnit').value); }
  const text = () => new TextDecoder().decode(buf);
  const quiet = new THREE.LoadingManager(); quiet.setURLModifier(() => 'data:,'); // 모델 안 텍스처 경로는 읽지 않는다 (평면만 필요)
  if (ext === 'dae') { const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js'); const r = new ColladaLoader(quiet).parse(text(), ''); if (!r) throw new Error('COLLADA 파일을 해석하지 못했어요'); return r.scene; }
  if (ext === 'kmz') { const { KMZLoader } = await import('three/addons/loaders/KMZLoader.js'); return new KMZLoader(quiet).parse(buf).scene; }
  if (ext === 'glb' || ext === 'gltf') { const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'); return await new Promise((res, rej) => new GLTFLoader(quiet).parse(buf, '', (g) => res(g.scene), (e) => rej(new Error('glTF를 읽지 못했어요 (.gltf는 .bin이 따로 있으면 안 돼요 — .glb로 내보내 주세요)')))); }
  if (ext === 'obj') { const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js'); return new OBJLoader(quiet).parse(text()); }
  if (ext === 'stl') { const { STLLoader } = await import('three/addons/loaders/STLLoader.js'); return new THREE.Mesh(new STLLoader(quiet).parse(buf)); }
  if (ext === 'fbx') { const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js'); return new FBXLoader(quiet).parse(buf, ''); }
  throw new Error(`.${ext} 형식은 지원하지 않아요`);
}

/* ============================== 이름으로 종류 · 역할 추정 ============================== */
const KW = [
  ['ignore', /바닥|floor|천장|ceiling|조명|light|lamp|샹들리에|chandelier|로고|logo|레터링|lettering|액자|quadro|frame|그림|painting|butterfly|러그|rug|carpet|사람|인물|person|people|human|figure|lisanne|ryan|susan|chris|derrick|emily|nancy|mario|bryce|josh/],
  ['door', /^문|문$|문\s|출입문|door|입구|출구|entrance|exit|gate/],
  ['partition', /가벽|파티션|칸막이|partition/],
  ['block', /계단|창고|주방|기둥|화장실|백룸|엘리베이터|stair|storage|stock|kitchen|column|pillar|toilet|wc|backroom|elevator|식물|화분|식재|플랜터|planter|plant|tree|bush|grass|cyperus|viola|asparagus|jasminum|lysimachia|dichondra|agonis|flower|butomus|ledum|miscanthus|fern|moss|rock|boulder|stone|pebble|돌|바위|자갈|화강석|granite|석재|레일|rail|라운지\s*바|(^|\s)바(\s|$)|bar\s*counter|lounge\s*bar|리셉션|reception/],
  ['counter', /계산|카운터|counter|cash|checkout|till|(^|[^a-z])pos([^a-z]|$)/],
  ['fitting', /피팅|탈의|fitting|dressing/],
  ['wall', /벽\s*(선반|진열|장|면)|월\s*선반|wall\s*(shelf|unit|display)|shelving/],
  ['table', /매대|테이블|진열|화장대|유리\s*돔|vanity|dome|가판|아일랜드|곤돌라|행거|선반|좌대|쇼케이스|table|display|island|gondola|hanger|rack|shelf|plinth|showcase|(^|[^a-z])(vp|pp|ip)([^a-z]|$)/],
];
function nameInfo(raw) {
  const s = String(raw || '').toLowerCase().replace(/[_\-#]+/g, ' ').trim();
  let kind = null; for (const [k, re] of KW) if (re.test(s)) { kind = k; break; }
  let role = null;
  if (/(^|[^a-z])vp([^a-z]|$)|쇼윈도|스테이지|stage/.test(s)) role = 'VP';
  else if (/(^|[^a-z])pp([^a-z]|$)|엔드\s*캡|endcap|end cap|포인트/.test(s)) role = 'PP';
  else if (/(^|[^a-z])ip([^a-z]|$)/.test(s)) role = 'IP';
  return { kind, role, inOut: /출구|exit/.test(s) ? 'out' : /입구|entrance/.test(s) ? 'in' : null };
}

/* ============================== 3D 모델 → 평면 ============================== */
function analyze(root, ext, opt) {
  const warnings = [];
  root.updateMatrixWorld(true);
  const upAxis = opt.up !== 'auto' ? opt.up : (ext === 'stl' ? 'Z' : 'Y');
  // 1) 물체 묶기: 하나뿐인 자식은 따라 내려가고, 그 아래 자식 하나하나를 '물체'로 본다 (스케치업 그룹·컴포넌트)
  let cont = root;
  const hasMesh = (o) => { let f = false; o.traverse((x) => { if (x.isMesh) f = true; }); return f; }; // 카메라·조명처럼 면이 없는 노드는 세지 않는다
  for (;;) { const kids = cont.children.filter(hasMesh); if (kids.length === 1 && kids[0].children.length && !kids[0].isMesh) cont = kids[0]; else break; }
  const groups = new Map(); const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    let key = o; if (o !== cont) while (key.parent && key.parent !== cont && key !== root) key = key.parent;
    if (key !== o && /층|floor|level|storey/i.test(key.name || '') && key.children.filter(hasMesh).length > 1) { let k2 = o; while (k2.parent && k2.parent !== key) k2 = k2.parent; key = k2; } // '1층' 같은 묶음 → 벽체 · 문 · 유리창을 따로
    if (!groups.has(key)) groups.set(key, { name: key.name || o.name || '', raw: [] });
    const g = groups.get(key), pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
    for (let k = 0; k < n; k++) { const i = idx ? idx.getX(k) : k; v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); g.raw.push(v.x, v.y, v.z); }
  });
  if (!groups.size) throw new Error('모델 안에 면(메시)이 없어요');
  // 2) 평면 좌표 (x 오른쪽, y 아래 = 남쪽, u 위) 와 단위
  const conv = upAxis === 'Y' ? (x, y, z) => [x, z, y] : (x, y, z) => [x, -y, z];
  let ext3 = [Infinity, -Infinity, Infinity, -Infinity];
  for (const g of groups.values()) for (let k = 0; k < g.raw.length; k += 3) { const [px, py] = conv(g.raw[k], g.raw[k + 1], g.raw[k + 2]); if (px < ext3[0]) ext3[0] = px; if (px > ext3[1]) ext3[1] = px; if (py < ext3[2]) ext3[2] = py; if (py > ext3[3]) ext3[3] = py; }
  const e = Math.max(ext3[1] - ext3[0], ext3[3] - ext3[2]);
  let unit = opt.unit !== 'auto' ? +opt.unit : 1, unitGuess = null;
  if (opt.unit === 'auto') {
    const hasUnits = ['dae', 'kmz', 'glb', 'gltf'].includes(ext);
    if (!hasUnits || e > 400) {
      if (e > 1500) unit = 0.001; else if (e > 150) unit = ext === 'fbx' ? 0.01 : 0.0254; else unit = 1;
      if (unit !== 1 || !hasUnits) unitGuess = { 1: 'm', 0.01: 'cm', 0.001: 'mm', 0.0254: 'inch' }[unit];
    }
  }
  if (unitGuess) warnings.push(`파일 단위를 <b>${unitGuess}</b>로 추정했어요. 가로·세로가 이상하면 ‘파일 단위’를 바꾸세요.`);
  for (const g of groups.values()) {
    const t = new Float32Array(g.raw.length);
    for (let k = 0; k < g.raw.length; k += 3) { const p = conv(g.raw[k], g.raw[k + 1], g.raw[k + 2]); t[k] = p[0] * unit; t[k + 1] = p[1] * unit; t[k + 2] = p[2] * unit; }
    g.t = t; g.raw = null; g.info = nameInfo(g.name);
  }
  // 3) 바닥 높이: 위를 향하는 넓은 수평면 중 가장 낮은 것 (두 좌표 변환 모두 좌우가 뒤집히므로 외적의 부호를 반대로 읽는다)
  let umin = Infinity, bb = [Infinity, -Infinity, Infinity, -Infinity];
  const horiz = new Map();
  for (const g of groups.values()) {
    const t = g.t;
    for (let k = 0; k < t.length; k += 9) {
      const ax = t[k], ay = t[k + 1], az = t[k + 2], bx = t[k + 3], by = t[k + 4], bz = t[k + 5], cx = t[k + 6], cy = t[k + 7], cz = t[k + 8];
      umin = Math.min(umin, az, bz, cz);
      const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9 || Math.abs(nz) / nl < 0.95) continue;
      const key = Math.round(((az + bz + cz) / 3) / 0.02), h = horiz.get(key) || { up: 0, any: 0 };
      h.any += nl / 2; if (-nz > 0) h.up += nl / 2; horiz.set(key, h);
    }
  }
  const planArea = Math.max(1, (ext3[1] - ext3[0]) * (ext3[3] - ext3[2]) * unit * unit);
  const keys = [...horiz.keys()].sort((a, b) => a - b);
  let z0 = umin;
  const kUp = keys.find((k) => horiz.get(k).up >= 0.25 * planArea), kAny = keys.find((k) => horiz.get(k).any >= 0.25 * planArea);
  if (kUp !== undefined) z0 = kUp * 0.02; else if (kAny !== undefined) z0 = kAny * 0.02;
  const lo = z0 + BAND[0], hi = z0 + BAND[1];
  // 4) 격자 범위: 장애물 높이에 걸리는 삼각형 + 바닥면
  for (const g of groups.values()) {
    const t = g.t;
    for (let k = 0; k < t.length; k += 9) {
      const umx = Math.max(t[k + 2], t[k + 5], t[k + 8]), umn = Math.min(t[k + 2], t[k + 5], t[k + 8]);
      const inBand = umx >= lo && umn <= hi, isFloor = umx <= z0 + 0.05 && umn >= z0 - 0.05;
      if (!inBand && !isFloor) continue;
      for (const q of [0, 3, 6]) { const x = t[k + q], y = t[k + q + 1]; if (x < bb[0]) bb[0] = x; if (x > bb[1]) bb[1] = x; if (y < bb[2]) bb[2] = y; if (y > bb[3]) bb[3] = y; }
    }
  }
  if (!isFinite(bb[0])) throw new Error('바닥 위 0.1–1.7m 높이에 걸리는 물체가 없어요. ‘위쪽 축’을 바꿔 보세요');
  const gx0 = bb[0], gy0 = bb[2];
  const nx = Math.max(1, Math.ceil((bb[1] - bb[0]) / CELL)), ny = Math.max(1, Math.ceil((bb[3] - bb[2]) / CELL)), N = nx * ny;
  if (N > 4e6) throw new Error(`모델이 너무 커요 (${r2(bb[1] - bb[0])} × ${r2(bb[3] - bb[2])} m). ‘파일 단위’를 확인하세요`);
  const cellOf = (x, y) => { const i = Math.min(nx - 1, Math.max(0, Math.floor((x - gx0) / CELL))), j = Math.min(ny - 1, Math.max(0, Math.floor((y - gy0) / CELL))); return j * nx + i; };
  // 5) 삼각형을 촘촘히 찍어 칸 채우기 (장애물 높이 안 / 바닥면)
  const occ = new Uint8Array(N), floor = new Uint8Array(N), occW = new Uint8Array(N); let floorN = 0;
  if (ext === 'dxf') for (const g of groups.values()) g.cadWall = /^(벽체|유리창)\s/.test(g.name); // CAD는 벽 레이어를 알고 있다 → 바깥벽 · 문 구멍은 벽 레이어만 보고 찾는다
  const doorObjs = [];
  for (const g of groups.values()) {
    const t = g.t, kind = g.info.kind; g.cells = new Map();
    for (let k = 0; k < t.length; k += 9) {
      const az = t[k + 2], bz = t[k + 5], cz = t[k + 8];
      const umx = Math.max(az, bz, cz), umn = Math.min(az, bz, cz);
      if (umx <= z0 + 0.05 && umn >= z0 - 0.05) sampleTri(t, k, z0 - 0.05, z0 + 0.05, 0.05, (x, y) => { const c = cellOf(x, y); if (!floor[c]) { floor[c] = 1; floorN++; } });
      if (kind === 'ignore' || umx < lo || umn > hi) continue;
      sampleTri(t, k, lo, hi, 0.05, (x, y, u) => { const c = cellOf(x, y); const m = g.cells.get(c); if (m === undefined || u > m) g.cells.set(c, u); if (kind !== 'door') occ[c] = 1; if (g.cadWall) occW[c] = 1; });
    }
    if (kind === 'door' && g.cells.size) doorObjs.push(g);
  }
  // 5b) 사각형이 아닌 평면: 바닥 칸이 바닥 경계 상자의 85% 미만이면 바닥 모양을 그대로 쓴다
  { let i0 = nx, i1 = -1, j0 = ny, j1 = -1; for (let k = 0; k < N; k++) if (floor[k]) { const i = k % nx, j = (k / nx) | 0; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    const fillR = floorN / Math.max(1, (i1 - i0 + 1) * (j1 - j0 + 1));
    if (opt.shape === 'free' || (opt.shape !== 'rect' && floorN * CELL * CELL >= 20 && fillR < 0.85)) return analyzeFree({ groups, occ, floor, nx, ny, z0, warnings, unit, upAxis }); }
  // 6) 바깥벽: 각 변에서 처음 만나는 채워진 칸 줄의 위치와 두께 (중앙값)
  const sides = {}, wocc = occW.some((x) => x) ? occW : occ;
  const scan = (side) => {
    const horizSide = side === 'N' || side === 'S', L = horizSide ? nx : ny, D = horizSide ? ny : nx;
    const at = (a, b) => (horizSide ? (side === 'N' ? b * nx + a : (ny - 1 - b) * nx + a) : (side === 'W' ? a * nx + b : a * nx + (nx - 1 - b))); // a = 변을 따라, b = 안쪽으로
    const ss = [], rr = [];
    for (let a = 0; a < L; a++) { let b = 0; while (b < D / 3 && !wocc[at(a, b)]) b++; if (b >= D / 3) continue; let last = b, gap = 0; for (let q = b; q < Math.min(D, b + 12); q++) { if (wocc[at(a, q)]) { last = q; gap = 0; } else if (++gap > 4) break; } ss.push(b); rr.push([b, last - b + 1]); } // 벽은 겉면만 있어 속이 비므로 0.4m 이하 빈칸은 이어 본다
    if (ss.length < 0.5 * L) return { wall: false, inner: 0, L, at };
    const sMed = median(ss); const good = rr.filter(([b]) => Math.abs(b - sMed) <= 2).map(([, r]) => r);
    const rMed = median(good);
    if (!good.length || rMed > 8) return { wall: false, inner: 0, L, at };
    return { wall: true, outer: sMed, inner: sMed + rMed, L, at };
  };
  for (const s of ['N', 'S', 'W', 'E']) sides[s] = scan(s);
  const iW = sides.W.inner, iE = sides.E.inner, iN = sides.N.inner, iS = sides.S.inner;
  const inx0 = iW, inx1 = nx - iE, iny0 = iN, iny1 = ny - iS; // 실내 칸 범위 [inx0, inx1)
  const W = (inx1 - inx0) * CELL, H = (iny1 - iny0) * CELL;
  if (W < 2 || H < 2) throw new Error(`실내가 너무 작게 읽혔어요 (${r2(W)} × ${r2(H)} m). ‘파일 단위’나 ‘위쪽 축’을 바꿔 보세요`);
  const inside = (c) => { const i = c % nx, j = (c / nx) | 0; return i >= inx0 && i < inx1 && j >= iny0 && j < iny1; };
  const toX = (i) => (i - inx0) * CELL, toY = (j) => (j - iny0) * CELL;
  // 벽 직사각형 안에 바닥이 없는 넓은 곳(유리 파사드 바깥 · ㄱ자 매장 등)이 있으면 바닥 모양을 그대로 쓰는 방식으로
  if (opt.shape !== 'rect' && floorN * CELL * CELL >= 20) { let fIn = 0, tIn = 0; for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) { tIn++; if (floor[j * nx + i]) fIn++; } if (tIn && fIn / tIn < 0.9) return analyzeFree({ groups, occ, floor, nx, ny, z0, warnings, unit, upAxis }); }
  const wallCount = ['N', 'S', 'W', 'E'].filter((s) => sides[s].wall).length;
  if (!wallCount) warnings.push('바깥벽을 찾지 못해서 모델 전체 범위를 매장으로 봤어요.');
  // 7) 문: 벽 띠의 빈 구간 + 이름이 ‘입구·출구·문’인 물체
  const cands = [];
  for (const s of ['N', 'S', 'W', 'E']) {
    const sd = sides[s], horizSide = s === 'N' || s === 'S';
    const a0 = horizSide ? inx0 : iny0, a1 = horizSide ? inx1 : iny1;
    if (!sd.wall) { if (wallCount >= 2) cands.push({ side: s, pos: ((a1 - a0) * CELL) / 2, w: Math.min(6, (a1 - a0) * CELL - 0.4), open: true }); continue; }
    let run = -1;
    for (let a = a0; a <= a1; a++) {
      let has = a < a1 ? false : true;
      if (a < a1) for (let b = sd.outer; b < sd.inner; b++) if (wocc[sd.at(a, b)]) { has = true; break; }
      if (!has && run < 0) run = a;
      if (has && run >= 0) { const len = (a - run) * CELL; if (len >= 0.6) cands.push({ side: s, pos: ((run + a) / 2 - a0) * CELL, w: Math.min(6, len) }); run = -1; }
    }
  }
  for (const g of doorObjs) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of g.cells.keys()) { const i = c % nx, j = (c / nx) | 0; x0 = Math.min(x0, toX(i)); x1 = Math.max(x1, toX(i + 1)); y0 = Math.min(y0, toY(j)); y1 = Math.max(y1, toY(j + 1)); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, dist = { W: Math.abs(cx), E: Math.abs(W - cx), N: Math.abs(cy), S: Math.abs(H - cy) };
    const s = Object.keys(dist).sort((a, b) => dist[a] - dist[b])[0];
    const along = s === 'N' || s === 'S' ? [x0, x1] : [y0, y1];
    // 같은 자리의 빈 구간 후보는 이름 있는 문으로 바꾼다
    const hole = cands.find((c) => c.side === s && (!c.named || c.hole) && !c.open && c.pos - c.w / 2 <= along[1] && c.pos + c.w / 2 >= along[0]); // 문짝이 벽 구멍 안에 있으면 구멍 폭이 실제 개구부 (양개문 등)
    if (hole) { hole.hole = true; if (!hole.named || hole.named === 'door') hole.named = g.info.inOut || 'door'; continue; }
    for (let k = cands.length - 1; k >= 0; k--) if (cands[k].side === s && Math.abs(cands[k].pos - (along[0] + along[1]) / 2) < 1.5) cands.splice(k, 1);
    cands.push({ side: s, pos: (along[0] + along[1]) / 2, w: Math.max(0.8, Math.min(6, along[1] - along[0])), named: g.info.inOut || 'door' });
  }
  const sideLen = (s) => (s === 'N' || s === 'S' ? W : H);
  for (const c of cands) { c.w = Math.max(0.8, r2(c.w)); c.pos = r2(Math.min(sideLen(c.side) - c.w / 2, Math.max(c.w / 2, c.pos))); }
  const byW = [...cands].sort((a, b) => b.w - a.w || (b.side === 'S') - (a.side === 'S'));
  let din = cands.find((c) => c.named === 'in') || byW.find((c) => c.named !== 'out') || null;
  let dout = cands.find((c) => c.named === 'out' && c !== din) || byW.find((c) => c !== din && c.named !== 'in') || null;
  if (!din) { din = { side: 'S', pos: r2(W / 2), w: 1.2 }; dout = null; warnings.push('입구를 찾지 못했어요. <b>고치기</b>를 누르고 평면의 입구(초록 표시)를 끌어 제자리로 옮겨 주세요.'); }
  const doors = { in: pickDoor(din), out: dout ? pickDoor(dout) : 'same' };
  // 8) 물체 → 덩어리(8방향 연결) → 집기 / 가벽
  const items = []; let auto = 0;
  for (const g of groups.values()) {
    if (g.info.kind === 'ignore' || g.info.kind === 'door' || !g.cells.size) continue;
    const cells = new Set([...g.cells.keys()].filter(inside));
    const comps = [];
    for (const c0 of cells) {
      if (!cells.has(c0)) continue;
      const comp = [c0]; cells.delete(c0);
      for (let q = 0; q < comp.length; q++) {
        const c = comp[q], i = c % nx;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (!di && !dj) continue; if (i + di < 0 || i + di >= nx) continue; const nb = c + dj * nx + di; if (cells.has(nb)) { cells.delete(nb); comp.push(nb); } }
      }
      if (comp.length >= 6) comps.push(fillHoles(comp, nx, ny, inside));
    }
    comps.sort((a, b) => b.length - a.length);
    comps.forEach((comp, k) => {
      let imin = Infinity, imax = -1, jmin = Infinity, jmax = -1, top = -Infinity, sx = 0, sy = 0;
      for (const c of comp) { const i = c % nx, j = (c / nx) | 0; if (i < imin) imin = i; if (i > imax) imax = i; if (j < jmin) jmin = j; if (j > jmax) jmax = j; const u = g.cells.get(c); if (u !== undefined && u > top) top = u; sx += i; sy += j; }
      const x0 = toX(imin + 0.5), x1 = toX(imax + 0.5), y0 = toY(jmin + 0.5), y1 = toY(jmax + 0.5), w = Math.max(CELL, x1 - x0), d = Math.max(CELL, y1 - y0); // 면이 칸 경계에 걸리면 한 칸 크게 잡히므로 양쪽 반 칸씩 줄인다
      const fill = comp.length / ((imax - imin + 1) * (jmax - jmin + 1));
      const tall = top >= z0 + TALL_H;
      // 가장자리에 붙은 얇은 조각 (바깥벽 두께 반올림 찌꺼기)은 버린다
      if (Math.min(w, d) <= 0.15 && (x0 < 0.25 || y0 < 0.25 || W - x1 < 0.25 || H - y1 < 0.25)) return;
      const name = g.name ? (comps.length > 1 ? `${g.name} ${k + 1}` : g.name) : `집기 ${++auto}`;
      const shape = pca(comp, nx, sx / comp.length, sy / comp.length);
      const thin = shape.minor <= 0.35 && shape.major >= 0.8, curvy = tall && fill < 0.45 && shape.major >= 1.5;
      const base = { id: items.length, name, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w, d, tall, role: g.info.role || 'IP' };
      if (g.info.kind === 'partition' || (!g.info.kind && tall && (thin || curvy))) {
        items.push({ ...base, type: 'partition', pts: polyline(comp, nx, shape, toX, toY, thin) });
        return;
      }
      let type = g.info.kind;
      if (!type || type === 'partition') type = edgeShelf(x0, y0, x1, y1, W, H) ? 'wall' : 'table';
      const round = type === 'table' && fill > 0.66 && fill < 0.86 && Math.abs(w - d) / Math.max(w, d) < 0.15 && Math.min(w, d) >= 0.4;
      const fp = !round && fill < 0.85 && comp.length >= 6 ? fpOf(comp, nx, imin, imax, jmin, jmax) : null;
      items.push({ ...base, type, shape: round ? 'round' : 'rect', ...(round ? { w: (w + d) / 2, d: (w + d) / 2 } : {}), ...(fp ? { footprint: fp } : {}) });
    });
  }
  // 9) 바닥이 없는 곳 (ㄱ자 매장 등) → 막힘
  const used = new Uint8Array(N); for (const g of groups.values()) if (g.cells) for (const c of g.cells.keys()) used[c] = 1;
  let inFloor = 0, inTot = 0; for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) { inTot++; if (floor[j * nx + i]) inFloor++; }
  if (inFloor / inTot >= 0.4 && inFloor / inTot < 0.97) {
    for (const rc of floorHoles(floor, used, nx, inx0, inx1, iny0, iny1)) items.push({ id: items.length, name: '바닥 없음', type: 'block', x: toX(rc[0]) + (rc[1] - rc[0]) * CELL / 2, y: toY(rc[2]) + (rc[3] - rc[2]) * CELL / 2, w: (rc[1] - rc[0]) * CELL, d: (rc[3] - rc[2]) * CELL, tall: false, role: 'IP', shape: 'rect' });
  }
  if (!items.length) warnings.push('집기를 찾지 못했어요. 집기가 바닥에서 0.1–1.7m 높이에 있는지, ‘위쪽 축’이 맞는지 확인하세요.');
  return { W: r2(W), H: r2(H), items: splitBays(absorbSmall(items)), doors, warnings, info: { unit, upAxis, z0, groups: groups.size } };
}
// 겉면만 찍힌 물체의 속 채우기: 덩어리 바깥에서 닿지 않는 빈칸 = 속
// 사각형이 아닌 평면 (원형실 · 곡면 벽 · ㄱ자 등): 바닥면 모양을 그대로 '걸을 수 있는 바닥' 마스크로, 벽은 칸 그대로 '벽' 마스크로 넘긴다
const WALLISH = /벽체|외벽|내벽|벽\s*마감|커튼\s*월|유리창|유리\s*벽|창호|glass|window|(^|[^a-z])wall(?!\s*(shelf|unit|display))/;
// 실제 발자국: 덩어리 칸을 줄 단위 구간으로 (집기 가운데 기준 원점)
function fpOf(cells, nx, imin, imax, jmin, jmax) {
  const set = new Set(cells), runs = [];
  for (let j = jmin; j <= jmax; j++) { let s0 = -1; for (let i = imin; i <= imax + 1; i++) { const on = i <= imax && set.has(j * nx + i); if (on && s0 < 0) s0 = i; if (!on && s0 >= 0) { runs.push([j - jmin, s0 - imin, i - imin]); s0 = -1; } } }
  return { ox: -(imax - imin + 1) / 2 * CELL, oy: -(jmax - jmin + 1) / 2 * CELL, runs };
}
function cellsOfItem(o) { // 평면 0.1m 칸 집합 (발자국이 있으면 그 칸, 없으면 직사각형)
  const out = new Set();
  if (o.footprint) { const F = o.footprint, ox = o.x + F.ox, oy = o.y + F.oy; for (const [j, a, b] of F.runs) for (let i = a; i < b; i++) out.add(Math.floor((ox + (i + 0.5) * CELL) / CELL) + ',' + Math.floor((oy + (j + 0.5) * CELL) / CELL)); }
  else for (let y = o.y - o.d / 2 + CELL / 2; y < o.y + o.d / 2; y += CELL) for (let x = o.x - o.w / 2 + CELL / 2; x < o.x + o.w / 2; x += CELL) out.add(Math.floor(x / CELL) + ',' + Math.floor(y / CELL));
  return out;
}
// 큰 집기 위 · 안에 놓인 작은 물체(진열 상품 · POP · 소품)는 큰 집기의 일부로 본다 (실제 칸이 80% 이상 겹칠 때)
function absorbSmall(items) {
  const cs = new Map(items.map((o) => [o, cellsOfItem(o)]));
  const big = items.filter((o) => o.type !== 'partition' && o.type !== 'block');
  return items.filter((o) => {
    if (o.type === 'partition' || o.type === 'counter' || o.type === 'fitting') return true;
    const mine = cs.get(o); if (!mine.size) return true;
    return !big.some((g) => { if (g === o || cs.get(g).size <= mine.size * 1.5) return false; const G = cs.get(g); let ov = 0; for (const c of mine) if (G.has(c)) ov++; return ov / mine.size >= 0.8; });
  }).map((o, k) => ({ ...o, id: k, ...(BROWSE.has(o.type) && o.w * o.d < 0.15 ? { type: 'block', smallProp: true } : {}) })); // 0.15㎡ 미만 소품 = 끌림 없는 장애물
}
// 긴 벽 진열 · 긴 진열장은 약 1.5m 베이로 나눈다 (베이마다 상품이 있어 하나의 목적지로 보면 끌림이 너무 작다)
function splitBays(items) {
  const out = [];
  for (const o of items) {
    const L = Math.max(o.w, o.d), D = Math.min(o.w, o.d), long = (o.type === 'wall' && L >= 2.4) || (o.type === 'table' && L >= 3 && D <= 0.9);
    if (!long) { out.push(o); continue; }
    const hor = o.w >= o.d, n = Math.max(2, Math.round(L / 1.5)), seg = L / n;
    for (let k = 0; k < n; k++) {
      const c0 = -L / 2 + k * seg, sub = { ...o, name: `${o.name} ${k + 1}`, bay: true };
      if (hor) { sub.x = r2(o.x + c0 + seg / 2); sub.w = r2(seg); } else { sub.y = r2(o.y + c0 + seg / 2); sub.d = r2(seg); }
      if (o.footprint) { // 발자국도 베이 구간만
        const F = o.footprint, gx = o.x + F.ox, gy = o.y + F.oy, runs = [];
        if (hor) { const a0 = Math.round((o.x + c0 - gx) / CELL), a1 = Math.round((o.x + c0 + seg - gx) / CELL); for (const [j, a, b] of F.runs) { const A = Math.max(a, a0), B = Math.min(b, a1); if (B > A) runs.push([j, A - a0, B - a0]); } sub.footprint = { ox: gx + a0 * CELL - sub.x, oy: F.oy, runs }; }
        else { const b0 = Math.round((o.y + c0 - gy) / CELL), b1 = Math.round((o.y + c0 + seg - gy) / CELL); for (const [j, a, b] of F.runs) if (j >= b0 && j < b1) runs.push([j - b0, a, b]); sub.footprint = { ox: F.ox, oy: gy + b0 * CELL - sub.y, runs }; }
        if (!sub.footprint.runs.length) continue;
      }
      out.push(sub);
    }
  }
  return out.map((o, k) => ({ ...o, id: k }));
}
function absorbSmall_rect(items) {
  const R = (o) => [o.x - o.w / 2, o.x + o.w / 2, o.y - o.d / 2, o.y + o.d / 2];
  const big = items.filter((o) => o.type !== 'partition' && o.type !== 'block');
  return items.filter((o) => {
    if (o.type === 'partition' || o.type === 'counter' || o.type === 'fitting') return true;
    const [l, r, t, b] = R(o), a = Math.max(1e-6, (r - l) * (b - t));
    return !big.some((g) => { if (g === o || g.w * g.d <= o.w * o.d * 1.5) return false; const [L, Rr, T, B] = R(g); const ov = Math.max(0, Math.min(r, Rr) - Math.max(l, L)) * Math.max(0, Math.min(b, B) - Math.max(t, T)); return ov / a >= 0.8; });
  }).map((o, k) => ({ ...o, id: k }));
}
function rle(mask, nx, i0, i1, j0, j1) { const runs = []; for (let j = j0; j < j1; j++) { let s = -1; for (let i = i0; i <= i1; i++) { const on = i < i1 && mask[j * nx + i]; if (on && s < 0) s = i; if (!on && s >= 0) { runs.push([j - j0, s - i0, i - i0]); s = -1; } } } return { nx: i1 - i0, ny: j1 - j0, runs }; }
function analyzeFree(A) {
  const { groups, occ, floor, nx, ny, z0, warnings, unit, upAxis } = A, N = nx * ny;
  // 1) 실내 범위 = 바닥 칸 경계 상자 (+ 한 칸)
  let fi0 = nx, fi1 = -1, fj0 = ny, fj1 = -1;
  for (let k = 0; k < N; k++) if (floor[k]) { const i = k % nx, j = (k / nx) | 0; if (i < fi0) fi0 = i; if (i > fi1) fi1 = i; if (j < fj0) fj0 = j; if (j > fj1) fj1 = j; }
  const inx0 = Math.max(0, fi0 - 1), inx1 = Math.min(nx, fi1 + 2), iny0 = Math.max(0, fj0 - 1), iny1 = Math.min(ny, fj1 + 2);
  const W = (inx1 - inx0) * CELL, H = (iny1 - iny0) * CELL;
  const inRect = (c) => { const i = c % nx, j = (c / nx) | 0; return i >= inx0 && i < inx1 && j >= iny0 && j < iny1; };
  const toX = (i) => (i - inx0) * CELL, toY = (j) => (j - iny0) * CELL;
  // 2) 바닥 마스크: 바깥(경계에서 닿는 바닥 아닌 칸)과 구멍 구분. 3㎡ 미만 구멍(집기 밑 등)은 바닥으로
  const fm = new Uint8Array(N), outside = new Uint8Array(N);
  for (let k = 0; k < N; k++) fm[k] = floor[k];
  const q = [];
  for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) if ((i === inx0 || i === inx1 - 1 || j === iny0 || j === iny1 - 1) && !fm[j * nx + i]) { outside[j * nx + i] = 1; q.push(j * nx + i); }
  while (q.length) { const k = q.pop(), i = k % nx, j = (k / nx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < inx0 || b < iny0 || a >= inx1 || b >= iny1) continue; const n = b * nx + a; if (!fm[n] && !outside[n]) { outside[n] = 1; q.push(n); } } }
  const seen = new Uint8Array(N);
  for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) {
    const k0 = j * nx + i; if (fm[k0] || outside[k0] || seen[k0]) continue;
    const comp = [k0]; seen[k0] = 1;
    for (let t = 0; t < comp.length; t++) { const k = comp[t], a = k % nx, b = (k / nx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = (b + dj) * nx + a + di; if (a + di < inx0 || b + dj < iny0 || a + di >= inx1 || b + dj >= iny1) continue; if (!fm[n] && !outside[n] && !seen[n]) { seen[n] = 1; comp.push(n); } } }
    if (comp.length * CELL * CELL < 3) for (const k of comp) fm[k] = 1; // 작은 구멍 = 바닥 (계단 · 보이드 같은 큰 구멍은 막힘으로 남김)
  }
  // 3) 물체 → 덩어리: 벽 같은 것은 벽 마스크로, 나머지는 집기
  const wm = new Uint8Array(N), items = []; let auto = 0;
  const nearOut = (c, r) => { const i = c % nx, j = (c / nx) | 0; for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const a = i + di, b = j + dj; if (a < inx0 || b < iny0 || a >= inx1 || b >= iny1) return true; if (outside[b * nx + a]) return true; } return false; };
  const doorCells = [];
  for (const g of groups.values()) {
    if (!g.cells || !g.cells.size) continue;
    if (g.info.kind === 'door') { doorCells.push({ g, cells: [...g.cells.keys()].filter(inRect) }); continue; }
    if (g.info.kind === 'ignore') continue;
    const cells = new Set([...g.cells.keys()].filter(inRect)); const comps = [];
    for (const c0 of cells) {
      if (!cells.has(c0)) continue; const comp = [c0]; cells.delete(c0);
      for (let t = 0; t < comp.length; t++) { const c = comp[t], i = c % nx; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (!di && !dj) continue; if (i + di < 0 || i + di >= nx) continue; const nb = c + dj * nx + di; if (cells.has(nb)) { cells.delete(nb); comp.push(nb); } } }
      if (comp.length >= 4) comps.push(comp);
    }
    comps.sort((a, b) => b.length - a.length);
    comps.forEach((comp, k) => {
      const onFloor = comp.filter((c) => fm[c] || !outside[c]).length / comp.length;
      if (onFloor < 0.4) return; // 바깥(대지 · 외부 조경)은 버림
      let imin = Infinity, imax = -1, jmin = Infinity, jmax = -1, top = -Infinity, sx = 0, sy = 0;
      for (const c of comp) { const i = c % nx, j = (c / nx) | 0; if (i < imin) imin = i; if (i > imax) imax = i; if (j < jmin) jmin = j; if (j > jmax) jmax = j; const u = g.cells.get(c); if (u !== undefined && u > top) top = u; sx += i; sy += j; }
      const tall = top >= z0 + TALL_H, shape = pca(comp, nx, sx / comp.length, sy / comp.length);
      const fill = comp.length / ((imax - imin + 1) * (jmax - jmin + 1));
      const thin = shape.minor <= 0.35 && shape.major >= 0.8, curvy = tall && fill < 0.45 && shape.major >= 1.5;
      const wallish = g.info.kind === 'partition' || WALLISH.test(String(g.name).toLowerCase().replace(/[_\-#]+/g, ' ')) || (!g.info.kind && tall && (thin || curvy));
      if (wallish && g.info.kind !== 'table' && g.info.kind !== 'counter' && g.info.kind !== 'fitting') {
        const nmL = String(g.name).toLowerCase();
        const freestanding = !comp.some((c) => nearOut(c, 5)) && !/벽체|외벽|내벽|칸막이|partition/.test(nmL); // 바깥 테두리에 안 붙은 곡선 · 얇은 키 큰 물체 = 구조 설치물
        if (freestanding) {
          const fp = fpOf(comp, nx, imin, imax, jmin, jmax), x0 = toX(imin + 0.5), x1 = toX(imax + 0.5), y0 = toY(jmin + 0.5), y1 = toY(jmax + 0.5);
          items.push({ id: items.length, name: (g.name ? g.name.replace(/_/g, ' ').trim() : '') || '구조 설치물', x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: Math.max(CELL, x1 - x0), d: Math.max(CELL, y1 - y0), tall: tall && !/글래스|유리|glass/.test(nmL), role: 'IP', type: 'block', shape: 'rect', footprint: fp, install: true });
          return;
        }
        for (const c of comp) wm[c] = 1; return; // 벽 = 칸 그대로 (속 채우기 안 함 — 곡면 벽이 닫힌 모양을 만들면 방 전체가 벽이 된다)
      }
      const filled = fillHoles(comp, nx, ny, inRect);
      if (filled.length > comp.length) { imin = Infinity; imax = -1; jmin = Infinity; jmax = -1; for (const c of filled) { const i = c % nx, j = (c / nx) | 0; imin = Math.min(imin, i); imax = Math.max(imax, i); jmin = Math.min(jmin, j); jmax = Math.max(jmax, j); } }
      const x0 = toX(imin + 0.5), x1 = toX(imax + 0.5), y0 = toY(jmin + 0.5), y1 = toY(jmax + 0.5), w = Math.max(CELL, x1 - x0), d = Math.max(CELL, y1 - y0);
      const name = g.name ? (comps.length > 1 ? `${g.name} ${k + 1}` : g.name) : `집기 ${++auto}`;
      let type = g.info.kind || 'table'; if (type === 'partition') type = 'table';
      // 벽에 붙은 긴 집기 = 벽 선반: 바닥이 넓은 쪽을 본다
      let face;
      const edgeHug = filled.filter((c) => nearOut(c, 4) || (() => { const i = c % nx, j = (c / nx) | 0; for (const [di, dj] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) if (wm[(j + dj) * nx + i + di]) return true; return false; })()).length / filled.length;
      if ((type === 'table' && !g.info.kind && edgeHug > 0.5 && Math.max(w, d) >= 1.0 && Math.max(w, d) >= 1.5 * Math.min(w, d)) || type === 'wall' || type === 'counter' || type === 'fitting') {
        if (type === 'table') type = 'wall';
        const strip = (i0, i1, j0, j1) => { let n = 0; for (let j = Math.max(iny0, j0); j < Math.min(iny1, j1); j++) for (let i = Math.max(inx0, i0); i < Math.min(inx1, i1); i++) if (fm[j * nx + i] && !wm[j * nx + i] && !occ[j * nx + i]) n++; return n; };
        const s6 = type === 'counter' || type === 'fitting' ? 25 : 6; // 계산대 · 피팅룸은 2.5m 깊이까지 — 뒤쪽 직원 통로(1m 남짓)를 앞으로 착각하지 않게
        const sc = { N: strip(imin, imax + 1, jmin - s6, jmin), S: strip(imin, imax + 1, jmax + 1, jmax + 1 + s6), W: strip(imin - s6, imin, jmin, jmax + 1), E: strip(imax + 1, imax + 1 + s6, jmin, jmax + 1) };
        face = Object.keys(sc).sort((a, b) => sc[b] - sc[a])[0];
        if (type === 'counter') { // 계산대 뒤 1.5m 안에 벽이 있으면 그 사이 = 직원 구역 → 손님은 못 들어감
          const back = { N: 'S', S: 'N', W: 'E', E: 'W' }[face], vert = back === 'N' || back === 'S', step = back === 'N' || back === 'W' ? -1 : 1;
          let hit = -1; for (let t = 1; t <= 15 && hit < 0; t++) { let solid = 0, n = 0; for (let a = vert ? imin : jmin; a <= (vert ? imax : jmax); a++) { const i = vert ? a : (step > 0 ? imax + t : imin - t), j = vert ? (step > 0 ? jmax + t : jmin - t) : a; n++; if (i < inx0 || j < iny0 || i >= inx1 || j >= iny1 || wm[j * nx + i] || !fm[j * nx + i] || outside[j * nx + i]) solid++; } if (solid >= 0.5 * n) hit = t; }
          if (hit > 1) for (let t = 1; t < hit; t++) for (let a = (vert ? imin : jmin) - 2; a <= (vert ? imax : jmax) + 2; a++) { const i = vert ? a : (step > 0 ? imax + t : imin - t), j = vert ? (step > 0 ? jmax + t : jmin - t) : a; if (i >= inx0 && j >= iny0 && i < inx1 && j < iny1) wm[j * nx + i] = 1; }
        }
      }
      const round = type === 'table' && fill > 0.66 && fill < 0.86 && Math.abs(w - d) / Math.max(w, d) < 0.15 && Math.min(w, d) >= 0.4;
      const fill2 = filled.length / ((imax - imin + 1) * (jmax - jmin + 1)), fp = !round && fill2 < 0.85 && filled.length >= 6 ? fpOf(filled, nx, imin, imax, jmin, jmax) : null; // 곡선 · ㄷ자 집기 = 실제 칸 모양
      items.push({ id: items.length, name, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w, d, tall, role: g.info.role || 'IP', type, shape: round ? 'round' : 'rect', ...(face ? { face } : {}), ...(round ? { w: (w + d) / 2, d: (w + d) / 2 } : {}), ...(fp ? { footprint: fp } : {}) });
    });
  }
  // 4) 문: 바깥에 닿는 이름 있는 문 → 없으면 바닥 경계 중 벽·장애물이 없는 구간
  const cands = [];
  for (const { g, cells } of doorCells) {
    if (!cells.length || !cells.some((c) => nearOut(c, 10))) continue; // 실내 문(방 사이)은 제외
    let sx = 0, sy = 0; for (const c of cells) { sx += c % nx; sy += (c / nx) | 0; }
    cands.push({ i: sx / cells.length, j: sy / cells.length, len: Math.min(2.0, Math.max(0.9, Math.sqrt(cells.length) * CELL)), named: g.info.inOut || 'door', name: g.name });
  }
  if (!cands.length) {
    const open = new Uint8Array(N);
    for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) {
      const k = j * nx + i; if (!fm[k]) continue;
      const outs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([di, dj]) => { const a = i + di, b = j + dj; return a < inx0 || b < iny0 || a >= inx1 || b >= iny1 || outside[b * nx + a]; });
      if (!outs.length) continue;
      // 바깥 방향으로만 0.5m 안에 벽 · 유리 · 장애물이 없으면 열린 곳 (안쪽에 붙은 쇼윈도 진열은 상관없음)
      const blockedOut = outs.every(([di, dj]) => { for (let t = 0; t <= 5; t++) { for (const w of [-1, 0, 1]) { const a = i + di * t + (dj ? w : 0), b = j + dj * t + (di ? w : 0); if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const n = b * nx + a; if (occ[n] || wm[n]) return true; } } return false; });
      if (!blockedOut) open[k] = 1;
    }
    const s2 = new Uint8Array(N);
    for (let k0 = 0; k0 < N; k0++) {
      if (!open[k0] || s2[k0]) continue; const comp = [k0]; s2[k0] = 1;
      for (let t = 0; t < comp.length; t++) { const c = comp[t], i = c % nx, j = (c / nx) | 0; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const n = (j + dj) * nx + i + di; if (n >= 0 && n < N && open[n] && !s2[n]) { s2[n] = 1; comp.push(n); } } }
      let i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1, sx = 0, sy = 0; for (const c of comp) { const i = c % nx, j = (c / nx) | 0; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); sx += i; sy += j; }
      const len = Math.max(i1 - i0 + 1, j1 - j0 + 1) * CELL; if (len >= 0.8) cands.push({ i: sx / comp.length, j: sy / comp.length, len: Math.max(1.6, Math.min(2.4, len)) }); // 매장 출입문은 보통 1.6–1.8m — 칸으로 읽은 틈은 좁게 나오기 쉽다
    }
  }
  cands.sort((a, b) => (b.named === 'in') - (a.named === 'in') || (!!b.named) - (!!a.named) || b.len - a.len);
  const toSide = (c) => { const x = toX(c.i + 0.5), y = toY(c.j + 0.5), dd = { W: x, E: W - x, N: y, S: H - y }; const side = Object.keys(dd).sort((a, b) => dd[a] - dd[b])[0]; const pos = side === 'N' || side === 'S' ? x : y, len = side === 'N' || side === 'S' ? W : H, w = Math.max(0.9, r2(c.len)); return { side, pos: r2(Math.min(len - w / 2, Math.max(w / 2, pos))), w, x, y }; };
  const din = cands[0] ? toSide(cands[0]) : null;
  const doutC = cands.find((c) => c !== cands[0] && c.named === 'out'); // 출구는 이름에 '출구'가 있을 때만 따로 — 아니면 들어온 문으로 나간다
  const dout = doutC ? toSide(doutC) : null;
  if (!din) warnings.push('입구를 찾지 못했어요. 평면 가장자리를 눌러 입구를 지정해 주세요.');
  // 5) 입구 앞 진입로: 문(변) ↔ 실제 문 자리 사이를 바닥으로 연다
  for (const d of [din, dout]) {
    if (!d) continue; const half = d.w / 2 + 0.3; // 몸 폭 여유(0.2m)를 빼도 문 폭만큼 지나가게
    for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) {
      const x = toX(i + 0.5), y = toY(j + 0.5), k = j * nx + i;
      const inBand = d.side === 'N' || d.side === 'S' ? Math.abs(x - d.pos) <= half && (d.side === 'N' ? y <= d.y + 0.3 : y >= d.y - 0.3) : Math.abs(y - d.pos) <= half && (d.side === 'W' ? x <= d.x + 0.3 : x >= d.x - 0.3);
      if (inBand) { fm[k] = 1; wm[k] = 0; }
    }
  }
  const floorMask = rle(fm, nx, inx0, inx1, iny0, iny1), wallMask = rle(wm, nx, inx0, inx1, iny0, iny1);
  // 마스크 안쪽만 남김 (바깥 집기 제거)
  const keep = splitBays(absorbSmall(items.filter((it) => { const i = inx0 + Math.floor(it.x / CELL), j = iny0 + Math.floor(it.y / CELL); return fm[j * nx + i] || !outside[j * nx + i]; })));
  let fl = 0; for (let j = iny0; j < iny1; j++) for (let i = inx0; i < inx1; i++) if (fm[j * nx + i] && !wm[j * nx + i]) fl++;
  warnings.push(`사각형이 아닌 평면으로 읽었어요 — 바닥 모양을 그대로 써요 (걷는 바닥 약 ${Math.round(fl * CELL * CELL)}㎡).`);
  const viewOf = (d) => { const nv = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] }[d.side]; return [r2(d.x + nv[0] * 0.8), r2(d.y + nv[1] * 0.8)]; }; // 실제 개구부에서 0.8m 안 = 손님이 매장을 처음 둘러보는 자리
  return { W: r2(W), H: r2(H), items: keep, doors: { in: din ? { side: din.side, pos: din.pos, w: din.w, view: viewOf(din) } : { side: 'S', pos: r2(W / 2), w: 1.2 }, out: dout ? { side: dout.side, pos: dout.pos, w: dout.w } : 'same' }, warnings, floorMask, wallMask, info: { unit, upAxis, z0, groups: groups.size, shape: 'free' } };
}

// 겉면만 찍힌 물체의 속 채우기
function fillHoles(comp, nx, ny, inside) {
  let imin = Infinity, imax = -1, jmin = Infinity, jmax = -1;
  for (const c of comp) { const i = c % nx, j = (c / nx) | 0; imin = Math.min(imin, i); imax = Math.max(imax, i); jmin = Math.min(jmin, j); jmax = Math.max(jmax, j); }
  const bw = imax - imin + 3, bh = jmax - jmin + 3, m = new Uint8Array(bw * bh); // 1 = 덩어리, 2 = 바깥, 3 = 벽 쪽(실내 밖) — 벽에 붙은 ㄷ자 물체도 막힌 것으로 본다
  const gi = (i, j) => { const x = i - 1 + imin, y = j - 1 + jmin; return x < 0 || y < 0 || x >= nx || y >= ny ? -1 : y * nx + x; };
  for (const c of comp) m[((c / nx | 0) - jmin + 1) * bw + (c % nx) - imin + 1] = 1;
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) { const g = gi(i, j); if (!m[j * bw + i] && (g < 0 || !inside(g))) m[j * bw + i] = 3; }
  const q = [];
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) if ((i === 0 || j === 0 || i === bw - 1 || j === bh - 1) && !m[j * bw + i]) { m[j * bw + i] = 2; q.push(j * bw + i); }
  while (q.length) { const k = q.pop(), i = k % bw, j = (k / bw) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= bw || b >= bh) continue; const n = b * bw + a; if (!m[n]) { m[n] = 2; q.push(n); } } }
  const out = [...comp];
  for (let j = 1; j < bh - 1; j++) for (let i = 1; i < bw - 1; i++) if (!m[j * bw + i]) out.push(gi(i, j));
  return out;
}
function pickDoor(c) { return { side: c.side, pos: c.pos, w: c.w }; }
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }
function sampleTri(t, k, lo, hi, step, cb) {
  const ax = t[k], ay = t[k + 1], az = t[k + 2], bx = t[k + 3], by = t[k + 4], bz = t[k + 5], cx = t[k + 6], cy = t[k + 7], cz = t[k + 8];
  if (Math.max(az, bz, cz) < lo || Math.min(az, bz, cz) > hi) return;
  const L = Math.max(Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - bx, cy - by, cz - bz), Math.hypot(ax - cx, ay - cy, az - cz));
  const m = Math.max(1, Math.ceil(L / step));
  for (let i = 0; i <= m; i++) for (let j = 0; i + j <= m; j++) {
    const u = i / m, w = j / m, s = 1 - u - w, z = s * az + u * bz + w * cz;
    if (z < lo || z > hi) continue;
    cb(s * ax + u * bx + w * cx, s * ay + u * by + w * cy, z);
  }
}
function pca(comp, nx, mx, my) {
  let xx = 0, yy = 0, xy = 0;
  for (const c of comp) { const dx = (c % nx) - mx, dy = ((c / nx) | 0) - my; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy), ux = Math.cos(th), uy = Math.sin(th);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const c of comp) { const dx = (c % nx) - mx, dy = ((c / nx) | 0) - my, a = dx * ux + dy * uy, b = -dx * uy + dy * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
  return { ux, uy, mx, my, a0, a1, major: (a1 - a0 + 1) * CELL, minor: (b1 - b0 + 1) * CELL };
}
// 가벽 중심선: 곧으면 양 끝 두 점, 휘었으면 0.5m 구간마다 무게중심을 잇는다
function polyline(comp, nx, sh, toX, toY, straight) {
  const P = (i, j) => [r2(toX(i + 0.5)), r2(toY(j + 0.5))];
  if (straight) return [P(sh.mx + sh.ux * sh.a0, sh.my + sh.uy * sh.a0), P(sh.mx + sh.ux * sh.a1, sh.my + sh.uy * sh.a1)];
  const bins = new Map(), step = 0.5 / CELL;
  for (const c of comp) { const i = c % nx, j = (c / nx) | 0, a = (i - sh.mx) * sh.ux + (j - sh.my) * sh.uy, k = Math.floor((a - sh.a0) / step); const b = bins.get(k) || [0, 0, 0]; b[0] += i; b[1] += j; b[2]++; bins.set(k, b); }
  return [...bins.keys()].sort((a, b) => a - b).map((k) => { const b = bins.get(k); return P(b[0] / b[2], b[1] / b[2]); });
}
function edgeShelf(x0, y0, x1, y1, W, H) {
  const w = x1 - x0, d = y1 - y0, m = 0.35;
  return ((x0 <= m || W - x1 <= m) && d >= 1.0 && d >= 1.5 * w) || ((y0 <= m || H - y1 <= m) && w >= 1.0 && w >= 1.5 * d);
}
function floorHoles(floor, used, nx, i0, i1, j0, j1) {
  const rects = []; let open = new Map();
  for (let j = j0; j <= j1; j++) {
    const runs = [];
    if (j < j1) { let s = -1; for (let i = i0; i <= i1; i++) { const hole = i < i1 && !floor[j * nx + i] && !used[j * nx + i]; if (hole && s < 0) s = i; if (!hole && s >= 0) { runs.push([s, i]); s = -1; } } }
    const next = new Map();
    for (const [a, b] of runs) { const key = a + ':' + b; const r = open.get(key); if (r) { r[3] = j + 1; next.set(key, r); open.delete(key); } else next.set(key, [a, b, j, j + 1]); }
    for (const r of open.values()) rects.push(r);
    open = next;
  }
  return rects.filter((r) => (r[1] - r[0]) * (r[3] - r[2]) * CELL * CELL >= 0.4).slice(0, 40);
}

// FlowSim 도면 JSON → 편집용 평면
function planFromLayout(L) {
  const items = (L.fixtures || []).map((f, i) => ({ id: i, name: f.label || TYPE_KO[f.type] || '집기', type: f.type, role: f.role || 'IP', x: f.x, y: f.y, w: f.w, d: f.shape === 'round' ? f.w : f.d, shape: f.shape || 'rect', tall: f.tall ?? (f.type === 'wall' || f.type === 'fitting'), face: f.face, attr: f.attr, dwell: f.dwell, cap: f.cap }));
  for (const wl of L.walls || []) {
    const pts = typeof wl[0] === 'number' ? [[wl[0], wl[1]], [wl[2], wl[3]]] : wl;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    items.push({ id: items.length, name: '가벽', type: 'partition', pts, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys), tall: true, role: 'IP' });
  }
  return { W: L.W, H: L.H, items, doors: { in: { ...L.doorIn }, out: L.doorOut === 'same' ? 'same' : { ...L.doorOut } }, warnings: [], info: { json: true }, ...(L.floorMask ? { floorMask: L.floorMask } : {}), ...(L.wallMask ? { wallMask: L.wallMask } : {}) };
}

/* ============================== 편집 화면 ============================== */
function enterEditor() {
  ST.sel = -1; ST.mode = null; ST.dirty = true; ST.lastRes = null;
  ST.space = ST.plan; ST.variants = null; ST.recFor = null; // 새 공간 → 배치안은 다시 추천
  ST.spaceOk = false; layoutStage();
  $('#edFile').textContent = ST.name;
  $('#optUnit').disabled = ST.fromJson;
  msg(''); renderSide(); setEditing(false);
  window.scrollTo({ top: 0 });
}
function setEditing(on) {
  ST.editing = on; $('#editor').classList.toggle('editing', on); $('#sidePanel').hidden = !on;
  $('#btnEdit').textContent = on ? '고치기 닫기' : '고치기';
  if (!on) { ST.sel = -1; setMode(null); }
  requestAnimationFrame(drawPlan);
}
$('#btnEdit').addEventListener('click', () => setEditing(!ST.editing));
$('#btnReset').addEventListener('click', () => { $('#upEdit').hidden = true; $('#upStart').hidden = false; });
$('#optUnit').addEventListener('change', reanalyze);
async function reanalyze() {
  if (!ST.root) return;
  try { if (ST.ext === 'dxf') ST.root = await parseModel(ST.buf, 'dxf'); ST.plan = analyzeRoot(); enterEditor(); }
  catch (e) { $('#warns').innerHTML = `<div class="warn">${esc(e.message)}</div>`; }
}
// 3 공간 · 배치: 도면 넣기(start) → 평면 확인(check) → 추천 배치(layout)
function layoutStage() {
  const st = !ST.space ? 'start' : ST.spaceOk ? 'layout' : 'check';
  $('#upStart').hidden = st !== 'start'; $('#upEdit').hidden = st !== 'check'; $('#lyMain').hidden = st !== 'layout';
  return st;
}
$('#btnGo').addEventListener('click', () => { ST.spaceOk = true; showTab('layout'); });
$('#lyBack').addEventListener('click', () => { ST.spaceOk = false; v3Stop(); showTab('layout'); });

function renderSide() {
  const P = ST.plan;
  const live = P.items.filter((it) => it.type !== 'ignore' && it.type !== 'partition' && it.type !== 'block');
  const SK = { N: '북쪽', S: '남쪽', W: '서쪽', E: '동쪽' };
  $('#summary').textContent = `${P.W.toFixed(1)} × ${P.H.toFixed(1)} m · 집기 ${live.length}개 · 입구 ${SK[P.doors.in.side]}${P.doors.out === 'same' ? ' (같은 문으로 나감)' : ` · 출구 ${SK[P.doors.out.side]}`}`;
  $('#objCount').textContent = `${P.items.length}개`; $('#outSep').checked = P.doors.out !== 'same';
  $('#warns').innerHTML = P.warnings.map((w) => `<div class="warn">${w}</div>`).join('');
  const opts = (v) => Object.entries(TYPE_KO).map(([k, ko]) => `<option value="${k}"${k === v ? ' selected' : ''}>${ko}</option>`).join('');
  $('#objList').innerHTML = P.items.map((it, i) => `
    <div class="obj${i === ST.sel ? ' sel' : ''}${it.type === 'ignore' ? ' ignored' : ''}" data-i="${i}">
      <i style="background:${TYPE_COLOR[it.type]}${it.type === 'partition' ? ';height:3px' : ''}"></i>
      <span class="nm" title="${esc(it.name)}">${esc(it.name)}<small class="num">${it.type === 'partition' ? '' : `${it.w.toFixed(1)}×${it.d.toFixed(1)}`}</small></span>
      <select aria-label="${esc(it.name)} 종류" data-k="type">${opts(it.type)}</select>
      <select aria-label="${esc(it.name)} VMD 역할" data-k="role"${BROWSE.has(it.type) ? '' : ' disabled'}>${['IP', 'PP', 'VP'].map((r) => `<option${r === it.role ? ' selected' : ''}>${BROWSE.has(it.type) ? r : '–'}</option>`).join('')}</select>
    </div>`).join('');
}
$('#objList').addEventListener('click', (e) => { const row = e.target.closest('.obj'); if (!row || e.target.tagName === 'SELECT') return; select(+row.dataset.i); });
$('#objList').addEventListener('change', (e) => {
  const row = e.target.closest('.obj'); if (!row) return;
  const it = ST.plan.items[+row.dataset.i], k = e.target.dataset.k;
  if (k === 'type') {
    const t = e.target.value;
    if (t === 'partition' && !it.pts) it.pts = it.w >= it.d ? [[r2(it.x - it.w / 2), r2(it.y)], [r2(it.x + it.w / 2), r2(it.y)]] : [[r2(it.x), r2(it.y - it.d / 2)], [r2(it.x), r2(it.y + it.d / 2)]];
    it.type = t; it.face = undefined;
  } else it.role = e.target.value;
  ST.dirty = true; ST.sel = +row.dataset.i; renderSide(); drawPlan();
});
function select(i) {
  ST.sel = i; renderSide(); drawPlan();
  const row = $(`#objList .obj[data-i="${i}"]`); if (row) row.scrollIntoView({ block: 'nearest' });
  const it = ST.plan.items[i]; if (it) $('#hint').textContent = `${it.name} — ${TYPE_KO[it.type]}${BROWSE.has(it.type) ? ` · ${it.role}` : ''}${it.tall ? ' · 높음 (시선 가림)' : ''}`;
}
function setMode() { // 문은 평면에서 끌어 옮긴다 (입구 · 출구 버튼 없음)
  ST.mode = null;
  $('#hint').textContent = ST.editing ? '집기를 누르면 목록에서 고칠 수 있어요. 문(초록 입구 · 빨강 출구)은 끌어서 옮겨요.' : '';
}
$('#outSep').addEventListener('change', (e) => {
  const P = ST.plan; if (!P) return;
  if (!e.target.checked) P.doors.out = 'same';
  else { const o = { N: 'S', S: 'N', W: 'E', E: 'W' }[P.doors.in.side], len = o === 'N' || o === 'S' ? P.W : P.H; P.doors.out = { side: o, pos: r2(len / 2), w: 1.2 }; }
  ST.dirty = true; renderSide(); drawPlan();
});

// 바닥 면이 바뀌는 방향: 벽 선반은 실내 쪽, 계산대·피팅룸은 매장 가운데 쪽
function faceFor(it, P) {
  if (it.type === 'table' || it.type === 'block') return 'all';
  if (it.type === 'wall') { const d = { E: it.x - it.w / 2, W: P.W - it.x - it.w / 2, S: it.y - it.d / 2, N: P.H - it.y - it.d / 2 }; return Object.keys(d).sort((a, b) => d[a] - d[b])[0]; }
  const dx = P.W / 2 - it.x, dy = P.H / 2 - it.y;
  return Math.abs(dx) * P.H > Math.abs(dy) * P.W ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
}

/* ---------- 평면 그리기 ---------- */
const plan = $('#plan'); let PV = null;
function drawPlan() {
  const P = ST.plan; if (!P || $('#upEdit').hidden || $('#layout').hidden) return;
  const dpr = window.devicePixelRatio || 1, cw = plan.parentElement.clientWidth - 28, m = 34;
  if (cw < 120) return; // 숨겨져 있거나 아직 자리를 못 잡았을 때는 그리지 않는다
  const scale = Math.min((cw - 2 * m) / P.W, (Math.min(window.innerHeight * 0.68, 760) - 2 * m) / P.H);
  const w = Math.round(P.W * scale + 2 * m), h = Math.round(P.H * scale + 2 * m);
  plan.style.width = w + 'px'; plan.style.height = h + 'px'; plan.width = w * dpr; plan.height = h * dpr;
  const c = plan.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  PV = { scale, m };
  const X = (x) => m + x * scale, Y = (y) => m + y * scale;
  c.fillStyle = '#050505'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#0e0e10'; c.fillRect(X(0), Y(0), P.W * scale, P.H * scale);
  c.strokeStyle = '#18181b'; c.lineWidth = 1; c.beginPath();
  for (let x = 1; x < P.W; x++) { c.moveTo(X(x), Y(0)); c.lineTo(X(x), Y(P.H)); }
  for (let y = 1; y < P.H; y++) { c.moveTo(X(0), Y(y)); c.lineTo(X(P.W), Y(y)); }
  c.stroke();
  c.strokeStyle = '#e4e4e7'; c.lineWidth = 2; c.strokeRect(X(0), Y(0), P.W * scale, P.H * scale);
  paintPlan(c, P, X, Y, scale, ST.sel);
  // 축척
  const bar = P.W > 12 ? 5 : 1; c.strokeStyle = '#71717a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(X(0), h - 12); c.lineTo(X(bar), h - 12); c.stroke();
  c.fillStyle = '#71717a'; c.font = '11px Pretendard Variable, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillText(`${bar}m`, X(bar) + 6, h - 6);
}
// 평면의 집기와 문 그리기 (파일 확인 화면 · 공간 편집 · 슬라이드 미리보기가 함께 씀)
function paintPlan(c, P, X, Y, scale, selI, labels = true) {
  for (const [M, col] of [[P.floorMask, '#050505'], [P.wallMask, '#a1a1aa']]) { // 사각형이 아닌 평면
    if (!M) continue; c.fillStyle = col;
    if (M === P.floorMask) { const on = new Set(M.runs.map(([j, a, b]) => j)); for (let j = 0; j < M.ny; j++) { let x = 0; const rs = M.runs.filter((r) => r[0] === j).sort((a, b) => a[1] - b[1]); for (const [, a, b] of rs) { if (a > x) c.fillRect(X(x * CELL), Y(j * CELL), (a - x) * CELL * scale + .5, CELL * scale + .5); x = b; } if (x < M.nx) c.fillRect(X(x * CELL), Y(j * CELL), (M.nx - x) * CELL * scale + .5, CELL * scale + .5); } }
    else for (const [j, a, b] of M.runs) c.fillRect(X(a * CELL), Y(j * CELL), (b - a) * CELL * scale + .5, CELL * scale + .5);
  }
  // 집기
  P.items.forEach((it, i) => {
    const sel = i === selI;
    if (it.type === 'partition') {
      c.strokeStyle = sel ? '#ff7a1a' : '#fff'; c.lineWidth = sel ? 4 : 3; c.lineCap = 'round'; c.beginPath();
      it.pts.forEach((p, k) => (k ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1])))); c.stroke(); return;
    }
    const x0 = X(it.x - it.w / 2), y0 = Y(it.y - it.d / 2), ww = it.w * scale, dd = it.d * scale;
    if (it.footprint && it.type !== 'ignore') { // 실제 발자국 모양
      const F = it.footprint, ox = it.x + F.ox, oy = it.y + F.oy; c.fillStyle = it.install ? '#c9a227' : it.type === 'block' ? '#71717a' : TYPE_COLOR[it.type]; c.globalAlpha = 0.92; // 구조 설치물은 금색
      for (const [j, a, b] of F.runs) c.fillRect(X(ox + a * CELL), Y(oy + j * CELL), (b - a) * CELL * scale + .5, CELL * scale + .5);
      c.globalAlpha = 1;
      if (sel) { c.strokeStyle = '#ff7a1a'; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.strokeRect(x0, y0, ww, dd); c.setLineDash([]); }
      if (BROWSE.has(it.type)) { c.fillStyle = ROLE_COLOR[it.role] || ROLE_COLOR.IP; c.beginPath(); c.arc(X(it.x), Y(it.y), Math.max(3, Math.min(5, Math.min(ww, dd) / 4)), 0, Math.PI * 2); c.fill(); }
      return;
    }
    c.beginPath();
    if (it.shape === 'round' && it.type === 'table') c.arc(X(it.x), Y(it.y), ww / 2, 0, Math.PI * 2); else c.rect(x0, y0, ww, dd);
    if (it.type === 'ignore') { c.setLineDash([4, 4]); c.strokeStyle = '#3f3f46'; c.lineWidth = 1; c.stroke(); c.setLineDash([]); }
    else {
      c.fillStyle = TYPE_COLOR[it.type]; c.globalAlpha = it.type === 'block' ? 0.9 : 0.92; c.fill(); c.globalAlpha = 1;
      if (it.type === 'block') { c.save(); c.clip(); c.strokeStyle = '#52525b'; c.lineWidth = 1; c.beginPath(); for (let k = -dd; k < ww; k += 8) { c.moveTo(x0 + k, y0 + dd); c.lineTo(x0 + k + dd, y0); } c.stroke(); c.restore(); c.beginPath(); c.rect(x0, y0, ww, dd); }
      c.strokeStyle = sel ? '#ff7a1a' : '#000'; c.lineWidth = sel ? 3 : 1; c.stroke();
      // 보는 면 표시
      const f = it.face || faceFor(it, P);
      if (f !== 'all' && it.type !== 'block') {
        c.strokeStyle = '#000'; c.lineWidth = 3; c.beginPath();
        if (f === 'N') { c.moveTo(x0 + 3, y0 + 2); c.lineTo(x0 + ww - 3, y0 + 2); } if (f === 'S') { c.moveTo(x0 + 3, y0 + dd - 2); c.lineTo(x0 + ww - 3, y0 + dd - 2); }
        if (f === 'W') { c.moveTo(x0 + 2, y0 + 3); c.lineTo(x0 + 2, y0 + dd - 3); } if (f === 'E') { c.moveTo(x0 + ww - 2, y0 + 3); c.lineTo(x0 + ww - 2, y0 + dd - 3); }
        c.stroke();
      }
      if (BROWSE.has(it.type)) { c.fillStyle = ROLE_COLOR[it.role] || ROLE_COLOR.IP; c.beginPath(); c.arc(X(it.x), Y(it.y), Math.max(3, Math.min(5, Math.min(ww, dd) / 4)), 0, Math.PI * 2); c.fill(); }
    }
    if (labels && ww > 46 && dd > 16 && it.type !== 'ignore') { c.fillStyle = it.type === 'block' ? '#a1a1aa' : '#18181b'; c.font = '600 11px Pretendard Variable, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillText(fit(c, it.name, ww - 8), X(it.x), y0 + 4); }
  });
  // 문
  const seg = (d) => { const a = d.pos - d.w / 2, b = d.pos + d.w / 2; return d.side === 'N' ? [[a, 0], [b, 0]] : d.side === 'S' ? [[a, P.H], [b, P.H]] : d.side === 'W' ? [[0, a], [0, b]] : [[P.W, a], [P.W, b]]; };
  const drawDoor = (d, col, label) => {
    const [[ax, ay], [bx, by]] = seg(d);
    c.strokeStyle = '#050505'; c.lineWidth = labels ? 8 : 4; c.beginPath(); c.moveTo(X(ax), Y(ay)); c.lineTo(X(bx), Y(by)); c.stroke();
    c.strokeStyle = col; c.lineWidth = labels ? 5 : 3; c.lineCap = 'butt'; c.beginPath(); c.moveTo(X(ax), Y(ay)); c.lineTo(X(bx), Y(by)); c.stroke();
    if (!labels) return;
    const off = { N: [0, -14], S: [0, 14], W: [-14, 0], E: [14, 0] }[d.side];
    c.fillStyle = col; c.font = '700 11px Pretendard Variable, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, X((ax + bx) / 2) + off[0], Y((ay + by) / 2) + off[1]);
  };
  if (P.doors.out !== 'same') drawDoor(P.doors.out, '#ff5a5a', '출구');
  drawDoor(P.doors.in, '#3ddc84', P.doors.out === 'same' ? '입구·출구' : '입구');
}
function fit(c, s, w) { if (c.measureText(s).width <= w) return s; while (s.length > 1 && c.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }
plan.addEventListener('click', (e) => {
  const P = ST.plan; if (!P || !PV) return;
  const r = plan.getBoundingClientRect(), x = (e.clientX - r.left - PV.m) / PV.scale, y = (e.clientY - r.top - PV.m) / PV.scale;
  if (ST.justDragged) return;
  let best = -1, bestA = Infinity;
  P.items.forEach((it, i) => {
    let hit = false;
    if (it.type === 'partition') hit = it.pts.some((p, k) => k && segDist(x, y, it.pts[k - 1], p) < 0.3);
    else hit = Math.abs(x - it.x) <= it.w / 2 + 0.05 && Math.abs(y - it.y) <= it.d / 2 + 0.05;
    const a = it.w * it.d; if (hit && a < bestA) { best = i; bestA = a; }
  });
  if (best >= 0) { if (!ST.editing) setEditing(true); select(best); }
});
// 문 끌기: 입구 · 출구 표시를 잡고 벽을 따라 옮긴다 (가장 가까운 벽으로 붙음)
const doorXY = (P, d) => (d.side === 'N' ? [d.pos, 0] : d.side === 'S' ? [d.pos, P.H] : d.side === 'W' ? [0, d.pos] : [P.W, d.pos]);
const planXY = (e) => { const r = plan.getBoundingClientRect(); return [(e.clientX - r.left - PV.m) / PV.scale, (e.clientY - r.top - PV.m) / PV.scale]; };
function doorHit(P, x, y) { for (const k of ['in', 'out']) { const d = P.doors[k]; if (!d || d === 'same') continue; const [dx, dy] = doorXY(P, d); if (Math.hypot(x - dx, y - dy) < Math.max(0.8, d.w / 2 + 0.2)) return k; } return null; }
function placeDoor(P, k, x, y) {
  const dd = { W: Math.abs(x), E: Math.abs(P.W - x), N: Math.abs(y), S: Math.abs(P.H - y) };
  const side = Object.keys(dd).sort((a, b) => dd[a] - dd[b])[0], len = side === 'N' || side === 'S' ? P.W : P.H;
  const old = P.doors[k], w = old && old !== 'same' ? old.w : 1.2;
  P.doors[k] = { side, pos: r2(Math.min(len - w / 2, Math.max(w / 2, side === 'N' || side === 'S' ? x : y))), w };
}
plan.addEventListener('pointerdown', (e) => {
  const P = ST.plan; if (!P || !PV) return; const [x, y] = planXY(e), k = doorHit(P, x, y); if (!k) return;
  ST.doorDrag = k; ST.doorMoved = false; plan.setPointerCapture(e.pointerId); e.preventDefault();
});
plan.addEventListener('pointermove', (e) => {
  const P = ST.plan; if (!P || !PV) return; const [x, y] = planXY(e);
  if (!ST.doorDrag) { plan.style.cursor = doorHit(P, x, y) ? 'grab' : ''; return; }
  placeDoor(P, ST.doorDrag, x, y); ST.doorMoved = true; ST.dirty = true; drawPlan();
});
plan.addEventListener('pointerup', () => {
  if (!ST.doorDrag) return; const P = ST.plan; ST.doorDrag = null;
  if (ST.doorMoved) { P.warnings = P.warnings.filter((s) => !s.includes('입구를 찾지')); renderSide(); ST.justDragged = true; setTimeout(() => (ST.justDragged = false), 0); }
});
function segDist(px, py, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); }
window.addEventListener('resize', () => { if (!$('#upEdit').hidden && !$('#layout').hidden) drawPlan(); });

const save = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); };
const blobUrl = (o) => URL.createObjectURL(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' }));
const base = () => (ST.name || 'vma').replace(/\.[^.]+$/, '');
/* ============================== 공간 편집 — 슬라이드처럼 여러 안을 만들고 고친다 ============================== */
const ED = { sel: null, drag: null, snap: true, guides: [], view: null, pre: null, thumbT: 0 };
const ecv = $('#ecv');
const clone = (o) => JSON.parse(JSON.stringify(o));
const planSnap = (P) => JSON.stringify({ W: P.W, H: P.H, items: P.items, doors: P.doors });
const curV = () => (ST.variants ? ST.variants[ST.cur] : null);
const snapV = (v) => (ED.snap ? Math.round(v / 0.05) * 0.05 : v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const INS = {
  table: { name: '매대', type: 'table', w: 1.4, d: 0.8 },
  round: { name: '원형 매대', type: 'table', shape: 'round', w: 1.0, d: 1.0 },
  wall: { name: '벽 선반', type: 'wall', w: 2.4, d: 0.5, tall: true },
  counter: { name: '계산대', type: 'counter', w: 1.6, d: 0.7 },
  fitting: { name: '피팅룸', type: 'fitting', w: 1.5, d: 2.0, tall: true },
  block: { name: '기둥', type: 'block', w: 0.6, d: 0.6, tall: true },
  partition: { name: '가벽', type: 'partition' },
};

function initVariants() { ST.variants = [{ name: 'A안', plan: ST.plan, undo: [], redo: [], res: null }]; ST.cur = 0; ST.vSeq = 1; ED.sel = null; }
function useVariant(i) { ST.cur = i; ST.plan = ST.variants[i].plan; ST.dirty = true; ST.lastRes = null; ED.sel = null; if (!$('#layout').hidden) { renderCases(); v3Queue(); } }
function beginEdit() { if (ED.pre == null) ED.pre = planSnap(ST.plan); }
function endEdit() {
  const v = curV(); if (!v || ED.pre == null) return;
  if (planSnap(ST.plan) !== ED.pre) { v.undo.push(ED.pre); if (v.undo.length > 100) v.undo.shift(); v.redo = []; changed(); }
  ED.pre = null;
}
function edit(fn) { beginEdit(); fn(); endEdit(); edRender(); }
function changed() { ST.dirty = true; ST.lastRes = null; const v = curV(); if (v) v.res = null; queueThumbs(); v3Queue(); }
function restore(snap) { Object.assign(ST.plan, JSON.parse(snap)); ED.sel = null; changed(); edRender(); }
function undo() { const v = curV(); if (!v || !v.undo.length) return; v.redo.push(planSnap(ST.plan)); restore(v.undo.pop()); }
function redo() { const v = curV(); if (!v || !v.redo.length) return; v.undo.push(planSnap(ST.plan)); restore(v.redo.pop()); }
const selItem = () => (ED.sel && ED.sel.k === 'item' ? ST.plan.items[ED.sel.i] : null);
function boxOf(it) { if (it.type === 'partition') { const xs = it.pts.map((p) => p[0]), ys = it.pts.map((p) => p[1]); it.x = (Math.min(...xs) + Math.max(...xs)) / 2; it.y = (Math.min(...ys) + Math.max(...ys)) / 2; it.w = Math.max(...xs) - Math.min(...xs); it.d = Math.max(...ys) - Math.min(...ys); } }
const rectOf = (o) => [o.x - o.w / 2, o.x + o.w / 2, o.y - o.d / 2, o.y + o.d / 2];
// 장애물 사각형 목록 (가벽은 축에 나란한 조각만 얇은 사각형으로)
function obstacles(P, except) {
  const out = [];
  for (const o of P.items) {
    if (o === except || o.type === 'ignore') continue;
    if (o.type === 'partition') { for (let k = 1; k < o.pts.length; k++) { const [a, b] = [o.pts[k - 1], o.pts[k]]; if (Math.abs(a[0] - b[0]) < 0.05 || Math.abs(a[1] - b[1]) < 0.05) out.push([Math.min(a[0], b[0]) - 0.05, Math.max(a[0], b[0]) + 0.05, Math.min(a[1], b[1]) - 0.05, Math.max(a[1], b[1]) + 0.05]); } }
    else out.push(rectOf(o));
  }
  return out;
}
// 선택한 집기에서 네 방향으로 가장 가까운 집기·벽까지 거리 (통로 폭)
function gapsOf(P, it) {
  const [L, R, T, B] = rectOf(it), obs = obstacles(P, it), res = [];
  const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  for (const dir of ['E', 'W', 'N', 'S']) {
    const hor = dir === 'E' || dir === 'W';
    let gap = dir === 'E' ? P.W - R : dir === 'W' ? L : dir === 'N' ? T : P.H - B, mid = hor ? it.y : it.x;
    for (const [l, r, t, b] of obs) {
      const o = hor ? ov(T, B, t, b) : ov(L, R, l, r); if (o <= 0.02) continue;
      const g = dir === 'E' ? l - R : dir === 'W' ? L - r : dir === 'N' ? T - b : t - B;
      if (g > -0.01 && g < gap) { gap = Math.max(0, g); mid = hor ? (Math.max(T, t) + Math.min(B, b)) / 2 : (Math.max(L, l) + Math.min(R, r)) / 2; }
    }
    res.push({ dir, gap, mid });
  }
  return res;
}
// 매장 전체에서 사람이 지나기 어려운 틈 (0.7m 미만) — 집기 사이·집기와 벽 사이
function narrowSpots(P) {
  const it = P.items.filter((o) => o.type !== 'ignore' && o.type !== 'partition' && o.type !== 'block' && o.w * o.d >= 0.25), out = []; // 소품은 빼고
  const R = it.map(rectOf);
  for (let a = 0; a < R.length; a++) {
    const [l, r, t, b] = R[a];
    for (let c = a + 1; c < R.length; c++) {
      const [l2, r2_, t2, b2] = R[c];
      const oy = Math.min(b, b2) - Math.max(t, t2), ox = Math.min(r, r2_) - Math.max(l, l2);
      if (oy > 0.1) { const g = Math.max(l2 - r, l - r2_); if (g >= 0.3 && g < 0.7) { const y = (Math.max(t, t2) + Math.min(b, b2)) / 2; out.push({ x0: Math.min(r, r2_), x1: Math.max(l, l2), y0: y, y1: y, g }); } }
      else if (ox > 0.1) { const g = Math.max(t2 - b, t - b2); if (g >= 0.3 && g < 0.7) { const x = (Math.max(l, l2) + Math.min(r, r2_)) / 2; out.push({ x0: x, x1: x, y0: Math.min(b, b2), y1: Math.max(t, t2), g }); } }
    }
    if (!P.floorMask) for (const [g, s] of [[l, 'W'], [P.W - r, 'E'], [t, 'N'], [P.H - b, 'S']]) if (g >= 0.3 && g < 0.7) out.push(s === 'W' ? { x0: 0, x1: l, y0: (t + b) / 2, y1: (t + b) / 2, g } : s === 'E' ? { x0: r, x1: P.W, y0: (t + b) / 2, y1: (t + b) / 2, g } : s === 'N' ? { x0: (l + r) / 2, x1: (l + r) / 2, y0: 0, y1: t, g } : { x0: (l + r) / 2, x1: (l + r) / 2, y0: b, y1: P.H, g });
  }
  return out;
}
function overlaps(P) { const it = P.items.filter((o) => o.type !== 'ignore' && o.type !== 'partition' && o.type !== 'block' && !o.footprint && o.w * o.d >= 0.25); /* 기둥 · 화분 · 바닥 없음끼리는 세지 않음 */ const bad = new Set(); for (let a = 0; a < it.length; a++) for (let c = a + 1; c < it.length; c++) { const [l, r, t, b] = rectOf(it[a]), [l2, r2_, t2, b2] = rectOf(it[c]); if (Math.min(r, r2_) - Math.max(l, l2) > 0.03 && Math.min(b, b2) - Math.max(t, t2) > 0.03) { bad.add(it[a]); bad.add(it[c]); } } return bad; }

/* ---------- 탭 열기 ---------- */
$('#btnBlank').addEventListener('click', () => {
  const W = clamp(+$('#newW').value || 12, 3, 80), H = clamp(+$('#newH').value || 9, 3, 80);
  ST.name = `빈 매장 ${W}×${H}m`; ST.ext = 'json'; ST.fromJson = true; ST.root = null; ST.rateTouched = false;
  ST.plan = { W, H, items: [], doors: { in: { side: 'S', pos: r2(W / 2), w: 1.6 }, out: 'same' }, warnings: [], info: { blank: true } };
  enterEditor(); showTab('layout');
});

/* ---------- 그리기 ---------- */
function edRender() { if ($('#layout').hidden || !ST.plan) return; drawEd(); renderProps(); updateToolbar(); }
function drawEd() {
  const P = ST.plan; if (!P || $('#layout').hidden) return;
  const wrap = ecv.parentElement, dpr = window.devicePixelRatio || 1, m = 30;
  const cw = wrap.clientWidth - 24; if (cw < 120) return;
  const scale = Math.min((cw - 2 * m) / P.W, (Math.min(window.innerHeight * 0.7, 780) - 2 * m) / P.H);
  const w = Math.round(P.W * scale + 2 * m), h = Math.round(P.H * scale + 2 * m);
  ecv.style.width = w + 'px'; ecv.style.height = h + 'px'; ecv.width = w * dpr; ecv.height = h * dpr;
  const c = ecv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  ED.view = { scale, m };
  const X = (x) => m + x * scale, Y = (y) => m + y * scale;
  c.fillStyle = '#050505'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#0e0e10'; c.fillRect(X(0), Y(0), P.W * scale, P.H * scale);
  // 0.5m 보조선 · 1m 격자
  c.lineWidth = 1;
  if (scale > 40) { c.strokeStyle = '#131316'; c.beginPath(); for (let x = 0.5; x < P.W; x += 1) { c.moveTo(X(x), Y(0)); c.lineTo(X(x), Y(P.H)); } for (let y = 0.5; y < P.H; y += 1) { c.moveTo(X(0), Y(y)); c.lineTo(X(P.W), Y(y)); } c.stroke(); }
  c.strokeStyle = '#1d1d21'; c.beginPath(); for (let x = 1; x < P.W; x++) { c.moveTo(X(x), Y(0)); c.lineTo(X(x), Y(P.H)); } for (let y = 1; y < P.H; y++) { c.moveTo(X(0), Y(y)); c.lineTo(X(P.W), Y(y)); } c.stroke();
  c.strokeStyle = '#e4e4e7'; c.lineWidth = 2; c.strokeRect(X(0), Y(0), P.W * scale, P.H * scale);
  const si = ED.sel && ED.sel.k === 'item' ? ED.sel.i : -1;
  paintPlan(c, P, X, Y, scale, si);
  // 겹침: 빨간 테두리
  const bad = overlaps(P);
  c.strokeStyle = '#ff5a5a'; c.lineWidth = 2; c.setLineDash([5, 3]);
  for (const o of bad) { const [l, r, t, b] = rectOf(o); c.strokeRect(X(l) - 2, Y(t) - 2, (r - l) * scale + 4, (b - t) * scale + 4); }
  c.setLineDash([]);
  // 좁은 틈 (0.7m 미만)
  const dim = (x0, y0, x1, y1, g, col, bold) => {
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = bold ? 1.5 : 1;
    c.beginPath(); c.moveTo(X(x0), Y(y0)); c.lineTo(X(x1), Y(y1)); c.stroke();
    const hor = Math.abs(y1 - y0) < 1e-6, tk = 4;
    c.beginPath(); if (hor) { c.moveTo(X(x0), Y(y0) - tk); c.lineTo(X(x0), Y(y0) + tk); c.moveTo(X(x1), Y(y1) - tk); c.lineTo(X(x1), Y(y1) + tk); } else { c.moveTo(X(x0) - tk, Y(y0)); c.lineTo(X(x0) + tk, Y(y0)); c.moveTo(X(x1) - tk, Y(y1)); c.lineTo(X(x1) + tk, Y(y1)); } c.stroke();
    const t = g.toFixed(2) + 'm'; c.font = '600 11px Pretendard Variable, sans-serif'; const tw = c.measureText(t).width + 8;
    const cx = X((x0 + x1) / 2) + (hor ? 0 : tw / 2 + 4), cy = Y((y0 + y1) / 2) - (hor ? 10 : 0);
    c.fillStyle = '#050505'; c.fillRect(cx - tw / 2, cy - 8, tw, 16); c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, cx, cy);
  };
  for (const s of narrowSpots(P)) dim(s.x0, s.y0, s.x1, s.y1, s.g, '#ff5a5a', false);
  // 선택: 통로 폭 · 손잡이
  const it = selItem();
  if (it && it.type !== 'partition' && it.type !== 'ignore') {
    for (const g of gapsOf(P, it)) {
      if (g.gap > 3 || g.gap < 0.02) continue;
      const col = g.gap < 0.7 ? '#ff5a5a' : g.gap < 0.9 ? '#ffb020' : '#8e8e96';
      const [L, R, T, B] = rectOf(it);
      if (g.dir === 'E') dim(R, g.mid, R + g.gap, g.mid, g.gap, col, true); if (g.dir === 'W') dim(L - g.gap, g.mid, L, g.mid, g.gap, col, true);
      if (g.dir === 'N') dim(g.mid, T - g.gap, g.mid, T, g.gap, col, true); if (g.dir === 'S') dim(g.mid, B, g.mid, B + g.gap, g.gap, col, true);
    }
    const [L, R, T, B] = rectOf(it);
    c.strokeStyle = '#ff7a1a'; c.lineWidth = 1; c.strokeRect(X(L) - 3, Y(T) - 3, (R - L) * scale + 6, (B - T) * scale + 6);
    for (const [hx, hy] of handlesOf(it)) { const px = X(it.x + hx * it.w / 2), py = Y(it.y + hy * it.d / 2); c.fillStyle = '#fff'; c.strokeStyle = '#ff7a1a'; c.lineWidth = 1.5; c.fillRect(px - 4.5, py - 4.5, 9, 9); c.strokeRect(px - 4.5, py - 4.5, 9, 9); }
  }
  if (it && it.type === 'partition') for (const p of it.pts) { c.fillStyle = '#fff'; c.strokeStyle = '#ff7a1a'; c.lineWidth = 1.5; c.beginPath(); c.arc(X(p[0]), Y(p[1]), 5.5, 0, Math.PI * 2); c.fill(); c.stroke(); }
  if (ED.sel && ED.sel.k === 'door') { const d = ED.sel.d === 'in' ? P.doors.in : P.doors.out; if (d && d !== 'same') { const [[ax, ay], [bx, by]] = doorSeg(P, d); c.strokeStyle = '#fff'; c.lineWidth = 1; c.setLineDash([3, 3]); c.strokeRect(Math.min(X(ax), X(bx)) - 6, Math.min(Y(ay), Y(by)) - 6, Math.abs(X(bx) - X(ax)) + 12, Math.abs(Y(by) - Y(ay)) + 12); c.setLineDash([]); } }
  // 정렬 안내선
  c.strokeStyle = '#ff4d8d'; c.lineWidth = 1;
  for (const g of ED.guides) { c.beginPath(); c.moveTo(X(g[0]), Y(g[1])); c.lineTo(X(g[2]), Y(g[3])); c.stroke(); }
  // 축척
  const bar = P.W > 12 ? 5 : 1; c.strokeStyle = '#71717a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(X(0), h - 10); c.lineTo(X(bar), h - 10); c.stroke();
  c.fillStyle = '#71717a'; c.font = '11px Pretendard Variable, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillText(`${bar}m`, X(bar) + 6, h - 4);
  const nb = narrowSpots(P).length, ob = bad.size;
  $('#edCheck').innerHTML = nb || ob ? `${ob ? `<span class="bad">겹친 집기 ${ob}개</span>` : ''}${nb ? `<span class="bad">0.7m보다 좁은 틈 ${nb}곳</span>` : ''}` : '<span class="ok">겹침·좁은 틈 없음</span>';
}
const doorSeg = (P, d) => { const a = d.pos - d.w / 2, b = d.pos + d.w / 2; return d.side === 'N' ? [[a, 0], [b, 0]] : d.side === 'S' ? [[a, P.H], [b, P.H]] : d.side === 'W' ? [[0, a], [0, b]] : [[P.W, a], [P.W, b]]; };
const handlesOf = (it) => (it.shape === 'round' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]);

/* ---------- 누르기 · 끌기 ---------- */
const toM = (e) => { const r = ecv.getBoundingClientRect(); return [(e.clientX - r.left - ED.view.m) / ED.view.scale, (e.clientY - r.top - ED.view.m) / ED.view.scale]; };
function hitTest(x, y) {
  const P = ST.plan, s = ED.view.scale, it = selItem();
  if (it && it.type !== 'partition') for (const [hx, hy] of handlesOf(it)) if (Math.abs(x - (it.x + hx * it.w / 2)) * s < 8 && Math.abs(y - (it.y + hy * it.d / 2)) * s < 8) return { k: 'handle', i: ED.sel.i, hx, hy };
  if (it && it.type === 'partition') for (let j = 0; j < it.pts.length; j++) if (Math.hypot(x - it.pts[j][0], y - it.pts[j][1]) * s < 9) return { k: 'pt', i: ED.sel.i, j };
  for (const d of ['in', 'out']) { const D = P.doors[d]; if (!D || D === 'same') continue; const [a, b] = doorSeg(P, D); if (segDist(x, y, a, b) * s < 10) return { k: 'door', d }; }
  let best = -1, bestA = Infinity;
  P.items.forEach((o, i) => {
    const hit = o.type === 'partition' ? o.pts.some((p, k) => k && segDist(x, y, o.pts[k - 1], p) * s < 7) : Math.abs(x - o.x) <= o.w / 2 + 0.03 && Math.abs(y - o.y) <= o.d / 2 + 0.03;
    const a = o.type === 'partition' ? 0.01 : o.w * o.d; if (hit && a < bestA) { best = i; bestA = a; }
  });
  return best >= 0 ? { k: 'item', i: best } : null;
}
ecv.addEventListener('pointerdown', (e) => {
  if (!ST.plan || !ED.view) return;
  const [x, y] = toM(e); const h = hitTest(x, y);
  ecv.setPointerCapture(e.pointerId); ecv.focus({ preventScroll: true });
  if (!h) { ED.sel = null; edRender(); return; }
  beginEdit();
  if (h.k === 'handle') ED.drag = { k: 'resize', i: h.i, hx: h.hx, hy: h.hy, o: clone(ST.plan.items[h.i]) };
  else if (h.k === 'pt') ED.drag = { k: 'pt', i: h.i, j: h.j };
  else if (h.k === 'door') { ED.sel = { k: 'door', d: h.d }; ED.drag = { k: 'door', d: h.d }; }
  else { ED.sel = { k: 'item', i: h.i }; ED.drag = { k: 'move', i: h.i, x0: x, y0: y, o: clone(ST.plan.items[h.i]) }; }
  edRender();
});
ecv.addEventListener('pointermove', (e) => {
  if (!ST.plan || !ED.view) return;
  const [x, y] = toM(e), d = ED.drag, P = ST.plan;
  if (!d) { const h = hitTest(x, y); ecv.style.cursor = !h ? 'default' : h.k === 'handle' ? ((h.hx * h.hy > 0) ? 'nwse-resize' : (h.hx * h.hy < 0) ? 'nesw-resize' : h.hx ? 'ew-resize' : 'ns-resize') : h.k === 'pt' ? 'crosshair' : 'move'; return; }
  if (d.k === 'move') {
    const it = P.items[d.i], o = d.o, dx = x - d.x0, dy = y - d.y0;
    if (it.type === 'partition') { it.pts = o.pts.map((p) => [r2(clamp(snapV(p[0] + dx), 0, P.W)), r2(clamp(snapV(p[1] + dy), 0, P.H))]); boxOf(it); drawEd(); return; }
    let nx = snapV(o.x + dx), ny = snapV(o.y + dy); ED.guides = [];
    const thr = 7 / ED.view.scale, others = P.items.filter((q) => q !== it && q.type !== 'ignore' && q.type !== 'partition');
    const tx = [0, P.W, ...others.flatMap((q) => [q.x - q.w / 2, q.x, q.x + q.w / 2])], ty = [0, P.H, ...others.flatMap((q) => [q.y - q.d / 2, q.y, q.y + q.d / 2])];
    let bx = null; for (const off of [-it.w / 2, 0, it.w / 2]) for (const t of tx) { const g = t - (nx + off); if (Math.abs(g) < thr && (!bx || Math.abs(g) < Math.abs(bx.g))) bx = { g, t }; }
    let by = null; for (const off of [-it.d / 2, 0, it.d / 2]) for (const t of ty) { const g = t - (ny + off); if (Math.abs(g) < thr && (!by || Math.abs(g) < Math.abs(by.g))) by = { g, t }; }
    if (bx) { nx += bx.g; ED.guides.push([bx.t, 0, bx.t, P.H]); } if (by) { ny += by.g; ED.guides.push([0, by.t, P.W, by.t]); }
    it.x = r2(clamp(nx, it.w / 2, P.W - it.w / 2)); it.y = r2(clamp(ny, it.d / 2, P.H - it.d / 2));
  } else if (d.k === 'resize') {
    const it = P.items[d.i], o = d.o; let [l, r, t, b] = rectOf(o); delete it.footprint; // 크기를 바꾸면 직사각형으로
    if (d.hx < 0) l = Math.min(clamp(snapV(x), 0, P.W), r - 0.3); if (d.hx > 0) r = Math.max(clamp(snapV(x), 0, P.W), l + 0.3);
    if (d.hy < 0) t = Math.min(clamp(snapV(y), 0, P.H), b - 0.3); if (d.hy > 0) b = Math.max(clamp(snapV(y), 0, P.H), t + 0.3);
    if (it.shape === 'round') { const sz = Math.max(r - l, b - t); if (d.hx < 0) l = r - sz; else r = l + sz; if (d.hy < 0) t = b - sz; else b = t + sz; }
    it.x = r2((l + r) / 2); it.y = r2((t + b) / 2); it.w = r2(r - l); it.d = r2(b - t);
  } else if (d.k === 'pt') {
    const it = P.items[d.i]; let px = clamp(snapV(x), 0, P.W), py = clamp(snapV(y), 0, P.H);
    const nb = it.pts[d.j === 0 ? 1 : d.j - 1]; if (nb) { if (Math.abs(px - nb[0]) * ED.view.scale < 8) px = nb[0]; if (Math.abs(py - nb[1]) * ED.view.scale < 8) py = nb[1]; } // 거의 수직·수평이면 똑바로
    it.pts[d.j] = [r2(px), r2(py)]; boxOf(it);
  } else if (d.k === 'door') {
    const D = P.doors[d.d]; const dd = { W: Math.abs(x), E: Math.abs(P.W - x), N: Math.abs(y), S: Math.abs(P.H - y) };
    const side = Object.keys(dd).sort((a, b) => dd[a] - dd[b])[0], len = side === 'N' || side === 'S' ? P.W : P.H;
    D.side = side; D.pos = r2(clamp(snapV(side === 'N' || side === 'S' ? x : y), D.w / 2, len - D.w / 2)); delete D.view; // 문을 옮기면 보는 자리는 문 안쪽 기본값으로
  }
  drawEd();
});
const endDrag = () => { if (!ED.drag) return; ED.drag = null; ED.guides = []; endEdit(); edRender(); };
ecv.addEventListener('pointerup', endDrag); ecv.addEventListener('pointercancel', endDrag);
ecv.addEventListener('dblclick', (e) => { const h = ED.view && hitTest(...toM(e)); if (h && h.k === 'item') { const f = $('#props [data-p="name"]'); if (f) { f.focus(); f.select(); } } });

/* ---------- 넣기 · 복제 · 회전 · 삭제 ---------- */
function freeSpot(P, w, d) {
  const ok = (x, y) => x - w / 2 >= 0 && x + w / 2 <= P.W && y - d / 2 >= 0 && y + d / 2 <= P.H && !obstacles(P).some(([l, r, t, b]) => x + w / 2 + 0.6 > l && x - w / 2 - 0.6 < r && y + d / 2 + 0.6 > t && y - d / 2 - 0.6 < b);
  for (let rad = 0; rad < Math.max(P.W, P.H); rad += 0.5) for (let a = 0; a < (rad ? 16 : 1); a++) { const x = snapV(P.W / 2 + rad * Math.cos(a * Math.PI / 8)), y = snapV(P.H / 2 + rad * Math.sin(a * Math.PI / 8)); if (ok(x, y)) return [x, y]; }
  return [P.W / 2, P.H / 2];
}
function insert(kind, at) {
  const P = ST.plan, t = INS[kind]; if (!P || !t) return;
  const n = P.items.filter((o) => o.name.startsWith(t.name)).length + 1;
  const it = { id: Date.now() + Math.random(), name: n > 1 ? `${t.name} ${n}` : t.name, type: t.type, role: 'IP', shape: t.shape || 'rect', tall: !!t.tall };
  if (kind === 'partition') { const [x, y] = at || [P.W / 2, P.H / 2]; it.pts = [[r2(clamp(snapV(x - 1), 0, P.W)), r2(snapV(y))], [r2(clamp(snapV(x + 1), 0, P.W)), r2(snapV(y))]]; boxOf(it); }
  else {
    it.w = t.w; it.d = t.d; let [x, y] = at || freeSpot(P, t.w, t.d);
    if (kind === 'wall' && !at) { x = P.W / 2; y = t.d / 2; } // 벽 선반은 위쪽 벽에 붙여 넣는다
    it.x = r2(clamp(snapV(x), it.w / 2, P.W - it.w / 2)); it.y = r2(clamp(snapV(y), it.d / 2, P.H - it.d / 2));
  }
  edit(() => { P.items.push(it); ED.sel = { k: 'item', i: P.items.length - 1 }; });
}
function duplicate() { const it = selItem(); if (!it) return; const P = ST.plan; const c = clone(it); c.id = Date.now() + Math.random(); c.name = it.name + ' 복사';
  if (c.pts) { c.pts = c.pts.map((p) => [r2(clamp(p[0] + 0.5, 0, P.W)), r2(clamp(p[1] + 0.5, 0, P.H))]); boxOf(c); } else { c.x = r2(clamp(c.x + 0.5, c.w / 2, P.W - c.w / 2)); c.y = r2(clamp(c.y + 0.5, c.d / 2, P.H - c.d / 2)); }
  edit(() => { P.items.push(c); ED.sel = { k: 'item', i: P.items.length - 1 }; }); }
function rotate() { const it = selItem(); if (!it) return; const P = ST.plan;
  edit(() => {
    if (it.pts) { it.pts = it.pts.map((p) => [r2(clamp(it.x - (p[1] - it.y), 0, P.W)), r2(clamp(it.y + (p[0] - it.x), 0, P.H))]); boxOf(it); return; }
    delete it.footprint; [it.w, it.d] = [it.d, it.w]; if (it.face && it.face !== 'all') it.face = { N: 'E', E: 'S', S: 'W', W: 'N' }[it.face];
    it.x = r2(clamp(it.x, it.w / 2, P.W - it.w / 2)); it.y = r2(clamp(it.y, it.d / 2, P.H - it.d / 2));
  }); }
function remove() { if (!ED.sel || ED.sel.k !== 'item') return; const i = ED.sel.i; edit(() => { ST.plan.items.splice(i, 1); ED.sel = null; }); }
function nudge(dx, dy) { const it = selItem(); if (!it) return; const P = ST.plan; edit(() => { if (it.pts) { it.pts = it.pts.map((p) => [r2(clamp(p[0] + dx, 0, P.W)), r2(clamp(p[1] + dy, 0, P.H))]); boxOf(it); } else { it.x = r2(clamp(it.x + dx, it.w / 2, P.W - it.w / 2)); it.y = r2(clamp(it.y + dy, it.d / 2, P.H - it.d / 2)); } }); }

$('#edTools').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.ins) return insert(b.dataset.ins);
  ({ undo, redo, dup: duplicate, rot: rotate, del: remove, snap: () => { ED.snap = !ED.snap; updateToolbar(); } }[b.dataset.act] || (() => {}))();
});
// 도구 단추를 평면으로 끌어다 놓아도 넣어진다
$('#edTools').addEventListener('dragstart', (e) => { const b = e.target.closest('[data-ins]'); if (b) e.dataTransfer.setData('text/vma-ins', b.dataset.ins); });
ecv.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('text/vma-ins')) e.preventDefault(); });
ecv.addEventListener('drop', (e) => { const k = e.dataTransfer.getData('text/vma-ins'); if (!k || !ED.view) return; e.preventDefault(); insert(k, toM(e)); });
function updateToolbar() {
  const v = curV(), it = selItem();
  const set = (a, on) => { const b = $(`#edTools [data-act="${a}"]`); if (b) b.disabled = !on; };
  set('undo', v && v.undo.length); set('redo', v && v.redo.length); set('dup', !!it); set('rot', !!it); set('del', !!it);
  $('#edTools [data-act="snap"]').classList.toggle('on', ED.snap);
}
document.addEventListener('keydown', (e) => {
  if ($('#layout').hidden || !ST.plan) return;
  const tag = (e.target.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
  else if (mod && k === 'd') { e.preventDefault(); duplicate(); }
  else if (k === 'delete' || k === 'backspace') { if (selItem()) { e.preventDefault(); remove(); } }
  else if (k === 'r' && !mod) rotate();
  else if (k === 'escape') { ED.sel = null; edRender(); }
  else if (k.startsWith('arrow') && selItem()) { e.preventDefault(); const st = e.shiftKey ? 0.5 : 0.05; nudge(k === 'arrowleft' ? -st : k === 'arrowright' ? st : 0, k === 'arrowup' ? -st : k === 'arrowdown' ? st : 0); }
});

/* ---------- 속성 패널 ---------- */
const FACE_KO = { '': '자동', all: '모든 면', N: '위', S: '아래', W: '왼쪽', E: '오른쪽' };
const SIDE_KO = { N: '위쪽 벽', S: '아래쪽 벽', W: '왼쪽 벽', E: '오른쪽 벽' };
function renderProps() {
  const P = ST.plan, it = selItem(), box = $('#props'); if (!P) return;
  const num = (p, v, step = 0.05, min = 0) => `<input type="number" data-p="${p}" value="${v == null ? '' : r2(v)}" step="${step}" min="${min}">`;
  if (it && it.type === 'partition') {
    const len = it.pts.slice(1).reduce((s, p, k) => s + Math.hypot(p[0] - it.pts[k][0], p[1] - it.pts[k][1]), 0);
    box.innerHTML = `<p class="eyebrow">가벽</p>
      <label class="f">이름<input type="text" data-p="name" value="${esc(it.name)}"></label>
      <p class="mute small">길이 ${len.toFixed(2)}m · 끝점을 끌어 길이와 방향을 바꿀 수 있어요. 가벽은 시선과 통행을 모두 막아요.</p>
      <div class="row"><button class="btn sm" data-act="dup">복제</button><button class="btn sm" data-act="rot">90° 회전</button><button class="btn sm danger" data-act="del">삭제</button></div>`;
    return;
  }
  if (it) {
    const browse = BROWSE.has(it.type), svc = it.type === 'counter' || it.type === 'fitting';
    const typeOpts = Object.entries(TYPE_KO).filter(([k]) => k !== 'partition').map(([k, ko]) => `<option value="${k}"${k === it.type ? ' selected' : ''}>${k === 'ignore' ? '무시 (계산에서 빼기)' : ko}</option>`).join('');
    const faceOpts = Object.entries(FACE_KO).map(([k, ko]) => `<option value="${k}"${(it.face || '') === k ? ' selected' : ''}>${ko}${k === '' ? ` (${FACE_KO[faceFor(it, P)] || '모든 면'})` : ''}</option>`).join('');
    const attr = it.attr ?? 0.5;
    box.innerHTML = `<p class="eyebrow">${esc(TYPE_KO[it.type] || '집기')}</p>
      <label class="f">이름<input type="text" data-p="name" value="${esc(it.name)}"></label>
      <label class="f">종류<select data-p="type">${typeOpts}</select></label>
      ${browse ? `<div class="f">VMD 역할<div class="seg" id="roleSeg">${['VP', 'PP', 'IP'].map((r) => `<button data-role="${r}" class="${r === (it.role || 'IP') ? 'on' : ''}">${r}</button>`).join('')}</div><span class="mute small">VP 연출 · PP 포인트 · IP 진열</span></div>` : ''}
      <div class="grid2">${it.shape === 'round' ? `<label class="f">지름 (m)${num('size', it.w, 0.05, 0.3)}</label><span></span>` : `<label class="f">가로 (m)${num('w', it.w, 0.05, 0.3)}</label><label class="f">세로 (m)${num('d', it.d, 0.05, 0.3)}</label>`}
        <label class="f">가운데 X (m)${num('x', it.x)}</label><label class="f">가운데 Y (m)${num('y', it.y)}</label></div>
      ${it.type !== 'block' && it.type !== 'ignore' ? `<label class="f">손님이 보는 면<select data-p="face">${faceOpts}</select></label>` : ''}
      <label class="cb"><input type="checkbox" data-p="tall"${it.tall ? ' checked' : ''}> 1.5m보다 높음 — 뒤쪽 시선을 가려요</label>
      ${browse ? `<label class="f">끌림 <span class="num" id="attrV">${attr.toFixed(2)}</span><input type="range" data-p="attr" min="0.1" max="0.95" step="0.05" value="${attr}"><span class="mute small">상품이 손님을 끄는 정도. 기본 0.50 — 매장 안 다른 집기와의 차이만 의미가 있어요.</span></label>
        <label class="f">머무는 시간 (초)${num('dwell', it.dwell, 1, 1).replace('value=""', 'value="" placeholder="기본"')}</label>` : ''}
      ${svc ? `<label class="f">${it.type === 'counter' ? '계산원 수' : '칸 수'}${num('cap', it.cap, 1, 1).replace('value=""', `value="" placeholder="기본 ${it.type === 'counter' ? 2 : 3}"`)}</label>` : ''}
      <div class="row"><button class="btn sm" data-act="dup">복제</button><button class="btn sm" data-act="rot">90° 회전</button><button class="btn sm danger" data-act="del">삭제</button></div>`;
    return;
  }
  if (ED.sel && ED.sel.k === 'door') {
    const d = ED.sel.d, D = d === 'in' ? P.doors.in : P.doors.out;
    box.innerHTML = `<p class="eyebrow">${d === 'in' ? (P.doors.out === 'same' ? '입구 · 출구' : '입구') : '출구'}</p>
      <label class="f">벽<select data-door="side">${Object.entries(SIDE_KO).map(([k, ko]) => `<option value="${k}"${k === D.side ? ' selected' : ''}>${ko}</option>`).join('')}</select></label>
      <div class="grid2"><label class="f">폭 (m)<input type="number" data-door="w" value="${r2(D.w)}" step="0.1" min="0.8"></label><label class="f">가운데 위치 (m)<input type="number" data-door="pos" value="${r2(D.pos)}" step="0.05" min="0"></label></div>
      <p class="mute small">평면에서 문을 끌어 다른 벽으로 옮길 수도 있어요.</p>
      ${d === 'out' ? '<button class="btn sm" data-door-act="same">입구로 나가게 하기</button>' : P.doors.out === 'same' ? '<button class="btn sm" data-door-act="split">출구 따로 두기</button>' : ''}`;
    return;
  }
  const v = curV(), nb = narrowSpots(P).length, ob = overlaps(P).size;
  const live = P.items.filter((o) => o.type !== 'ignore' && o.type !== 'partition' && o.type !== 'block').length;
  box.innerHTML = `<p class="eyebrow">이 안</p>
    <label class="f">안 이름<input type="text" data-room="name" value="${esc(v ? v.name : '')}"></label>
    <div class="grid2"><label class="f">매장 가로 (m)<input type="number" data-room="W" value="${r2(P.W)}" step="0.1" min="3"></label><label class="f">매장 세로 (m)<input type="number" data-room="H" value="${r2(P.H)}" step="0.1" min="3"></label></div>
    <p class="mute small num">${(P.W * P.H).toFixed(0)}㎡ · 집기 ${live}개 · 문 ${P.doors.out === 'same' ? '1개 (같은 문으로 나감)' : '2개'}</p>
    <div class="checks">${ob ? `<p class="bad">겹친 집기 ${ob}개 — 빨간 점선</p>` : ''}${nb ? `<p class="bad">0.7m보다 좁은 틈 ${nb}곳 — 손님 한 명이 겨우 지나요</p>` : ''}${!ob && !nb ? '<p class="ok">겹침·좁은 틈 없음</p>' : ''}</div>
    ${(P.recNote || []).map((t) => `<p class="bad small">${esc(t)}</p>`).join('')}
    ${assignHtml(P)}
    <div class="keys"><b>단축키</b><span>Ctrl+Z / Y</span>되돌리기 · 다시<span>Ctrl+D</span>복제<span>R</span>90° 회전<span>Delete</span>삭제<span>화살표</span>5cm 이동 (Shift 50cm)</div>`;
}
$('#props').addEventListener('change', (e) => {
  const t = e.target, P = ST.plan, it = selItem();
  if (t.dataset.p && it) edit(() => {
    const p = t.dataset.p, v = t.type === 'checkbox' ? t.checked : t.value;
    if (p === 'name') it.name = String(v).trim() || it.name;
    else if (p === 'type') { it.type = v; it.face = undefined; if (!BROWSE.has(v)) it.role = 'IP'; if (v === 'fitting' || v === 'wall' || v === 'block') it.tall = true; }
    else if (p === 'tall') it.tall = !!v;
    else if (p === 'face') it.face = v || undefined;
    else if (p === 'attr') it.attr = +v;
    else if (p === 'dwell' || p === 'cap') it[p] = v === '' ? undefined : Math.max(1, +v);
    else if (p === 'size') { it.w = it.d = r2(Math.max(0.3, +v)); delete it.footprint; }
    else if (p === 'w' || p === 'd') { it[p] = r2(Math.max(0.3, +v)); delete it.footprint; }
    else if (p === 'x') it.x = r2(+v); else if (p === 'y') it.y = r2(+v);
    if (!it.pts) { it.w = Math.min(it.w, P.W); it.d = Math.min(it.d, P.H); it.x = r2(clamp(it.x, it.w / 2, P.W - it.w / 2)); it.y = r2(clamp(it.y, it.d / 2, P.H - it.d / 2)); }
  });
  if (t.dataset.door && ED.sel && ED.sel.k === 'door') edit(() => {
    const D = ED.sel.d === 'in' ? P.doors.in : P.doors.out, k = t.dataset.door;
    if (k === 'side') D.side = t.value; else D[k] = +t.value; delete D.view;
    const len = D.side === 'N' || D.side === 'S' ? P.W : P.H; D.w = r2(clamp(D.w, 0.8, len)); D.pos = r2(clamp(D.pos, D.w / 2, len - D.w / 2));
  });
  if (t.dataset.room) {
    const k = t.dataset.room;
    if (k === 'name') { const v = curV(); if (v) { v.name = t.value.trim() || v.name; renderSlides(); } return; }
    edit(() => {
      P[k] = r2(clamp(+t.value || P[k], 3, 80));
      for (const o of P.items) { if (o.pts) { o.pts = o.pts.map((p) => [r2(clamp(p[0], 0, P.W)), r2(clamp(p[1], 0, P.H))]); boxOf(o); } else { o.x = r2(clamp(o.x, o.w / 2, P.W - o.w / 2)); o.y = r2(clamp(o.y, o.d / 2, P.H - o.d / 2)); } }
      for (const D of [P.doors.in, P.doors.out]) if (D && D !== 'same') { const len = D.side === 'N' || D.side === 'S' ? P.W : P.H; D.pos = r2(clamp(D.pos, D.w / 2, len - D.w / 2)); }
    });
  }
});
$('#props').addEventListener('input', (e) => { if (e.target.dataset.p === 'attr') $('#attrV').textContent = (+e.target.value).toFixed(2); });
$('#props').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return; const P = ST.plan;
  if (b.dataset.role) { const it = selItem(); if (it) edit(() => { it.role = b.dataset.role; }); }
  else if (b.dataset.act) ({ dup: duplicate, rot: rotate, del: remove }[b.dataset.act])();
  else if (b.dataset.doorAct === 'same') edit(() => { P.doors.out = 'same'; ED.sel = { k: 'door', d: 'in' }; });
  else if (b.dataset.doorAct === 'split') edit(() => { const o = { N: 'S', S: 'N', W: 'E', E: 'W' }[P.doors.in.side], len = o === 'N' || o === 'S' ? P.W : P.H; P.doors.out = { side: o, pos: r2(len / 2), w: 1.4 }; ED.sel = { k: 'door', d: 'out' }; });
});

/* ---------- 슬라이드 (안 A · B · C …) ---------- */
function queueThumbs() { clearTimeout(ED.thumbT); ED.thumbT = setTimeout(renderSlides, 250); }
function renderSlides() {
  if (!ST.variants || $('#layout').hidden) return;
  const box = $('#slides');
  box.innerHTML = ST.variants.map((v, i) => `<div class="slide${i === ST.cur ? ' on' : ''}" data-i="${i}" tabindex="0" role="button" aria-pressed="${i === ST.cur}" aria-label="${esc(v.name)}">
      <span class="no num">${i + 1}</span><canvas width="200" height="140"></canvas>
      <span class="nm">${esc(v.name)}</span>${ST.variants.length > 1 ? `<button class="x" data-del="${i}" aria-label="${esc(v.name)} 지우기">×</button>` : ''}
    </div>`).join('') + '<button class="btn sm addslide" id="addSlide">+ 이 안 복제해서 새 안</button>';
  box.querySelectorAll('.slide').forEach((el) => {
    const P = ST.variants[+el.dataset.i].plan, cv = el.querySelector('canvas'), dpr = window.devicePixelRatio || 1;
    const W = 200, H = 140, m = 8, s = Math.min((W - 2 * m) / P.W, (H - 2 * m) / P.H), ox = (W - P.W * s) / 2, oy = (H - P.H * s) / 2;
    cv.width = W * dpr; cv.height = H * dpr; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#050505'; c.fillRect(0, 0, W, H); c.fillStyle = '#0e0e10'; c.fillRect(ox, oy, P.W * s, P.H * s); c.strokeStyle = '#a1a1aa'; c.lineWidth = 1; c.strokeRect(ox, oy, P.W * s, P.H * s);
    paintPlan(c, P, (x) => ox + x * s, (y) => oy + y * s, s, -1, false);
  });
}
$('#slides').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { const i = +del.dataset.del; if (ST.variants.length < 2) return; ST.variants.splice(i, 1); useVariant(Math.min(ST.cur >= i ? Math.max(0, ST.cur - 1) : ST.cur, ST.variants.length - 1)); renderSlides(); edRender(); return; }
  if (e.target.closest('#addSlide')) {
    const v = curV(), P = clone(ST.plan); const name = `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[ST.vSeq % 26]}안`; ST.vSeq++;
    ST.variants.splice(ST.cur + 1, 0, { name, plan: P, undo: [], redo: [], res: null }); useVariant(ST.cur + 1); renderSlides(); edRender();
    $('#edHint').textContent = `${v.name}을 복제해 ${name}을 만들었어요. 두 안을 3D로 번갈아 보며 비교해 보세요.`; return;
  }
  const s = e.target.closest('.slide'); if (s && +s.dataset.i !== ST.cur) { useVariant(+s.dataset.i); renderSlides(); edRender(); }
});
$('#slides').addEventListener('keydown', (e) => { const s = e.target.closest('.slide'); if (s && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); s.click(); } });
window.addEventListener('resize', () => { if (!$('#layout').hidden) drawEd(); });

/* ============================== 추천 배치 — 상품 목록 + 공간 → 배치안 A · B · C ============================== */
// 진열 방식 → 집기 (엔진 종류, 크기 m, 시선 가림)
const DISP = {
  hang: { ko: '행거', type: 'table', w: 1.2, d: 0.6, tall: true, per: 3 },
  fold: { ko: '테이블', type: 'table', w: 1.4, d: 0.8, tall: false, per: 3 },
  table: { ko: '평대', type: 'table', w: 1.4, d: 0.8, tall: false, per: 3 },
  case: { ko: '쇼케이스', type: 'table', w: 1.2, d: 0.6, tall: false, per: 3 },
  mannequin: { ko: '마네킹', type: 'table', w: 0.7, d: 0.7, tall: false, per: 1 },
  floor: { ko: '스테이지', type: 'table', w: 1.6, d: 1.2, tall: false, per: 2 },
  shelf: { ko: '벽 선반', type: 'wall', w: 2.4, d: 0.5, tall: true, per: 4 },
};
const DISP_KO = Object.fromEntries(Object.entries(DISP).map(([k, v]) => [k, v.ko]));
const STYLE_KO = { free: '자유형', loop: '순환형', grid: '격자형' };
const AISLE = 1.2;         // 집기 사이 최소 통로 (휠체어·두 사람 교행 기준에 가까운 값)
const DECOMP = 2.0;        // 입구 감속 구간 깊이 — VP 말고는 비워 둔다 (Underhill)

// 사각형이 아닌 평면의 바닥 · 벽 마스크: 놓을 수 있는지 검사 + 벽을 따라가는 자리(벽 선반 · 계산대용)
function maskOf(P) {
  if (!P.floorMask && !P.wallMask) return null;
  const nx = Math.round(P.W / CELL), ny = Math.round(P.H / CELL), N = nx * ny, solid = new Uint8Array(N);
  if (P.floorMask) { solid.fill(1); for (const [j, a, b] of P.floorMask.runs) for (let i = a; i < b; i++) solid[j * nx + i] = 0; }
  if (P.wallMask) for (const [j, a, b] of P.wallMask.runs) for (let i = a; i < b; i++) solid[j * nx + i] = 1;
  const ok = (l, r, t, b) => { const i0 = Math.max(0, Math.floor(l / CELL)), i1 = Math.min(nx - 1, Math.floor((r - 1e-6) / CELL)), j0 = Math.max(0, Math.floor(t / CELL)), j1 = Math.min(ny - 1, Math.floor((b - 1e-6) / CELL)); if (l < 0 || t < 0 || r > P.W || b > P.H) return false; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (solid[j * nx + i]) return false; return true; };
  // 벽까지 거리 (칸) — 체스판 거리 변환
  const dist = new Float32Array(N).fill(1e9); for (let k = 0; k < N; k++) if (solid[k]) dist[k] = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; let v = dist[k]; if (i > 0) v = Math.min(v, dist[k - 1] + 1); if (j > 0) { v = Math.min(v, dist[k - nx] + 1); if (i > 0) v = Math.min(v, dist[k - nx - 1] + 1.414); if (i < nx - 1) v = Math.min(v, dist[k - nx + 1] + 1.414); } dist[k] = v; }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; let v = dist[k]; if (i < nx - 1) v = Math.min(v, dist[k + 1] + 1); if (j < ny - 1) { v = Math.min(v, dist[k + nx] + 1); if (i < nx - 1) v = Math.min(v, dist[k + nx + 1] + 1.414); if (i > 0) v = Math.min(v, dist[k + nx - 1] + 1.414); } dist[k] = v; }
  // 벽에서 0.3m 떨어진 칸을 0.8m 간격으로 골라, 방 안쪽 방향(거리 기울기)을 붙인다
  const slots = [], taken = [];
  for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
    const k = j * nx + i; if (dist[k] < 2.6 || dist[k] > 3.6) continue;
    const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL; if (taken.some(([a, b]) => Math.hypot(a - x, b - y) < 0.8)) continue;
    let gx = dist[k + 2] - dist[k - 2], gy = dist[k + 2 * nx] - dist[k - 2 * nx]; const gl = Math.hypot(gx, gy); if (gl < 1e-6) continue; gx /= gl; gy /= gl;
    taken.push([x, y]); slots.push({ x, y, n: [gx, gy] });
  }
  return { ok, slots, dist, nx, ny };
}

// 집기 키트: 상품 종류를 읽어 브랜드에 맞는 집기 모양 · 시그니처 집기 · 벽 구성 · 톤을 고른다 (처음 보는 브랜드도 상품 이름으로 자동)
const PT_RE = [
  ['eye', /선글라스|안경|아이웨어|글라스|eyewear|sunglass|optical/i],
  ['case', /폰\s?케이스|케이스|맥세이프|에어팟|이어폰|워치|스트랩|그립|충전|phone|case/i],
  ['health', /홍삼|인삼|건강|스틱|진액|캔디|절편|영양|비타민|녹용|한방|티백|농축/],
  ['beauty', /스킨|선케어|선크림|클렌징|마스크|메이크업|화장|세럼|크림|바디|헤어|향수|핸드|로션|토너|에센스|립/],
  ['apparel', /의류|셔츠|팬츠|자켓|재킷|니트|신발|가방|스니커즈|원피스|티셔츠|아우터/],
];
const ptOf = (s) => { for (const [k, re] of PT_RE) if (re.test(s || '')) return k; return null; };
const KIT = {
  eye: { ko: '아이웨어', tone: '콘크리트 · 스틸 · 미러', palette: ['#E6E4E0', '#9A9A98', '#1B1B1C', '#C3CCD3'], kelvin: 4000, floorKind: 'concrete',
    sig: [{ name: '아트 인스톨레이션', disp: 'installation', w: 2.6, d: 2.6, shape: 'round', where: 'hero', role: 'VP' }, { name: '착용 미러', disp: 'mirror', w: 1.0, d: 0.6, where: 'mid', role: 'PP', n: 2 }],
    floor: { S: ['eyeplinth', 0.7, 0.7], A: ['eyetable', 2.0, 0.6], B: ['eyetable', 1.8, 0.6], C: ['eyetable', 1.6, 0.6] }, wall: 'eyewall', wallFill: 2,
    line: '작품 같은 설치물이 중심, 안경은 좌대와 긴 평대에 한 줄로 · 미러 앞에서 써 보고' },
  case: { ko: '폰 액세서리', tone: '화이트 · 블랙 · 비비드 컬러', palette: ['#FAFAFA', '#E9E9EC', '#141414', '#FF3E6C'], kelvin: 4500, floorKind: 'tile',
    sig: [{ name: '커스텀 스튜디오', disp: 'studio', w: 2.8, d: 1.0, where: 'hero', role: 'VP' }, { name: '포토 부스', disp: 'photobooth', w: 2.0, d: 1.6, where: 'deep', role: 'PP' }],
    floor: { S: ['caseisland', 1.6, 0.9], A: ['caseisland', 1.6, 0.9], B: ['caseisland', 1.6, 0.9], C: ['caseisland', 1.4, 0.8] }, wall: 'casewall', wallFill: 7,
    line: '벽을 케이스 그리드로 가득 채우고, 가운데 커스텀 스튜디오에서 직접 만들고 찍고' },
  health: { ko: '건강식품', tone: '홍삼 레드 · 월넛 · 골드', palette: ['#F2ECE2', '#5A2E1E', '#A3141D', '#B08D57'], kelvin: 3000, floorKind: 'wood', sym: true,
    sig: [{ name: '홍삼 티 바', disp: 'teabar', w: 3.0, d: 0.9, where: 'deep', role: 'PP' }],
    floor: { S: ['jarcase', 1.0, 1.0], A: ['giftcase', 1.4, 0.7], B: ['boxtable', 1.4, 0.8], C: ['boxtable', 1.2, 0.7] }, wall: 'boxshelf', wallFill: 3,
    line: '입구 축을 따라 좌우 대칭 · 귀한 제품은 항아리 쇼케이스, 안쪽 티 바에서 시음하고 상담' },
  beauty: { ko: '뷰티', tone: '크림 · 우드 · 그린', palette: ['#F5F3EA', '#C9B48F', '#2F5D3A', '#86AD6E'], kelvin: 4000, floorKind: 'wood',
    sig: [{ name: '그린 아일랜드', disp: 'planter', w: 2.2, d: 2.2, shape: 'round', where: 'hero', role: 'VP' }, { name: '리필 스테이션', disp: 'refill', w: 2.2, d: 0.9, where: 'mid', role: 'PP' }],
    floor: { S: ['tester', 1.4, 0.8], A: ['tester', 1.4, 0.8], B: ['gondola', 1.8, 0.7], C: ['gondola', 1.6, 0.7] }, wall: 'beautywall', wallFill: 5, floorFirst: true,
    line: '숲 같은 그린 아일랜드를 지나 테스터로 써 보고, 곤돌라에서 빠르게 고르고 리필까지' },
};
function brandKit(products) {
  const cnt = {}, catPt = {};
  for (const p of products) { const t = ptOf(p.category) || ptOf(p.name); if (t) { cnt[t] = (cnt[t] || 0) + 1; catPt[p.category] = catPt[p.category] || t; } }
  const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  if (!top || !KIT[top]) return null;
  for (const p of products) if (!catPt[p.category]) catPt[p.category] = top; // 애매한 상품군은 브랜드 주 상품 종류로
  return { key: top, ...KIT[top], catPt };
}
const curKit = () => brandKit(brandProducts());

// 가치 배치: 공간의 '자리 위계'를 세 가지로 읽고, 가치 높은 상품군부터 높은 자리에 놓는다 (동선 시뮬레이션과 무관)
const VSTRAT = {
  axis: { ko: '안쪽 집중', style: 'free', desc: '걸어 들어갈수록 가치가 올라가요 — 가장 귀한 상품이 입구 정면 가장 깊은 곳에' },
  center: { ko: '가운데 집중', style: 'loop', desc: '가장 귀한 상품을 한가운데 두고, 둘레로 갈수록 가치가 낮아져요' },
  front: { ko: '입구 집중', style: 'free', desc: '가장 귀한 상품을 들어서자마자 보여 주고, 안쪽은 실용 상품으로' },
};
const VREC = { luxury: 'axis', premium: 'axis', middle: 'center', mass: 'front' };
function recommendAll(space, products, keep, tierKey, mode = 'value') {
  const T = TIER[tierKey] || TIER.middle;
  const A = curArch(); // 콘셉트 원형: 배치 전략 순서 · S 여백 · 체험/커뮤니티 자리
  const K = brandKit(products); // 상품 종류 → 집기 키트
  if (mode === 'value') return Object.entries(VSTRAT).map(([strat, S], k) => {
    const plan = clone(space); plan.warnings = []; plan.info = { ...(plan.info || {}), style: S.style, strategy: strat, kit: K ? K.key : null };
    const base = plan.items.filter((o) => keep ? o.type !== 'ignore' : (o.type === 'block' || o.type === 'partition'));
    const res = recommend(plan, base, products, S.style, T, { strategy: strat, A, K });
    plan.items = base.concat(res.items); plan.recNote = res.note; plan.info.tier = tierKey;
    const pick = ST.brand && ST.brand.vstrat, rec = pick ? pick === strat : A ? A.strat[0] === strat : VREC[tierKey] === strat;
    return { name: `${'ABC'[k]}안 · ${S.ko}${rec ? (pick ? ' · 내 전략' : ' · 추천') : ''}`, plan, undo: [], redo: [], res: null, style: S.style, rec };
  });
  return ['free', 'loop', 'grid'].map((style, k) => {
    const plan = clone(space); plan.warnings = []; plan.info = { ...(plan.info || {}), style };
    const base = plan.items.filter((o) => keep ? o.type !== 'ignore' : (o.type === 'block' || o.type === 'partition'));
    const res = recommend(plan, base, products, style, T);
    plan.items = base.concat(res.items); plan.recNote = res.note; plan.info.tier = tierKey;
    const rec = T.styles[0] === style;
    return { name: `${'ABC'[k]}안 · ${STYLE_KO[style]}${rec ? ' · 추천' : ''}`, plan, undo: [], redo: [], res: null, style, rec };
  });
}

function recommend(P, base, products, style, T = TIER.middle, VM = null) {
  const AISLE = T.aisle; // 가격대가 높을수록 통로를 넓힌다 (전역 1.2m를 이 안에서만 바꿈)
  const W = P.W, H = P.H, door = P.doors.in;
  const n = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] }[door.side];       // 들어오는 방향
  const rgt = [-n[1], n[0]];                                                  // 들어와서 오른쪽
  const E = door.side === 'N' ? [door.pos, 0] : door.side === 'S' ? [door.pos, H] : door.side === 'W' ? [0, door.pos] : [W, door.pos];
  const depthOf = (x, y) => (x - E[0]) * n[0] + (y - E[1]) * n[1], sideOf = (x, y) => (x - E[0]) * rgt[0] + (y - E[1]) * rgt[1];
  const depthMax = Math.abs(n[0]) * W + Math.abs(n[1]) * H;
  // 장애물: 남길 집기 + 문 앞 구역 (+ 감속 구간)
  const rects = base.filter((o) => o.type !== 'ignore').flatMap((o) => o.type === 'partition' ? o.pts.slice(1).map((p, k) => [Math.min(p[0], o.pts[k][0]) - 0.1, Math.max(p[0], o.pts[k][0]) + 0.1, Math.min(p[1], o.pts[k][1]) - 0.1, Math.max(p[1], o.pts[k][1]) + 0.1]) : [rectOf(o)]);
  const doorZone = (d, depth) => { const a = d.pos - d.w / 2 - 0.4, b = d.pos + d.w / 2 + 0.4; return d.side === 'N' ? [a, b, 0, depth] : d.side === 'S' ? [a, b, H - depth, H] : d.side === 'W' ? [0, depth, a, b] : [W - depth, W, a, b]; };
  const zones = [doorZone(door, DECOMP)]; if (P.doors.out !== 'same') zones.push(doorZone(P.doors.out, 1.5));
  const placed = [], MK = maskOf(P); // 사각형이 아닌 평면이면 바닥 · 벽 마스크
  const faceOfN = (nv) => (Math.abs(nv[0]) > Math.abs(nv[1]) ? (nv[0] > 0 ? 'E' : 'W') : (nv[1] > 0 ? 'S' : 'N'));
  const hit = (r, list, pad) => list.some(([l, rr, t, b]) => r[0] - pad < rr && r[1] + pad > l && r[2] - pad < b && r[3] + pad > t);
  const can = (x, y, w, d, pad = AISLE, wallOK = false) => {
    const r = [x - w / 2, x + w / 2, y - d / 2, y + d / 2], m = wallOK ? -0.01 : 0.9;
    if (r[0] < (wallOK ? -0.01 : m) || r[2] < (wallOK ? -0.01 : m) || r[1] > W - (wallOK ? -0.01 : m) || r[3] > H - (wallOK ? -0.01 : m)) return false;
    if (MK && !MK.ok(r[0], r[1], r[2], r[3])) return false;
    return !hit(r, rects, pad) && !hit(r, placed.map(rectOf), pad) && !hit(r, zones, 0.05);
  };
  const add = (it) => { placed.push(it); return it; };
  const mk = (kind, x, y, extra = {}) => { const D = DISP[kind] || DISP.table; return { id: Date.now() + Math.random(), name: D.ko, type: D.type, role: 'IP', shape: 'rect', tall: D.tall, x: r2(x), y: r2(y), w: D.w, d: D.d, kind, products: [], ...extra }; };

  // 1) 상품군 정리: 많은 순. 대표 상품(hero)은 VP로
  const prods0 = products.length ? products : [{ name: '주력 상품', category: '주력', display: 'table', hero: true }, { name: '신상품', category: '신상품', display: 'table' }, { name: '기본 상품', category: '기본', display: 'shelf' }, { name: '소품', category: '소품', display: 'table' }];
  const prods = prods0.map((p) => ({ ...p, display: tierDisplay(p, T) })); // 가격대에 따라 평대 ↔ 쇼케이스
  const cats = [...prods.reduce((m, p) => m.set(p.category, [...(m.get(p.category) || []), p]), new Map())].sort((a, b) => b[1].length - a[1].length);
  const heroes = prods.filter((p) => p.hero).slice(0, 2);
  const apparel = prods.some((p) => p.display === 'hang' || p.display === 'fold' || p.display === 'mannequin');
  const area = W * H, notes = [];

  // 2) 계산대: 입구에서 먼 쪽 · 왼쪽 벽 가까이 (나가는 길 끝). 앞쪽 3m는 줄 자리로 비움 — 입구 옆 계산대는 줄이 입구를 막는다 (실험실)
  const wallSlots = [];
  for (const side of ['N', 'S', 'W', 'E']) {
    const len = side === 'N' || side === 'S' ? W : H;
    for (let s = 0.4; s <= len - 0.4; s += 0.2) { const p = side === 'N' ? [s, 0] : side === 'S' ? [s, H] : side === 'W' ? [0, s] : [W, s]; wallSlots.push({ side, s, x: p[0], y: p[1] }); }
  }
  const inward = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] };
  const svcAt = (w, d, off, scoreFn, queue) => {
    let best = null;
    if (MK) { // 벽을 따라: 벽에서 off만큼 떨어져 방 안쪽을 본다
      for (const sl of MK.slots) {
        const horiz = Math.abs(sl.n[1]) >= Math.abs(sl.n[0]), ww = horiz ? w : d, dd = horiz ? d : w, depth = horiz ? dd : ww;
        const x = sl.x + sl.n[0] * (off - 0.3 + depth / 2), y = sl.y + sl.n[1] * (off - 0.3 + depth / 2);
        if (!can(x, y, ww, dd, 0.6, true)) continue;
        if (queue) { const qx = x + sl.n[0] * (depth / 2 + 1.6), qy = y + sl.n[1] * (depth / 2 + 1.6); if (!can(qx, qy, horiz ? 1.2 : 3, horiz ? 3 : 1.2, 0.2)) continue; }
        const sc = scoreFn(x, y); if (!best || sc > best.sc) best = { x, y, w: ww, d: dd, sc, face: faceOfN(sl.n) };
      }
      return best;
    }
    for (const sl of wallSlots) {
      const iv = inward[sl.side], horiz = sl.side === 'N' || sl.side === 'S', ww = horiz ? w : d, dd = horiz ? d : w;
      const cx = sl.x + iv[0] * (off + (horiz ? 0 : ww / 2)), cy = sl.y + iv[1] * (off + (horiz ? dd / 2 : 0));
      const x = horiz ? sl.x : cx, y = horiz ? cy : sl.y;
      if (!can(x, y, ww, dd, 0.6, true)) continue;
      if (queue) { const qx = x + iv[0] * (ww / 2 + 1.6) * (horiz ? 0 : 1), qy = y + iv[1] * (dd / 2 + 1.6) * (horiz ? 1 : 0); if (!can(qx, qy, horiz ? 1.2 : 3, horiz ? 3 : 1.2, 0.2)) continue; }
      const sc = scoreFn(x, y); if (!best || sc > best.sc) best = { x, y, w: ww, d: dd, sc };
    }
    return best;
  };
  const cs = svcAt(1.6, 0.7, 0.9, (x, y) => depthOf(x, y) / depthMax * 2 - sideOf(x, y) / Math.max(W, H), true);
  if (cs) add({ ...mk('table', cs.x, cs.y), name: '계산대', type: 'counter', kind: 'counter', w: r2(cs.w), d: r2(cs.d), tall: false, ...(cs.face ? { face: cs.face } : {}) });
  else notes.push('계산대 자리를 찾지 못했어요 — 직접 넣어 주세요');
  if (cs && T.impulse && !VM) { // 매스·미들: 계산대 옆 충동구매 평대 (가장 싼 상품군) — 줄 서는 앞쪽이 아니라 계산대 양옆
    const cheap = [...prods].filter((p) => p.price).sort((a, b) => a.price - b.price)[0] || prods[prods.length - 1];
    const latX = cs.w >= cs.d, major = latX ? cs.w : cs.d;
    let ok = null;
    for (let g = 0.9; g < 2.6 && !ok; g += 0.2) for (const sg of [1, -1]) { const x = cs.x + (latX ? sg * (major / 2 + g) : 0), y = cs.y + (latX ? 0 : sg * (major / 2 + g)); if (can(x, y, latX ? 1.0 : 0.6, latX ? 0.6 : 1.0, 0.9)) { ok = [x, y]; break; } }
    if (ok) add({ ...mk('table', ok[0], ok[1]), w: latX ? 1.0 : 0.6, d: latX ? 0.6 : 1.0, name: `IP · 계산대 옆 · ${cheap.category}`, products: [cheap.name] });
  }
  if (apparel && area > 40) {
    const fs = svcAt(1.5, 2.0, 0, (x, y) => depthOf(x, y) / depthMax * 2 + sideOf(x, y) / Math.max(W, H) - (cs ? Math.hypot(x - cs.x, y - cs.y) < 3 ? 5 : 0 : 0), false);
    if (fs) add({ ...mk('table', fs.x, fs.y), name: '피팅룸', type: 'fitting', kind: 'fitting', w: r2(fs.w), d: r2(fs.d), tall: true, ...(fs.face ? { face: fs.face } : {}) });
  }

  // 3) VP: 감속 구간 바로 안쪽, 입구 축에서 오른쪽으로 1m (들어오며 오른쪽을 먼저 본다)
  const vpBase = T.disp === 'hero' || T.disp === 'all' ? 'case' : 'table'; // 프리미엄 이상은 VP도 쇼케이스
  const vpKinds = heroes.length ? heroes.map((h) => (h.display === 'shelf' ? vpBase : h.display === 'hang' ? 'mannequin' : h.display)) : [vpBase];
  const vmFill = VM ? placeByValue() : null; // 가치 배치는 VP · 선반 · 바닥 집기를 따로 정한다 (채우기는 상담 자리 뒤에)
  if (!VM) vpKinds.forEach((k, i) => {
    const off = i === 0 ? 1.0 : -1.2;
    for (let dep = DECOMP + 0.6; dep < depthMax * 0.6; dep += 0.2) {
      const x = E[0] + n[0] * dep + rgt[0] * off, y = E[1] + n[1] * dep + rgt[1] * off; const D = DISP[k] || DISP.table;
      if (can(x, y, D.w, D.d, 0.9)) { add(mk(k, x, y, { role: 'VP', name: `VP · ${D.ko}`, products: heroes[i] ? [heroes[i].name] : [] })); break; }
    }
  });

  // 3b) 프리미엄·럭셔리: 안쪽 깊은 곳에 상담 테이블 (앉아서 설명 듣고 고르는 자리)
  for (let k = 0; k < T.consult; k++) {
    let best = null; const sz = T.key === 'luxury' ? 1.6 : 1.2;
    for (const pad of [AISLE, Math.max(1.2, AISLE * 0.7), 0.9]) { if (best) break; for (let y = 1; y < H - 1; y += 0.2) for (let x = 1; x < W - 1; x += 0.2) {
      const dp = depthOf(x, y) / depthMax; if (dp < (pad > 0.9 ? 0.55 : 0.3)) continue;
      if (!can(x, y, sz, sz, pad)) continue;
      const sc = dp - Math.abs(sideOf(x, y)) / Math.max(W, H) * 0.6 - (cs ? (Math.hypot(x - cs.x, y - cs.y) < 2.5 ? 2 : 0) : 0);
      if (!best || sc > best.sc) best = { x, y, sc };
    } }
    if (best) add({ ...mk('table', best.x, best.y), w: sz, d: sz, shape: 'round', role: 'PP', disp: 'consult', name: T.key === 'luxury' ? '상담 라운지' : '상담 테이블', products: [] });
    else notes.push('상담 테이블 놓을 자리가 없었어요 — 안쪽을 조금 비워 주세요');
  }

  if (VM) {
    vmFill();
    const left = prods.filter((p) => !placed.some((f) => (f.products || []).includes(p.name)));
    if (left.length) notes.push(`상품 ${left.length}개는 집기에 다 못 올렸어요 — 집기를 더 넣어 주세요`);
    return { items: placed.map(({ kind, cat, floor: _f, island: _i, ...it }) => ({ ...it, disp: it.disp || kind })), note: notes };
  }
  function placeByValue() {
    const strat = VM.strategy, halfW = (Math.abs(n[0]) * H + Math.abs(n[1]) * W) / 2, d0 = DECOMP / depthMax;
    // 자리 값 (0~1): 전략마다 '좋은 자리'의 정의가 다르다
    const spot = (x, y) => {
      const dp = depthOf(x, y) / depthMax, sd = Math.min(1, Math.abs(sideOf(x, y)) / Math.max(1, halfW));
      if (strat === 'axis') return dp * 0.75 + (1 - sd) * 0.25;
      if (strat === 'center') return 1 - Math.hypot((x - W / 2) / W, (y - H / 2) / H) * 1.6;
      return (dp < d0 ? -1 : 1 - (dp - d0)) * 0.7 + (1 - sd) * 0.3;
    };
    // 등급별 집기: S = 단독 쇼케이스 · 넓은 여백, A = 쇼케이스/PP, B = 진열 방식대로, C = 벽 구석 · 계산대 옆
    const sMul = VM.A ? VM.A.sMul : 1, VG = { S: { pad: Math.max(AISLE, 1.8 * sMul), per: 1, max: 2, role: 'VP', attr: 0.9 }, A: { pad: Math.max(AISLE, 1.5), per: 2, max: 3, role: 'PP', attr: 0.7 }, B: { pad: AISLE, per: 3, max: 4, role: 'IP' }, C: { pad: AISLE, per: 4, max: 3, role: 'IP' } };
    if (cs) { const horiz = cs.w >= cs.d, sg = horiz ? Math.sign(H / 2 - cs.y) : Math.sign(W / 2 - cs.x); zones.push(horiz ? [cs.x - 0.8, cs.x + 0.8, Math.min(cs.y, cs.y + sg * 2.4), Math.max(cs.y, cs.y + sg * 2.4)] : [Math.min(cs.x, cs.x + sg * 2.4), Math.max(cs.x, cs.x + sg * 2.4), cs.y - 0.8, cs.y + 0.8]); } // 줄 설 자리
    const groups = [...prods.reduce((m, p) => m.set(p.category, [...(m.get(p.category) || []), p]), new Map())]
      .map(([c, ps]) => ({ c, ps, score: ps[0].vscore ?? 50, g: ps[0].vgrade || 'B', disp: ps[0].display })).sort((a, b) => b.score - a.score);
    const cand = []; for (let y = 0.6; y < H - 0.5; y += 0.2) for (let x = 0.6; x < W - 0.5; x += 0.2) cand.push([r2(x), r2(y)]);
    const wslots = [];
    if (MK) for (const sl of MK.slots) wslots.push({ x: sl.x + sl.n[0] * 0.05, y: sl.y + sl.n[1] * 0.05, horiz: Math.abs(sl.n[1]) >= Math.abs(sl.n[0]), face: faceOfN(sl.n), L: 1.2 });
    else for (const side of ['N', 'S', 'W', 'E']) { const horiz = side === 'N' || side === 'S', len = horiz ? W : H; for (let q = 1.5; q <= len - 1.5; q += 0.6) wslots.push({ x: horiz ? q : (side === 'W' ? 0.25 : W - 0.25), y: horiz ? (side === 'N' ? 0.25 : H - 0.25) : q, horiz, L: 2.4 }); }
    let nFloor = 0;
    const target = Math.max(3, Math.min(T.cap, Math.round(W * H / (13 * T.perMul)))); // 가격대 밀도만큼은 채운다
    const K = VM.K;
    for (const G of groups) { G.spec = VG[G.g]; G.wallG = G.disp === 'shelf' && (G.g === 'B' || G.g === 'C'); G.kind = G.g === 'S' ? 'case' : G.g === 'A' ? (['hang', 'mannequin', 'floor'].includes(G.disp) ? G.disp : 'case') : (G.disp === 'shelf' ? 'table' : G.disp); G.fx = []; }
    if (K) { VG.S.pad = Math.max(AISLE, 1.5); VG.A.pad = AISLE; } // 키트 집기는 작고 단단해 여백을 덜 쓴다 — 대신 시그니처 집기가 비움을 맡는다
    if (K) for (const G of groups) { G.pt = K.catPt[G.c] || K.key; const f = K.floor[G.g]; if (f) { G.kind = f[0]; G.kw = f[1]; G.kd = f[2]; } if (K.floorFirst && G.g === 'B') G.wallG = false; } // floorFirst: B 상품군도 바닥 곤돌라로 (벽은 키트 벽이 채움)
    const KIT_NM = { eyeplinth: '아이웨어 좌대', eyetable: '아이웨어 평대', caseisland: '케이스 아일랜드', jarcase: '항아리 쇼케이스', giftcase: '선물 쇼케이스', boxtable: '박스 평대', tester: '테스터 테이블', gondola: '곤돌라' };
    const WALL_NM = { eyewall: '미러 월', casewall: '케이스 그리드 월', boxshelf: '격자 선반', beautywall: '뷰티 월' };
    // 대칭 (전통 · 정갈한 키트): 입구 축 반대편 같은 자리에 쌍으로
    const mirrorOf = (x, y) => { const s = sideOf(x, y); return [r2(x - 2 * s * rgt[0]), r2(y - 2 * s * rgt[1])]; };
    const twin = (it) => {
      if (!K || !K.sym || Math.abs(sideOf(it.x, it.y)) < 0.7) return null;
      const [mx, my] = mirrorOf(it.x, it.y); if (!can(mx, my, it.w, it.d, Math.min(AISLE, 1.0), it.type === 'wall')) return null;
      return add({ ...it, id: Date.now() + Math.random(), x: mx, y: my, products: [], ...(it.face ? { face: { E: 'W', W: 'E', N: 'S', S: 'N' }[it.face] || it.face } : {}) });
    };
    const placeOne = (G, extra) => {
      const spec = G.spec, fx = G.fx, wallG = G.wallG && !extra, kind = G.kind;
      const near = (x, y) => (fx.length ? 0.08 * Math.min(...fx.map((f) => Math.hypot(f.x - x, f.y - y))) : 0); // 같은 상품군은 모아서
      let best = null;
      if (wallG) for (const sl of wslots) {
        const w = sl.horiz ? sl.L : 0.5, d = sl.horiz ? 0.5 : sl.L; if (!can(sl.x, sl.y, w, d, 0.9, true)) continue;
        const sc = (G.g === 'C' ? -spot(sl.x, sl.y) : spot(sl.x, sl.y)) - near(sl.x, sl.y);
        if (!best || sc > best.sc) best = { x: sl.x, y: sl.y, w, d, sc, face: sl.face };
      } else {
        const D = DISP[kind] || DISP.table, w0 = G.kw || (G.g === 'S' ? 0.9 : D.w), d0 = G.kd || (G.g === 'S' ? 0.9 : D.d);
        const dims = w0 === d0 ? [[w0, d0]] : [[w0, d0], [d0, w0]]; // 긴 집기는 두 방향 다 본다 — 걷는 방향과 나란한 쪽이 보통 낫다
        for (const pad of G.g === 'S' && !K ? [spec.pad] : [spec.pad, Math.max(0.9, spec.pad * 0.6)]) { // S만 여백 고정, 나머지는 좁은 매장에서 여유를 줄여 재시도
          for (const [w, d] of dims) for (const [x, y] of cand) {
            if (!can(x, y, w, d, pad)) continue;
            const para = Math.abs(n[0]) > 0 ? (w > d ? 0.04 : 0) : (d > w ? 0.04 : 0);
            const sc = (G.g === 'C' && cs ? -Math.hypot(x - cs.x, y - cs.y) / Math.max(W, H) : spot(x, y)) - near(x, y) + para;
            if (!best || sc > best.sc) best = { x, y, w, d, sc };
          }
          if (best) break;
        }
      }
      if (!best) return null;
      const it = add(mk(wallG ? 'shelf' : kind, best.x, best.y, { w: r2(best.w), d: r2(best.d), role: wallG ? 'IP' : spec.role, ...(best.face ? { face: best.face } : {}) }));
      if (spec.attr && !wallG) it.attr = spec.attr;
      if (K) { it.pt = G.pt; if (wallG) it.disp = K.wall; }
      const fxName = K ? (wallG ? WALL_NM[K.wall] : KIT_NM[kind]) : null;
      it.name = `${G.g} · ${G.c}${fxName ? ' · ' + fxName : G.g === 'S' ? ' · 단독 쇼케이스' : wallG ? ' · 벽 선반' : ''}`;
      fx.push(it); if (!wallG) nFloor++;
      const tw = twin(it); if (tw) { fx.push(tw); if (!wallG) nFloor++; }
      return it;
    };
    // 시그니처 집기: 키트마다 브랜드다운 큰 집기를 가장 먼저, 전략에 맞는 자리에
    const sigPlace = (sg, k) => {
      const prev = placed.filter((o) => o.disp === sg.disp);
      const sc0 = (x, y) => {
        const dp = depthOf(x, y) / depthMax, sd = Math.min(1, Math.abs(sideOf(x, y)) / Math.max(1, halfW));
        if (sg.where === 'deep') return dp + (1 - sd) * 0.3;
        if (sg.where === 'mid') return -Math.abs(spot(x, y) - 0.5) + (prev.length ? 0.05 * Math.min(...prev.map((o) => Math.hypot(o.x - x, o.y - y))) : 0);
        if (strat === 'axis') return dp * 0.8 + (1 - sd) * 0.5;
        if (strat === 'center') return 1 - Math.hypot((x - W / 2) / W, (y - H / 2) / H) * 2;
        return -Math.abs(dp - d0 - 0.14) * 2 + (1 - sd) * 0.6;
      };
      const dims = sg.w === sg.d ? [[sg.w, sg.d]] : [[sg.w, sg.d], [sg.d, sg.w]];
      let best = null;
      for (const pad of [AISLE, Math.max(1.0, AISLE * 0.75), 0.9]) {
        for (const [w, d] of dims) for (const [x, y] of cand) { if (!can(x, y, w, d, pad)) continue; const sc = sc0(x, y); if (!best || sc > best.sc) best = { x, y, w, d, sc }; }
        if (best) break;
      }
      if (!best) { notes.push(`${sg.name} 놓을 자리가 없었어요`); return null; }
      const it = add(mk('table', best.x, best.y, { w: r2(best.w), d: r2(best.d), shape: sg.shape || 'rect', role: sg.role || 'PP', name: `${sg.role === 'VP' ? 'VP' : 'PP'} · ${sg.name}`, disp: sg.disp, sig: true, pt: K.key, products: [] }));
      it.attr = sg.role === 'VP' ? 0.9 : 0.7; nFloor++;
      return it;
    };
    if (K) for (const sg of K.sig) for (let q = 0; q < (sg.n || 1); q++) sigPlace(sg, q);
    // 1차: 가치 순서대로 상품군마다 필요한 만큼 (S는 최대 2개 — 귀할수록 적게, 넓게)
    const pass1 = (G) => {
      const nFix = Math.max(1, Math.min(G.spec.max, Math.ceil(G.ps.length / G.spec.per)));
      for (let k = 0; k < nFix; k++) {
        if (!G.wallG && nFloor >= T.cap + 4) { notes.push(`${G.c}: 이 가격대의 집기 밀도 한도라 더 놓지 않았어요`); break; }
        if (!placeOne(G, false)) { notes.push(`${G.c} 집기 하나를 놓을 자리가 없었어요`); break; }
      }
    };
    for (const G of groups) if (G.g === 'S' || G.g === 'A') pass1(G); // S · A 먼저
    // 원형 자리: 체험 스테이션(체험 가치 높은 상품군) · 커뮤니티/라운지 자리 — 자리 값이 중간인 곳
    const special = (name, w, d, shape, disp, prodsOf) => {
      let best = null;
      for (const pad of [AISLE, Math.max(1.2, AISLE * 0.7), 0.9]) { // 작은 매장이면 통로 여유를 줄여 다시 찾는다
        for (const [x, y] of cand) { if (!can(x, y, w, d, pad)) continue; const sc = -Math.abs(spot(x, y) - 0.5); if (!best || sc > best.sc) best = { x, y, sc }; }
        if (best) break;
      }
      if (!best) { notes.push(`${name} 놓을 자리가 없었어요`); return; }
      const it = add(mk('table', best.x, best.y, { w, d, shape, role: 'PP', name, disp, products: prodsOf })); it.attr = 0.7; nFloor++;
    };
    if (VM.A && !K) { // 키트가 있으면 체험 · 커뮤니티 자리는 키트의 시그니처 집기가 맡는다
      const expG = [...groups].sort((a, b) => (b.ps[0].vexp || 0) - (a.ps[0].vexp || 0))[0];
      for (let k = 0; k < VM.A.stations; k++) special(`체험 스테이션${expG ? ' · ' + expG.c : ''}`, 1.2, 1.2, 'round', 'station', expG ? expG.ps.slice(k * 2, k * 2 + 2).map((p) => p.name) : []);
      for (let k = 0; k < VM.A.community; k++) special(VM.A.key === 'lounge' ? '라운지 좌석' : '이벤트 테이블', 2.4, 1.0, 'rect', 'community', []);
    }
    for (const G of groups) if (G.g === 'B' || G.g === 'C') pass1(G); // 원형 자리 다음에 B · C
    return () => {
    // 2차: 바닥이 가격대 밀도보다 비면 A · B 상품군 집기를 가치 순서로 하나씩 더 (같은 상품군 페이스 늘리기)
    const fillers = groups.filter((G) => G.g === 'A' || G.g === 'B');
    for (let k = 0, miss = 0; fillers.length && nFloor < target && miss < fillers.length; k++) {
      const G = fillers[k % fillers.length];
      if (placeOne(G, true)) miss = 0; else miss++;
    }
    if (K && K.wallFill) { // 키트 벽: 벽면을 키트 집기로 채운다 (케이스 그리드 월 · 미러 월 …), 상품군은 가치 순서로 돌아가며
      const wallCats = groups.filter((G) => G.g !== 'S'); let wi = placed.filter((o) => o.disp === K.wall).length, k = 0;
      const slots = [...wslots].sort((a, b) => spot(b.x, b.y) - spot(a.x, a.y));
      for (const sl of slots) {
        if (wi >= K.wallFill || !wallCats.length) break;
        const w = sl.horiz ? sl.L : 0.5, d = sl.horiz ? 0.5 : sl.L; if (!can(sl.x, sl.y, w, d, 0.9, true)) continue;
        const G = wallCats[k++ % wallCats.length];
        const it = add(mk('shelf', sl.x, sl.y, { w: r2(w), d: r2(d), role: 'IP', ...(sl.face ? { face: sl.face } : {}) }));
        it.disp = K.wall; it.pt = G.pt; it.name = `${G.g} · ${G.c} · ${WALL_NM[K.wall]}`; G.fx.push(it); wi++;
        const tw = twin(it); if (tw) { G.fx.push(tw); wi++; }
      }
    }
    if (K) { const top = groups[0]; for (const it of placed.filter((o) => o.sig)) if (top && !it.products.length) it.products = top.ps.slice(0, 2).map((p) => p.name); }
    for (const G of groups) if (G.fx.length) for (let j = 0; j < Math.max(G.ps.length, G.fx.length); j++) { const f = G.fx[j % G.fx.length], nm = G.ps[j % G.ps.length].name; if (!f.products.includes(nm)) f.products.push(nm); } // 집기가 상품보다 많으면 같은 상품을 여러 곳에
    };
  }

  // 4) 벽 선반: 입구 오른쪽 → 안쪽 → 왼쪽 순서로 채울 후보
  const shelfDemand = Math.max(1, Math.ceil(prods.filter((p) => p.display === 'shelf').length / 3) + (area > 60 ? 1 : 0));
  const shelfSlots = [];
  for (const side of ['N', 'S', 'W', 'E']) {
    if (side === door.side && !(P.doors.out !== 'same' && P.doors.out.side === side && false)) { /* 입구 벽도 문 구역을 피해 사용 */ }
    const len = side === 'N' || side === 'S' ? W : H, iv = inward[side], horiz = side === 'N' || side === 'S';
    for (let s = 1.5; s <= len - 1.5; s += 2.6) {
      const x = horiz ? s : (side === 'W' ? 0.25 : W - 0.25), y = horiz ? (side === 'N' ? 0.25 : H - 0.25) : s;
      shelfSlots.push({ x, y, horiz, side, sc: depthOf(x, y) / depthMax + 0.6 * Math.sign(sideOf(x, y)) * (Math.abs(sideOf(x, y)) > 1 ? 1 : 0) });
    }
  }
  if (MK) { shelfSlots.length = 0; for (const sl of MK.slots) { const horiz = Math.abs(sl.n[1]) >= Math.abs(sl.n[0]); const x = sl.x + sl.n[0] * 0.05, y = sl.y + sl.n[1] * 0.05; shelfSlots.push({ x, y, horiz, face: faceOfN(sl.n), short: true, sc: depthOf(x, y) / depthMax + 0.6 * Math.sign(sideOf(x, y)) * (Math.abs(sideOf(x, y)) > 1 ? 1 : 0) }); } } // 곡면 벽: 1.2m 선반으로 나눠 붙임
  shelfSlots.sort((a, b) => b.sc - a.sc);
  let shelves = 0;
  for (const sl of shelfSlots) {
    if (shelves >= Math.min(shelfDemand + (MK ? 4 : 2), MK ? 14 : 8)) break;
    const L = sl.short ? 1.2 : 2.4, w = sl.horiz ? L : 0.5, d = sl.horiz ? 0.5 : L;
    if (can(sl.x, sl.y, w, d, 0.9, true)) { add(mk('shelf', sl.x, sl.y, { w, d, name: '벽 선반', ...(sl.face ? { face: sl.face } : {}) })); shelves++; }
  }

  // 5) 바닥 집기: 스타일별 후보 자리
  // 바닥 집기 수: 면적에 맞춰 (자유형·순환형 13㎡당 1개, 격자형 9㎡당 1개), 상품군에는 상품 수 비율로 나눔
  const target = Math.max(3, Math.min(T.cap, Math.round(area / ((style === 'grid' ? 9 : 13) * T.perMul)))); // 가격대: 매스 촘촘 · 럭셔리 듬성
  const fcats = cats.map(([c, ps]) => { const fl = ps.filter((p) => !p.hero && p.display !== 'shelf'); const kinds = fl.map((p) => p.display); const kind = kinds.sort((a, b) => kinds.filter((x) => x === b).length - kinds.filter((x) => x === a).length)[0] || 'table'; return { cat: c, n: Math.max(fl.length, 0.5), kind, got: 0 }; });
  const want = [];
  for (let i = 0; i < target && fcats.length; i++) { const f = fcats.reduce((a, b) => (b.n / (b.got + 1) > a.n / (a.got + 1) ? b : a)); f.got++; want.push({ cat: f.cat, kind: f.kind }); }
  // 0.2m 간격 후보 자리. 입구 오른쪽 · 가까운 곳부터 채운다 (PP가 먼저 놓이도록)
  const cand = [];
  for (let y = 0.6; y < H - 0.5; y += 0.2) for (let x = 0.6; x < W - 0.5; x += 0.2) cand.push([r2(x), r2(y)]);
  const key = ([x, y]) => depthOf(x, y) - 0.6 * sideOf(x, y);
  cand.sort((a, b) => key(a) - key(b));
  const longX = W >= H, alongDepthX = Math.abs(n[0]) > 0; // 격자 줄은 입구에서 안쪽으로 뻗는다
  const cLine = longX ? H / 2 : W / 2;
  // 이방성 간격: 같은 줄 안(along)은 붙여 놓고, 줄 사이(across)는 통로
  const fits = (x, y, w, d, pxF, pyF, pad) => {
    const r = [x - w / 2, x + w / 2, y - d / 2, y + d / 2];
    if (r[0] < 0.9 || r[2] < 0.9 || r[1] > W - 0.9 || r[3] > H - 0.9) return false;
    if (MK && (!MK.ok(r[0] - 0.6, r[1] + 0.6, r[2] - 0.6, r[3] + 0.6))) return false; // 벽 · 바닥 밖에서 0.6m 이상
    if (hit(r, rects, pad) || hit(r, zones, 0.05)) return false;
    for (const o of placed) {
      const [l, rr, t, b] = rectOf(o);
      if (o.floor && pxF !== pyF) { // 줄 배치: 같은 줄이면 딱 붙이거나 통로(1.2m) 이상 띄움, 다른 줄과는 줄 사이 통로
        const alongX = pxF < pyF, acrossOv = alongX ? Math.min(r[3], b) - Math.max(r[2], t) : Math.min(r[1], rr) - Math.max(r[0], l);
        const g = alongX ? Math.max(l - r[1], r[0] - rr) : Math.max(t - r[3], r[2] - b);
        if (acrossOv > 0.01) { if (g < -0.01 || (g > 0.02 && g < AISLE)) return false; continue; }
        const ga = alongX ? Math.max(t - r[3], r[2] - b) : Math.max(l - r[1], r[0] - rr), across = alongX ? pyF : pxF;
        if (ga < across && g < 0.02) return false; continue;
      }
      const px = o.floor ? pxF : pad, py = o.floor ? pyF : pad;
      if (r[0] - px < rr && r[1] + px > l && r[2] - py < b && r[3] + py > t) return false;
    }
    return true;
  };
  const floor = []; let islandC = null;
  for (const wk of want) {
    const D0 = DISP[wk.kind] || DISP.table; let w = D0.w, d = D0.d, pxF = AISLE, pyF = AISLE, pick = null, isIsland = false;
    if (style === 'grid' && wk.kind !== 'mannequin' && wk.kind !== 'floor') { // 곤돌라처럼 길게, 입구에서 안쪽 방향
      const len = 1.8, wid = 0.8; if (alongDepthX) { w = len; d = wid; pxF = 0; pyF = 1.3; } else { w = wid; d = len; pxF = 1.3; pyF = 0; }
    }
    if (style === 'loop') { // 가운데 섬: 긴 방향으로 이어 붙임, 섬 둘레 1.5m
      if (longX ? d > w : w > d) [w, d] = [d, w];
      if (longX) { pxF = 0; pyF = 1.5; } else { pxF = 1.5; pyF = 0; }
      const co = ([x, y]) => (longX ? y : x), al = ([x, y]) => (longX ? x : y);
      if (islandC == null) { // 섬 줄: 가운데에서 가장 가까운, 집기가 들어가는 줄
        const c2 = cand.filter((c) => Math.abs(co(c) - cLine) < 1.6 && fits(c[0], c[1], w, d, pxF, pyF, AISLE));
        const byLine = new Map(); for (const c of c2) { const k = co(c); byLine.set(k, [...(byLine.get(k) || []), c]); }
        const lines = [...byLine].map(([k, cs]) => { const xs = cs.map(al).sort((a, b) => a - b); let run = 1, best = 1, end = 0; for (let j = 1; j < xs.length; j++) { run = xs[j] - xs[j - 1] < 0.25 ? run + 1 : 1; if (run > best) { best = run; end = j; } } return { k, cs, len: best * 0.2, mid: (xs[end] + xs[end - best + 1]) / 2 }; });
        lines.sort((l1, l2) => l2.len - l1.len || Math.abs(l1.k - cLine) - Math.abs(l2.k - cLine)); // 가장 길게 이어 놓을 수 있는 줄
        const L0 = lines[0]; pick = L0 ? L0.cs.sort((p1, p2) => Math.abs(al(p1) - L0.mid) - Math.abs(al(p2) - L0.mid))[0] : null; if (pick) islandC = co(pick);
      } else { // 이미 놓인 섬 조각 바로 옆부터
        const isl = floor.filter((f) => f.island);
        pick = cand.filter((c) => Math.abs(co(c) - islandC) < 0.05 && fits(c[0], c[1], w, d, pxF, pyF, AISLE)).sort((p1, p2) => Math.min(...isl.map((f) => Math.abs(al(p1) - (longX ? f.x : f.y)))) - Math.min(...isl.map((f) => Math.abs(al(p2) - (longX ? f.x : f.y)))))[0] || null;
      }
      if (!pick) { pxF = pyF = AISLE; } else isIsland = true; // 섬이 다 차면 둘레에 자유롭게
    }
    if (!pick) pick = cand.find(([x, y]) => fits(x, y, w, d, pxF, pyF, AISLE));
    if (!pick) { notes.push(`${wk.cat} ${DISP_KO[wk.kind] || '집기'} 하나를 놓을 자리가 없었어요`); continue; }
    floor.push(add(mk(wk.kind, pick[0], pick[1], { w: r2(w), d: r2(d), cat: wk.cat, floor: true, island: isIsland })));
  }

  // 6) 역할과 상품 나누기: 입구 가까운 바닥 집기 2~3개 = PP (많이 팔 상품군), 나머지와 벽 선반 = IP
  const nPP = Math.min(3, Math.max(1, Math.round(floor.length / 3)));
  floor.slice(0, nPP).forEach((f) => { f.role = 'PP'; });
  const shelfIts = placed.filter((o) => o.kind === 'shelf');
  const catQueue = cats.map(([c, ps]) => ({ c, ps: ps.filter((p) => !p.hero) }));
  for (const q of catQueue) { const fl = floor.filter((f) => f.cat === q.c), items = q.ps.filter((p) => p.display !== 'shelf' || !shelfIts.length); items.forEach((p, j) => { if (fl.length) fl[j % fl.length].products.push(p.name); }); q.ps = q.ps.filter((p) => !fl.length || (p.display === 'shelf' && shelfIts.length)); }
  for (const f of floor) f.name = `${f.role} · ${f.cat}`;
  const restShelf = catQueue.flatMap((q) => q.ps.map((p) => ({ ...p, c: q.c })));
  // 벽 선반은 상품군끼리 묶는다: 선반이 많으면 상품군마다 여러 칸, 적으면 이웃한 상품군끼리 한 칸
  const shelfCats = [...new Set(restShelf.map((p) => p.c))];
  if (shelfIts.length && shelfCats.length) {
    const catOf = (i) => (shelfIts.length >= shelfCats.length ? [shelfCats[Math.min(shelfCats.length - 1, Math.floor(i * shelfCats.length / shelfIts.length))]] : shelfCats.filter((_, k) => Math.floor(k * shelfIts.length / shelfCats.length) === i));
    shelfIts.forEach((sh, i) => { const cs = catOf(i); const sib = shelfIts.map((_, j) => j).filter((j) => catOf(j).join() === cs.join()); const items = restShelf.filter((p) => cs.includes(p.c)).filter((_, j) => j % sib.length === sib.indexOf(i)); sh.products = items.map((p) => p.name); sh.name = `IP · ${cs.join('·')}`; });
  } else shelfIts.forEach((sh) => { sh.name = 'IP · 벽 선반'; });
  for (const f of placed) if (f.role === 'PP') f.attr = 0.65; else if (f.role === 'VP') f.attr = 0.8;
  const left = prods.filter((p) => !placed.some((f) => (f.products || []).includes(p.name)));
  if (left.length) notes.push(`상품 ${left.length}개는 집기에 다 못 올렸어요 (${left.slice(0, 3).map((p) => p.name).join(', ')}${left.length > 3 ? ' …' : ''}) — 집기를 더 넣어 주세요`);
  return { items: placed.map(({ kind, cat, floor: _f, island: _i, ...it }) => ({ ...it, disp: it.disp || kind })), note: notes };
}

/* ============================== 1 브랜드 — 브랜드 + 콘셉트 → 상품군 확인 ============================== */
const BR_EX = [['이솝 Aesop', '도시 속 조용한 약국 같은 플래그십', 'https://kr.aesop.com/'], ['젠틀몬스터', '미래 실험실 같은 아이웨어 쇼룸', 'https://www.gentlemonster.com/kr/ko'], ['이니스프리', '제주 숲을 걷는 듯한 그린 뷰티 스토어', 'https://www.innisfree.com/kr/ko/'], ['아더에러', '갤러리처럼 보는 스트리트 패션 팝업', '']];
const brMsg = (t, err) => { const el = $('#brMsg'); el.textContent = t; el.classList.toggle('err', !!err); };
const WEIGHT_KO = { 1: '보조', 2: '보통', 3: '주력' };
$('#brForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const brand = $('#brName').value.trim(), concept = $('#brConcept').value.trim(), site = $('#brSite').value.trim();
  if (!brand && !concept) { brMsg('브랜드를 적어 주세요.', true); $('#brName').focus(); return; }
  const btn = $('#brGo'); btn.disabled = true;
  const steps = [brand ? '자료를 모으는 중이에요 (공식 사이트 · 가격 표시 · 위키백과 · 쇼핑 검색)' : '콘셉트에 어울리는 상품군을 떠올리는 중이에요', 'AI가 상품군과 가격대를 정리하는 중이에요', '상품군마다 진열 방식과 비중을 정하는 중이에요'];
  let k = 0; brMsg(steps[0]); const tm = setInterval(() => { k = Math.min(k + 1, steps.length - 1); brMsg(steps[k]); }, 5000);
  try {
    const r = await fetch('/vma/brand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand, concept, site }) });
    if (r.status === 404 || r.status === 501) throw new Error('상품군 찾기는 VMA 로컬 서버에서만 동작해요. ‘직접 입력할게요’로 상품군을 적어도 돼요.');
    const d = await r.json(); if (!r.ok || d.error) throw new Error(d.error || '상품군을 정리하지 못했어요');
    d.categories.forEach((c) => (c.on = true)); ST.brand = d; renderBrand(); brMsg(''); loadPhotos();
  } catch (err) { brMsg(err.message || String(err), true); }
  finally { clearInterval(tm); btn.disabled = false; }
});
$('#brManual').addEventListener('click', () => {
  const brand = $('#brName').value.trim() || '내 브랜드';
  ST.brand = { brand, concept: $('#brConcept').value.trim(), summary: '', mood: [], sources: [], manual: true, gallery: [],
    categories: [{ name: '주력 상품군', display: 'table', weight: 3, hero: true, examples: [], note: '', source: 0, on: true, price_min: 0, price_max: 0 }, { name: '기본 상품군', display: 'shelf', weight: 2, hero: false, examples: [], note: '', source: 0, on: true, price_min: 0, price_max: 0 }] };
  renderBrand();
});
function srcLabel(c, d) {
  if (d.manual || c.manual) return '<span class="src">직접 입력</span>';
  const s = c.source > 0 ? d.sources[c.source - 1] : null;
  return s ? '' : '<span class="src warnsrc" title="자료에서 찾지 못해 AI가 브랜드 지식으로 적은 상품군이에요">확인 필요</span>';
}
function renderBrand() {
  const d = ST.brand; $('#brResult').hidden = !d; $('#brStart').classList.toggle('compact', !!d); if (!d) return;
  $('#brTitle').textContent = d.brand;
  const on = d.categories.filter((c) => c.on);
  $('#brCount').textContent = `상품군 ${on.length}개`;
  const opts = (v) => Object.entries(DISP_KO).map(([k, ko]) => `<option value="${k}"${k === v ? ' selected' : ''}>${ko}</option>`).join('');
  $('#brCats').innerHTML = d.categories.map((c, i) => `
    <article class="cc${c.on ? '' : ' off'}${c.photo === undefined && d.photosLoading ? ' loading' : ''}" style="--i:${i}" data-i="${i}">
      <div class="ph">
        ${c.hero ? '<span class="hero">대표 · VP</span>' : ''}${c.photo ? `<img src="${esc(c.photo.src)}" alt="${esc(c.name)}" title="${c.photo ? esc('사진 · ' + c.photo.source) : ''}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span class="ini">${esc(c.name.slice(0, 4))}</span>
      </div>
      <div class="cb2">
        <div class="ccrow"><input type="text" data-k="name" value="${esc(c.name)}" aria-label="상품군 이름"><button type="button" class="star${c.hero ? ' on' : ''}" data-k="hero" title="대표 상품군 — 입구 연출(VP)에 놓아요" aria-pressed="${!!c.hero}">★</button></div>
        <div class="ccrow"><select data-k="display" aria-label="진열 방식">${opts(c.display)}</select>
          <div class="seg wseg" aria-label="비중">${[1, 2, 3].map((w) => `<button type="button" data-w="${w}" class="${c.weight === w ? 'on' : ''}">${WEIGHT_KO[w]}</button>`).join('')}</div></div>
        ${valueRow(c, d)}
        <div class="ccrow price"><input type="number" data-k="price_min" min="0" step="1000" value="${c.price_min || ''}" placeholder="최저" aria-label="${esc(c.name)} 최저 가격"><span class="dim">~</span><input type="number" data-k="price_max" min="0" step="1000" value="${c.price_max || ''}" placeholder="최고" aria-label="${esc(c.name)} 최고 가격"><span class="dim small">원</span>${priceLabel(c, d)}</div>
        ${c.examples && c.examples.length ? `<small class="ex">예: ${c.examples.map(esc).join(' · ')}</small>` : ''}
        <div class="ccfoot">${srcLabel(c, d)}
          <label class="cb inc"><input type="checkbox" data-k="on"${c.on ? ' checked' : ''}> 넣기</label><button type="button" class="x" data-k="del" aria-label="${esc(c.name)} 지우기">×</button></div>
      </div>
    </article>`).join('') + '<button type="button" class="ccadd" id="brAdd">+ 상품군 추가</button>';
  const nUnk = d.categories.filter((c) => !c.source && !d.manual && !c.manual).length;
  onConceptShown(); renderStrat(); renderMat();
  $('#brSources').innerHTML = d.manual ? '' : [d.site === false && $('#brSite').value.trim() ? '공식 사이트 글은 읽지 못했어요' : '', nUnk ? `<b>확인 필요 ${nUnk}개</b>` : ''].filter(Boolean).join(' · ');
}
async function loadPhotos() {
  const d = ST.brand; if (!d || !d.categories.length) return;
  d.photosLoading = true; renderBrand();
  $('#brPhotoMsg').textContent = '공식 사이트 · 공개 이미지에서 상품군 사진을 찾는 중이에요';
  try {
    const r = await fetch('/vma/images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: d.brand, site: $('#brSite').value.trim(), products: d.categories.map((c) => ({ name: c.name, category: c.name, examples: c.examples || [] })) }) });
    const res = await r.json(); if (!r.ok || res.error) throw new Error(res.error || '사진을 찾지 못했어요');
    res.products.forEach((x, i) => { const c = d.categories[i]; if (c && !c.photoManual) c.photo = x.image || null; });
    const got = d.categories.filter((c) => c.photo).length;
    $('#brPhotoMsg').textContent = `${got}개 상품군에 사진을 붙였어요${res.sources && res.sources.length ? ` (${res.sources.join(' · ')})` : ''}.`;
  } catch (err) { $('#brPhotoMsg').textContent = err.message || String(err); }
  d.photosLoading = false; d.categories.forEach((c) => { if (c.photo === undefined) c.photo = null; }); renderBrand();
}
$('#brCats').addEventListener('change', (e) => {
  const card = e.target.closest('.cc'); if (!card) return; const c = ST.brand.categories[+card.dataset.i], k = e.target.dataset.k;
  if (k in VW) { const v = valueOf(c, ST.brand); Object.keys(VW).forEach((q) => (c[q] = Math.round(v.f[q]))); c[k] = +e.target.value; c.valueManual = true; c.vOpen = true; }
  else if (k === 'price_min' || k === 'price_max') { c[k] = Math.max(0, Math.round(+e.target.value || 0)); c.priceManual = true; }
  else if (k === 'on') c.on = e.target.checked; else if (k === 'name') { c.name = e.target.value.trim() || c.name; c.manual = true; } else if (k === 'display') c.display = e.target.value;
  renderBrand();
});
$('#brCats').addEventListener('click', (e) => {
  if (e.target.closest('#brAdd')) { const n = ST.brand.categories.length; ST.brand.categories.push({ name: '새 상품군', display: 'table', weight: 2, hero: false, examples: [], note: '', source: 0, on: true, manual: true, photo: null }); renderBrand(); const ins = $('#brCats').querySelectorAll('.cc input[data-k="name"]')[n]; if (ins) { ins.focus(); ins.select(); } return; }
  const card = e.target.closest('.cc'); if (!card) return; const i = +card.dataset.i, c = ST.brand.categories[i];
  const w = e.target.closest('[data-w]'); if (w) { c.weight = +w.dataset.w; renderBrand(); return; }
  const b = e.target.closest('[data-k]'); if (!b || e.target.closest('a')) return;
  if (b.dataset.k === 'hero') { if (!c.hero && ST.brand.categories.filter((q) => q.hero && q.on).length >= 2) { brMsg('대표 상품군은 두 개까지 고를 수 있어요.', true); return; } c.hero = !c.hero; }
  else if (b.dataset.k === 'del') ST.brand.categories.splice(i, 1);
  else return;
  renderBrand();
});
/* ============================== 1 브랜드 — 가격대 → 공간 구성 제안 ============================== */
// 가격대가 바뀌면 같은 공간도 다르게 짠다: 밀도 · 통로 · 동선 · 진열 · 계산 · 체류. 수치는 리테일 디자인 관행에서 고른 가정값 — 실측·사례로 보정할 대상
const TIER = {
  mass: { key: 'mass', ko: '가성비', band: '대표 상품 3만 원 아래', lede: '많이 보여 주고, 빨리 고르고, 빨리 계산하게', perMul: 0.75, cap: 18, aisle: 1.2, styles: ['grid', 'loop', 'free'], share: [70, 8, 5, 17], disp: 'down', impulse: true, consult: 0, lux: '4000K · 750–1000lx 고르게', contrast: '1 : 1.5',
    rules: [['집기 밀도', '바닥 집기를 기본보다 약 30% 촘촘하게 — 재고를 많이 꺼내 보여 줘요'], ['통로', '1.2m — 두 사람이 엇갈려 지나갈 최소 폭'], ['동선', '격자형 먼저 — 찾는 상품으로 곧장 가요'], ['진열', '평대·선반 중심, 쇼케이스는 대표 상품에만'], ['계산', '줄 설 자리를 넉넉히 + 계산대 옆에 가장 싼 상품군 평대(충동구매)'], ['체류', '앉을 자리는 거의 두지 않아요 — 회전이 우선']] },
  middle: { key: 'middle', ko: '중가', band: '대표 상품 3–10만 원', lede: '둘러보며 비교하고, 써 보고 고르게', perMul: 1.0, cap: 14, aisle: 1.3, styles: ['loop', 'free', 'grid'], share: [60, 15, 10, 15], disp: 'keep', impulse: true, consult: 0, lux: '3500K · 500–750lx', contrast: '1 : 2',
    rules: [['집기 밀도', '기본 밀도 — 자유형·순환형 13㎡, 격자형 9㎡에 바닥 집기 1개'], ['통로', '1.3m — 장바구니를 들고도 여유 있게'], ['동선', '순환형 먼저 — 한 바퀴 돌며 모든 상품군을 지나요'], ['진열', '입구 가까운 평대에 신상품·체험(PP), 벽 선반에 전체 구색(IP)'], ['계산', '계산대 하나 + 옆에 작은 충동구매 평대'], ['체류', '써 볼 수 있는 테스터 자리를 PP 평대에']] },
  premium: { key: 'premium', ko: '고가', band: '대표 상품 10–50만 원', lede: '천천히 머물고, 설명을 듣고 고르게', perMul: 1.35, cap: 10, aisle: 1.5, styles: ['free', 'loop', 'grid'], share: [45, 20, 20, 15], disp: 'hero', impulse: false, consult: 1, lux: '3000K · 300–500lx + 집기 악센트', contrast: '1 : 3',
    rules: [['집기 밀도', '바닥 집기를 기본보다 약 25% 줄여 상품 하나하나가 보이게'], ['통로', '1.5m — 걸음이 느려지고 멈춰 서도 붐비지 않게'], ['동선', '자유형 먼저 — 정해진 길 없이 끌리는 곳으로'], ['진열', '대표·주력 상품군은 쇼케이스로 — 만지기 전에 먼저 보게'], ['계산', '줄보다 응대 — 계산대를 상담 동선 끝에'], ['체류', '안쪽 깊은 곳에 상담 테이블 하나 (앉아서 설명 듣는 자리)']] },
  luxury: { key: 'luxury', ko: '명품', band: '대표 상품 50만 원 이상', lede: '적게 보여 주고, 오래 머물고, 1:1로 응대하게', perMul: 1.8, cap: 7, aisle: 1.8, styles: ['free', 'loop', 'grid'], share: [35, 15, 35, 15], disp: 'all', impulse: false, consult: 1, lux: '2700–3000K · 200–300lx + 스포트', contrast: '1 : 5',
    rules: [['집기 밀도', '바닥 집기를 기본의 절반 남짓 — 비어 있는 바닥이 곧 고급스러움'], ['통로', '1.8m — 혼자 걷는 느낌, 직원이 옆에서 함께 걸어도 넉넉'], ['동선', '자유형(부티크) — 방처럼 나뉜 장면을 차례로'], ['진열', '평대 상품까지 쇼케이스로 — 한 칸에 한두 점만'], ['계산', '작은 계산대는 안쪽에 두고, 결제는 상담 라운지에서 (줄이 생기지 않게)'], ['체류', '안쪽에 상담 라운지 — 판매보다 머무는 면적이 커요']] },
};
const josaEun = (w) => { const c = (w || '').trim().slice(-1).charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 ? '은' : '는') : '은(는)'; };
const TIER_CUT = [[30000, 'mass'], [100000, 'middle'], [500000, 'premium'], [Infinity, 'luxury']];
const SHARE_KO = [['판매', 'var(--ip)'], ['체험', 'var(--pp)'], ['체류·상담', 'var(--vp)'], ['계산·창고', 'var(--dim)']];
const repPrice = (c) => (c.price_min && c.price_max ? Math.round(Math.sqrt(c.price_min * c.price_max)) : (c.price_min || c.price_max || 0));
const won = (v) => (v >= 10000 ? `${(v / 10000).toFixed(v % 10000 && v < 100000 ? 1 : 0).replace(/\.0$/, '')}만 원` : `${v.toLocaleString()}원`);
function priceTier(d) { // 켜진 상품군 대표가격의 비중 가중 중간값 → 가격대
  const on = d.categories.filter((c) => c.on && repPrice(c)).map((c) => ({ p: repPrice(c), w: c.weight || 1 })).sort((a, b) => a.p - b.p);
  if (!on.length) return null;
  const half = on.reduce((s, x) => s + x.w, 0) / 2; let acc = 0, med = on[0].p;
  for (const x of on) { acc += x.w; if (acc >= half) { med = x.p; break; } }
  return { price: med, key: TIER_CUT.find(([cut]) => med < cut)[1] };
}
const curTier = () => { const d = ST.brand; if (!d) return 'middle'; return d.tierPick || (priceTier(d) || {}).key || d.tier || 'middle'; };
function tierDisplay(p, T) { // 가격대별 진열 바꾸기
  if (T.disp === 'down') return p.display === 'case' && !p.hero ? 'table' : p.display;
  if (T.disp === 'hero') return (p.hero || p.top) && (p.display === 'table' || p.display === 'fold') ? 'case' : p.display;
  if (T.disp === 'all') return p.display === 'table' || p.display === 'fold' ? 'case' : p.display;
  return p.display;
}
function priceLabel(c, d) {
  if (!c.price_min && !c.price_max) return '<span class="src" title="가격을 적으면 가격대 판단에 들어가요">가격 없음</span>';
  if (c.priceManual || d.manual) return '<span class="src">직접</span>';
  const s = c.price_source > 0 ? d.sources[c.price_source - 1] : null;
  return s ? '' : '<span class="src warnsrc" title="자료에 가격이 없어 AI가 짐작한 값이에요">추정</span>';
}
// 가격대 미니 평면: 10×7m 방에 밀도·통로·쇼케이스·상담 자리를 그려 차이를 한눈에
function tierSketch(T) {
  const W = 10, H = 7, s = 30, items = [];
  const gx = (T.styles[0] === 'grid' ? 1.8 : 1.4) + T.aisle, gy = 0.8 + T.aisle * (T.key === 'mass' ? 0.9 : 1.1);
  const fw = T.styles[0] === 'grid' ? 1.8 : 1.4, fd = 0.8, kind = T.disp === 'all' ? 'case' : 'table';
  const rows = [], usable = [1.2, W - 1.2], top = 1.0, bottom = H - 2.2; // 입구 앞 2m는 비움
  for (let y = top + fd / 2; y <= bottom; y += gy) rows.push(y);
  let n = 0; const want = Math.round((W * H) / (13 * T.perMul));
  for (const y of rows) for (let x = usable[0] + fw / 2; x <= usable[1] - fw / 2 && n < want; x += gx) {
    if (T.consult && y < 2.6 && x > W / 2 - 1.6 && x < W / 2 + 1.6) continue; // 상담 자리
    items.push(`<rect x="${(x - fw / 2) * s}" y="${(y - fd / 2) * s}" width="${fw * s}" height="${fd * s}" rx="3" class="${kind}"/>`); n++;
  }
  const shelves = T.key === 'luxury' ? 2 : T.key === 'premium' ? 3 : 4;
  for (let i = 0; i < shelves; i++) { const y = 0.6 + i * (H - 2.6) / shelves; items.push(`<rect x="2" y="${y * s}" width="${0.4 * s}" height="${((H - 2.6) / shelves - 0.3) * s}" rx="2" class="shelf"/>`, `<rect x="${W * s - 0.4 * s - 2}" y="${y * s}" width="${0.4 * s}" height="${((H - 2.6) / shelves - 0.3) * s}" rx="2" class="shelf"/>`); }
  if (T.consult) items.push(`<circle cx="${W / 2 * s}" cy="${1.6 * s}" r="${(T.key === 'luxury' ? 0.95 : 0.7) * s}" class="consult"/><text x="${W / 2 * s}" y="${1.6 * s + 4}">${T.key === 'luxury' ? '라운지' : '상담'}</text>`);
  items.push(`<rect x="${(W - 2.4) * s}" y="${(H - 0.9) * s}" width="${1.6 * s}" height="${0.55 * s}" rx="3" class="counter"/>`);
  if (T.impulse) items.push(`<rect x="${(W - 3.5) * s}" y="${(H - 0.9) * s}" width="${0.8 * s}" height="${0.55 * s}" rx="3" class="impulse"/>`);
  return `<svg viewBox="-4 -4 ${W * s + 8} ${H * s + 22}" class="tsk" role="img" aria-label="${T.ko} 가격대 예시 평면 10×7m">
    <rect x="0" y="0" width="${W * s}" height="${H * s}" rx="6" class="room"/>${items.join('')}
    <line x1="${W / 2 * s - 30}" y1="${H * s}" x2="${W / 2 * s + 30}" y2="${H * s}" class="door"/><text x="${W / 2 * s}" y="${H * s + 15}">입구 · 10×7m · 통로 ${T.aisle}m · 바닥 집기 ${n}개</text></svg>`;
}
function renderTier() {
  const d = ST.brand, box = $('#brTier'); if (!box) return; box.hidden = true; return; // ‘가격대로 본 공간 구성’ 패널은 뺐다 — 가격대 고르기는 가치 전략 칸에
  if (!d) return; // eslint-disable-line no-unreachable
  const pt = priceTier(d), key = curTier(), T = TIER[key], bn = d.brand === '콘셉트만' || !d.brand ? '이 콘셉트' : d.brand;
  const why = d.tierPick ? '직접 고른 가격대예요' : pt ? `켜진 상품군 대표 가격(비중 가중 중간값)이 ${won(pt.price)}이라 ${TIER[pt.key].ko}로 봤어요` : d.tier ? 'AI가 콘셉트와 브랜드로 판단한 가격대예요 — 상품군 카드에 가격을 적으면 더 정확해요' : '가격 정보가 없어 미들로 두었어요 — 상품군 카드에 가격을 적거나 직접 골라 주세요';
  const extra = [pt && !d.tierPick && d.tier && d.tier !== pt.key ? `AI 판단은 ${TIER[d.tier].ko}` : '', d.tierPick && pt ? `가격 기준이면 ${TIER[pt.key].ko}` : ''].filter(Boolean).join(' · ');
  const cats = d.categories.filter((c) => c.on).map((c) => ({ c, p: repPrice(c) }));
  const priced = cats.filter((x) => x.p).sort((a, b) => b.p - a.p), hi = priced.length ? priced[0].p : 0, lo = priced.length ? priced[priced.length - 1].p : 0;
  const placeOld = (x) => {
    const disp = DISP_KO[tierDisplay({ display: x.c.display, hero: x.c.hero, top: x.c.weight === 3 }, T)];
    if (x.c.hero) return ['입구 VP', `들어오자마자 보이는 연출 · ${disp}`];
    if (!x.p || priced.length < 2) return ['가운데 PP·IP', disp];
    const r = (x.p - lo) / Math.max(1, hi - lo);
    if (r > 0.66) return ['안쪽 깊은 곳', `목적 방문 · ${disp}${T.consult ? ' · 상담 자리 옆' : ''}`];
    if (r < 0.2 && T.impulse) return ['계산대 옆 · 입구 PP', `충동구매·회전 · ${disp}`];
    return ['가운데', `둘러보며 비교 · ${disp}`];
  };
  box.innerHTML = `
    <div class="tierhead">
      <div><p class="eyebrow">가격대로 본 공간 구성</p><h3 class="tiertitle">${esc(bn)}${josaEun(bn)} <b>${T.ko}</b> 가격대 — ${T.lede}</h3><p class="mute small">${esc(why)}${extra ? ` · <span class="dim">${esc(extra)}</span>` : ''}</p></div>
      <div class="seg" id="tierSeg" role="radiogroup" aria-label="가격대 고르기">${Object.values(TIER).map((t) => `<button type="button" role="radio" data-t="${t.key}" aria-checked="${t.key === key}" class="${t.key === key ? 'on' : ''}" title="${t.band}">${t.ko}</button>`).join('')}${d.tierPick ? '<button type="button" data-t="" title="가격으로 다시 판단">자동</button>' : ''}</div>
    </div>
    <div class="tiergrid">
      <div>
        ${tierSketch(T)}
        <div class="share" aria-label="면적 배분">${T.share.map((v, i) => `<span style="flex:${v};background:${SHARE_KO[i][1]}" title="${SHARE_KO[i][0]} ${v}%"></span>`).join('')}</div>
        <div class="sharekey">${T.share.map((v, i) => `<span><i style="background:${SHARE_KO[i][1]}"></i>${SHARE_KO[i][0]} <b class="num">${v}%</b></span>`).join('')}</div>
        <p class="mute small" style="margin-top:8px">조명 ${T.lux} · 밝기 대비 ${T.contrast}</p>
      </div>
      <div>
        <dl class="trules">${T.rules.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
        <p class="eyebrow" style="margin:16px 0 6px">상품군 자리 — 가치 순서로</p>
        <table class="mini tplace">${cats.map((x) => ({ ...x, v: valueOf(x.c, d) })).sort((a, b) => b.v.score - a.v.score).map((x) => `<tr><td><span class="vg g${x.v.grade}">${x.v.grade}</span> ${esc(x.c.name)}</td><td class="num">${x.v.score}</td><td class="num">${x.p ? won(x.p) : '<span class="dim">가격 없음</span>'}</td><td class="mute">${VG_KO[x.v.grade]}</td></tr>`).join('') || '<tr><td class="mute">켜진 상품군이 없어요</td></tr>'}</table>
      </div>
    </div>
    <p class="honest small" style="margin-top:12px">‘3 추천 배치’에서 가격대로 통로 폭·집기 밀도·상담 자리를 정하고, 상품군은 <b>가치가 높은 순서대로 좋은 자리부터</b> 채워요 (${d.vstrat ? `내 전략 → <b>${VSTRAT[d.vstrat].ko}</b>` : `${TIER[key].ko} → <b>${VSTRAT[VREC[key]].ko}</b>`} 먼저). 면적 비율과 밀도는 리테일 관행에서 고른 출발값이에요 — 최종 판단은 디자이너 몫이에요.</p>`;
}
/* ============================== 1 브랜드 — 상품 가치 (AI 추정) ============================== */
// 가치 = 가격 · 상징성 · 체험 세 근거의 가중합 (각 1~5, 무게는 콘셉트 탭 ‘전략’에서). 가격이 두 상품군 이상 있으면 가격은 실제 가격(로그 척도)으로
const VW = { v_price: 0.40, v_symbol: 0.35, v_experience: 0.25 };
const VKO = { v_price: '가격', v_symbol: '상징성', v_experience: '체험' };
const VGRADE = [[72, 'S'], [52, 'A'], [32, 'B'], [-1, 'C']];
const VG_KO = { S: '가장 좋은 자리 · 단독 쇼케이스 · 넓은 여백', A: '좋은 자리 · 쇼케이스 또는 PP 집기', B: '가운데 · 진열 방식대로', C: '벽 선반 구석 · 계산대 옆' };
// 가치 전략: 네 근거의 무게(합 100%)와 먼저 추천할 자리 위계를 디자이너가 고른다. 브랜드마다 ST.brand.vw · vstrat에 저장
const VPRESET = {
  balance: { ko: '균형', w: VW, why: '가격 · 상징 · 체험을 고르게 (기본)' },
  price: { ko: '가격 중심', w: { v_price: 0.60, v_symbol: 0.20, v_experience: 0.20 }, why: '비싼 상품이 좋은 자리 — 객단가를 올리는 매장' },
  symbol: { ko: '상징 중심', w: { v_price: 0.20, v_symbol: 0.60, v_experience: 0.20 }, why: '브랜드를 대표하는 상품이 먼저 — 플래그십' },
  exp: { ko: '체험 중심', w: { v_price: 0.20, v_symbol: 0.20, v_experience: 0.60 }, why: '써 보고 맡아 보는 상품이 좋은 자리 — 체험형' },
};
const vwNow = (d) => (d && d.vw && Object.keys(d.vw).length === Object.keys(VW).length ? d.vw : VW);
const vwPreset = (w) => Object.keys(VPRESET).find((k) => Object.keys(VW).every((q) => Math.abs(VPRESET[k].w[q] - w[q]) < 0.005)) || null;
function renderStrat() {
  const d = ST.brand, box = $('#brStrat'); if (!box || !d) return;
  const w = vwNow(d), pre = vwPreset(w), A = curArch(), auto = A ? A.strat[0] : VREC[curTier()], tk = curTier();
  const on = d.categories.filter((c) => c.on), dist = { S: 0, A: 0, B: 0, C: 0 }; on.forEach((c) => dist[valueOf(c, d).grade]++);
  box.innerHTML = `<p class="eyebrow">전략</p>
    <div class="vstier"><span class="mute small">가격대</span><div class="seg" id="tierSeg" role="radiogroup" aria-label="가격대">${Object.values(TIER).map((t) => `<button type="button" role="radio" data-t="${t.key}" aria-checked="${t.key === tk}" class="${t.key === tk ? 'on' : ''}" title="${t.band}">${t.ko}</button>`).join('')}${d.tierPick ? '<button type="button" data-t="" title="가격으로 다시 판단">자동</button>' : ''}</div></div>
    <div class="vsgrid">
      <div><div class="vshead"><span class="mute small">가치 무게</span><div class="seg" id="vsPre" aria-label="가치 전략">${Object.entries(VPRESET).map(([k, p]) => `<button type="button" data-p="${k}" class="${pre === k ? 'on' : ''}" title="${esc(p.why)}">${p.ko}</button>`).join('')}</div></div>
        ${Object.keys(VW).map((k) => `<label class="vsw"><span>${VKO[k]}</span><input type="range" min="0" max="80" step="5" data-vw="${k}" value="${Math.round(w[k] * 100)}" aria-label="${VKO[k]} 무게"><b class="num">${Math.round(w[k] * 100)}%</b></label>`).join('')}
        <div class="vsdist">${['S', 'A', 'B', 'C'].map((g) => `<span><span class="vg g${g}">${g}</span>${dist[g]}</span>`).join('')}</div></div>
      <div><span class="mute small">귀한 상품 자리</span>
        <div class="vsopt" id="vsPos">
          <button type="button" data-s="" class="${d.vstrat ? '' : 'on'}">자동 · ${VSTRAT[auto].ko}</button>
          ${Object.entries(VSTRAT).map(([k, S]) => `<button type="button" data-s="${k}" class="${d.vstrat === k ? 'on' : ''}" title="${esc(S.desc)}">${S.ko}</button>`).join('')}
        </div></div>
    </div>`;
}
function setVW(w) { // 합 100%로 맞춰 저장
  const sum = Object.values(w).reduce((a, b) => a + b, 0) || 1, n = {}; Object.keys(VW).forEach((k) => (n[k] = Math.round((w[k] / sum) * 100) / 100));
  ST.brand.vw = n; renderBrand();
}
$('#brStrat').addEventListener('click', (e) => {
  const d = ST.brand; if (!d) return;
  const t = e.target.closest('[data-t]'); if (t) { d.tierPick = t.dataset.t || null; renderStrat(); renderMat(); renderBrand(); return; }
  const p = e.target.closest('[data-p]'); if (p) { setVW({ ...VPRESET[p.dataset.p].w }); return; }
  const s = e.target.closest('[data-s]'); if (s) { d.vstrat = s.dataset.s || null; renderStrat(); }
});
$('#brStrat').addEventListener('input', (e) => { const k = e.target.dataset.vw; if (k) e.target.nextElementSibling.textContent = e.target.value + '%'; });
$('#brStrat').addEventListener('change', (e) => {
  const k = e.target.dataset.vw; if (!k || !ST.brand) return;
  // 고친 근거는 그 값으로 두고, 나머지 셋을 원래 비율대로 줄이거나 늘려 합 100%
  const w = { ...vwNow(ST.brand) }, v = +e.target.value / 100, rest = Object.keys(VW).filter((q) => q !== k), rs = rest.reduce((a, q) => a + w[q], 0);
  w[k] = Math.min(0.85, v); rest.forEach((q) => (w[q] = rs > 0 ? (w[q] / rs) * (1 - w[k]) : (1 - w[k]) / rest.length));
  setVW(w);
});
function priceScore(c, d) {
  const ps = d.categories.filter((q) => q.on && repPrice(q)).map(repPrice), p = repPrice(c);
  if (!p || ps.length < 2) return null;
  const lo = Math.log(Math.min(...ps)), hi = Math.log(Math.max(...ps));
  return hi - lo < 1e-6 ? 3 : 1 + 4 * (Math.log(p) - lo) / (hi - lo);
}
function ruleFactors(c) { // AI 추정이 없을 때 (직접 입력 · 예시 데이터) 쓰는 규칙 추정
  return { v_price: 3, v_symbol: c.hero ? 5 : c.weight === 3 ? 4 : c.weight === 2 ? 3 : 2, v_experience: ['hang', 'mannequin', 'table', 'fold'].includes(c.display) ? 4 : c.display === 'case' ? 3 : 2 };
}
function valueOf(c, d) {
  const ai = c.v_symbol != null;
  const f = ai ? { v_price: c.v_price, v_symbol: c.v_symbol, v_experience: c.v_experience } : ruleFactors(c);
  const ps = priceScore(c, d), byPrice = ps != null && !c.valueManual;
  if (byPrice) f.v_price = Math.round(ps * 10) / 10;
  const score = Math.round(100 * Object.entries(vwNow(d)).reduce((s, [k, w]) => s + w * (f[k] - 1) / 4, 0));
  return { score, f, byPrice, src: c.valueManual ? '직접' : ai ? 'AI 추정' : '규칙 추정', grade: VGRADE.find(([t]) => score >= t)[1] };
}
function valueRow(c, d) {
  const v = valueOf(c, d);
  return `<div class="val"><span class="vg g${v.grade}" title="${VG_KO[v.grade]}">${v.grade}</span><span class="vbar"><i style="width:${v.score}%"></i></span><b class="num">${v.score}</b></div>
    <details class="vdet"${c.vOpen ? ' open' : ''}><summary>가치 근거</summary>${Object.keys(VW).map((k) => `<label class="vf"><span>${VKO[k]}${k === 'v_price' && v.byPrice ? ' <i class="dim">실제 가격</i>' : ''}</span><input type="range" min="1" max="5" step="1" data-k="${k}" value="${Math.round(v.f[k])}"${k === 'v_price' && v.byPrice ? ' disabled' : ''}><b class="num">${Math.round(v.f[k] * 10) / 10}</b></label>`).join('')}${c.value_note ? `<small class="note">${esc(c.value_note)}</small>` : ''}</details>`;
}
async function estimateValues() {
  const d = ST.brand; if (!d || !d.categories.length) return;
  const btn = $('#brValueGo'); btn.disabled = true; $('#brPhotoMsg').textContent = 'AI가 상품군마다 가치(가격 · 상징성 · 체험)를 추정하는 중이에요';
  try {
    const r = await fetch('/vma/value', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: d.brand, concept: d.concept, categories: d.categories.map(({ name, display, weight, price_min, price_max, examples, note }) => ({ name, display, weight, price_min, price_max, examples, note })) }) });
    if (r.status === 404 || r.status === 501) throw new Error('가치 추정은 VMA 로컬 서버에서만 동작해요. 카드의 ‘가치 근거’에서 직접 고칠 수 있어요.');
    const res = await r.json(); if (!r.ok || res.error) throw new Error(res.error || '가치를 추정하지 못했어요');
    res.items.forEach((x, i) => { const c = d.categories[i]; if (!c) return; Object.keys(VW).forEach((k) => (c[k] = x[k])); c.value_note = x.value_note; c.valueManual = false; });
    $('#brPhotoMsg').textContent = '가치를 추정했어요. ‘가치 근거’를 열어 고칠 수 있어요.';
  } catch (err) { $('#brPhotoMsg').textContent = err.message || String(err); }
  btn.disabled = false; renderBrand();
}
$('#brValueGo').addEventListener('click', estimateValues);
/* ============================== 6 MP 계획 — 상품 조닝 및 MP 계획서 (상품조닝(틀).hwp 3쪽 양식) ============================== */
// 지금 고른 배치안 + 브랜드 상품군 + 가치로 양식을 채운다. 칸은 모두 고칠 수 있고, 인쇄(PDF)·CSV로 내보낸다
const MP_CODE = { station: 'EX', community: 'CM', shelf: 'W', table: 'T', fold: 'F', case: 'SC', hang: 'H', mannequin: 'MN', floor: 'ST', counter: 'CT', fitting: 'FR', consult: 'CS', round: 'RT', block: '', partition: 'PT' };
const MP_KO = { station: '체험 스테이션', community: '이벤트 테이블', shelf: '벽 선반', table: '평대', fold: '폴딩 테이블', case: '쇼케이스', hang: '행거', mannequin: '마네킹', floor: '스테이지', counter: '계산대', fitting: '피팅룸', consult: '상담 테이블', round: '원형 매대', partition: '가벽' };
const MP_H = { station: 900, community: 750, shelf: 2100, table: 800, fold: 750, case: 1000, hang: 1500, mannequin: 1800, floor: 300, counter: 1000, fitting: 2200, consult: 750, round: 800, partition: 2400 };
const MP_SKU = { shelf: 24, table: 12, fold: 15, case: 6, hang: 12, mannequin: 1, floor: 4, round: 10 }; // 집기 한 개에 놓는 SKU 출발값
const MP_SKUMUL = { mass: 1.3, middle: 1, premium: 0.7, luxury: 0.5 };
const MP_METHOD = { hang: 'hang', mannequin: 'hang', fold: 'fold', shelf: 'stand', case: 'stand', floor: 'stand', table: 'laid', round: 'laid' };
const MP_COLOR = { mass: '화이트 · 라이트 그레이', middle: '화이트 + 내추럴 오크', premium: '월넛 + 웜 화이트', luxury: '웜 그레이 석재 + 브라스' };
const MP_DIST = ['플래그십', '단독 매장(로드숍)', '백화점', '쇼핑몰', '팝업스토어', '편집숍'];
const MPS = { head: {}, sig: '' }; // 사용자가 고친 머리 칸 (기획자는 이 브라우저에 기억)
try { MPS.head.planner = localStorage.getItem('vma.mp.planner') || ''; } catch (e) { /* 저장소 막힘 */ }

const mpDisp = (it) => it.disp || (it.type === 'wall' ? 'shelf' : it.type === 'counter' ? 'counter' : it.type === 'fitting' ? 'fitting' : it.type === 'partition' ? 'partition' : /상담/.test(it.name || '') ? 'consult' : it.shape === 'round' ? 'round' : /쇼케이스/.test(it.name || '') ? 'case' : 'table');
const mpArea = (P) => (P.floorMask ? P.floorMask.runs.reduce((s, [, a, b]) => s + (b - a), 0) * CELL * CELL : P.W * P.H);
function mpPos(P, x, y) { // 입구 기준 '입구 쪽 · 오른쪽' 같은 말
  const d = P.doors.in, n = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] }[d.side], r = [-n[1], n[0]];
  const E = d.side === 'N' ? [d.pos, 0] : d.side === 'S' ? [d.pos, P.H] : d.side === 'W' ? [0, d.pos] : [P.W, d.pos];
  const dm = Math.abs(n[0]) * P.W + Math.abs(n[1]) * P.H, hw = (Math.abs(n[0]) * P.H + Math.abs(n[1]) * P.W) / 2;
  const dp = ((x - E[0]) * n[0] + (y - E[1]) * n[1]) / dm, sd = ((x - E[0]) * r[0] + (y - E[1]) * r[1]) / hw;
  return `${dp < 0.33 ? '입구 쪽' : dp < 0.66 ? '가운데' : '안쪽'} · ${sd < -0.33 ? '왼쪽' : sd > 0.33 ? '오른쪽' : '정면'}`;
}
function mpData() {
  const v = ST.variants && ST.variants[ST.cur]; if (!v) return null;
  const P = v.plan, d = ST.brand, tier = curTier(), T = TIER[tier], prods = brandProducts();
  const catOfProd = new Map(prods.map((p) => [p.name, p]));
  const cats = d ? d.categories.filter((c) => c.on) : [];
  const items = P.items.filter((o) => o.type !== 'ignore' && o.type !== 'block').map((o) => {
    const disp = mpDisp(o), p0 = (o.products || []).map((n) => catOfProd.get(n)).find(Boolean);
    const nmCat = (o.name || '').split(' · ')[1] || '', cat = cats.some((c) => c.name === nmCat) ? nmCat : p0 ? p0.category : nmCat; // 집기 이름의 상품군이 먼저 (대표 상품 이름이 겹칠 수 있음)
    const grade = (o.name || '').match(/^([SABC]) · /)?.[1] || (p0 && p0.vgrade) || '';
    return { o, disp, cat, grade, pos: mpPos(P, o.x, o.y) };
  });
  // 집기 코드: 종류 + 크기가 같으면 같은 코드
  const specs = new Map();
  for (const it of items) {
    if (it.disp === 'partition') continue;
    const key = `${it.disp}|${Math.round(Math.max(it.o.w, it.o.d) * 100)}|${Math.round(Math.min(it.o.w, it.o.d) * 100)}`; // 돌려 놓은 같은 집기는 같은 코드
    if (!specs.has(key)) { const pre = MP_CODE[it.disp] || 'X', k = [...specs.values()].filter((s) => s.pre === pre).length + 1; specs.set(key, { pre, code: `${pre}-${String(k).padStart(2, '0')}`, disp: it.disp, w: Math.max(it.o.w, it.o.d), d: Math.min(it.o.w, it.o.d), items: [] }); }
    const s = specs.get(key); s.items.push(it); it.code = s.code;
  }
  // 상품존: 가치 높은 상품군부터 Z1, Z2 … (상품군 집기들의 무게중심 위치)
  const byCat = new Map();
  for (const it of items) if (it.cat && !['counter', 'fitting', 'consult', 'community'].includes(it.disp)) byCat.set(it.cat, [...(byCat.get(it.cat) || []), it]);
  const val = (c) => { const cc = cats.find((q) => q.name === c); return cc ? valueOf(cc, d).score : 0; };
  const zones = [...byCat.keys()].sort((a, b) => val(b) - val(a)).map((c, i) => { const its = byCat.get(c), cx = its.reduce((s, q) => s + q.o.x, 0) / its.length, cy = its.reduce((s, q) => s + q.o.y, 0) / its.length; return { c, z: `Z${i + 1}`, pos: mpPos(P, cx, cy), its }; });
  // IP 계획: 상품존 × 집기 코드 한 줄
  const ip = [];
  for (const Z of zones) {
    const cc = cats.find((q) => q.name === Z.c);
    const byCode = new Map(); for (const it of Z.its) if (it.o.role !== 'VP' && it.o.role !== 'PP') byCode.set(it.code, [...(byCode.get(it.code) || []), it]); // IP에는 VP · PP 집기를 넣지 않는다
    for (const [code, its] of byCode) {
      const disp = its[0].disp, per = its[0].grade === 'S' ? 2 : Math.max(1, Math.round((MP_SKU[disp] || 8) * MP_SKUMUL[tier])), unit = its.length, tot = per * unit;
      const m = MP_METHOD[cc && disp !== 'shelf' && disp !== 'case' ? (cc.display === 'shelf' ? disp : cc.display) : disp] || 'stand';
      ip.push({ zone: Z.z, item: Z.c + (cc && cc.examples && cc.examples.length ? ` (${cc.examples.slice(0, 2).join(', ')})` : ''), code, unit, per, tot, hang: m === 'hang' ? tot : '', fold: m === 'fold' ? tot : '', stand: m === 'stand' ? tot : '', laid: m === 'laid' ? tot : '' });
    }
  }
  const zOf = new Map(zones.map((Z) => [Z.c, Z.z])), zoneOf = (it) => zOf.get(it.cat) || '';
  // PP · VP 계획
  const ppvp = items.filter((it) => (it.o.role === 'VP' || it.o.role === 'PP') && it.disp !== 'consult' && (it.o.products || []).length).sort((a, b) => (a.o.role === b.o.role ? 0 : a.o.role === 'VP' ? -1 : 1)).map((it) => {
    const S = it.grade === 'S', A = it.grade === 'A';
    const why = it.o.role === 'VP' ? (S ? `가치 S(${it.cat}) 단독 연출 — 둘레 1.8m 비우고 스포트 조명으로 시선을 모아요` : `입구에서 보이는 대표 상품 연출 — 브랜드 콘셉트 제안`) : (A ? `가치 A(${it.cat}) 클로즈업 · 스타일 제안 — 주변 IP로 이어지게` : `많이 팔 상품군 제안 · 주변 IP 연동`);
    const prop = it.o.role === 'VP' ? '아크릴 라이저 · 스포트 조명 · 브랜드 그래픽' : 'POP 카드 · 테스터 · 라이저';
    return { kind: it.o.role, pos: zoneOf(it), why, fix: `${it.code} ${MP_KO[it.disp] || ''} / ${prop}`, prod: (it.o.products || []).slice(0, 3).join(', ') };
  });
  // 집기 계획
  const fx = [...specs.values()].map((s) => ({ code: s.code, name: MP_KO[s.disp] || s.disp, size: `${Math.round(s.w * 1000)}×${Math.round(s.d * 1000)}×${MP_H[s.disp] || 900}`, color: conceptColor() || MP_COLOR[tier], qty: s.items.length, pos: [...new Set(s.items.map(zoneOf).filter(Boolean))].sort().join(', ') }));
  const area = mpArea(P), disp = items.filter((it) => !['counter', 'fitting', 'consult', 'partition'].includes(it.disp)).reduce((s, it) => s + it.o.w * it.o.d, 0);
  const concept = d ? d.concept || '' : '';
  const dist = /팝업/.test(concept) ? '팝업스토어' : /플래그십|flagship/i.test(concept) ? '플래그십' : /백화점/.test(concept) ? '백화점' : '단독 매장(로드숍)';
  return { v, P, d, tier, T, ip, ppvp, fx, area, sale: area * (1 - T.share[3] / 100), disp, fitting: items.filter((it) => it.disp === 'fitting').length, doors: P.doors.out === 'same' ? 1 : 2, dist,
    store: d ? `${d.brand}${concept ? ' ' + concept.split(/[—\-·,]/)[0].trim() : ''}` : (ST.name || ''), sig: JSON.stringify([ST.cur, planSnap(P), recSig()]) };
}
const mpCell = (v, cls = '') => `<td contenteditable="true" class="${cls}">${v === '' || v == null ? '' : esc(v)}</td>`;
function renderMP() {
  const box = $('#mpDoc'), D = mpData(); $('#mpEmpty').hidden = !!D; $('#mpMain').hidden = !D; if (!D) return;
  $('#mpVar').innerHTML = ST.variants.map((v, i) => `<button data-i="${i}" class="${i === ST.cur ? 'on' : ''}">${esc(v.name)}</button>`).join('');
  const H = MPS.head, today = new Date().toISOString().slice(0, 10);
  const hv = (k, def) => esc(H[k] ?? def ?? '');
  const inp = (k, def, ph = '', type = 'text') => `<input type="${type}" data-h="${k}" value="${hv(k, def)}" placeholder="${ph}">`;
  const rows = (arr, n, f, empty) => Array.from({ length: Math.max(n, arr.length) }, (_, i) => (arr[i] ? f(arr[i], i) : empty(i))).join('');
  box.innerHTML = `
  <div class="mpsheet">
    <table class="mpt mphead"><tr><th colspan="4" class="title">상품 조닝 및 MP 계획</th></tr>
      <tr><th>브랜드명</th><td>${inp('brand', D.d ? D.d.brand : '')}</td><th>No.</th><td>${inp('no', '1')}</td></tr>
      <tr><th>기획자</th><td>${inp('planner', '', '이름')}</td><th>일자</th><td>${inp('date', today, '', 'date')}</td></tr>
      <tr><th colspan="4" class="sec">기본 정보</th></tr>
      <tr><th>매장명</th><td>${inp('store', D.store)}</td><th>유통형태</th><td><input list="mpDist" data-h="dist" value="${hv('dist', D.dist)}"></td></tr>
      <tr><th>위치</th><td colspan="3">${inp('loc', '', '예: 서울 성동구 연무장길 …')}</td></tr>
      <tr><th>평면적</th><td class="u">${inp('area', D.area.toFixed(1))}<span>m²</span></td><th>높이</th><td class="u">${inp('height', '', '예: 3.2')}<span>m</span></td></tr>
      <tr><th>판매면적</th><td class="u">${inp('sale', D.sale.toFixed(1))}<span>m²</span></td><th>진열면적</th><td class="u">${inp('disp', D.disp.toFixed(1))}<span>m²</span></td></tr>
      <tr><th>탈의실수</th><td class="u">${inp('fit', String(D.fitting))}<span>개</span></td><th>출입구수</th><td class="u">${inp('doors', String(D.doors))}<span>개</span></td></tr>
      <tr><th>시행 일자</th><td>${inp('start', '', '', 'date')}</td><th>오픈 일자</th><td>${inp('open', '', '', 'date')}</td></tr>
    </table>
    <datalist id="mpDist">${MP_DIST.map((x) => `<option value="${x}">`).join('')}</datalist>
    <table class="mpt ip"><tr><th colspan="7" class="sec">IP 계획</th><th colspan="4" class="sec"></th></tr>
      <tr><th rowspan="2"></th><th rowspan="2">상품존</th><th rowspan="2">품목</th><th rowspan="2">집기<br>코드</th><th rowspan="2">unit</th><th rowspan="2">단위당<br>SKU</th><th rowspan="2">총<br>SKU's</th><th colspan="4">진열방법에 따른 SKU</th></tr>
      <tr><th>행잉</th><th>폴디드</th><th>스탠딩</th><th>레이드</th></tr>
      ${rows(D.ip, 20, (r, i) => `<tr><td class="no">${i + 1}</td>${mpCell(r.zone)}${mpCell(r.item)}${mpCell(r.code, 'c')}${mpCell(r.unit, 'c')}${mpCell(r.per, 'c')}${mpCell(r.tot, 'c')}${mpCell(r.hang, 'c')}${mpCell(r.fold, 'c')}${mpCell(r.stand, 'c')}${mpCell(r.laid, 'c')}</tr>`, (i) => `<tr><td class="no">${i + 1}</td>${mpCell('').repeat(10)}</tr>`)}
    </table>
    <span class="pgno">1 / 3</span>
  </div>
  <div class="mpsheet">
    <table class="mpt pp"><tr><th colspan="6" class="sec">PP 및 VP 계획</th></tr>
      <tr><th></th><th>구분</th><th>위치</th><th>목적 및 방법</th><th>집기(코드) 및 소품</th><th>상품</th></tr>
      ${rows(D.ppvp, 10, (r, i) => `<tr><td class="no">${i + 1}</td>${mpCell(r.kind, 'c')}${mpCell(r.pos)}${mpCell(r.why)}${mpCell(r.fix)}${mpCell(r.prod)}</tr>`, (i) => `<tr><td class="no">${i + 1}</td>${mpCell('').repeat(5)}</tr>`)}
    </table>
    <span class="pgno">2 / 3</span>
  </div>
  <div class="mpsheet">
    <table class="mpt fx"><tr><th colspan="7" class="sec">집기 계획</th></tr>
      <tr><th></th><th>코드</th><th>품목</th><th>규격 (W×D×H mm)</th><th>색상</th><th>수량</th><th>위치</th></tr>
      ${rows(D.fx, 10, (r, i) => `<tr><td class="no">${i + 1}</td>${mpCell(r.code, 'c')}${mpCell(r.name)}${mpCell(r.size, 'c')}${mpCell(r.color)}${mpCell(r.qty, 'c')}${mpCell(r.pos)}</tr>`, (i) => `<tr><td class="no">${i + 1}</td>${mpCell('').repeat(6)}</tr>`)}
    </table>
    <span class="pgno">3 / 3</span>
  </div>`;
  $('#mpNote').innerHTML = `<b>${esc(D.v.name)}</b> 배치로 채웠어요 · 가격대 ${D.T.ko} (단위당 SKU ×${MP_SKUMUL[D.tier]}) · 판매면적 = 평면적 × (1 − 계산·창고 ${D.T.share[3]}%) · 진열면적 = 집기 바닥 면적 합. 단위당 SKU · 색상 · 소품은 출발값이에요 — 칸을 눌러 고치세요.`;
  MPS.sig = D.sig;
}
function onMPShown() { const D = mpData(); if (!D || D.sig !== MPS.sig) renderMP(); else { $('#mpEmpty').hidden = true; $('#mpMain').hidden = false; } }
$('#mpDoc').addEventListener('input', (e) => { const k = e.target.dataset.h; if (!k) return; MPS.head[k] = e.target.value; if (k === 'planner') try { localStorage.setItem('vma.mp.planner', e.target.value); } catch (er) { /* */ } });
$('#mpPages').addEventListener('click', (e) => { const b = e.target.closest('[data-pg]'); if (!b) return; const sh = document.querySelectorAll('#mpDoc .mpsheet')[+b.dataset.pg]; if (sh) sh.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
$('#mpVar').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; useVariant(+b.dataset.i); renderMP(); });
$('#mpRedo').addEventListener('click', () => renderMP());
$('#mpPrint').addEventListener('click', () => window.print());
/* ============================== 2 콘셉트 — 브랜드 가치 축 → 공간 원형 (+ 무드 · 자재) ============================== */
const AXES = [['time', '전통', '새로움', '대칭 · 축선 ↔ 비정형 · 가변 집기'], ['expr', '절제', '대담', '단일 오브제 ↔ 대형 VP · 포토존'], ['exp', '빠르게', '머물게', '짧은 동선 ↔ 시퀀스 · 체험 스테이션'], ['rel', '혼자', '함께', '1:1 상담 ↔ 이벤트 공용 공간'], ['eco', '보통', '친환경', '리필 · 재사용 집기 · 노출 마감']];
// 원형: 축 공간의 중심값 [시간성, 표현, 경험, 관계] + 배치 · 무드 규칙
const ARCH = {
  gallery: { ko: '갤러리', v: [50, 20, 65, 30], line: '상품을 작품처럼 — 여백과 단독 진열', strat: ['axis', 'center', 'front'], sMul: 1.3, stations: 0, community: 0, light: '3500K 뉴트럴 · 트랙 스포트', accent: '저철분 유리 · 매트 화이트 좌대', palette: [['#F4F2EE', '오프 화이트'], ['#D9D7D2', '라이트 그레이'], ['#2B2B2B', '차콜']], rules: ['S 상품은 단독 좌대, 여백 ×1.3', '벽은 비우고 바닥 오브제 중심', '정해진 길 없이 작품 사이를 걷게'] },
  sanctuary: { ko: '명상', v: [15, 25, 80, 20], line: '들어갈수록 깊어지는 축 — 끝에 가장 귀한 것', strat: ['axis', 'center', 'front'], sMul: 1.4, stations: 1, community: 0, light: '2700K 웜 · 낮은 조도 + 정점 스포트', accent: '석재 · 짙은 원목 · 금속 디테일', palette: [['#CBBFAE', '웜 스톤'], ['#4A3426', '다크 월넛'], ['#1E1C1A', '먹색'], ['#B08D57', '앤티크 골드']], rules: ['안쪽 집중 — 입구 축 끝에 S 상품', 'S 여백 ×1.4, 앞에 시음 · 체험 스테이션 1', '조도를 안쪽으로 갈수록 낮추고 정점만 밝게'] },
  archive: { ko: '아카이브', v: [25, 30, 30, 40], line: '분류하고 비교하는 서가 — 벽면 중심의 질서', strat: ['center', 'axis', 'front'], sMul: 1.0, stations: 0, community: 0, light: '3000K · 벽면 워시 조명', accent: '오크 선반 · 브라스 레일 · 라벨 사인', palette: [['#C9A77C', '오크'], ['#EFE8DA', '페이퍼'], ['#2F4A3A', '딥 그린']], rules: ['상품군을 벽면 서가로 분류', '중앙 섬에 대표 상품 비교 진열', '라벨 · 사인으로 찾기 쉽게'] },
  lounge: { ko: '라운지', v: [45, 35, 70, 85], line: '머물고 대화하는 거실 — 앉을 자리가 중심', strat: ['center', 'axis', 'front'], sMul: 1.1, stations: 0, community: 1, light: '2700K · 펜던트 + 간접광', accent: '패브릭 좌석 · 러그 · 월넛', palette: [['#B8664A', '테라코타'], ['#EFE3CF', '크림'], ['#6B6F45', '올리브']], rules: ['한가운데 라운지 좌석 (커뮤니티 자리 1)', '상품은 좌석 둘레로 손 닿게', '체류 · 상담 면적을 넉넉히'] },
  lab: { ko: '공방', v: [85, 50, 85, 50], line: '써 보고 실험하는 작업대 — 체험 스테이션', strat: ['center', 'front', 'axis'], sMul: 1.0, stations: 2, community: 0, light: '4000K · 균일한 작업 조명', accent: '스테인리스 · 수지 상판 · 타공판', palette: [['#F2F4F5', '쿨 화이트'], ['#B8BEC2', '스테인리스'], ['#FF6A2B', '시그널 오렌지']], rules: ['체험 스테이션 2 — 써 보고 고르게', '가변 집기 · 모듈 선반', '가운데 집중으로 실험대를 가운데'] },
  playground: { ko: '포토존', v: [80, 90, 80, 75], line: '찍고 놀고 공유하는 무대 — 대형 VP · 포토존', strat: ['front', 'center', 'axis'], sMul: 1.0, stations: 1, community: 1, light: '4000K + 컬러 연출 조명', accent: '컬러 도장 · 아크릴 · 그래픽 월', palette: [['#FF4D8D', '핑크'], ['#FFD23F', '옐로'], ['#3A6BFF', '블루'], ['#FFFFFF', '화이트']], rules: ['입구 집중 — 들어서자마자 대형 VP', '포토존 · 이벤트 자리 1', '체험 스테이션 1'] },
  market: { ko: '마켓', v: [50, 60, 15, 50], line: '고르고 담는 시장 — 촘촘하고 빠르게', strat: ['front', 'center', 'axis'], sMul: 0.8, stations: 0, community: 0, light: '4000K · 밝고 고르게', accent: '크라프트 · 와이어 바스켓 · 칠판 POP', palette: [['#FAFAFA', '화이트'], ['#C8A26B', '크라프트'], ['#3DA35D', '그린']], rules: ['입구 집중 — 대표 상품은 바로 앞', 'S 여백 ×0.8, 진열을 촘촘히', '계산 동선을 짧게'] },
};
Object.entries(ARCH).forEach(([k, a]) => (a.key = k));
const MAT_TIER = {
  mass: { floor: '데코타일 (우드 패턴)', wall: '수성 도장', fix: 'MDF 도장 · 스틸 파이프', perM2: 450000 },
  middle: { floor: '포세린 타일 600각', wall: '도장 + 우드 루버 포인트', fix: '오크 집성 · 분체도장 스틸', perM2: 900000 },
  premium: { floor: '테라조 · 원목 마루', wall: '석회 미장 + 무늬목', fix: '월넛 무늬목 · 저철분 유리', perM2: 1600000 },
  luxury: { floor: '트래버틴 석재 · 카펫 존', wall: '석재 패널 · 패브릭 월', fix: '석재 상판 · 브라스 · 저철분 유리', perM2: 3000000 },
};
const ECO_ALT = ['FSC 인증 목재 · 재생 합판', '모듈 집기 (다음 매장에 재사용)', '저VOC 도장 · 무용제 접착', '재활용 플라스틱 · 재생 테라조 상판', '리필 스테이션 · 포장 회수함'];
const CC_KW = { // 규칙 추정: 콘셉트 · 무드 · 요약의 단어로 축을 민다 (AI 추정 전 처음 값)
  time: [[/전통|헤리티지|장인|역사|클래식|한방|홍삼|약국|오래|고풍|빈티지/, -18], [/미래|실험|테크|혁신|디지털|랩|신기술|인터랙티브/, 18]],
  expr: [[/미니멀|조용|정적|절제|고요|차분|단정|담백/, -18], [/대담|화려|팝|강렬|재미|키치|스트리트|컬러풀|놀이|MZ/, 18]],
  exp: [[/편의|빠른|일상|접근성|간편|데일리/, -18], [/체험|몰입|걷|숲|시퀀스|테이스팅|시음|갤러리|여정|전시/, 18]],
  rel: [[/프라이빗|1:1|상담|VIP|고급|하이엔드|개인/, -15], [/커뮤니티|클래스|함께|이벤트|팝업|카페|라운지|모임/, 18]],
  eco: [[/친환경|그린|지속|리필|자연|비건|숲|제주|재활용|업사이클/, 25]],
};
function conceptGuess() {
  const d = ST.brand, txt = d ? [d.brand, d.concept, d.summary, ...(d.mood || [])].join(' ') : '';
  const out = {}, why = {};
  for (const [k] of AXES) {
    let v = k === 'eco' ? 30 : 50; const hits = [];
    for (const [re, dv] of CC_KW[k]) { const m = txt.match(re); if (m) { v += dv; hits.push(m[0]); } }
    if (k === 'rel' && (curTier() === 'luxury' || curTier() === 'premium')) v -= 8;
    if (k === 'expr' && curTier() === 'luxury') v -= 8;
    out[k] = Math.max(5, Math.min(95, v)); why[k] = hits.length ? `‘${hits.join('’, ‘')}’` : '';
  }
  return { axes: out, why, src: '규칙 추정' };
}
const ccSig = () => JSON.stringify(ST.brand ? [ST.brand.brand, ST.brand.concept, ST.brand.summary, ST.brand.mood] : null);
function archRank(ax) {
  return Object.values(ARCH).map((a) => { const dd = Math.hypot(a.v[0] - ax.time, a.v[1] - ax.expr, a.v[2] - ax.exp, a.v[3] - ax.rel); return { a, d: dd, pct: Math.max(0, Math.round(100 - dd / 1.6)) }; }).sort((x, y) => x.d - y.d);
}
const curArch = () => { const C = ST.concept; if (!C) return null; return ARCH[C.pick] || archRank(C.axes)[0].a; };
function onConceptShown() {
  if (!ST.concept || (ST.concept.sig !== ccSig() && ST.concept.src !== '직접')) ST.concept = { ...conceptGuess(), pick: ST.concept ? ST.concept.pick : null, sig: ccSig() };
  renderConcept();
}
function renderConcept() {
  setTimeout(renderStrat, 0); // 원형이 바뀌면 가치 전략의 ‘자동’ 안내도 바뀐다
  const C = ST.concept, rank = archRank(C.axes), pick = curArch();
  $('#ccAxes').innerHTML = AXES.map(([k, l, r]) => `
    <div class="ax"><div class="axh"><span>${l}</span><b class="num">${C.axes[k]}</b><span>${r}</span></div>
      <input type="range" min="0" max="100" step="1" data-ax="${k}" value="${C.axes[k]}" aria-label="${l} ↔ ${r}"></div>`).join('');
  $('#ccArch').innerHTML = rank.map((x) => `<button type="button" class="${pick && pick.key === x.a.key ? 'on' : ''}" data-arch="${x.a.key}" title="${esc(x.a.line)}" aria-pressed="${pick && pick.key === x.a.key}"><span class="dots">${x.a.palette.map(([c]) => `<i style="background:${c}"></i>`).join('')}</span>${x.a.ko}<span class="pct num">${x.pct}%</span></button>`).join('');
  renderMat();
}
/* 2 콘셉트 — 소재 고르기: 면마다 후보 중 하나. 고르지 않으면 가격대 · 원형으로 추천값 (ST.mat[면] = 키) */
const MATS = {
  floor: { ko: '바닥', o: {
    wood: { ko: '원목 마루', hex: '#9C7350', kind: 'wood' }, terrazzo: { ko: '테라조', hex: '#D9D3C7', kind: 'terrazzo' }, tile: { ko: '포세린 타일', hex: '#CFCBC4', kind: 'tile' },
    stone: { ko: '트래버틴 석재', hex: '#D8C8AE', kind: 'stone' }, concrete: { ko: '폴리싱 콘크리트', hex: '#A3A19D', kind: 'concrete' }, deco: { ko: '데코타일', hex: '#B08A62', kind: 'wood' }, carpet: { ko: '카펫', hex: '#6E625A', kind: 'carpet' } } },
  wall: { ko: '벽', o: {
    paint: { ko: '화이트 도장', hex: '#F1EFEA', kind: 'paint' }, plaster: { ko: '석회 미장', hex: '#D9CFC0', kind: 'plaster' }, veneer: { ko: '무늬목 패널', hex: '#8A6448', kind: 'wood' },
    stonep: { ko: '석재 패널', hex: '#C9BFB0', kind: 'stone' }, concrete: { ko: '노출 콘크리트', hex: '#9E9C98', kind: 'concrete' }, dark: { ko: '다크 도장', hex: '#2E2B28', kind: 'paint' } } },
  fix: { ko: '집기', o: {
    walnut: { ko: '월넛', hex: '#5A3E2B', kind: 'wood' }, oak: { ko: '오크', hex: '#C29A6B', kind: 'wood' }, mdf: { ko: 'MDF 도장', hex: '#E6E3DD', kind: 'lacquer' },
    steel: { ko: '스테인리스', hex: '#B8BEC2', kind: 'metal' }, stone: { ko: '석재', hex: '#BDB3A5', kind: 'stone' }, black: { ko: '블랙 스틸', hex: '#26262A', kind: 'metal' } } },
  accent: { ko: '포인트', o: {
    brass: { ko: '브라스', hex: '#B08D57', kind: 'metal' }, glass: { ko: '저철분 유리', hex: '#DDEAEA', kind: 'glass' }, black: { ko: '블랙 스틸', hex: '#1F1F22', kind: 'metal' },
    fabric: { ko: '패브릭', hex: '#B8664A', kind: 'fabric' }, signal: { ko: '컬러 포인트', hex: '#FF3E6C', kind: 'lacquer' }, red: { ko: '레드 래커', hex: '#A3141D', kind: 'lacquer' }, green: { ko: '그린', hex: '#3F6B45', kind: 'lacquer' } } },
};
const MAT_AUTO = { // 가격대 기본 → 원형이 포인트 · 집기를 바꾼다
  tier: { mass: { floor: 'deco', wall: 'paint', fix: 'mdf', accent: 'black' }, middle: { floor: 'tile', wall: 'paint', fix: 'oak', accent: 'black' }, premium: { floor: 'wood', wall: 'plaster', fix: 'walnut', accent: 'glass' }, luxury: { floor: 'stone', wall: 'stonep', fix: 'stone', accent: 'brass' } },
  kit: { eye: { floor: 'concrete', wall: 'concrete', fix: 'black', accent: 'glass' }, case: { floor: 'tile', wall: 'paint', fix: 'mdf', accent: 'signal' }, health: { floor: 'wood', wall: 'plaster', fix: 'walnut', accent: 'red' }, beauty: { floor: 'wood', wall: 'paint', fix: 'oak', accent: 'green' } }, // 상품 종류 키트가 원형보다 앞선다
  arch: { gallery: { wall: 'paint', accent: 'glass' }, sanctuary: { accent: 'brass' }, archive: { fix: 'oak', accent: 'brass' }, lounge: { accent: 'fabric' }, lab: { fix: 'steel', accent: 'signal', floor: 'concrete' }, playground: { accent: 'signal' }, market: { fix: 'oak' } },
};
const matAuto = (k) => { const A = curArch(), K = curKit(); if (K && MAT_AUTO.kit[K.key] && MAT_AUTO.kit[K.key][k]) return MAT_AUTO.kit[K.key][k]; return (A && MAT_AUTO.arch[A.key] && MAT_AUTO.arch[A.key][k]) || MAT_AUTO.tier[curTier()][k]; };
const matKey = (k) => { const m = ST.brand && ST.brand.mat && ST.brand.mat[k]; return m && MATS[k].o[m] ? m : matAuto(k); };
const matGen = (k) => { const g = ST.brand && ST.brand.matAI && ST.brand.matAI[k]; return g && g.hex && g.ko ? g : null; }; // AI가 만든 소재
const matManual = (k) => { const m = ST.brand && ST.brand.mat && ST.brand.mat[k]; return m && MATS[k].o[m] ? m : null; };
const matNow = () => Object.fromEntries(Object.keys(MATS).map((k) => { const g = !matManual(k) && matGen(k); return [k, g ? { key: 'ai', ...g } : { key: matKey(k), ...MATS[k].o[matKey(k)] }]; }));
function renderMat() {
  const box = $('#matPick'); if (!box || !ST.brand) return;
  const d = ST.brand;
  if (!d.matBusy && d.matSig !== ccSig()) matAsk(); // 브랜드 · 콘셉트가 바뀌면 AI가 한 번 다시 만든다
  const opts = (k, M, mark) => `<div class="mopts" data-m="${k}">${Object.entries(M.o).map(([mk, m]) => `<button type="button" data-v="${mk}" class="${matManual(k) === mk || (mark && matKey(k) === mk) ? 'on' : ''}${mark && matAuto(k) === mk ? ' auto' : ''}"><i style="background:${m.hex}"></i>${m.ko}</button>`).join('')}</div>`;
  box.innerHTML = `<div class="mhead"><p class="eyebrow">소재</p><button type="button" id="matAi"${d.matBusy ? ' disabled' : ''}>${d.matAI ? 'AI로 다시 만들기' : 'AI로 만들기'}</button></div><p class="mmsg" id="matMsg">${esc(d.matMsg || '')}</p>`
    + Object.entries(MATS).map(([k, M]) => { const g = matGen(k);
      if (!g) return `<div class="mrow"><span>${M.ko}</span>${opts(k, M, true)}</div>`;
      return `<div class="mrow"><span>${M.ko}</span><button type="button" class="mgen${matManual(k) ? '' : ' on'}" data-ai="${k}"><i style="background:${esc(g.hex)}"></i><span><b>${esc(g.ko)}</b>${g.spec ? `<small>${esc(g.spec)}</small>` : ''}${g.why ? `<em>${esc(g.why)}</em>` : ''}</span></button>
        <details class="malt"${matManual(k) ? ' open' : ''}><summary>후보에서 직접 고르기</summary>${opts(k, M, false)}</details></div>`; }).join('');
}
async function matAsk() { // AI가 후보 안에서 바닥 · 벽 · 집기 · 포인트를 고른다 (직접 고른 면은 그대로 둔다)
  const d = ST.brand; if (!d || d.matBusy) return;
  d.matBusy = true; d.matSig = ccSig(); d.matMsg = 'AI가 브랜드 무드 · 가격대 · 가치 축을 보고 소재를 만드는 중이에요'; renderMat();
  try {
    const C = ST.concept;
    const r = await fetch('/vma/material', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: d.brand, concept: d.concept, summary: d.summary, mood: d.mood, tier: curTier(), axes: C ? C.axes : {}, categories: (d.categories || []).filter((c) => c.on).map((c) => ({ name: c.name })) }) });
    if (r.status === 404 || r.status === 501) throw new Error('AI 소재 만들기는 VMA 서버에서만 동작해요. 아래에서 직접 골라도 돼요.');
    const res = await r.json(); if (!r.ok || res.error) throw new Error(res.error || '소재를 만들지 못했어요');
    if (ST.brand === d) { d.matAI = res; d.matMsg = '콘셉트에 맞춰 AI가 만든 소재예요. 3D 뷰와 내보내기에 그대로 쓰여요.'; d.mat = {}; }
  } catch (err) { d.matMsg = (err.message || String(err)) + ' — 가격대 · 원형 기준 추천을 대신 보여 줘요.'; }
  d.matBusy = false; if (ST.brand === d) renderMat();
}
$('#matPick').addEventListener('click', (e) => {
  if (e.target.closest('#matAi')) { if (ST.brand) { ST.brand.matSig = null; matAsk(); } return; }
  const a = e.target.closest('[data-ai]'); if (a && ST.brand) { ST.brand.mat = { ...(ST.brand.mat || {}), [a.dataset.ai]: null }; renderMat(); return; }
  const b = e.target.closest('[data-v]'), row = e.target.closest('[data-m]'); if (!b || !row || !ST.brand) return;
  const k = row.dataset.m; ST.brand.mat = { ...(ST.brand.mat || {}) };
  ST.brand.mat[k] = matGen(k) ? (matManual(k) === b.dataset.v ? null : b.dataset.v) : (b.dataset.v === matAuto(k) ? null : b.dataset.v); renderMat();
});
const conceptColor = () => { const A = curArch(); return A ? A.palette.slice(0, 2).map(([, n]) => n).join(' + ') : null; };
$('#brConcept').addEventListener('change', (e) => { if (!ST.brand) return; ST.brand.concept = e.target.value.trim(); onConceptShown(); renderMat(); });
$('#ccAxes').addEventListener('input', (e) => { const k = e.target.dataset.ax; if (!k) return; ST.concept.axes[k] = +e.target.value; ST.concept.src = '직접'; const b = e.target.parentElement.querySelector('.axh b'); if (b) b.textContent = e.target.value; });
$('#ccAxes').addEventListener('change', (e) => { if (e.target.dataset.ax) renderConcept(); });
$('#ccArch').addEventListener('click', (e) => { const b = e.target.closest('[data-arch]'); if (!b) return; ST.concept.pick = b.dataset.arch || null; renderConcept(); renderStrat(); });
$('#ccAi').addEventListener('click', async () => {
  const d = ST.brand; if (!d) { $('#ccMsg').textContent = '먼저 위에서 콘셉트를 적어 주세요.'; return; }
  const btn = $('#ccAi'); btn.disabled = true; $('#ccMsg').textContent = 'AI가 콘셉트 · 무드 · 상품군을 읽고 가치 축을 매기는 중이에요';
  try {
    const r = await fetch('/vma/concept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: d.brand, concept: d.concept, summary: d.summary, mood: d.mood, categories: d.categories.filter((c) => c.on).map((c) => ({ name: c.name })) }) });
    if (r.status === 404 || r.status === 501) throw new Error('AI 추정은 VMA 로컬 서버에서만 동작해요. 슬라이더로 직접 정해도 돼요.');
    const res = await r.json(); if (!r.ok || res.error) throw new Error(res.error || '축을 추정하지 못했어요');
    for (const [k] of AXES) { ST.concept.axes[k] = res[k].v; ST.concept.why[k] = res[k].why; }
    ST.concept.src = 'AI 추정'; ST.concept.sig = ccSig(); $('#ccMsg').textContent = 'AI가 축을 매겼어요. 근거를 보고 슬라이더로 고칠 수 있어요.';
  } catch (err) { $('#ccMsg').textContent = err.message || String(err); }
  btn.disabled = false; renderConcept();
});

/* ============================== 5 예산 · ROI ============================== */
const COST = { shelf: 1200000, table: 900000, fold: 800000, case: 2500000, plinth: 3000000, hang: 600000, mannequin: 500000, floor: 1500000, counter: 3000000, fitting: 2500000, consult: 1800000, round: 1000000, station: 1500000, community: 1200000 };
const COST_KO = { ...MP_KO, plinth: '단독 쇼케이스 (S)', station: '체험 스테이션', community: '이벤트 · 라운지 자리' };
const COST_MUL = { mass: 0.7, middle: 1, premium: 1.6, luxury: 2.6 };
const LEAD = { case: 6, plinth: 6, shelf: 3, table: 3, fold: 2, hang: 2, mannequin: 2, floor: 4, counter: 4, fitting: 3, consult: 4, round: 3, station: 4, community: 3 };
const BUD_DEF = { mass: { visit: 9000, conv: 30, aov: 20000, labor: 6000000 }, middle: { visit: 6000, conv: 22, aov: 60000, labor: 8000000 }, premium: { visit: 3000, conv: 14, aov: 200000, labor: 10000000 }, luxury: { visit: 1200, conv: 8, aov: 800000, labor: 14000000 } };
const BS = { inp: {}, unit: {}, tier: '' };
const fxDisp = (o) => (/^S · /.test(o.name || '') && mpDisp(o) === 'case' ? 'plinth' : mpDisp(o));
function fxCount(P) { const m = {}; for (const o of P.items) { if (o.type === 'ignore' || o.type === 'block' || o.type === 'partition') continue; const k = fxDisp(o); m[k] = (m[k] || 0) + 1; } return m; }
function budAov() { // 객단가: 상품군 대표 가격을 (가치 × 비중)으로 가중 평균
  const d = ST.brand; if (!d) return null;
  const cs = d.categories.filter((c) => c.on && repPrice(c)); if (!cs.length) return null;
  const w = cs.map((c) => (c.weight || 1) * (valueOf(c, d).score + 20)), sw = w.reduce((a, b) => a + b, 0);
  return Math.round(cs.reduce((s2, c, i) => s2 + repPrice(c) * w[i], 0) / sw / 1000) * 1000;
}
function budCalc(P) {
  const tier = curTier(), mul = COST_MUL[tier], cnt = fxCount(P), area = mpArea(P), M = MAT_TIER[tier];
  const rows = Object.entries(cnt).map(([k, n]) => { const u = BS.unit[k] ?? Math.round((COST[k] || 1000000) * mul / 10000) * 10000; return { k, n, u, sum: u * n }; }).sort((a, b) => b.sum - a.sum);
  const fix = rows.reduce((s2, r) => s2 + r.sum, 0), finish = Math.round(area * (BS.unit.__finish ?? M.perM2)), design = Math.round((fix + finish) * 0.1), total = fix + finish + design;
  const I = BS.inp, rev = I.visit * I.conv / 100 * I.aov, profit = rev * I.margin / 100 - I.rent - I.labor;
  const lead = Math.max(2, ...Object.keys(cnt).map((k) => LEAD[k] || 2)), build = Math.max(2, Math.min(8, Math.round(area / 40)));
  return { rows, fix, finish, design, total, area, rev, profit, pay: profit > 0 ? total / profit : Infinity, lead, build, perM2: BS.unit.__finish ?? M.perM2 };
}
function onBudgetShown() {
  const v = curV(); $('#bdEmpty').hidden = !!v; $('#bdMain').hidden = !v; if (!v) return;
  const tier = curTier();
  if (BS.tier !== tier) { const D = BUD_DEF[tier]; BS.inp = { visit: D.visit, conv: D.conv, aov: budAov() || D.aov, margin: 50, rent: 0, labor: D.labor }; BS.unit = {}; BS.tier = tier; BS.aovAuto = !!budAov(); }
  renderBudget();
}
const krw = (v) => (Math.abs(v) >= 1e8 ? `${(v / 1e8).toFixed(2)}억` : `${Math.round(v / 1e4).toLocaleString()}만`) + ' 원';
function renderBudget() {
  const uIn = (k, u) => (BS.editUnit ? `<input type="number" step="10000" min="0" data-u="${k}" value="${u}">` : `<span class="num">${u.toLocaleString()}</span>`);
  const v = curV(), P = v.plan, B = budCalc(P), I = BS.inp, T = TIER[curTier()];
  $('#bdVar').innerHTML = ST.variants.map((x, i) => `<button data-i="${i}" class="${i === ST.cur ? 'on' : ''}">${esc(x.name)}</button>`).join('');
  $('#bdKpis').innerHTML = [['총 투자', krw(B.total), `범위 ${krw(B.total * 0.85)} – ${krw(B.total * 1.25)}`], ['월 매출', krw(B.rev), `${I.visit.toLocaleString()}명 × ${I.conv}% × ${won(I.aov)}`], ['월 공헌이익', krw(B.profit), `마진 ${I.margin}% − 임대료 − 인건비`], ['회수 기간', isFinite(B.pay) ? `${B.pay.toFixed(1)}개월` : '회수 어려움', isFinite(B.pay) ? '총 투자 ÷ 월 공헌이익' : '공헌이익이 0 이하예요']].map(([l, b, s2]) => `<div class="kpi"><b class="num">${b}</b><span>${l}</span><small class="mute">${s2}</small></div>`).join('');
  $('#bdCost').innerHTML = `<table class="mini bdt"><tr><th>항목</th><th>수량</th><th>단가 (원)</th><th>금액</th></tr>${B.rows.map((r) => `<tr><td>${COST_KO[r.k] || r.k}</td><td class="num">${r.n}</td><td>${uIn(r.k, r.u)}</td><td class="num">${krw(r.sum)}</td></tr>`).join('')}
    <tr><td>마감 공사 (${MAT_TIER[curTier()].floor.split(' ')[0]} 등급)</td><td class="num">${B.area.toFixed(0)}㎡</td><td>${uIn('__finish', B.perM2)}</td><td class="num">${krw(B.finish)}</td></tr>
    <tr><td>설계 · 감리 (10%)</td><td></td><td></td><td class="num">${krw(B.design)}</td></tr>
    <tr class="sum"><td>합계</td><td></td><td></td><td class="num">${krw(B.total)}</td></tr></table><p class="mute small">집기 단가 = 기본 단가 × 가격대 ${T.ko} 배수 ${COST_MUL[curTier()]}. 마감 공사 ㎡ 단가는 브랜드 탭 무드 · 자재 등급이에요. <button type="button" class="linkbtn" id="bdUnitEdit">${BS.editUnit ? '단가 고치기 끝' : '단가 고치기'}</button></p>`;
  const f = (k, l, unit, step) => `<label class="f">${l}<span class="bdin"><input type="number" step="${step}" min="0" data-i="${k}" value="${I[k]}"><span>${unit}</span></span></label>`;
  $('#bdRev').innerHTML = `<div class="bdform">${f('visit', '월 방문객', '명', 100)}${f('conv', '구매 전환율', '%', 1)}${f('aov', `객단가${BS.aovAuto ? ' · 상품군 가격으로 계산' : ' · 가격대 기본값'}`, '원', 1000)}${f('margin', '매출 총이익률', '%', 1)}${f('rent', '월 임대료', '원', 100000)}${f('labor', '월 인건비', '원', 100000)}</div>
    <p class="mute small" style="margin-top:8px">구매 전환율은 가격대 ${T.ko}의 출발값 ${BUD_DEF[curTier()].conv}%예요 — 실제 매장 자료로 바꿔 주세요.</p>`;
  $('#bdCmp').innerHTML = `<table class="mini bdt"><tr><th>배치안</th><th>집기 수</th><th>집기비</th><th>총 투자</th><th>회수 기간</th></tr>${ST.variants.map((x, i) => { const b = budCalc(x.plan); return `<tr class="${i === ST.cur ? 'cur' : ''}"><td>${esc(x.name)}</td><td class="num">${Object.values(fxCount(x.plan)).reduce((a, c) => a + c, 0)}</td><td class="num">${krw(b.fix)}</td><td class="num">${krw(b.total)}</td><td class="num">${isFinite(b.pay) ? b.pay.toFixed(1) + '개월' : '–'}</td></tr>`; }).join('')}</table><p class="mute small">매출 가정은 안마다 같게 두고, 집기 구성 차이로 투자와 회수 기간만 비교해요.</p>`;
  const steps = [['설계 · 도면', 0, 2], ['집기 제작', 2, B.lead], ['마감 공사', 2, B.build], ['설치 · VMD', 2 + Math.max(B.lead, B.build), 1]], tot = steps[3][1] + 1;
  $('#bdGantt').innerHTML = `<div class="gantt">${steps.map(([n, s0, w]) => `<div class="gr"><span>${n}</span><div class="gt"><i style="left:${s0 / tot * 100}%;width:${w / tot * 100}%">${w}주</i></div></div>`).join('')}<div class="gr"><span><b>오픈</b></span><div class="gt"><em style="left:calc(100% - 2px)"></em></div></div></div><p class="mute small">약 ${tot}주 · 집기 제작은 가장 오래 걸리는 집기(${B.lead}주) 기준, 마감 공사는 면적 기준이에요.</p>`;
}

/* ============================== 4 추천 배치 — 사례 비교 ============================== */
let CASES = null;
async function loadCases() {
  if (CASES) return CASES;
  try { const idx = await (await fetch('layouts/index.json')).json(); CASES = (await Promise.all(idx.map(async (x) => { try { const L = await (await fetch('layouts/' + x.file)).json(); return { name: x.name, url: L.source && L.source.url, W: L.W, H: L.H, items: L.fixtures }; } catch (e) { return null; } }))).filter(Boolean); }
  catch (e) { CASES = []; }
  return CASES;
}
function caseMetrics(W, H, items) {
  const its = items.filter((o) => o.type !== 'block' && o.type !== 'ignore' && o.type !== 'partition'), area = W * H;
  const occ = its.reduce((s2, o) => s2 + o.w * (o.shape === 'round' ? o.w : o.d), 0) / area * 100;
  return { area, n: its.length, dens: its.length / area * 100, occ, cases: its.filter((o) => /쇼케이스|case/i.test(o.name || o.label || '') || o.disp === 'case').length };
}
async function renderCases() {
  const box = $('#lyCases'), v = curV(); if (!box || !v) return;
  const cs = await loadCases(), me = caseMetrics(v.plan.W, v.plan.H, v.plan.items);
  const rows = cs.map((c) => ({ ...c, m: caseMetrics(c.W, c.H, c.items) }));
  const avg = rows.length ? rows.reduce((s2, r) => s2 + r.m.dens, 0) / rows.length : 0;
  box.innerHTML = `<h3>사례 비교 <span class="mute small" style="font-weight:400">— 실제 매장 평면 재작도 (ArchDaily, 출처·신뢰도는 링크)</span></h3>
    <table class="mini bdt"><tr><th></th><th>면적</th><th>집기 수</th><th>집기 밀도 (100㎡당)</th><th>바닥 점유율</th></tr>
    <tr class="cur"><td><b>${esc(v.name)}</b></td><td class="num">${me.area.toFixed(0)}㎡</td><td class="num">${me.n}</td><td class="num">${me.dens.toFixed(1)}</td><td class="num">${me.occ.toFixed(0)}%</td></tr>
    ${rows.map((r) => `<tr><td>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a>` : esc(r.name)}</td><td class="num">${r.m.area.toFixed(0)}㎡</td><td class="num">${r.m.n}</td><td class="num">${r.m.dens.toFixed(1)}</td><td class="num">${r.m.occ.toFixed(0)}%</td></tr>`).join('')}</table>
    <p class="mute small">${rows.length ? `내 안의 집기 밀도는 사례 평균(${avg.toFixed(1)})의 <b>${(me.dens / Math.max(0.01, avg)).toFixed(2)}배</b>예요. 가격대 ${TIER[curTier()].ko}의 밀도 배수(×${(1 / TIER[curTier()].perMul).toFixed(2)})가 사례와 맞는지 보는 근거로 쓰세요. 사례는 3곳뿐이라 참고용이에요.` : '사례 평면을 불러오지 못했어요.'}</p>`;
}

/* ============================== 내보내기 — 한 장 제안서 ============================== */
$('#expBtn').addEventListener('click', (e) => { e.stopPropagation(); const m = $('#expMenu'); m.hidden = !m.hidden; $('#expBtn').setAttribute('aria-expanded', String(!m.hidden)); });
document.addEventListener('click', () => { $('#expMenu').hidden = true; $('#expBtn').setAttribute('aria-expanded', 'false'); });
function exportData() {
  const d = ST.brand, v = curV(), A = curArch(), tier = curTier();
  return { generated: new Date().toISOString(), brand: d ? { name: d.brand, concept: d.concept, summary: d.summary, mood: d.mood } : null,
    tier, concept: ST.concept ? { axes: ST.concept.axes, source: ST.concept.src, archetype: A ? A.ko : null } : null,
    value_strategy: d ? { weights: vwNow(d), placement: d.vstrat || 'auto' } : null,
    categories: d ? d.categories.filter((c) => c.on).map((c) => { const vv = valueOf(c, d); return { name: c.name, display: c.display, weight: c.weight, price: [c.price_min || 0, c.price_max || 0], value: vv.score, grade: vv.grade, factors: vv.f, value_note: c.value_note || '' }; }) : [],
    layout: v ? { name: v.name, W: v.plan.W, H: v.plan.H, items: v.plan.items.filter((o) => o.type !== 'ignore').map((o) => ({ name: o.name, type: o.type, disp: o.disp || null, role: o.role || null, x: o.x, y: o.y, w: o.w, d: o.d, products: o.products || [] })) } : null,
    materials: A ? (() => { const M = matNow(); return { floor: M.floor.ko, wall: M.wall.ko, fix: M.fix.ko, accent: M.accent.ko, palette: A.palette, light: A.light }; })() : null,
    budget: v ? (() => { const b = budCalc(v.plan); return { total: b.total, fixtures: b.fix, finish: b.finish, monthly_revenue: Math.round(b.rev), payback_months: isFinite(b.pay) ? +b.pay.toFixed(1) : null, assumptions: BS.inp }; })() : null,
    agents: ['space-planning-agent', 'material-styling-agent', 'management-cost-agent'] };
}
function onBudgetDefaults() { const D = BUD_DEF[curTier()]; BS.inp = { visit: D.visit, conv: D.conv, aov: budAov() || D.aov, margin: 50, rent: 0, labor: D.labor }; BS.tier = curTier(); }
$('#expProposal').addEventListener('click', () => {
  if (!BS.tier) onBudgetDefaults();
  const X = exportData(), v = curV(), A = curArch(), cv = document.querySelector('.slide.on canvas');
  const img = cv ? cv.toDataURL('image/png') : null, b = X.budget;
  $('#proposal').innerHTML = `<div class="pp">
    <header><p>VMA 공간 제안서 · ${new Date().toLocaleDateString('ko-KR')}</p><h1>${esc(X.brand ? X.brand.name : '프로젝트')}</h1><h2>${esc(X.brand && X.brand.concept || '')}</h2></header>
    <div class="ppgrid">
      <section><h3>콘셉트</h3><p><b>${A ? A.ko : '—'}</b> · ${TIER[X.tier].ko} 가격대</p><p>${A ? A.line : ''}</p>${A ? `<div class="pal">${A.palette.map(([c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join('')}</div>` : ''}
        <h3>상품 가치</h3><table>${X.categories.sort((p, q) => q.value - p.value).map((c) => `<tr><td><b>${c.grade}</b></td><td>${esc(c.name)}</td><td>${c.value}</td><td>${esc(VG_KO[c.grade])}</td></tr>`).join('')}</table></section>
      <section><h3>추천 배치 · ${esc(v ? v.name : '')}</h3>${img ? `<img src="${img}" alt="배치 평면">` : '<p>추천 배치 탭을 한 번 열면 평면이 들어가요.</p>'}
        ${X.materials ? `<h3>무드 · 자재</h3><p>바닥 ${X.materials.floor} · 벽 ${X.materials.wall} · 집기 ${X.materials.fix} · 포인트 ${X.materials.accent} · 조명 ${X.materials.light}</p>` : ''}</section>
    </div></div>`;
  document.body.classList.add('pp-print'); window.print(); setTimeout(() => document.body.classList.remove('pp-print'), 500);
});
// 배치 추천에 넘기는 목록: 상품군 비중만큼 (보조 2 · 보통 4 · 주력 6칸), 대표 상품군은 첫 칸이 VP
// 예시 상품이 모자라면 돌려 쓴다 (같은 상품을 여러 면에)
const brandProducts = () => {
  if (!ST.brand) return [];
  const out = [];
  for (const c of ST.brand.categories.filter((q) => q.on)) {
    const n = c.weight * 2, ex = c.examples || [];
    for (let j = 0; j < n; j++) out.push({ name: ex.length ? ex[j % ex.length] : (n > 1 ? `${c.name} ${j + 1}` : c.name), category: c.name, display: c.display, hero: c.hero && j === 0, top: c.weight === 3, price: repPrice(c), vscore: valueOf(c, ST.brand).score, vgrade: valueOf(c, ST.brand).grade, vexp: valueOf(c, ST.brand).f.v_experience });
  }
  return out;
};
const catPhoto = (name) => { const c = ST.brand && ST.brand.categories.find((q) => q.name === name); return c && c.photo ? c.photo : null; };

/* ============================== 3 추천 배치 — 탭 열기 ============================== */
const lyMode = () => 'value'; // 동선 기준 추천은 화면에서 뺐다 (recommendAll의 동선 분기는 남아 있음)
const recSig = () => JSON.stringify([ST.brand && ST.brand.vstrat, ST.space ? planSnap(ST.space) : '', curTier(), lyMode(), curArch() ? curArch().key : '', brandProducts().map((p) => [p.name, p.category, p.display, p.hero, p.price, p.vscore])]);
function makeRecommendations() {
  if (!ST.concept && ST.brand) ST.concept = { ...conceptGuess(), pick: null, sig: ccSig() }; // 콘셉트를 열어 보지 않아도 원형을 적용
  const keep = false; // 구조(벽 · 기둥 · 가벽)만 남기고 추천 — 원래 집기는 ‘내 배치 (원본)’ 안으로 따로 남는다
  ST.variants = recommendAll(ST.space, brandProducts(), keep, curTier(), lyMode()); ST.vSeq = 3;
  if (ST.space.items.filter((o) => BROWSE.has(o.type)).length >= 3) { ST.variants.unshift({ name: '내 배치 (원본)', plan: clone(ST.space), undo: [], redo: [], res: null, style: 'mine' }); ST.vSeq = 4; } // 디자이너가 둔 배치 그대로 — 추천안과 비교
  ST.cur = Math.max(0, ST.variants.findIndex((v) => v.rec)); ST.recFor = recSig(); ED.sel = null; // 가격대에 맞는 안을 먼저 보여 줌
  ST.plan = ST.variants[ST.cur].plan; ST.dirty = true; ST.lastRes = null;
}
function onLayoutShown() {
  const st = layoutStage();
  if (st === 'check') { ST.plan = ST.space; ST.dirty = true; v3Stop(); requestAnimationFrame(drawPlan); return; }
  if (st !== 'layout') { v3Stop(); return; }
  const touched = ST.variants && ST.variants.some((v) => v.undo.length);
  if (!ST.variants || (ST.recFor !== recSig() && !touched)) makeRecommendations();
  $('#lyStale').hidden = !(ST.variants && ST.recFor !== recSig());
  ST.plan = ST.variants[ST.cur].plan;
  const prods = brandProducts();
  const KK = curKit(); $('#lyName').textContent = `${ST.name}${ST.brand ? ' · ' + ST.brand.brand : ''}${KK ? ` · ${KK.ko} 집기 키트 — ${KK.line}` : ''}`;
  edRender(); renderSlides(); v3Apply();
}
$('#lyRedo').addEventListener('click', () => { makeRecommendations(); onLayoutShown(); });
$('#lyEdit').addEventListener('click', () => { const on = $('#edTools').hidden; if (on && V3.on) { V3.on = false; v3Apply(); } $('#edTools').hidden = !on; $('#lyEdit').classList.toggle('on', on); $('#lyEdit').textContent = on ? '고치기 닫기' : '집기 고치기'; edRender(); });
/* 3 추천 배치 — 3D 아이소 뷰 (기본) · 평면(편집) 전환. 색 · 조명 · 바닥은 콘셉트 원형과 가격대 자재를 따른다 */
const V3 = { on: true, mod: null, cam: 'iso', t: 0 };
function v3Style() {
  const A = curArch(), k = A && /(\d{4})K/.exec(A.light || ''), M = matNow(), K = curKit();
  return { palette: K ? K.palette : A ? A.palette.map((p) => p[0]) : null, kelvin: K ? K.kelvin : k ? +k[1] : 3000, kit: K ? K.key : null, floorKind: M.floor.kind, wallKind: M.wall.kind, fixKind: M.fix.kind, accentKind: M.accent.kind, lux: A && A.key === 'sanctuary' ? 0.75 : 0.95,
    mat: { floor: M.floor.hex, wall: M.wall.hex, fix: M.fix.hex, accent: M.accent.hex, glassAccent: M.accent.key === 'glass' || M.accent.kind === 'glass' } };
}
function v3Stop() { if (V3.mod) V3.mod.stop(); }
async function v3Apply() { // 보기 방식에 맞춰 3D 판 / 평면 캔버스를 보이고, 3D면 지금 배치안을 다시 짓는다
  const on = V3.on && !!curV();
  $('#ly3d').hidden = !on; $('#ecv').hidden = on; $('#edHint').hidden = on;
  document.querySelectorAll('#lyView button').forEach((b) => b.classList.toggle('on', (b.dataset.v === '3d') === V3.on));
  if (!on || $('#layout').hidden) { v3Stop(); if (!on) edRender(); return; }
  try {
    if (!V3.mod) V3.mod = await import('./viz3d.js?v=20261208b');
    V3.mod.mount($('#ly3d')); V3.mod.show(curV().plan, v3Style(), V3.cam); V3.mod.start();
  } catch (e) { console.error(e); $('#ly3d').hidden = true; $('#ecv').hidden = false; $('#edHint').hidden = false; V3.on = false; }
}
function v3Queue() { if (!V3.on || !V3.mod || $('#layout').hidden) return; clearTimeout(V3.t); V3.t = setTimeout(v3Apply, 150); }
$('#lyView').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; V3.on = b.dataset.v === '3d'; if (V3.on && !$('#edTools').hidden) $('#lyEdit').click(); v3Apply(); });
$('#ly3d').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !V3.mod) return;
  if (b.id === 'v3Save') { const u = V3.mod.snapshot(); if (u) { const a = document.createElement('a'); a.href = u; a.download = `${(ST.brand && ST.brand.brand) || 'vma'}_${(curV() && curV().name) || '배치'}_3d.png`; a.click(); } return; }
  V3.cam = b.dataset.cam; V3.mod.setView(V3.cam); $('#ly3d').querySelectorAll('[data-cam]').forEach((x) => x.classList.toggle('on', x === b));
});
/* 3 추천 배치 — AI 예상 이미지: 입구 시점 3D 화면 → 서버(/vma/render) → 실사 예상 이미지 */
const AR = { busy: false, list: [] };
function arJpeg(png, maxW = 1024) { // 3D 화면 PNG → 4:3 JPEG (요청 크기 줄이기)
  return new Promise((ok, no) => { const im = new Image(); im.onload = () => { const W = Math.min(maxW, im.width), H = Math.round(W * 3 / 4 / 16) * 16, c = document.createElement('canvas'); c.width = W; c.height = H;
    const sh = Math.min(im.height, im.width * 3 / 4), sy = (im.height - sh) / 2; c.getContext('2d').drawImage(im, 0, sy, im.width, sh, 0, 0, W, H); ok({ url: c.toDataURL('image/jpeg', 0.88), w: W, h: H }); }; im.onerror = no; im.src = png; });
}
function arRender() {
  $('#arList').innerHTML = AR.list.map((r, i) => `<figure><div class="pair"><img src="${r.image}" alt="AI 예상 이미지 ${i + 1}"><img class="src" src="${r.src}" alt="원래 3D 화면"></div>
    <figcaption><span>${esc(r.name)}</span><a href="${r.image}" download="${esc(r.file)}">저장</a></figcaption></figure>`).join('');
}
$('#arGo').addEventListener('click', async () => {
  const V = curV(); if (!V || AR.busy) return;
  const msg = (t) => { $('#arMsg').textContent = t; };
  if (!V3.on) { V3.on = true; if (!$('#edTools').hidden) $('#lyEdit').click(); await v3Apply(); }
  if (!V3.mod) { msg('3D 화면을 열 수 없어서 예상 이미지를 만들 수 없어요.'); return; }
  AR.busy = true; $('#arGo').disabled = true; msg('입구 시점 3D 화면을 찍고, AI가 실사 이미지로 다시 그리는 중이에요 (20~60초)');
  try {
    const prev = V3.cam; V3.mod.setView('entry'); const png = V3.mod.snapshot(); V3.mod.setView(prev);
    const shot = await arJpeg(png), d = ST.brand || {}, M = matNow(), A = curArch(), K = curKit();
    const mt = (k) => [M[k].ko, M[k].spec].filter(Boolean).join(', ');
    const r = await fetch('/vma/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: shot.url, w: shot.w, h: shot.h, brand: d.brand, concept: d.concept, mood: d.mood,
      materials: { floor: mt('floor'), wall: mt('wall'), fix: mt('fix'), accent: mt('accent') }, light: K ? `${K.kelvin}K` : A ? A.light : '' }) });
    if (r.status === 404 || r.status === 405) throw new Error('AI 예상 이미지는 VMA 서버에서만 동작해요.');
    const res = await r.json(); if (!r.ok || res.error) throw new Error(res.error || '예상 이미지를 만들지 못했어요');
    const name = `${d.brand || 'VMA'} · ${V.name || '배치안'}`;
    AR.list.unshift({ image: res.image, src: shot.url, name, file: `${d.brand || 'vma'}_${V.name || '배치'}_AI예상.${res.image.startsWith('data:image/png') ? 'png' : 'jpg'}` }); AR.list = AR.list.slice(0, 6);
    arRender(); msg('왼쪽 아래 작은 그림이 원래 3D 화면이에요. 집기를 고친 뒤 다시 누르면 새 이미지가 추가돼요.');
  } catch (err) { msg(err.message || String(err)); }
  AR.busy = false; $('#arGo').disabled = false;
});
function assignHtml(P) {
  const its = P.items.filter((o) => o.products && o.products.length);
  if (!its.length) return '';
  const ord = { VP: 0, PP: 1, IP: 2 };
  const cats = (o) => (ST.brand ? ST.brand.categories.filter((c) => o.name.includes(c.name)) : []);
  return `<div class="assign"><b>집기에 올린 상품군</b>${[...its].sort((a, b) => (ord[a.role] ?? 3) - (ord[b.role] ?? 3)).map((o) => `<div><i style="background:${ROLE_COLOR[o.role] || ROLE_COLOR.IP}"></i><span>${esc(o.name)}</span><span class="thumbs">${cats(o).map((c) => (c.photo ? `<img src="${esc(c.photo.src)}" alt="${esc(c.name)}" title="${esc(c.name)}" referrerpolicy="no-referrer" onerror="this.remove()">` : '')).join('')}</span></div>`).join('')}</div>`;
}

/* ============================== 시작 ============================== */
async function openUrl(u) { // 같은 서버에 있는 도면을 주소로 열기: ?model=samples/sample_store.dxf
  msg('모델을 불러오는 중이에요…');
  try { const r = await fetch(u); if (!r.ok) throw new Error('모델 파일을 불러오지 못했어요'); await openBuffer(await r.arrayBuffer(), decodeURIComponent(u.split('/').pop().split('?')[0])); }
  catch (e) { fail(e); }
}
// 예시 프로젝트: 브랜드 · 가치 · 콘셉트 · 빈 도면 · 예산 가정 · MP 머리 정보를 한 번에 채운다 (?example=aesop)
async function openExample(key) {
  const r = await fetch(`samples/${key}_example.json`); if (!r.ok) throw new Error('예시 파일이 없어요');
  const X = await r.json();
  ST.brand = X.brand; ST.brand.matBusy = false; if (ST.brand.matAI) ST.brand.matSig = ccSig(); ST.concept = { ...X.concept, sig: ccSig() }; renderBrand();
  $('#brName').value = X.brand.brand; $('#brConcept').value = X.brand.concept;
  await openUrl('samples/' + X.space); ST.spaceOk = true;
  makeRecommendations();
  for (const m of X.moves || []) { const it = ST.variants[m.v] && ST.variants[m.v].plan.items.find((o) => o.name === m.name); if (it) Object.assign(it, m.set); }
  ST.plan = ST.variants[ST.cur].plan;
  BS.inp = { ...X.budget }; BS.unit = {}; BS.tier = curTier(); BS.aovAuto = true;
  Object.assign(MPS.head, X.mpHead); MPS.sig = '';
}
if (new URLSearchParams(location.search).has('example')) openExample(new URLSearchParams(location.search).get('example')).then(() => showTab((location.hash || '#brand').slice(1), false)).catch((e) => brMsg(e.message, true));
else if (new URLSearchParams(location.search).has('model')) openUrl(new URLSearchParams(location.search).get('model')).then(() => showTab((location.hash || '#layout').slice(1), false));
else if (new URLSearchParams(location.search).has('sample')) openSample().then(() => { ST.spaceOk = true; }).then(() => showTab((location.hash || '#layout').slice(1), false));
else showTab((location.hash || '#brand').slice(1), false); // 예시 바로 보기 링크: ?sample#layout
window.__vma = ST; // 디버그용 (개발자 도구에서 상태 보기)
