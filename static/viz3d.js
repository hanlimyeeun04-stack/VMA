// 추천 배치 → 3D 공간 보기 (Three.js)
// 평면(x 오른쪽, y 아래=입구 쪽 남)을 그대로 세운다: 평면 x → 3D x, 평면 y → 3D z, 높이 → 3D y
// 집기 모양은 진열 방식(disp)별로 간단한 매스 + 상품(작은 병)으로, 색 · 조명은 콘셉트 원형의 팔레트와 색온도를 따른다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const CEIL = 3.2, WALL_T = 0.15;
let R = null; // { renderer, scene, camera, controls, root, el, raf, P }

const kelvin = (k) => (k <= 2800 ? 0xffd2a1 : k <= 3200 ? 0xffe0bd : k <= 3700 ? 0xffecd9 : 0xf4f7ff);
const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
const lum = (c) => { const x = new THREE.Color(c); return 0.299 * x.r + 0.587 * x.g + 0.114 * x.b; };

export function mount(el) {
  if (R && R.el === el) return;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 0.5; controls.maxDistance = 60;
  // 주변 반사: 실내 스튜디오 환경맵 (금속 · 유리 · 광택 마감이 실제처럼 비친다)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
  R = { renderer, scene, camera, controls, root: null, el, raf: 0, P: null, post: null, dirty: true };
  controls.addEventListener('change', () => { R.dirty = true; });
  new ResizeObserver(() => resize()).observe(el);
  resize();
  initPost(R);
}
// 후처리: 구석 · 집기 밑 접촉 그림자(GTAO) + 톤 매핑 — 못 불러오면 그냥 그린다
async function initPost(r) {
  try {
    const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/GTAOPass.js'), import('three/addons/postprocessing/OutputPass.js')]);
    const w = r.el.clientWidth || 600, h = r.el.clientHeight || 400;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    const comp = new EffectComposer(r.renderer, rt);
    comp.addPass(new RenderPass(r.scene, r.camera));
    const ao = new GTAOPass(r.scene, r.camera, w, h);
    ao.blendIntensity = 1;
    ao.updateGtaoMaterial({ radius: 0.7, distanceExponent: 1.2, thickness: 1.5, scale: 1.6, samples: 16 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    comp.addPass(ao); comp.addPass(new OutputPass());
    r.post = comp; r.ao = ao; resize(); r.dirty = true;
  } catch (e) { console.warn('3D 후처리 없이 그림', e); }
}
function resize() {
  if (!R) return; const w = R.el.clientWidth || 600, h = R.el.clientHeight || 400;
  R.renderer.setSize(w, h, false); R.camera.aspect = w / h; R.camera.updateProjectionMatrix();
  if (R.post) { R.post.setPixelRatio(Math.min(1.5, R.renderer.getPixelRatio())); R.post.setSize(w, h); } // 후처리는 1.5배까지 (휴대폰 부담)
  R.dirty = true;
}
const draw = () => (R.post ? R.post.render() : R.renderer.render(R.scene, R.camera));
function loop() { R.raf = requestAnimationFrame(loop); R.controls.update(); if (R.dirty) { R.dirty = false; draw(); } }
export function start() { if (R && !R.raf) { R.dirty = true; loop(); } }
export function stop() { if (R && R.raf) { cancelAnimationFrame(R.raf); R.raf = 0; } }
export const quality = () => ({ ao: !!(R && R.ao) }); // 점검용
export const snapshot = () => (R ? (draw(), R.renderer.domElement.toDataURL('image/png')) : null);

function clear() {
  if (!R.root) return;
  R.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
  R.scene.remove(R.root); R.root = null;
}

// ---------- 재질 텍스처 (캔버스로 직접 그림 · 이음매 없이 반복) ----------
// 바닥 · 벽 · 집기 몸체를 AI가 고른 소재 종류(kind)에 맞춰: 원목 결, 타일 줄눈, 석재 결, 콘크리트 얼룩, 금속 헤어라인 …
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const css = (c, a = 1) => { const x = new THREE.Color(c); return `rgba(${Math.round(x.r * 255)},${Math.round(x.g * 255)},${Math.round(x.b * 255)},${a})`; };
const shade = (c, k) => new THREE.Color(c).lerp(new THREE.Color(k < 0 ? 0x000000 : 0xffffff), Math.abs(k));
const N = 512;
function cv() { const c = document.createElement('canvas'); c.width = c.height = N; return [c, c.getContext('2d')]; }
function wrap(g, fn) { for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) { g.save(); g.translate(dx, dy); fn(); g.restore(); } }
function blotch(g, r, n, rad, a, dark = 0.5) { // 큰 얼룩 (회벽 · 콘크리트 · 석재 바탕)
  const P = []; for (let k = 0; k < n; k++) P.push([r() * N, r() * N, rad * (0.4 + r()), a * (0.4 + r() * 0.6), r() < dark]);
  wrap(g, () => { for (const [x, y, rr, aa, d] of P) { const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, d ? `rgba(0,0,0,${aa})` : `rgba(255,255,255,${aa})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2); } });
}
function speck(g, r, n, a, sz = 2) { for (let k = 0; k < n; k++) { g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${a * r()})` : `rgba(255,255,255,${a * r()})`; g.fillRect(r() * N, r() * N, sz, sz); } }
function grainLines(g, r, x0, y0, w, h, n, col, vertical = false) { // 나뭇결
  for (let k = 0; k < n; k++) {
    const o = r() * (vertical ? w : h), f = 0.008 + r() * 0.02, amp = 1 + r() * 3, ph = r() * 6;
    g.strokeStyle = css(col, 0.06 + r() * 0.12); g.lineWidth = 0.6 + r() * 1.6; g.beginPath();
    for (let t = 0; t <= (vertical ? h : w); t += 8) { const q = o + Math.sin(t * f + ph) * amp + Math.sin(t * f * 3.1 + ph) * amp * 0.3; vertical ? g.lineTo(x0 + q, y0 + t) : g.lineTo(x0 + t, y0 + q); }
    g.stroke();
  }
}
function veins(g, r, n, col, a) { // 석재 결
  wrap(g, () => { const rr = seeded(7); for (let k = 0; k < n; k++) { g.strokeStyle = css(col, a * (0.4 + rr() * 0.6)); g.lineWidth = 0.6 + rr() * 1.8; g.beginPath(); let x = rr() * N, y = rr() * N; g.moveTo(x, y); for (let q = 0; q < 9; q++) { x += rr() * 70 - 25; y += rr() * 36 - 18; g.lineTo(x, y); } g.stroke(); } });
}
function grid(g, cw, ch, col, lw, stagger = false) { g.fillStyle = col; for (let y = 0; y < N; y += ch) { g.fillRect(0, y, N, lw); const off = stagger && (y / ch) % 2 ? cw / 2 : 0; for (let x = off % cw; x < N; x += cw) g.fillRect(x, y, lw, ch); } }
function tiles(g, r, base, cw, ch, vary, stagger = false) { for (let y = 0; y < N; y += ch) { const off = stagger && (y / ch) % 2 ? cw / 2 : 0; for (let x = -cw; x < N + cw; x += cw) { g.fillStyle = css(shade(base, (r() - 0.5) * vary)); g.fillRect(x + off, y, cw, ch); } } }
function toTex(c, rep = [1, 1]) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.repeat.set(...rep); return t; }

// face: 'floor' (512px = 3m) · 'wall' (512px = 2.5m) · 'fix' (면 하나에 한 장)
function surfTex(face, kind, base) {
  const [c, g] = cv(), r = seeded(face === 'floor' ? 11 : face === 'wall' ? 23 : 37), dark = shade(base, -0.45), lite = shade(base, 0.35);
  g.fillStyle = css(base); g.fillRect(0, 0, N, N);
  if (kind === 'wood') {
    if (face === 'floor') { const ph = 48; for (let y = 0; y < N; y += ph) { let x = -r() * 300; while (x < N) { const L = 180 + r() * 260; g.fillStyle = css(shade(base, (r() - 0.5) * 0.16)); g.fillRect(x, y, L, ph); grainLines(g, r, x, y, L, ph, 9, dark); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x + L - 1, y, 1.5, ph); x += L; } g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, y + ph - 1.5, N, 1.5); } }
    else if (face === 'wall') { const sw = 32; for (let x = 0; x < N; x += sw) { g.fillStyle = css(shade(base, (r() - 0.5) * 0.14)); g.fillRect(x, 0, sw, N); grainLines(g, r, x, 0, sw, N, 5, dark, true); g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x + sw - 3, 0, 3, N); } }
    else { grainLines(g, r, 0, 0, N, N, 60, dark); blotch(g, r, 8, 120, 0.05); }
  } else if (kind === 'tile') { const s = face === 'wall' ? 64 : 128; tiles(g, r, base, s, s, 0.06); speck(g, r, 3000, 0.05); grid(g, s, s, css(shade(base, -0.18)), 3); }
  else if (kind === 'terrazzo') { blotch(g, r, 10, 140, 0.04); for (let k = 0; k < 1500; k++) { const cols = [dark, lite, shade(base, -0.25), new THREE.Color(0x8a7d6a), new THREE.Color(0xf3efe8)]; g.fillStyle = css(cols[k % 5], 0.55 + r() * 0.4); g.beginPath(); const x = r() * N, y = r() * N, rr = 1 + r() * 5; g.ellipse(x, y, rr, rr * (0.5 + r() * 0.5), r() * 3, 0, 7); g.fill(); } grid(g, 256, 256, 'rgba(0,0,0,0.12)', 2); }
  else if (kind === 'stone') { tiles(g, r, base, face === 'wall' ? 256 : 256, face === 'wall' ? 128 : 256, 0.08, face === 'wall'); blotch(g, r, 14, 120, 0.05); veins(g, r, 18, dark, 0.22); veins(g, r, 10, lite, 0.25); speck(g, r, 2500, 0.05); if (face !== 'fix') grid(g, 256, face === 'wall' ? 128 : 256, 'rgba(0,0,0,0.22)', 2, face === 'wall'); }
  else if (kind === 'concrete') { blotch(g, r, 40, 110, 0.07); speck(g, r, 9000, 0.08); if (face === 'wall') { grid(g, 256, 256, 'rgba(0,0,0,0.12)', 2); g.fillStyle = 'rgba(0,0,0,0.35)'; for (let y = 64; y < N; y += 128) for (let x = 64; x < N; x += 128) { g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill(); } } else if (face === 'floor') grid(g, 512, 512, 'rgba(0,0,0,0.10)', 2); }
  else if (kind === 'carpet') { speck(g, r, 30000, 0.09, 1.5); blotch(g, r, 12, 90, 0.035); }
  else if (kind === 'metal') { for (let k = 0; k < 900; k++) { g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${0.03 * r()})` : `rgba(255,255,255,${0.05 * r()})`; face === 'wall' ? g.fillRect(r() * N, 0, 1, N) : g.fillRect(0, r() * N, N, 1); } if (face === 'wall') { g.fillStyle = 'rgba(0,0,0,0.35)'; for (let x = 0; x < N; x += 205) g.fillRect(x, 0, 2, N); } }
  else if (kind === 'plaster') { blotch(g, r, 60, 90, 0.06, 0.55); speck(g, r, 5000, 0.03); }
  else if (kind === 'fabric') { for (let k = 0; k < N; k += 3) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(0, k, N, 1); g.fillRect(k, 0, 1, N); } speck(g, r, 6000, 0.05); }
  else { blotch(g, r, 30, 120, 0.025); speck(g, r, 3000, 0.02); } // paint · lacquer · glass: 거의 민무늬
  return toTex(c);
}
const ROUGH = { wood: 0.6, tile: 0.28, terrazzo: 0.32, stone: 0.38, concrete: 0.7, carpet: 0.97, metal: 0.32, plaster: 0.92, paint: 0.88, lacquer: 0.22, glass: 0.08, fabric: 0.95 };

/**
 * P: 배치안 평면 { W, H, items, doors }
 * S: 스타일 { palette: ['#hex', ...], kelvin, floorKind: 'wood'|'terrazzo'|'tile', label(it) → 표시 이름, lux: 0.5–1.2 }
 */
export function show(P, S, view = 'entry') {
  if (!R) return; clear(); R.P = P; R.walls = [];
  const root = new THREE.Group(); R.root = root; R.scene.add(root);
  const pal = (S.palette && S.palette.length ? S.palette : ['#EFE8DA', '#8A6A4A', '#2B2B2B']).map((c) => new THREE.Color(c));
  // 밝은 색 = 벽, 중간 = 원목 집기, 가장 어두운 = 포인트 · 프레임
  const byL = [...pal].sort((a, b) => lum(b) - lum(a));
  const Mt = S.mat || {}; // 콘셉트 탭에서 고른 소재가 있으면 그 색을 쓴다
  const cWall = Mt.wall ? new THREE.Color(Mt.wall) : byL[0], cWood = Mt.fix ? new THREE.Color(Mt.fix) : byL[Math.min(1, byL.length - 1)], cDark = byL[byL.length - 1], cAccent = Mt.accent ? new THREE.Color(Mt.accent) : pal[pal.length - 1];
  const light = kelvin(S.kelvin || 3000);
  R.scene.background = mix(cDark, 0x000000, 0.6); R.scene.fog = new THREE.Fog(R.scene.background, 18, 60);

  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, envMapIntensity: 0.12, ...o });
  // 벽 · 집기 몸체: 소재 종류에 맞는 텍스처 (색은 텍스처에 구워 넣고 재질 색은 흰색)
  const kW = S.wallKind || 'paint', kF = S.fixKind || 'wood';
  const metalF = kF === 'metal', metalW = kW === 'metal';
  const mWall = M(0xffffff, { map: surfTex('wall', kW, cWall), roughness: ROUGH[kW] ?? 0.9, metalness: metalW ? 0.55 : 0, envMapIntensity: metalW ? 0.8 : 0.1 });
  const mWood = M(0xffffff, { map: surfTex('fix', kF, cWood), roughness: ROUGH[kF] ?? 0.6, metalness: metalF ? 0.7 : 0, envMapIntensity: metalF ? 0.9 : kF === 'lacquer' || kF === 'glass' ? 0.35 : 0.12 });
  const mDark = M(cDark, { roughness: 0.5 }), mAcc = M(cAccent, { roughness: S.accentKind === 'metal' ? 0.28 : 0.4, metalness: S.accentKind === 'metal' ? 0.85 : 0.3, envMapIntensity: S.accentKind === 'metal' ? 1.1 : 0.5 });
  const mGlass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transmission: 0.9, transparent: true, opacity: 0.25, thickness: 0.01 });
  const mStone = M(mix(cWall, 0x9a9a9a, 0.35), { roughness: 0.9 });
  const mWhite = M(0xf3f1ec, { roughness: 0.3 });
  const mBottle = [M(0x6b3a17, { roughness: 0.25, metalness: 0.05 }), M(0x4a2a12, { roughness: 0.25 }), M(0xd9d2c4, { roughness: 0.4 })]; // 호박색 약병 · 크림색 튜브
  const box = (w, h, d, m, x, y, z, cast = true) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; root.add(o); return o; };
  const cyl = (r, h, m, x, y, z, seg = 32) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; root.add(o); return o; };
  const bottles = (x0, z0, w, d, y, n, rot = 0) => { // 집기 위 상품: 줄 세운 작은 병
    const cols = Math.max(1, Math.min(n, Math.floor(w / 0.09))), rows = Math.max(1, Math.min(3, Math.ceil(n / cols)));
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols && r * cols + k < n; k++) {
      const u = -w / 2 + (k + 0.5) * (w / cols), v = -d / 2 + (r + 0.5) * (d / rows), h = 0.12 + ((k * 7 + r * 3) % 4) * 0.025;
      const [dx, dz] = rot ? [v, u] : [u, v];
      const b = cyl(0.03, h, mBottle[(k + r) % 3], x0 + dx, y + h / 2, z0 + dz, 12); b.castShadow = false;
    }
  };

  // ---------- 상품 종류별 상품 모양 (키트) ----------
  const KITC = { eye: [0x111111, 0x6b4a2e, 0xc8c2b8, 0x2f3b45], case: [0xff3e6c, 0xffd23f, 0x3a6bff, 0x18c29c, 0x111111, 0xf5f5f5, 0xb38cff], health: [0xa3141d, 0x7a0f16, 0x2a1a12, 0xc9a45c], beauty: [0x3f6b45, 0x86ad6e, 0xf0ede4, 0xc9b48f, 0x2f5d3a] };
  const matCache = {}; const Mc = (hex, o = {}) => (matCache[hex + JSON.stringify(o)] ||= M(hex, { roughness: 0.35, ...o }));
  const grp = (x, y, z, rot = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot; root.add(g); return g; };
  const gbox = (g, w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = false; o.receiveShadow = true; g.add(o); return o; };
  const glasses = (g, x, y, z, col, s = 1) => { // 안경: 두 렌즈 + 브리지 + 다리
    const fm = Mc(col, { metalness: 0.3 }), lm = Mc(0x222a30, { roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.85 });
    for (const sx of [-1, 1]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.026 * s, 0.005 * s, 6, 18), fm); r.position.set(x + sx * 0.032 * s, y + 0.026 * s, z); g.add(r); const l = new THREE.Mesh(new THREE.CircleGeometry(0.024 * s, 16), lm); l.position.set(x + sx * 0.032 * s, y + 0.026 * s, z + 0.001); g.add(l); gbox(g, 0.004 * s, 0.004 * s, 0.11 * s, fm, x + sx * 0.058 * s, y + 0.03 * s, z - 0.055 * s); }
    gbox(g, 0.016 * s, 0.005 * s, 0.005 * s, fm, x, y + 0.036 * s, z);
  };
  const goods = (pt, x0, z0, w, d, y, n, rot = 0, seed = 0) => { // 집기 위 상품 — 상품 종류에 맞는 모양
    if (!pt || pt === 'apparel') return bottles(x0, z0, w, d, y, n, rot);
    const g = grp(x0, y, z0, rot ? Math.PI / 2 : 0), W2 = rot ? d : w, D2 = rot ? w : d, C = KITC[pt];
    if (pt === 'eye') { const cols = Math.max(1, Math.min(8, Math.floor(W2 / 0.2))), rows = Math.max(1, Math.min(2, Math.floor(D2 / 0.22))); for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) glasses(g, -W2 / 2 + (k + 0.5) * W2 / cols, 0, -D2 / 2 + (r + 0.5) * D2 / rows, C[(k + r + seed) % C.length]); return; }
    if (pt === 'case') { const cols = Math.max(1, Math.min(14, Math.floor(W2 / 0.11))), rows = Math.max(1, Math.min(3, Math.floor(D2 / 0.2))); for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const o = gbox(g, 0.078, 0.16, 0.012, Mc(C[(k * 3 + r + seed) % C.length]), -W2 / 2 + (k + 0.5) * W2 / cols, 0.085, -D2 / 2 + (r + 0.5) * D2 / rows); o.rotation.x = -0.25; } return; }
    if (pt === 'health') { const cols = Math.max(1, Math.min(10, Math.floor(W2 / 0.13))), rows = Math.max(1, Math.min(3, Math.floor(D2 / 0.16))); for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const u = -W2 / 2 + (k + 0.5) * W2 / cols, v = -D2 / 2 + (r + 0.5) * D2 / rows; if ((k + r + seed) % 3 === 0) { const j = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.1, 16), Mc(0x2a1a12, { roughness: 0.2 })); j.position.set(u, 0.05, v); g.add(j); gbox(g, 0.05, 0.015, 0.05, Mc(0xc9a45c, { metalness: 0.6 }), u, 0.107, v); } else gbox(g, 0.1, 0.13, 0.07, Mc(C[(k + r) % 2]), u, 0.065, v); } return; }
    if (pt === 'beauty') { const cols = Math.max(1, Math.min(12, Math.floor(W2 / 0.09))), rows = Math.max(1, Math.min(3, Math.ceil(n / cols))); for (let r = 0; r < rows; r++) for (let k = 0; k < cols && r * cols + k < Math.max(n, cols); k++) { const u = -W2 / 2 + (k + 0.5) * W2 / cols, v = -D2 / 2 + (r + 0.5) * D2 / rows, h = 0.1 + ((k * 5 + r) % 3) * 0.04, c = C[(k + r + seed) % C.length]; const b = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, h, 14), Mc(c, { roughness: 0.15 })); b.position.set(u, h / 2, v); g.add(b); const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 10), Mc(0xf2f0ea)); cap.position.set(u, h + 0.015, v); g.add(cap); } return; }
    bottles(x0, z0, w, d, y, n, rot);
  };
  const plant = (x, y, z, s = 1) => { // 잎 덩어리 여러 개 + 짧은 줄기
    const lm = [Mc(0x3f6b45, { roughness: 0.85 }), Mc(0x5f8f4e, { roughness: 0.85 }), Mc(0x2f4f35, { roughness: 0.85 }), Mc(0x4c7a3f, { roughness: 0.85 })];
    for (let k = 0; k < 11; k++) { const a = k * 2.39, rr = (0.05 + (k % 4) * 0.025) * s, dist = (0.04 + (k % 3) * 0.06) * s;
      const o = new THREE.Mesh(new THREE.IcosahedronGeometry(rr, 1), lm[k % 4]); o.position.set(x + Math.cos(a) * dist, y + (0.06 + (k % 5) * 0.06) * s, z + Math.sin(a) * dist); o.scale.y = 0.8; o.castShadow = true; root.add(o); } };
  const pot = (x, z, s = 1, m = null) => { const g = grp(x, 0, z); gc(g, 0.16 * s, 0.32 * s, m || mStone, 0, 0.16 * s, 0, 24, 0.12 * s); gc(g, 0.15 * s, 0.02, Mc(0x3a2c20, { roughness: 1 }), 0, 0.31 * s, 0, 24); plant(x, 0.3 * s, z, 1.6 * s); };
  const tree = (x, y, z, h = 1.8) => { // 줄기 + 가지 + 잎 구름
    const bark = Mc(0x5a4030, { roughness: 0.95 }), lm = [Mc(0x3f6b45, { roughness: 0.85 }), Mc(0x5f8f4e, { roughness: 0.85 }), Mc(0x2f4f35, { roughness: 0.85 }), Mc(0x6e9a55, { roughness: 0.85 })];
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, h, 10), bark); tr.position.set(x, y + h / 2, z); tr.castShadow = true; root.add(tr);
    for (let k = 0; k < 4; k++) { const a = k * 1.57 + 0.4, br = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.025, 0.55, 6), bark); br.position.set(x + Math.cos(a) * 0.16, y + h * 0.72 + k * 0.06, z + Math.sin(a) * 0.16); br.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7); root.add(br); }
    for (let k = 0; k < 26; k++) { const a = k * 2.39, rr = 0.12 + (k % 4) * 0.05, dist = 0.1 + (k % 5) * 0.11, yy = y + h * 0.78 + ((k * 7) % 9) * 0.07;
      const o = new THREE.Mesh(new THREE.IcosahedronGeometry(rr, 1), lm[k % 4]); o.position.set(x + Math.cos(a) * dist, yy, z + Math.sin(a) * dist); o.scale.y = 0.75; o.castShadow = true; root.add(o); } };
  const sign = (g, w, h, x, y, z) => { gb(g, w, h, 0.03, mDark, x, y, z); const t = gb(g, w * 0.6, h * 0.18, 0.005, mLed, x, y, z + 0.018, false); t.receiveShadow = false; };
  const stool = (x, z, h = 0.68, seat = mDark) => { const g = grp(x, 0, z); gc(g, 0.17, 0.04, seat, 0, h, 0, 24); for (let k = 0; k < 3; k++) { const a = k * 2.09, l = gm(g, new THREE.CylinderGeometry(0.011, 0.014, h, 8), mMetal, Math.cos(a) * 0.12, h / 2, Math.sin(a) * 0.12); l.rotation.set(Math.sin(a) * 0.1, 0, -Math.cos(a) * 0.1); } const ring = gm(g, new THREE.TorusGeometry(0.12, 0.007, 6, 24), mMetal, 0, h * 0.35, 0); ring.rotation.x = Math.PI / 2; };
  const gift = (g, x, y, z, w, h, d, m) => { gb(g, w, h, d, m, x, y + h / 2, z, false); gb(g, w + 0.004, h + 0.004, 0.012, Mc(0xc9a45c, { metalness: 0.5 }), x, y + h / 2, z, false); gb(g, 0.012, h + 0.004, d + 0.004, Mc(0xc9a45c, { metalness: 0.5 }), x, y + h / 2, z, false); };
  // ---------- 키트 집기 (브랜드다운 모양, 부품 단위) ----------
  const buildKit = (disp, it, x, z, w, d, pt, spots) => {
    const along = w >= d, L = along ? w : d, D = along ? d : w, rot = along ? 0 : 1;
    switch (disp) {
      case 'installation': { // 아트 인스톨레이션: 트림 두른 원형 단 + 비틀어 쌓은 오브제 + 빛나는 링 + 펜던트 와이어
        const r = Math.min(w, d) / 2, g = grp(x, 0, z); gc(g, r, 0.12, mDark, 0, 0.06, 0, 64); gc(g, r + 0.01, 0.015, mAcc, 0, 0.115, 0, 64); gc(g, r - 0.04, 0.02, mBase, 0, 0.01, 0, 64);
        const om = M(mix(cWall, 0x8a8a8a, 0.4), { roughness: 0.3, metalness: 0.55 });
        for (let k = 0; k < 6; k++) { const s = 0.9 - k * 0.11, o = box(s, 0.3, s * 0.7, om, x, 0.28 + k * 0.33, z); o.rotation.y = k * 0.42; box(s * 0.98, 0.02, s * 0.68, mAcc, x, 0.44 + k * 0.33, z, false).rotation.y = k * 0.42; }
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.75, 0.025, 12, 72), mLed); ring.position.set(x, 2.35, z); ring.rotation.x = Math.PI / 2.3; root.add(ring);
        for (let k = 0; k < 3; k++) { const a = k * 2.09; box(0.004, CEIL - 2.35, 0.004, mMetal, x + Math.cos(a) * r * 0.7, 2.35 + (CEIL - 2.35) / 2, z + Math.sin(a) * r * 0.7, false); }
        spots.push([x, z, 1.4]); return true; }
      case 'mirror': { // 착용 미러: 받침 + 금속 테 거울 + 상단 조명 + 작은 진열 선반 + 스툴
        const F = frame(x, z, w, d, false), g = F.g, my = 0.95, mz = -D / 2 + 0.1;
        gb(g, L, 0.04, D, mDark, 0, 0.02, 0); gb(g, 0.62, 1.78, 0.035, mDark, 0, my, mz);
        gb(g, 0.54, 1.6, 0.01, M(0xd4dde2, { roughness: 0.06, metalness: 0.4 }), 0, my, mz + 0.022, false);
        for (const sx of [-1, 1]) gb(g, 0.012, 1.62, 0.02, mAcc, sx * 0.28, my, mz + 0.025, false); for (const sy of [-1, 1]) gb(g, 0.57, 0.012, 0.02, mAcc, 0, my + sy * 0.81, mz + 0.025, false);
        ledStrip(g, 0.5, my + 0.86, mz + 0.03); gb(g, L * 0.8, 0.03, 0.22, mWood, 0, 1.02, 0.12); gb(g, L * 0.8 - 0.02, 0.008, 0.2, Mc(0x1c1c1c, { roughness: 0.9 }), 0, 1.039, 0.12, false);
        prod(F, 'eye', 0, 0.12, 0.45, 0.1, 1.045, 2); stool(...F.W(0, D / 2 + 0.25), 0.46); return true; }
      case 'eyeplinth': { // 단독 좌대: 그림자 줄눈 + 석재 몸체 + 트림 + 금속 테 유리 + 받침 위 안경
        const g = grp(x, 0, z), pw = w * 0.7, pd = d * 0.7; gb(g, pw - 0.06, 0.06, pd - 0.06, mBase, 0, 0.03, 0); gb(g, pw, 1.0, pd, mStone, 0, 0.56, 0); gb(g, pw + 0.01, 0.015, pd + 0.01, mAcc, 0, 1.06, 0);
        gb(g, pw - 0.04, 0.32, pd - 0.04, mGlass, 0, 1.23, 0, false); for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb(g, 0.012, 0.32, 0.012, mMetal, sx * (pw / 2 - 0.025), 1.23, sz * (pd / 2 - 0.025), false);
        gb(g, 0.18, 0.05, 0.12, M(0x1c1c1c, { roughness: 0.9 }), 0, 1.095, 0); goods('eye', x, z, 0.25, 0.1, 1.12, 1); spots.push([x, z, 0.9]); return true; }
      case 'eyetable': { // 안경 테이블: 두꺼운 상판 + A자 금속 다리 + 펠트 트레이
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L, 0.05, D, mDark, 0, 0.775, 0); gb(g, L + 0.004, 0.01, D + 0.004, mAcc, 0, 0.745, 0);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const l = gb(g, 0.035, 0.78, 0.035, mMetal, sx * (L / 2 - 0.18), 0.37, sz * (D / 2 - 0.12)); l.rotation.z = sx * 0.06; }
        gb(g, L - 0.4, 0.025, 0.025, mMetal, 0, 0.18, 0); const tr = Math.max(1, Math.floor((L - 0.2) / 0.55));
        for (let k = 0; k < tr; k++) { const u = -L / 2 + 0.1 + (k + 0.5) * (L - 0.2) / tr; gb(g, (L - 0.2) / tr - 0.05, 0.015, D - 0.2, Mc(0x1c1c1c, { roughness: 0.95 }), u, 0.807, 0, false); }
        prod(F, 'eye', 0, 0, L - 0.2, D - 0.2, 0.815, 8, Math.round(x * 3)); return true; }
      case 'eyewall': { // 안경 벽: 금속 패널 + 칸 기둥 + 유리 선반 + 브래킷 + LED + 아래 서랍장
        const F = frame(x, z, w, d, true), g = F.g, H = 2.4, bays = Math.max(1, Math.round(L / 0.9));
        gb(g, L, H, 0.04, M(0xc9d2d8, { roughness: 0.15, metalness: 0.3 }), 0, H / 2, -D / 2 + 0.02); gb(g, L, 0.75, D, mDark, 0, 0.375, 0);
        for (let k = 0; k < bays; k++) { const u = -L / 2 + (k + 0.5) * L / bays; for (const yy of [0.25, 0.5]) gb(g, L / bays - 0.08, 0.008, 0.01, mMetal, u, yy, D / 2 + 0.003, false); }
        for (let k = 0; k <= bays; k++) gb(g, 0.03, H - 0.75, 0.06, mMetal, -L / 2 + k * L / bays, 0.75 + (H - 0.75) / 2, -D / 2 + 0.07);
        gb(g, L + 0.04, 0.08, D + 0.02, mDark, 0, H + 0.04, 0); ledStrip(g, L - 0.1, H - 0.01, D / 2 - 0.05);
        for (let k = 0; k < 4; k++) { const y = 0.95 + k * 0.33; gb(g, L - 0.1, 0.012, D * 0.7, mGlass, 0, y, -D * 0.1, false); ledStrip(g, L - 0.14, y + 0.3, -D / 2 + 0.06); prod(F, 'eye', 0, 0.0, L - 0.3, 0.12, y + 0.006, 6, k); }
        return true; }
      case 'studio': { // 커스텀 스튜디오: 흰 카운터 + 걸레받이 + 모니터 암 · 화면 4개 + 프린터 + 스툴
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.1, 0.08, D - 0.1, mBase, 0, 0.04, 0); gb(g, L, 0.87, D, mWhite, 0, 0.515, 0); gb(g, L + 0.04, 0.04, D + 0.04, mAcc, 0, 0.97, 0); ledStrip(g, L - 0.1, 0.94, D / 2 + 0.015);
        const sc = M(0x0b0b0e, { roughness: 0.2 }), glow = new THREE.MeshBasicMaterial({ color: 0x9fd8ff });
        for (let k = 0; k < 4; k++) { const u = -L / 2 + (k + 0.5) * L / 4; gb(g, 0.03, 0.25, 0.03, mMetal, u, 1.12, 0); gb(g, 0.4, 0.28, 0.03, sc, u, 1.32, 0.02); gb(g, 0.36, 0.24, 0.005, glow, u, 1.32, 0.037, false); gb(g, 0.2, 0.01, 0.12, mMetal, u, 0.995, 0.0, false);
          for (const sz of [-1, 1]) stool(...F.W(u, sz * (D / 2 + 0.38)), 0.62, mAcc); }
        gb(g, 0.4, 0.22, 0.3, mWhite, L / 2 - 0.3, 1.1, -D / 4); gb(g, 0.3, 0.01, 0.2, mDark, L / 2 - 0.3, 1.215, -D / 4, false);
        prod(F, 'case', -L / 4, -D / 4, L * 0.4, 0.2, 0.99, 6, 2); spots.push([x, z, 1.0]); return true; }
      case 'photobooth': { // 포토 부스: 프레임 두른 컬러 배경 + 바닥판 + 삼각대 링 라이트 + 의자 + 사인
        const g = grp(x, 0, z, rot ? Math.PI / 2 : 0); gb(g, L, 2.5, 0.12, mAcc, 0, 1.25, -D / 2 + 0.06); gb(g, L + 0.06, 0.06, 0.16, mDark, 0, 2.53, -D / 2 + 0.06); for (const sx of [-1, 1]) gb(g, 0.05, 2.5, 0.16, mDark, sx * (L / 2 + 0.01), 1.25, -D / 2 + 0.06);
        gb(g, L, 0.02, D, M(0xffffff, { roughness: 0.4 }), 0, 0.01, 0); sign(g, 0.6, 0.18, 0, 2.25, -D / 2 + 0.135);
        const rz = D / 2 - 0.15; for (let k = 0; k < 3; k++) { const a = k * 2.09, l = gm(g, new THREE.CylinderGeometry(0.008, 0.01, 1.5, 6), mDark, Math.cos(a) * 0.12, 0.72, rz + Math.sin(a) * 0.12); l.rotation.set(Math.sin(a) * 0.16, 0, -Math.cos(a) * 0.16); }
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.022, 8, 48), mLed); ring.position.set(0, 1.55, rz); g.add(ring); gb(g, 0.06, 0.1, 0.01, M(0x0b0b0e), 0, 1.55, rz - 0.01, false);
        const sg = grp(0, 0, 0); g.add(sg); gc(sg, 0.18, 0.04, mWhite, 0, 0.46, -D / 2 + 0.55, 24); gc(sg, 0.02, 0.44, mMetal, 0, 0.22, -D / 2 + 0.55, 8); gc(sg, 0.2, 0.02, mMetal, 0, 0.01, -D / 2 + 0.55, 24);
        spots.push([x, z, 0.8]); return true; }
      case 'caseisland': { // 케이스 아일랜드: 걸레받이 + 흰 몸체 + 기울인 진열 레일 + 끝판 사인
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.08, 0.08, D - 0.08, mAcc, 0, 0.04, 0); gb(g, L, 0.82, D, mWhite, 0, 0.49, 0); gb(g, L + 0.02, 0.03, D + 0.02, mWhite, 0, 0.915, 0);
        for (const sz of [-1, 1]) { const rail = gb(g, L - 0.12, 0.012, 0.3, M(0xffffff, { roughness: 0.25 }), 0, 1.02, sz * D * 0.2); rail.rotation.x = sz * 0.35; }
        for (const sx of [-1, 1]) { const sg = new THREE.Group(); sg.position.set(sx * (L / 2 + 0.02), 0, 0); sg.rotation.y = sx * Math.PI / 2; g.add(sg); gb(sg, 0.03, 1.15, 0.03, mMetal, 0, 0.6, 0); sign(sg, D * 0.6, 0.3, 0, 1.15, 0.02); }
        prod(F, 'case', 0, D * 0.22, L - 0.2, 0.22, 0.93, 20, Math.round(z * 5)); prod(F, 'case', 0, -D * 0.22, L - 0.2, 0.22, 0.93, 20, Math.round(z * 5) + 3); return true; }
      case 'casewall': { // 케이스 그리드 월: 흰 타공판(핀) + 컬러 케이스 격자 + 상부 라이트박스 + 아래 서랍
        const F = frame(x, z, w, d, true), g = F.g, C = KITC.case; gb(g, L, 2.5, D, mWhite, 0, 1.25, 0); gb(g, L, 0.3, D + 0.04, mDark, 0, 0.15, 0.02);
        for (let k = 0; k < Math.max(1, Math.round(L / 0.6)); k++) gb(g, L / Math.max(1, Math.round(L / 0.6)) - 0.04, 0.006, 0.006, mMetal, -L / 2 + (k + 0.5) * L / Math.max(1, Math.round(L / 0.6)), 0.15, D / 2 + 0.043, false);
        const lb = gb(g, L - 0.04, 0.22, 0.02, mLed, 0, 2.62, D / 2 - 0.02, false); lb.receiveShadow = false; gb(g, L, 0.26, D, mWhite, 0, 2.62, -0.02);
        const cols = Math.floor((L - 0.2) / 0.13), rows = 11, geo = new THREE.BoxGeometry(0.085, 0.16, 0.014), inst = new THREE.InstancedMesh(geo, M(0xffffff, { roughness: 0.35 }), cols * rows), pin = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.004, 0.004, 0.05, 6), mMetal, cols * rows), mt = new THREE.Matrix4(), col = new THREE.Color(), q4 = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
        let q = 0; for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const u = -L / 2 + 0.1 + (k + 0.5) * (L - 0.2) / cols, yy = 0.45 + r * 0.19;
          v.set(u, yy, D / 2 + 0.012); mt.compose(v, q4.setFromEuler(e.set(-0.08, 0, 0)), one); inst.setMatrixAt(q, mt); inst.setColorAt(q, col.setHex(C[(k * 7 + r * 3 + Math.round(x * 10)) % C.length]));
          v.set(u, yy + 0.09, D / 2 + 0.02); mt.compose(v, q4.setFromEuler(e.set(Math.PI / 2, 0, 0)), one); pin.setMatrixAt(q, mt); q++; }
        inst.receiveShadow = true; g.add(inst, pin); return true; }
      case 'teabar': { // 홍삼 티 바: 플루팅 월넛 앞판 + 레드 상판 + 찻잔 · 받침 + 주전자 + 바 스툴
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.1, 0.1, D - 0.1, mBase, 0, 0.05, 0); gb(g, L, 0.9, D - 0.04, mWood, 0, 0.55, -0.02);
        const fl = Math.floor(L / 0.05); for (const sz of [-1, 1]) for (let k = 0; k < fl; k++) gc(g, 0.018, 0.86, mWood, -L / 2 + (k + 0.5) * L / fl, 0.55, sz * (D / 2 - 0.03), 8);
        gb(g, L + 0.06, 0.05, D + 0.06, mAcc, 0, 1.025, 0); ledStrip(g, L - 0.1, 0.99, D / 2 + 0.03);
        for (let k = 0; k < 5; k++) { const u = -L / 2 + (k + 0.5) * L / 5; gc(g, 0.06, 0.008, mWhite, u, 1.054, D / 4, 20); gc(g, 0.035, 0.06, mWhite, u, 1.088, D / 4, 16, 0.03); for (const sz of [-1, 1]) stool(...F.W(u, sz * (D / 2 + 0.38)), 0.7, mDark); }
        const kt = gm(g, new THREE.SphereGeometry(0.09, 16, 12), Mc(0x2a1a12, { roughness: 0.2 }), 0, 1.13, -D / 4); kt.scale.y = 0.8; gc(g, 0.012, 0.1, Mc(0x2a1a12), 0.1, 1.15, -D / 4, 6).rotation.z = -0.9;
        prod(F, 'health', 0, -D / 4, L * 0.5, 0.15, 1.05, 4); spots.push([x, z, 0.9]); return true; }
      case 'jarcase': { // 항아리 쇼케이스: 걸레받이 + 월넛 몸체 + 브라스 트림 + 원형 유리 돔 + 항아리
        const g = grp(x, 0, z), bw = w * 0.8, bd = d * 0.8; gb(g, bw - 0.06, 0.08, bd - 0.06, mBase, 0, 0.04, 0); gb(g, bw, 0.82, bd, mWood, 0, 0.49, 0); gb(g, bw + 0.06, 0.05, bd + 0.06, mAcc, 0, 0.925, 0);
        const r = Math.min(bw, bd) / 2 - 0.05, dome = gc(g, r, 0.48, mGlass, 0, 1.19, 0, 40); dome.castShadow = false; gc(g, r + 0.01, 0.02, mAcc, 0, 1.44, 0, 40); gc(g, r * 0.5, 0.06, mStone, 0, 0.98, 0, 32);
        const j = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), Mc(0x2a1a12, { roughness: 0.15 })); j.scale.y = 1.1; j.position.set(x, 1.19, z); j.castShadow = true; root.add(j); cyl(0.07, 0.05, Mc(0xc9a45c, { metalness: 0.6 }), x, 1.39, z, 20);
        spots.push([x, z, 1.0]); return true; }
      case 'giftcase': { // 선물 케이스: 서랍 달린 월넛 몸체 + 금속 테 유리 + 리본 두른 선물 상자
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.06, 0.08, D - 0.06, mBase, 0, 0.04, 0); gb(g, L, 0.77, D, mWood, 0, 0.465, 0); gb(g, L + 0.01, 0.015, D + 0.01, mAcc, 0, 0.85, 0);
        const dr = Math.max(1, Math.floor(L / 0.5)); for (let k = 0; k < dr; k++) { const u = -L / 2 + (k + 0.5) * L / dr; for (const yy of [0.3, 0.6]) { gb(g, L / dr - 0.03, 0.005, 0.005, mBase, u, yy + 0.13, D / 2 + 0.003, false); gb(g, 0.1, 0.012, 0.015, mAcc, u, yy, D / 2 + 0.008, false); } }
        gb(g, L - 0.04, 0.35, D - 0.04, mGlass, 0, 1.03, 0, false); for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb(g, 0.012, 0.35, 0.012, mMetal, sx * (L / 2 - 0.025), 1.03, sz * (D / 2 - 0.025), false);
        const n = Math.max(2, Math.floor((L - 0.25) / 0.24)); for (let k = 0; k < n; k++) gift(g, -L / 2 + 0.125 + (k + 0.5) * (L - 0.25) / n, 0.86, 0, 0.18, 0.08 + (k % 2) * 0.05, 0.14, Mc(KITC.health[k % 2])); return true; }
      case 'boxtable': { // 선물 평대: 상판 + 다리 + 가로대 + 층층이 쌓은 선물 상자
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L, 0.05, D, mWood, 0, 0.725, 0); gb(g, L + 0.004, 0.012, D + 0.004, mAcc, 0, 0.695, 0);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb(g, 0.05, 0.7, 0.05, mWood, sx * (L / 2 - 0.08), 0.35, sz * (D / 2 - 0.08)); gb(g, L - 0.2, 0.03, 0.03, mWood, 0, 0.15, 0);
        const n = Math.max(2, Math.floor((L - 0.2) / 0.3)); for (let k = 0; k < n; k++) { const u = -L / 2 + 0.1 + (k + 0.5) * (L - 0.2) / n; let y = 0.75; for (let q = 0; q < 1 + (k % 3); q++) { const h = 0.09; gift(g, u, y, -D * 0.15, 0.24 - q * 0.04, h, 0.18 - q * 0.03, Mc(KITC.health[(k + q) % 2])); y += h; } }
        prod(F, 'health', 0, D * 0.25, L - 0.2, 0.15, 0.75, 6, 1); return true; }
      case 'boxshelf': { // 격자 선반: 월넛 칸막이 + 선반 + 칸마다 붉은 상자 + LED
        const F = frame(x, z, w, d, true), g = F.g, H = 2.3, cols = Math.max(2, Math.round(L / 0.45));
        gb(g, L, H, 0.03, mWood, 0, H / 2, -D / 2 + 0.015); gb(g, L, 0.12, D, mBase, 0, 0.06, 0); gb(g, L + 0.04, 0.05, D + 0.04, mWood, 0, H + 0.025, 0);
        for (let k = 0; k <= cols; k++) gb(g, 0.03, H - 0.12, D, mWood, -L / 2 + k * L / cols, 0.12 + (H - 0.12) / 2, 0);
        for (let r = 0; r < 5; r++) { const y = 0.35 + r * 0.4; gb(g, L, 0.03, D, mDark, 0, y, 0, false); ledStrip(g, L - 0.1, y + 0.38, D / 2 - 0.04);
          for (let k = 0; k < cols; k++) { const u = -L / 2 + (k + 0.5) * L / cols; if ((k + r) % 3 === 2) prod(F, 'health', u, 0.02, L / cols - 0.1, 0.18, y + 0.015, 3, k + r); else gift(g, u, y + 0.015, 0.0, L / cols - 0.12, 0.2 + ((k + r) % 2) * 0.06, D - 0.1, Mc(KITC.health[(k + r) % 2])); } }
        return true; }
      case 'planter': { // 그린 아일랜드: 석재 테 화단 + 흙 + 진짜 같은 나무 + 둘레 낮은 식물 + 둘레 진열 선반
        const r = Math.min(w, d) / 2, g = grp(x, 0, z); gc(g, r, 0.5, mWood, 0, 0.25, 0, 64); gc(g, r + 0.02, 0.04, mStone, 0, 0.5, 0, 64); gc(g, r - 0.1, 0.05, Mc(0x3a2c20, { roughness: 1 }), 0, 0.51, 0, 48); gc(g, r - 0.03, 0.04, mBase, 0, 0.02, 0, 64);
        const ledge = gm(g, new THREE.TorusGeometry(r + 0.1, 0.06, 6, 64), mWood, 0, 0.62, 0); ledge.rotation.x = Math.PI / 2; ledge.scale.z = 0.4;
        tree(x, 0.5, z, 1.9); for (let k = 0; k < 6; k++) { const a = k * 1.05 + 0.3; plant(x + Math.cos(a) * r * 0.6, 0.5, z + Math.sin(a) * r * 0.6, 1.3 + (k % 2) * 0.4); }
        for (let k = 0; k < 12; k++) { const a = k * 0.52, bx = x + Math.cos(a) * (r + 0.1), bz = z + Math.sin(a) * (r + 0.1); goods('beauty', bx, bz, 0.06, 0.06, 0.65, 1, 0, k); }
        spots.push([x, z, 1.1]); return true; }
      case 'refill': { // 리필 스테이션: 걸레받이 + 카운터 + 투명 탱크 + 브라스 수전 + 빈 병 트레이 + 사인
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.08, 0.08, D - 0.08, mBase, 0, 0.04, 0); gb(g, L, 0.82, D, mWood, 0, 0.49, 0); gb(g, L + 0.04, 0.03, D + 0.04, mStone, 0, 0.915, 0);
        const tm = new THREE.MeshPhysicalMaterial({ color: 0xcfe8d0, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.6 });
        for (let k = 0; k < 4; k++) { const u = -L / 2 + (k + 0.5) * L / 4; const t = gc(g, 0.13, 0.55, tm, u, 1.21, -D / 4, 24); t.castShadow = false; gc(g, 0.11, 0.4, Mc([0x86ad6e, 0xc9b48f, 0xf0ede4, 0x3f6b45][k]), u, 1.15, -D / 4, 20); gc(g, 0.14, 0.04, mAcc, u, 1.5, -D / 4, 24); gc(g, 0.14, 0.05, mAcc, u, 0.955, -D / 4, 24);
          const sp = gc(g, 0.012, 0.12, mAcc, u, 1.03, -D / 4 + 0.16, 8); sp.rotation.x = Math.PI / 2; gc(g, 0.01, 0.05, mAcc, u, 1.0, -D / 4 + 0.22, 8); }
        gb(g, L * 0.6, 0.015, 0.2, mDark, 0, 0.938, D / 4, false); prod(F, 'beauty', 0, D / 4, L * 0.55, 0.15, 0.945, 8, 4); sign(g, L * 0.5, 0.2, 0, 1.75, -D / 4); gb(g, 0.02, 0.22, 0.02, mMetal, 0, 1.55, -D / 4); return true; }
      case 'tester': { // 테스터 세면대: 흰 카운터 + 원형 볼 + 아치 수전 + 거울 + 테스터 병 + 화분
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L - 0.08, 0.08, D - 0.08, mBase, 0, 0.04, 0); gb(g, L, 0.77, D, mWhite, 0, 0.465, 0); gb(g, L + 0.03, 0.04, D + 0.03, mStone, 0, 0.87, 0);
        const bx = -L / 4; gc(g, 0.2, 0.012, mWhite, bx, 0.895, 0, 32); gc(g, 0.17, 0.02, M(0xdcdcdc, { roughness: 0.2 }), bx, 0.9, 0, 32);
        const fa = gm(g, new THREE.TorusGeometry(0.09, 0.01, 8, 20, Math.PI), mAcc, bx, 0.98, -0.12); fa.rotation.y = Math.PI / 2; gc(g, 0.012, 0.09, mAcc, bx, 0.935, -0.21, 8);
        gb(g, 0.5, 0.35, 0.02, M(0xd4dde2, { roughness: 0.08, metalness: 0.35 }), bx, 1.15, -D / 2 + 0.05); gb(g, 0.52, 0.012, 0.025, mAcc, bx, 1.33, -D / 2 + 0.05, false);
        gb(g, L * 0.45, 0.01, D * 0.5, mDark, L / 5, 0.895, 0, false); prod(F, 'beauty', L / 5, 0, L * 0.4, D * 0.4, 0.9, 12, 2); pot(...F.W(L / 2 - 0.15, 0), 0.6); return true; }
      case 'gondola': { // 곤돌라: 걸레받이 + 가운데 타공 스파인 + 양면 앞턱 선반 + 상부 사인
        const F = frame(x, z, w, d, false), g = F.g; gb(g, L, 0.1, D, mDark, 0, 0.05, 0); gb(g, L, 1.45, 0.05, mWood, 0, 0.775, 0);
        for (const sx of [-1, 1]) gb(g, 0.04, 1.5, D, mWood, sx * (L / 2 - 0.02), 0.75, 0); sign(g, L * 0.5, 0.16, 0, 1.6, 0);
        for (let k = 0; k < 3; k++) { const y = 0.32 + k * 0.42; for (const sz of [-1, 1]) { gb(g, L - 0.08, 0.025, D / 2 - 0.05, mWood, 0, y, sz * D / 4, false); gb(g, L - 0.08, 0.04, 0.01, mAcc, 0, y + 0.02, sz * (D / 2 - 0.03), false); prod(F, 'beauty', 0, sz * D / 4, L - 0.2, D / 2 - 0.12, y + 0.013, 14, k + (sz > 0 ? 3 : 0)); } }
        return true; }
      case 'beautywall': { // 뷰티 벽: 칸 기둥 + 앞턱 선반 + LED + 아래 수납장 + 위 식물
        const F = frame(x, z, w, d, true), g = F.g, H = 2.3, bays = Math.max(1, Math.round(L / 0.9));
        gb(g, L, H, 0.03, mWood, 0, H / 2, -D / 2 + 0.015); gb(g, L, 0.6, D, mWhite, 0, 0.3, 0); gb(g, L + 0.02, 0.025, D + 0.02, mStone, 0, 0.61, 0);
        for (let k = 0; k < bays; k++) { const u = -L / 2 + (k + 0.5) * L / bays; gb(g, L / bays - 0.03, 0.005, 0.005, mBase, u, 0.3, D / 2 + 0.003, false); gb(g, 0.012, 0.15, 0.015, mAcc, u, 0.42, D / 2 + 0.008, false); }
        for (let k = 0; k <= bays; k++) gb(g, 0.03, H - 0.6, D, mWood, -L / 2 + k * L / bays, 0.6 + (H - 0.6) / 2, 0);
        gb(g, L + 0.04, 0.06, D + 0.04, mWood, 0, H + 0.03, 0);
        for (let k = 0; k < 4; k++) { const y = 0.95 + k * 0.33; gb(g, L - 0.04, 0.025, D - 0.02, mWhite, 0, y, 0, false); gb(g, L - 0.04, 0.035, 0.01, mAcc, 0, y + 0.012, D / 2 - 0.01, false); ledStrip(g, L - 0.12, y + 0.3, D / 2 - 0.05); prod(F, 'beauty', 0, 0.02, L - 0.2, Math.min(0.16, D - 0.08), y + 0.013, 16, k); }
        plant(...(() => { const [px, pz] = F.W(L / 2 - 0.25, 0); return [px, H + 0.06, pz, 0.9]; })()); plant(...(() => { const [px, pz] = F.W(-L / 2 + 0.3, 0); return [px, H + 0.06, pz, 0.7]; })()); return true; }
    }
    return false;
  };

  // ---------- 기본 집기 (디테일): 지역 좌표 L = x축, D = z축, 앞 = +z ----------
  const cloth = [0xe9e4da, 0x2b2b2b, 0x8a7a66, 0x5b6b7a, 0xb9a48a, 0x6e4b3a, 0xd8d2c6, 0x9aa39a].map((h) => Mc(h, { roughness: 0.95 }));
  const mMetal = M(mix(cDark, 0xa0a0a0, 0.35), { roughness: 0.3, metalness: 0.75 });
  const mBase = M(mix(cWood, 0x000000, 0.45), { roughness: 0.7 });
  const mLed = new THREE.MeshBasicMaterial({ color: mix(new THREE.Color(light), 0xffffff, 0.35) });
  const mMan = M(0xece9e2, { roughness: 0.55 });
  const gm = (g, geo, m, x, y, z, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
  const gb = (g, w, h, d, m, x, y, z, cast = true) => gm(g, new THREE.BoxGeometry(w, h, d), m, x, y, z, cast);
  const gc = (g, r, h, m, x, y, z, seg = 20, rb = r) => gm(g, new THREE.CylinderGeometry(r, rb, h, seg), m, x, y, z);
  const frame = (x, z, w, d, toWall) => {
    const along = w >= d, L = along ? w : d, D = along ? d : w;
    let th = along ? 0 : Math.PI / 2;
    if (toWall) { const f = along ? (z < R.P.H / 2 ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1); th = along ? (f > 0 ? 0 : Math.PI) : (f > 0 ? Math.PI / 2 : -Math.PI / 2); }
    const g = grp(x, 0, z, th), c = Math.cos(th), sn = Math.sin(th);
    return { g, L, D, th, W: (lx, lz) => [x + lx * c + lz * sn, z - lx * sn + lz * c], rot: Math.abs(sn) > 0.5 ? 1 : 0, dims: (a, b) => (Math.abs(sn) > 0.5 ? [b, a] : [a, b]) };
  };
  const isWear = (pt, disp) => pt === 'apparel' || (!pt && ['hang', 'fold', 'mannequin'].includes(disp));
  const prod = (F, pt, lx, lz, lw, ld, y, n, seed = 0) => { const [wx, wz] = F.W(lx, lz), [ww, wd] = F.dims(lw, ld); goods(pt, wx, wz, ww, wd, y, n, F.rot, seed); };
  const stacks = (g, lx, y, lz, lw, ld, seed = 0, maxH = 6) => { // 접은 옷 더미
    const n = Math.max(1, Math.floor(lw / 0.34)), sw = Math.min(0.3, lw / n - 0.04), sd = Math.min(0.24, ld - 0.04);
    for (let k = 0; k < n; k++) { const u = -lw / 2 + (k + 0.5) * lw / n, layers = 3 + ((k * 5 + seed) % (maxH - 2));
      for (let q = 0; q < layers; q++) { const o = gb(g, sw, 0.034, sd, cloth[(k * 3 + seed + (q > layers - 2 ? 1 : 0)) % cloth.length], lx + u + ((q % 2) - 0.5) * 0.006, y + 0.017 + q * 0.036, lz, false); o.rotation.y = ((q * 7 + k) % 3 - 1) * 0.015; } }
  };
  const garments = (g, lx, y, lz, len, seed = 0) => { // 행거에 걸린 옷 (어깨 폭이 레일과 직각)
    const n = Math.max(2, Math.floor(len / 0.075));
    for (let k = 0; k < n; k++) { const u = lx - len / 2 + (k + 0.5) * len / n, h = 0.72 + ((k * 7 + seed) % 4) * 0.08, c = cloth[(Math.floor(k / 3) + seed) % cloth.length];
      gb(g, 0.022, 0.06, 0.4, c, u, y - 0.08, lz, false); const body = gb(g, 0.03, h, 0.42 - ((k + seed) % 2) * 0.06, c, u, y - 0.1 - h / 2, lz, true); body.rotation.x = ((k % 3) - 1) * 0.02;
      gb(g, 0.006, 0.05, 0.006, mMetal, u, y + 0.01, lz, false); }
  };
  const ledStrip = (g, lw, y, lz) => { const o = gb(g, lw, 0.008, 0.012, mLed, 0, y, lz, false); o.receiveShadow = false; };
  const mannequin = (x, z, rot = 0, seed = 0) => { // 받침 + 기둥 + 토르소 + 옷
    const g = grp(x, 0, z, rot); gc(g, 0.2, 0.025, mMetal, 0, 0.0125, 0, 32); gc(g, 0.012, 0.95, mMetal, 0, 0.5, 0, 10);
    const t = gm(g, new THREE.CapsuleGeometry(0.15, 0.42, 6, 16), mMan, 0, 1.33, 0); t.scale.set(1.05, 1, 0.62);
    gc(g, 0.045, 0.1, mMan, 0, 1.68, 0, 12); const hd = gm(g, new THREE.SphereGeometry(0.1, 20, 14), mMan, 0, 1.83, 0); hd.scale.set(0.85, 1.1, 0.95);
    const c = cloth[(seed * 3 + 1) % cloth.length]; const top = gc(g, 0.17, 0.5, c, 0, 1.33, 0, 24, 0.2); top.scale.z = 0.66;
    const skirt = gc(g, 0.19, 0.42, cloth[(seed * 3 + 4) % cloth.length], 0, 0.9, 0, 24, 0.26); skirt.scale.z = 0.7;
    for (const sx of [-1, 1]) { const a = gm(g, new THREE.CapsuleGeometry(0.035, 0.42, 4, 8), mMan, sx * 0.2, 1.28, 0); a.rotation.z = sx * 0.12; }
  };
  const buildBase = (disp, it, x, z, w, d, pt, S1, n) => {
    const wear = isWear(pt, disp);
    if (disp === 'shelf') { // 벽 선반: 몸체 · 측판 · 걸레받이 · 상부 코니스 · 앞턱 있는 선반 · 선반 아래 LED
      const F = frame(x, z, w, d, true), { g, L, D } = F, H2 = 2.2, bz = -D / 2;
      gb(g, L, H2, 0.03, mWood, 0, H2 / 2, bz + 0.015); gb(g, L, 0.1, D - 0.04, mBase, 0, 0.05, 0.0);
      gb(g, L + 0.04, 0.06, D + 0.04, mWood, 0, H2 + 0.03, 0); ledStrip(g, L - 0.1, H2 - 0.005, D / 2 - 0.02);
      const bays = Math.max(1, Math.round(L / 0.9)); for (let k = 0; k <= bays; k++) gb(g, 0.03, H2, D, mWood, -L / 2 + k * L / bays, H2 / 2, 0);
      if (wear) { // 의류 벽: 아래 행거 · 위 접은 옷 선반
        for (let k = 0; k < bays; k++) { const u = -L / 2 + (k + 0.5) * L / bays, bw = L / bays - 0.06; gc(g, 0.012, bw, mMetal, u, 1.55, 0.0).rotation.z = Math.PI / 2; garments(g, u, 1.55, 0.0, bw - 0.05, k); }
        for (const y of [1.75, 2.0]) { gb(g, L - 0.04, 0.025, D, mWood, 0, y, 0); stacks(g, 0, y + 0.0125, 0.02, L - 0.2, D - 0.06, Math.round(y * 10), 3); }
      } else {
        for (let k = 0; k < 5; k++) { const y = 0.35 + k * 0.38; gb(g, L - 0.04, 0.025, D - 0.02, mWood, 0, y, 0.0, false); gb(g, L - 0.04, 0.03, 0.012, mAcc, 0, y + 0.012, D / 2 - 0.01, false); if (k) ledStrip(g, L - 0.12, y - 0.018, D / 2 - 0.05);
          prod(F, pt, 0, 0.02, L - 0.2, Math.min(0.2, D - 0.08), y + 0.0125, Math.max(Math.ceil(n / 4), Math.floor((L - 0.2) / 0.075) * 2), k); }
      }
      return true; }
    if (disp === 'hang') { // 행거: 양쪽 기둥 + 발 + 레일 + 옷
      const F = frame(x, z, w, d, false), { g, L, D } = F, H = 1.55;
      for (const sx of [-1, 1]) { gb(g, 0.035, H, 0.035, mMetal, sx * (L / 2 - 0.03), H / 2, 0); gb(g, 0.05, 0.02, Math.min(0.5, D), mMetal, sx * (L / 2 - 0.03), 0.01, 0); }
      gc(g, 0.013, L - 0.04, mMetal, 0, H, 0, 12).rotation.z = Math.PI / 2; garments(g, 0, H, 0, L - 0.12, Math.round(x * 3));
      return true; }
    if (disp === 'mannequin') { const along = w >= d, L = along ? w : d, k = Math.max(1, Math.min(3, Math.floor(L / 0.6)));
      gb(grp(x, 0, z), w, 0.12, d, mBase, 0, 0.06, 0); for (let q = 0; q < k; q++) { const u = -L / 2 + (q + 0.5) * L / k; mannequin(along ? x + u : x, along ? z : z + u, (q - 1) * 0.3, q + Math.round(x)); }
      return true; }
    if (disp === 'counter') { // 계산대: 슬랫 앞판 · 상판 오버행 · 포스 · 카드 단말 · 쇼핑백
      const F = frame(x, z, w, d, false), { g, L, D } = F;
      gb(g, L - 0.1, 0.1, D - 0.1, mBase, 0, 0.05, 0); gb(g, L, 0.92, D - 0.06, mDark, 0, 0.56, -0.03);
      const sl = Math.floor(L / 0.06); for (let k = 0; k < sl; k++) gb(g, 0.035, 0.86, 0.02, mWood, -L / 2 + (k + 0.5) * L / sl, 0.55, D / 2 - 0.04, false);
      gb(g, L + 0.06, 0.04, D + 0.04, mStone, 0, 1.04, 0); ledStrip(g, L - 0.1, 0.99, D / 2 - 0.01);
      const scr = gb(g, 0.32, 0.22, 0.02, M(0x0d0d10, { roughness: 0.2 }), -L / 4, 1.22, -D / 4); scr.rotation.x = -0.25; gb(g, 0.05, 0.12, 0.05, mMetal, -L / 4, 1.1, -D / 4 - 0.03);
      gb(g, 0.08, 0.02, 0.14, M(0x1a1a1a), L / 6, 1.07, 0); for (let k = 0; k < 3; k++) gb(g, 0.3, 0.36, 0.1, k % 2 ? mWhite : mAcc, L / 2 - 0.25 - k * 0.04, 1.24, -D / 2 + 0.12 + k * 0.03, false);
      return true; }
    if (disp === 'fitting') { // 피팅룸: 프레임 · 칸막이 · 커튼 주름 · 거울 · 스툴
      const F = frame(x, z, w, d, false), { g, L, D } = F, H = 2.2, rooms = Math.max(1, Math.round(L / 1.1));
      gb(g, L, H, 0.05, mWall, 0, H / 2, -D / 2 + 0.025); gb(g, L + 0.04, 0.08, D, mWood, 0, H + 0.04, 0);
      for (let k = 0; k <= rooms; k++) gb(g, 0.05, H, D, mWood, -L / 2 + k * L / rooms, H / 2, 0);
      for (let k = 0; k < rooms; k++) { const u = -L / 2 + (k + 0.5) * L / rooms, rw = L / rooms - 0.06;
        gb(g, rw * 0.5, 1.5, 0.015, M(0xd4dde2, { roughness: 0.1, metalness: 0.3 }), u, 1.05, -D / 2 + 0.06, false); gc(g, 0.15, 0.45, mWood, u, 0.225, -D / 2 + 0.45, 20);
        const fold = Math.floor(rw / 0.07); for (let q = 0; q < fold; q++) gb(g, rw / fold + 0.01, 1.95, 0.03, cloth[(k + 4) % cloth.length], u - rw / 2 + (q + 0.5) * rw / fold, 1.02, D / 2 - 0.05 + (q % 2) * 0.03, true);
        gc(g, 0.01, rw, mMetal, u, 2.03, D / 2 - 0.035, 8).rotation.z = Math.PI / 2; }
      return true; }
    if (disp === 'case' || S1) { // 쇼케이스: 걸레받이 · 몸체 · 금속 프레임 유리 · 유리 선반 · 상품 두 단
      const F = frame(x, z, w, d, false), { g, L, D } = F, baseH = S1 ? 1.0 : 0.85, gh = S1 ? 0.45 : 0.42;
      gb(g, L - 0.08, 0.08, D - 0.08, mBase, 0, 0.04, 0); gb(g, L, baseH - 0.08, D, S1 ? mStone : mWood, 0, 0.08 + (baseH - 0.08) / 2, 0);
      gb(g, L + 0.01, 0.02, D + 0.01, mAcc, 0, baseH - 0.01, 0); gb(g, L - 0.03, gh, D - 0.03, mGlass, 0, baseH + gh / 2, 0, false);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb(g, 0.015, gh, 0.015, mMetal, sx * (L / 2 - 0.02), baseH + gh / 2, sz * (D / 2 - 0.02), false);
      for (const sz of [-1, 1]) gb(g, L - 0.02, 0.015, 0.015, mMetal, 0, baseH + gh, sz * (D / 2 - 0.02), false);
      for (const sx of [-1, 1]) gb(g, 0.015, 0.015, D - 0.02, mMetal, sx * (L / 2 - 0.02), baseH + gh, 0, false);
      if (S1) { gb(g, 0.24, 0.12, 0.24, mWhite, 0, baseH + 0.06, 0); prod(F, pt, 0, 0, 0.16, 0.12, baseH + 0.12, 2); }
      else { gb(g, L - 0.1, 0.01, D * 0.45, mGlass, 0, baseH + 0.2, -D * 0.2, false); prod(F, pt, 0, D * 0.15, L - 0.2, Math.min(0.25, D * 0.4), baseH, Math.max(n / 2, Math.floor((L - 0.2) / 0.11) * 2)); prod(F, pt, 0, -D * 0.2, L - 0.2, Math.min(0.2, D * 0.35), baseH + 0.205, Math.max(n / 3, Math.floor((L - 0.2) / 0.14)), 2); }
      return true; }
    if (disp === 'fold' || disp === 'table' || disp === 'floor' || disp === 'round') { // 평대 · 원형 매대 · 낮은 단
      const h = disp === 'floor' ? 0.32 : 0.8, round = it.shape === 'round' || disp === 'round';
      if (round) { const r = Math.min(w, d) / 2, g = grp(x, 0, z); gc(g, r, 0.045, mWood, 0, h - 0.0225, 0, 64); gc(g, r - 0.01, 0.012, mAcc, 0, h - 0.05, 0, 64); gc(g, r * 0.42, h - 0.1, mBase, 0, (h - 0.1) / 2 + 0.05, 0, 40); gc(g, r * 0.55, 0.05, mBase, 0, 0.025, 0, 40);
        if (wear) stacks(g, 0, h, 0, r * 1.1, r * 0.7, Math.round(x * 7)); else { gc(g, r * 0.3, 0.16, mWhite, 0, h + 0.08, 0, 32); goods(pt, x, z, r * 0.4, r * 0.4, h + 0.16, 4); goods(pt, x, z + r * 0.55, r, 0.12, h, 6, 0, 1); goods(pt, x, z - r * 0.55, r, 0.12, h, 6, 0, 2); }
        return true; }
      const F = frame(x, z, w, d, false), { g, L, D } = F;
      if (disp === 'floor') { gb(g, L - 0.08, 0.05, D - 0.08, mBase, 0, 0.025, 0); gb(g, L, h - 0.05, D, mWood, 0, 0.05 + (h - 0.05) / 2, 0); gb(g, L + 0.01, 0.012, D + 0.01, mAcc, 0, h - 0.006, 0); }
      else { gb(g, L, 0.045, D, mWood, 0, h - 0.0225, 0); gb(g, L + 0.004, 0.012, D + 0.004, mAcc, 0, h - 0.05, 0);
        if (L > 1.4) { gb(g, L - 0.3, h - 0.1, D - 0.22, mBase, 0, (h - 0.1) / 2 + 0.05, 0); gb(g, L - 0.2, 0.05, D - 0.14, mBase, 0, 0.025, 0); }
        else for (const sx of [-1, 1]) gb(g, 0.06, h - 0.045, D - 0.12, mBase, sx * (L / 2 - 0.12), (h - 0.045) / 2, 0); }
      if (wear || disp === 'fold') stacks(g, 0, h, 0, L - 0.16, Math.min(0.5, D - 0.1), Math.round(x * 7));
      else { const rk = Math.max(1, Math.floor(L / 0.7)); for (let k = 0; k < rk; k++) { const u = -L / 2 + (k + 0.5) * L / rk, rh = 0.06 + (k % 2) * 0.08; gb(g, 0.32, rh, Math.min(0.3, D * 0.45), k % 2 ? mWhite : mStone, u, h + rh / 2, -D * 0.12); prod(F, pt, u, -D * 0.12, 0.26, Math.min(0.22, D * 0.35), h + rh, 6, k); }
        prod(F, pt, 0, D * 0.25, L - 0.2, Math.min(0.2, D * 0.3), h, Math.max(n / 2, Math.floor((L - 0.2) / 0.09) * 2), 3); }
      return true; }
    return false;
  };

  // 바닥 · 천장선 · 벽 (문 자리는 비움)
  const kFl = S.floorKind || 'tile';
  const ft = surfTex('floor', kFl, Mt.floor ? new THREE.Color(Mt.floor) : kFl === 'wood' ? mix(cWood, 0xffffff, 0.25) : mix(cWall, 0x808080, 0.15)); ft.repeat.set(P.W / 3, P.H / 3);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(P.W, P.H), M(0xffffff, { map: ft, roughness: ROUGH[kFl] ?? 0.55, envMapIntensity: kFl === 'carpet' ? 0.05 : 0.25 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(P.W / 2, 0, P.H / 2); floor.receiveShadow = true; root.add(floor);
  const mSkirt = M(mix(cWall, 0x000000, 0.4), { roughness: 0.5 });
  // 천장 (아래에서만 보인다 — 위 · 비스듬히 보기에선 뒷면이라 투명)
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(P.W, P.H), M(mix(cWall, 0xffffff, 0.4), { roughness: 0.95, envMapIntensity: 0.06 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(P.W / 2, CEIL, P.H / 2); ceil.receiveShadow = true; root.add(ceil);
  const doorsOn = (side) => [P.doors.in, P.doors.out].filter((d) => d && d !== 'same' && d.side === side);
  const wallSide = (side) => {
    const horiz = side === 'N' || side === 'S', len = horiz ? P.W : P.H;
    const gaps = doorsOn(side).map((d) => [d.pos - d.w / 2, d.pos + d.w / 2]).sort((a, b) => a[0] - b[0]);
    let s0 = 0; const segs = [];
    for (const [a, b] of gaps.concat([[len, len]])) { if (a > s0) segs.push([s0, a]); s0 = Math.max(s0, b); }
    for (const [a, b] of segs) {
      const L = b - a, c = (a + b) / 2, glass = side === (P.doors.in.side) && side !== 'N'; // 입구 벽은 유리 파사드
      const m = glass ? mGlass : mWall, h = CEIL;
      const o = horiz ? box(L, h, WALL_T, m, c, h / 2, side === 'N' ? -WALL_T / 2 : P.H + WALL_T / 2, !glass)
        : box(WALL_T, h, L, m, side === 'W' ? -WALL_T / 2 : P.W + WALL_T / 2, h / 2, c, !glass);
      if (!glass) { // 벽 길이에 맞춰 텍스처 반복 (2.5m 한 장) + 걸레받이
        const wm = mWall.clone(); wm.map = mWall.map.clone(); wm.map.needsUpdate = true; wm.map.repeat.set(L / 2.5, CEIL / 2.5); o.material = wm;
        const sk = horiz ? box(L, 0.08, 0.012, mSkirt, c, 0.04, side === 'N' ? 0.006 : P.H - 0.006, false) : box(0.012, 0.08, L, mSkirt, side === 'W' ? 0.006 : P.W - 0.006, 0.04, c, false);
        sk.castShadow = false;
      }
      R.walls.push({ o, side, kind: 'wall' });
      if (glass) { const f = horiz ? box(L, 0.12, WALL_T * 1.2, mDark, c, CEIL - 0.06, side === 'N' ? -WALL_T / 2 : P.H + WALL_T / 2) : box(WALL_T * 1.2, 0.12, L, mDark, side === 'W' ? -WALL_T / 2 : P.W + WALL_T / 2, CEIL - 0.06, c); R.walls.push({ o: f, side, kind: 'top' }); }
    }
    for (const d of doorsOn(side)) { // 문 상인방
      R.walls.push({ side, kind: 'top', o: horiz ? box(d.w, CEIL - 2.4, WALL_T, mDark, d.pos, 2.4 + (CEIL - 2.4) / 2, side === 'N' ? -WALL_T / 2 : P.H + WALL_T / 2)
        : box(WALL_T, CEIL - 2.4, d.w, mDark, side === 'W' ? -WALL_T / 2 : P.W + WALL_T / 2, 2.4 + (CEIL - 2.4) / 2, d.pos) });
    }
  };
  if (P.floorMask) { /* 사각형이 아닌 평면은 외곽만 대략: 사각형 벽으로 그린다 */ }
  ['N', 'S', 'W', 'E'].forEach(wallSide);

  // 집기
  const spots = [];
  for (const it of P.items) {
    if (it.type === 'ignore') continue;
    const disp = it.disp || (it.type === 'wall' ? 'shelf' : it.type === 'counter' ? 'counter' : it.type === 'fitting' ? 'fitting' : it.type === 'block' ? 'block' : it.type === 'partition' ? 'partition' : 'table');
    const x = it.x, z = it.y, w = Math.max(0.2, it.w), d = Math.max(0.2, it.d), n = Math.max(3, (it.products || []).length * 4);
    const S1 = /^S · /.test(it.name || '');
    if (buildKit(disp, it, x, z, w, d, it.pt, spots)) continue;
    if (disp === 'partition' && it.pts) { for (let k = 1; k < it.pts.length; k++) { const [a, b] = [it.pts[k - 1], it.pts[k]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); const o = box(L, 2.4, 0.1, mWall, (a[0] + b[0]) / 2, 1.2, (a[1] + b[1]) / 2); o.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]); } continue; }
    if (disp === 'block') { box(w, CEIL, d, mStone, x, CEIL / 2, z); continue; }
    if (buildBase(disp, it, x, z, w, d, it.pt, S1, n)) continue;
    if (disp === 'station') { // 체험 스테이션: 원형 세면대 (석재 몸체 + 흰 볼 + 수전)
      cyl(Math.min(w, d) / 2, 0.85, mStone, x, 0.425, z, 48);
      cyl(Math.min(w, d) / 2 - 0.18, 0.06, mWhite, x, 0.86, z, 48);
      cyl(0.015, 0.3, mAcc, x, 1.0, z - Math.min(w, d) / 2 + 0.2, 12);
      bottles(x + Math.min(w, d) / 2 - 0.18, z, 0.08, 0.3, 0.88, 3, 1);
      spots.push([x, z, 0.6]); continue;
    }
    if (disp === 'consult' || disp === 'community') { // 상담 · 커뮤니티: 테이블 + 의자
      const round = it.shape === 'round';
      if (round) { cyl(Math.min(w, d) / 2 - 0.15, 0.04, mWood, x, 0.74, z, 48); cyl(0.04, 0.7, mMetal, x, 0.36, z, 12); cyl(0.25, 0.02, mMetal, x, 0.01, z, 24); }
      else { box(w - 0.3, 0.04, d - 0.2, mWood, x, 0.74, z); for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(0.022, 0.72, mMetal, x + sx * (w / 2 - 0.25), 0.36, z + sz * (d / 2 - 0.18), 10); }
      for (const [dx, dz] of round ? [[-0.55, 0], [0.55, 0]] : [[-w / 2 + 0.1, 0], [w / 2 - 0.1, 0]]) { const g = grp(x + dx, 0, z + dz, dx < 0 ? Math.PI / 2 : -Math.PI / 2); gb(g, 0.42, 0.04, 0.42, mWood, 0, 0.46, 0); gb(g, 0.42, 0.36, 0.03, mWood, 0, 0.66, -0.2); for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb(g, 0.025, 0.44, 0.025, mMetal, sx * 0.18, 0.22, sz * 0.18, false); }
      continue;
    }
    const h = 0.8; box(w, h, d, mWood, x, h / 2, z); goods(it.pt, x, z, Math.max(0.2, w - 0.3), Math.max(0.15, d - 0.3), h, n);
  }

  // 조명: 은은한 하늘빛 + 천장 매입등 격자 + 정점(S · 체험) 스포트
  const lux = S.lux || 0.8;
  root.add(new THREE.HemisphereLight(light, mix(cDark, 0x000000, 0.4), 0.5 * lux));
  const mDL = new THREE.MeshBasicMaterial({ color: mix(new THREE.Color(light), 0xffffff, 0.5) }), mRim = M(0xd8d6d2, { roughness: 0.4 });
  const downlight = (x, z, r = 0.07) => { const rim = new THREE.Mesh(new THREE.CircleGeometry(r + 0.018, 24), mRim); rim.rotation.x = Math.PI / 2; rim.position.set(x, CEIL - 0.002, z); const d = new THREE.Mesh(new THREE.CircleGeometry(r, 24), mDL); d.rotation.x = Math.PI / 2; d.position.set(x, CEIL - 0.004, z); root.add(rim, d); };
  const key = new THREE.DirectionalLight(light, 0.6 * lux); key.position.set(P.W * 0.3, 8, P.H * 1.2); key.target.position.set(P.W / 2, 0, P.H / 2);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); const sc = key.shadow.camera; sc.left = -P.W; sc.right = P.W; sc.top = P.H; sc.bottom = -P.H; sc.far = 40; key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02; key.shadow.radius = 3;
  root.add(key, key.target);
  for (let gx = 1.2; gx < P.W; gx += 2.4) for (let gz = 1.2; gz < P.H; gz += 2.4) { const p = new THREE.PointLight(light, 1.2 * lux, 4.5, 2); p.position.set(gx, CEIL - 0.1, gz); root.add(p); downlight(gx, gz); }
  for (const [x, z, s] of spots) { const sp = new THREE.SpotLight(light, 14 * s * lux, 6, Math.PI / 9, 0.5, 1.6); sp.position.set(x, CEIL - 0.05, z); sp.target.position.set(x, 0.9, z); sp.castShadow = true; sp.shadow.mapSize.set(1024, 1024); sp.shadow.radius = 4; sp.shadow.bias = -0.0008; root.add(sp, sp.target); downlight(x, z, 0.05); }

  setView(view);
}

export function setView(view) {
  if (!R || !R.P) return; const P = R.P, c = R.camera, t = R.controls.target;
  // 비스듬히 · 위에서: 카메라 쪽 두 벽(남 · 동)을 허리 높이로 잘라 안이 보이게 (돌하우스 단면)
  const cut = view === 'iso' ? new Set(['S', 'E']) : new Set();
  for (const w of R.walls) {
    const low = cut.has(w.side);
    if (w.kind === 'top') { w.o.visible = !low; continue; }
    const k = low ? 0.35 / CEIL : 1; w.o.scale.y = k; w.o.position.y = (CEIL * k) / 2;
  }
  if (view === 'top') { c.position.set(P.W / 2, Math.max(P.W, P.H) * 1.25, P.H / 2 + 0.01); t.set(P.W / 2, 0, P.H / 2); }
  else if (view === 'iso') { c.position.set(P.W * 1.45, Math.max(P.W, P.H) * 0.75, P.H * 1.35); t.set(P.W / 2, 0.6, P.H / 2); }
  else { // 입구에서 눈높이로 안쪽을 본다
    const d = P.doors.in, [x, z, dx, dz] = d.side === 'S' ? [d.pos, P.H + 0.6, 0, -1] : d.side === 'N' ? [d.pos, -0.6, 0, 1] : d.side === 'W' ? [-0.6, d.pos, 1, 0] : [P.W + 0.6, d.pos, -1, 0];
    c.position.set(x, 1.6, z); t.set(x + dx * 4, 1.2, z + dz * 4);
  }
  R.controls.update(); R.dirty = true;
}
