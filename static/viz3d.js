// 추천 배치 → 3D 공간 보기 (Three.js)
// 평면(x 오른쪽, y 아래=입구 쪽 남)을 그대로 세운다: 평면 x → 3D x, 평면 y → 3D z, 높이 → 3D y
// 집기 모양은 진열 방식(disp)별로 간단한 매스 + 상품(작은 병)으로, 색 · 조명은 콘셉트 원형의 팔레트와 색온도를 따른다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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
  R = { renderer, scene, camera, controls, root: null, el, raf: 0, P: null };
  new ResizeObserver(() => resize()).observe(el);
  resize();
}
function resize() {
  if (!R) return; const w = R.el.clientWidth || 600, h = R.el.clientHeight || 400;
  R.renderer.setSize(w, h, false); R.camera.aspect = w / h; R.camera.updateProjectionMatrix();
}
function loop() { R.raf = requestAnimationFrame(loop); R.controls.update(); R.renderer.render(R.scene, R.camera); }
export function start() { if (R && !R.raf) loop(); }
export function stop() { if (R && R.raf) { cancelAnimationFrame(R.raf); R.raf = 0; } }
export const snapshot = () => (R ? (R.renderer.render(R.scene, R.camera), R.renderer.domElement.toDataURL('image/png')) : null);

function clear() {
  if (!R.root) return;
  R.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
  R.scene.remove(R.root); R.root = null;
}

// 판자 무늬 바닥 텍스처 (원목 · 테라조 · 타일 느낌만)
function floorTex(base, kind) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  const col = new THREE.Color(base); g.fillStyle = `#${col.getHexString()}`; g.fillRect(0, 0, 512, 512);
  if (kind === 'wood') for (let y = 0; y < 512; y += 64) { g.fillStyle = `rgba(0,0,0,${0.04 + Math.random() * 0.05})`; g.fillRect(0, y, 512, 62); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y + 62, 512, 2); const off = (y / 64) % 2 ? 256 : 0; g.fillRect(off + 120, y, 2, 62); }
  else if (kind === 'terrazzo') for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '60,50,40' : '255,255,255'},${0.15 + Math.random() * 0.3})`; g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 4, 0, 7); g.fill(); }
  else if (kind === 'stone') { g.strokeStyle = 'rgba(0,0,0,0.10)'; g.lineWidth = 2; for (let k = 0; k <= 512; k += 256) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 512); g.moveTo(0, k); g.lineTo(512, k); g.stroke(); } g.strokeStyle = 'rgba(120,100,80,0.12)'; g.lineWidth = 1; for (let k = 0; k < 14; k++) { g.beginPath(); let x = Math.random() * 512, y = Math.random() * 512; g.moveTo(x, y); for (let q = 0; q < 6; q++) { x += Math.random() * 60 - 20; y += Math.random() * 30 - 15; g.lineTo(x, y); } g.stroke(); } }
  else if (kind === 'concrete' || kind === 'carpet') { for (let k = 0; k < 4000; k++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${kind === 'carpet' ? 0.06 : 0.04})`; g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2); } }
  else { g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 2; for (let k = 0; k <= 512; k += 128) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 512); g.moveTo(0, k); g.lineTo(512, k); g.stroke(); } }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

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

  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...o });
  const mWall = M(cWall, { roughness: 0.95 }), mWood = M(cWood, { roughness: 0.6 }), mDark = M(cDark, { roughness: 0.5 }), mAcc = M(cAccent, { roughness: 0.4, metalness: 0.3 });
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
  const plant = (x, y, z, s = 1) => { const lm = [Mc(0x3f6b45, { roughness: 0.8 }), Mc(0x5f8f4e, { roughness: 0.8 }), Mc(0x2f4f35, { roughness: 0.8 })]; for (let k = 0; k < 5; k++) { const a = k * 1.3, r = (0.12 + (k % 3) * 0.06) * s; const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), lm[k % 3]); o.position.set(x + Math.cos(a) * 0.12 * s, y + r + (k % 2) * 0.12 * s, z + Math.sin(a) * 0.12 * s); o.castShadow = true; root.add(o); } };
  // ---------- 키트 집기 (브랜드다운 모양) ----------
  const buildKit = (disp, it, x, z, w, d, pt, spots) => {
    const along = w >= d, L = along ? w : d, D = along ? d : w, rot = along ? 0 : 1;
    switch (disp) {
      case 'installation': { // 아트 인스톨레이션: 낮은 원형 단 + 비틀어 쌓은 거대한 오브제 + 회전 링
        const r = Math.min(w, d) / 2; cyl(r, 0.12, mDark, x, 0.06, z, 64);
        const om = M(mix(cWall, 0x8a8a8a, 0.4), { roughness: 0.35, metalness: 0.5 });
        for (let k = 0; k < 6; k++) { const s = 0.9 - k * 0.11, o = box(s, 0.32, s * 0.7, om, x, 0.3 + k * 0.33, z); o.rotation.y = k * 0.42; }
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.75, 0.03, 12, 64), mAcc); ring.position.set(x, 2.3, z); ring.rotation.x = Math.PI / 2.3; ring.castShadow = true; root.add(ring);
        spots.push([x, z, 1.4]); return true; }
      case 'mirror': { // 착용 미러: 얇은 받침 + 세운 거울 + 작은 선반
        const g = grp(x, 0, z, rot ? Math.PI / 2 : 0); gbox(g, L, 0.05, D, mDark, 0, 0.025, 0); gbox(g, 0.6, 1.7, 0.03, mDark, 0, 0.9, -D / 2 + 0.1);
        gbox(g, 0.54, 1.55, 0.01, M(0xd4dde2, { roughness: 0.12, metalness: 0.25 }), 0, 0.92, -D / 2 + 0.12); gbox(g, L * 0.8, 0.03, 0.2, mWood, 0, 1.0, 0.1); goods('eye', x, z, 0.4, 0.1, 1.02, 2, rot); return true; }
      case 'eyeplinth': { box(w * 0.7, 1.05, d * 0.7, mStone, x, 0.525, z); box(w * 0.7 - 0.04, 0.3, d * 0.7 - 0.04, mGlass, x, 1.2, z, false); goods('eye', x, z, 0.25, 0.1, 1.06, 1); spots.push([x, z, 0.9]); return true; }
      case 'eyetable': { box(w, 0.06, d, mDark, x, 0.78, z); for (const s of [-1, 1]) box(along ? 0.05 : w - 0.1, 0.75, along ? d - 0.1 : 0.05, mDark, x + (along ? s * (w / 2 - 0.15) : 0), 0.375, z + (along ? 0 : s * (d / 2 - 0.15))); goods('eye', x, z, L - 0.2, D - 0.2, 0.81, 8, rot, Math.round(x * 3)); return true; }
      case 'eyewall': { const g = grp(x, 0, z, 0); gbox(g, w, 2.4, d, M(0xc9d2d8, { roughness: 0.15, metalness: 0.25 }), 0, 1.2, 0); for (let k = 0; k < 4; k++) { gbox(g, along ? w - 0.2 : d + 0.1, 0.02, along ? d + 0.1 : w - 0.2, mDark, 0, 0.9 + k * 0.32, 0); } const f = along ? (z < (R.P.H / 2) ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1); for (let k = 0; k < 4; k++) goods('eye', x + (along ? 0 : f * 0.3), z + (along ? f * 0.3 : 0), along ? L - 0.3 : 0.12, along ? 0.12 : L - 0.3, 0.91 + k * 0.32, 6, rot, k); return true; }
      case 'studio': { // 커스텀 스튜디오: 흰 카운터 + 화면 4개 + 프린터 + 등받이 없는 의자
        box(w, 0.95, d, mWhite, x, 0.475, z); box(w + 0.04, 0.04, d + 0.04, mAcc, x, 0.97, z);
        const sc = M(0x0b0b0e, { roughness: 0.2 }), glow = new THREE.MeshBasicMaterial({ color: 0x9fd8ff });
        for (let k = 0; k < 4; k++) { const u = -L / 2 + (k + 0.5) * L / 4; const [sx, sz] = along ? [x + u, z] : [x, z + u]; const o = box(along ? 0.4 : 0.03, 0.28, along ? 0.03 : 0.4, sc, sx, 1.25, sz); const gl = box(along ? 0.36 : 0.01, 0.24, along ? 0.01 : 0.36, glow, sx + (along ? 0 : 0.02), 1.25, sz + (along ? 0.02 : 0)); gl.castShadow = false; cyl(0.17, 0.62, mAcc, along ? sx : x + (x < R.P.W / 2 ? 1 : -1) * (D / 2 + 0.35), 0.31, along ? z + (z < R.P.H / 2 ? 1 : -1) * (D / 2 + 0.35) : sz, 16); }
        goods('case', x, z, L * 0.5, 0.2, 0.99, 6, rot, 2); spots.push([x, z, 1.0]); return true; }
      case 'photobooth': { // 포토 부스: 컬러 배경 벽 + 링 라이트
        const g = grp(x, 0, z, rot ? Math.PI / 2 : 0); gbox(g, L, 2.5, 0.12, mAcc, 0, 1.25, -D / 2 + 0.06); gbox(g, L, 0.02, D, M(0xffffff), 0, 0.01, 0);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.02, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffffff })); ring.position.set(0, 1.5, D / 2 - 0.1); g.add(ring); gbox(g, 0.03, 1.5, 0.03, mDark, 0, 0.75, D / 2 - 0.1); spots.push([x, z, 0.8]); return true; }
      case 'caseisland': { box(w, 0.9, d, mWhite, x, 0.45, z); box(w + 0.02, 0.08, d + 0.02, mAcc, x, 0.04, z); box(w * 0.5, 0.18, d * 0.4, M(0xffffff, { roughness: 0.3 }), x, 0.99, z); goods('case', x, z, L - 0.15, D - 0.15, 0.9, 20, rot, Math.round(z * 5)); return true; }
      case 'casewall': { // 케이스 그리드 월: 흰 타공판 + 컬러 케이스 격자
        box(w, 2.4, d, mWhite, x, 1.2, z); const f = along ? (z < R.P.H / 2 ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1), C = KITC.case;
        const cols = Math.floor((L - 0.2) / 0.13), rows = 11;
        const geo = new THREE.BoxGeometry(along ? 0.085 : 0.014, 0.16, along ? 0.014 : 0.085), inst = new THREE.InstancedMesh(geo, M(0xffffff, { roughness: 0.35 }), cols * rows), mt = new THREE.Matrix4(), col = new THREE.Color();
        let q = 0; for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const u = -L / 2 + 0.1 + (k + 0.5) * (L - 0.2) / cols, yy = 0.35 + r * 0.19; mt.makeTranslation(along ? x + u : x + f * (D / 2 + 0.01), yy, along ? z + f * (D / 2 + 0.01) : z + u); inst.setMatrixAt(q, mt); inst.setColorAt(q, col.setHex(C[(k * 7 + r * 3 + Math.round(x * 10)) % C.length])); q++; }
        inst.receiveShadow = true; root.add(inst); return true; }
      case 'teabar': { // 홍삼 티 바: 월넛 바 + 레드 패널 + 찻잔 + 스툴
        box(w, 1.0, d, mWood, x, 0.5, z); box(w + 0.06, 0.05, d + 0.06, mAcc, x, 1.03, z);
        for (let k = 0; k < 5; k++) { const u = -L / 2 + (k + 0.5) * L / 5; const [sx, sz] = along ? [x + u, z] : [x, z + u]; cyl(0.04, 0.05, mWhite, sx, 1.08, sz, 16); const off = (along ? (z < R.P.H / 2 ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1)) * (D / 2 + 0.35); cyl(0.16, 0.7, mDark, along ? sx : x + off, 0.35, along ? z + off : sz, 16); }
        goods('health', x, z, L * 0.5, 0.15, 1.055, 4, rot); spots.push([x, z, 0.9]); return true; }
      case 'jarcase': { box(w * 0.8, 0.9, d * 0.8, mWood, x, 0.45, z); box(w * 0.8 + 0.06, 0.05, d * 0.8 + 0.06, mAcc, x, 0.92, z); box(w * 0.8 - 0.06, 0.45, d * 0.8 - 0.06, mGlass, x, 1.17, z, false); const j = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), Mc(0x2a1a12, { roughness: 0.15 })); j.scale.y = 1.1; j.position.set(x, 1.12, z); j.castShadow = true; root.add(j); spots.push([x, z, 1.0]); return true; }
      case 'giftcase': { box(w, 0.85, d, mWood, x, 0.425, z); box(w - 0.04, 0.35, d - 0.04, mGlass, x, 1.03, z, false); goods('health', x, z, L - 0.25, D - 0.2, 0.86, 8, rot); return true; }
      case 'boxtable': { box(w, 0.75, d, mWood, x, 0.375, z); box(w * 0.6, 0.15, d * 0.6, mAcc, x, 0.825, z); goods('health', x, z, L - 0.2, D - 0.2, 0.9, 10, rot, 1); return true; }
      case 'boxshelf': { // 격자 선반: 월넛 격자 + 붉은 상자
        box(w, 2.3, d, mWood, x, 1.15, z); const f = along ? (z < R.P.H / 2 ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1);
        for (let k = 0; k < 5; k++) { const y = 0.35 + k * 0.4; box(along ? L : D + 0.06, 0.03, along ? D + 0.06 : L, mDark, x, y, z, false); goods('health', x + (along ? 0 : f * 0.05), z + (along ? f * 0.05 : 0), along ? L - 0.2 : 0.2, along ? 0.2 : L - 0.2, y + 0.015, 8, rot, k); }
        return true; }
      case 'planter': { // 그린 아일랜드: 원형 화단 + 나무 + 둘레 선반
        const r = Math.min(w, d) / 2; cyl(r, 0.5, mWood, x, 0.25, z, 48); cyl(r - 0.08, 0.06, M(0x3a2c20, { roughness: 1 }), x, 0.5, z, 48);
        cyl(0.06, 1.6, M(0x5a4030), x, 1.3, z, 10); plant(x, 1.6, z, 2.4); plant(x + r * 0.5, 0.5, z, 1.1); plant(x - r * 0.5, 0.5, z + 0.2, 1.0); plant(x, 0.5, z - r * 0.5, 1.2);
        goods('beauty', x, z + r - 0.12, r, 0.1, 0.53, 6, 0); spots.push([x, z, 1.1]); return true; }
      case 'refill': { // 리필 스테이션: 카운터 + 투명 탱크 + 수전
        box(w, 0.9, d, mWood, x, 0.45, z); const tm = new THREE.MeshPhysicalMaterial({ color: 0xcfe8d0, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.6 });
        for (let k = 0; k < 4; k++) { const u = -L / 2 + (k + 0.5) * L / 4; const [sx, sz] = along ? [x + u, z] : [x, z + u]; const t = cyl(0.13, 0.55, tm, sx, 1.2, sz, 24); t.castShadow = false; cyl(0.14, 0.04, mAcc, sx, 1.49, sz, 24); cyl(0.13, 0.05, mAcc, sx, 0.93, sz, 24); }
        return true; }
      case 'tester': { box(w, 0.85, d, mWhite, x, 0.425, z); box(w * 0.5, 0.25, 0.04, M(0xd4dde2, { roughness: 0.12, metalness: 0.25 }), x, 1.0, z); goods('beauty', x, z, L - 0.25, D - 0.25, 0.85, 12, rot, 2); plant(x + (along ? L / 2 - 0.15 : 0), 0.85, z + (along ? 0 : L / 2 - 0.15), 0.5); return true; }
      case 'gondola': { box(w, 0.1, d, mDark, x, 0.05, z); box(along ? w : 0.05, 1.35, along ? 0.05 : d, mWood, x, 0.7, z); for (let k = 0; k < 3; k++) { const y = 0.3 + k * 0.42; box(w - 0.04, 0.025, d - 0.04, mWood, x, y, z, false); goods('beauty', x, z, L - 0.15, D - 0.15, y + 0.013, 14, rot, k); } return true; }
      case 'beautywall': { box(w, 2.3, d, mWood, x, 1.15, z); const f = along ? (z < R.P.H / 2 ? 1 : -1) : (x < R.P.W / 2 ? 1 : -1); for (let k = 0; k < 5; k++) { const y = 0.35 + k * 0.38; box(along ? L - 0.1 : D + 0.08, 0.025, along ? D + 0.08 : L - 0.1, mWhite, x, y, z, false); goods('beauty', x + (along ? 0 : f * 0.08), z + (along ? f * 0.08 : 0), along ? L - 0.2 : 0.16, along ? 0.16 : L - 0.2, y + 0.013, 16, rot, k); } plant(x + (along ? L / 2 - 0.2 : f * 0.4), 2.3, z + (along ? f * 0.4 : L / 2 - 0.2), 0.7); return true; }
    }
    return false;
  };

  // 바닥 · 천장선 · 벽 (문 자리는 비움)
  const ft = floorTex(Mt.floor ? new THREE.Color(Mt.floor) : S.floorKind === 'wood' ? mix(cWood, 0xffffff, 0.25) : mix(cWall, 0x808080, 0.15), S.floorKind || 'tile'); ft.repeat.set(P.W / 3, P.H / 3);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(P.W, P.H), M(0xffffff, { map: ft, roughness: S.floorKind === 'carpet' ? 0.95 : S.floorKind === 'stone' || S.floorKind === 'concrete' ? 0.4 : 0.55 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(P.W / 2, 0, P.H / 2); floor.receiveShadow = true; root.add(floor);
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
    if (disp === 'shelf') { // 벽장: 프레임 + 선반 4단 + 병
      const H2 = 2.1, along = w >= d, L = along ? w : d, D = along ? d : w;
      box(w, H2, d, M(mix(cWood, 0x000000, 0.15)), x, H2 / 2, z).material.transparent = false;
      const front = along ? (z < P.H / 2 ? 1 : -1) : (x < P.W / 2 ? 1 : -1);
      for (let k = 0; k < 4; k++) {
        const y = 0.45 + k * 0.42;
        const sx = along ? L - 0.08 : D + 0.04, sz = along ? D + 0.04 : L - 0.08;
        box(sx, 0.025, sz, mWood, x + (along ? 0 : front * 0.02), y, z + (along ? front * 0.02 : 0), false);
        goods(it.pt, x + (along ? 0 : front * D * 0.15), z + (along ? front * D * 0.15 : 0), along ? L - 0.2 : 0.18, along ? 0.18 : L - 0.2, y + 0.0125, Math.ceil(n / 4), along ? 0 : 1, k);
      }
      continue;
    }
    if (disp === 'counter') { box(w, 1.0, d, mDark, x, 0.5, z); box(w + 0.04, 0.04, d + 0.04, mStone, x, 1.02, z); continue; }
    if (disp === 'fitting') { box(w, 2.2, d, mWood, x, 1.1, z); continue; }
    if (disp === 'station') { // 체험 스테이션: 원형 세면대 (석재 몸체 + 흰 볼 + 수전)
      cyl(Math.min(w, d) / 2, 0.85, mStone, x, 0.425, z, 48);
      cyl(Math.min(w, d) / 2 - 0.18, 0.06, mWhite, x, 0.86, z, 48);
      cyl(0.015, 0.3, mAcc, x, 1.0, z - Math.min(w, d) / 2 + 0.2, 12);
      bottles(x + Math.min(w, d) / 2 - 0.18, z, 0.08, 0.3, 0.88, 3, 1);
      spots.push([x, z, 0.6]); continue;
    }
    if (disp === 'consult' || disp === 'community') { // 상담 · 커뮤니티: 테이블 + 의자
      const round = it.shape === 'round';
      if (round) cyl(Math.min(w, d) / 2 - 0.15, 0.04, mWood, x, 0.74, z); else box(w - 0.3, 0.04, d - 0.2, mWood, x, 0.74, z);
      cyl(0.05, 0.72, mDark, x, 0.36, z, 12);
      for (const [dx, dz] of round ? [[-0.55, 0], [0.55, 0]] : [[-w / 2 + 0.1, 0], [w / 2 - 0.1, 0]]) { cyl(0.18, 0.45, mDark, x + dx, 0.225, z + dz, 20); }
      continue;
    }
    if (disp === 'case' || S1) { // 쇼케이스: 좌대 + 유리 덮개, S는 단독 좌대 + 스포트
      const baseH = S1 ? 1.0 : 0.85;
      box(w, baseH, d, S1 ? mStone : mWood, x, baseH / 2, z);
      box(w - 0.04, 0.38, d - 0.04, mGlass, x, baseH + 0.19, z, false);
      goods(it.pt, x, z, Math.min(0.5, w - 0.2), Math.min(0.3, d - 0.2), baseH, S1 ? 2 : 6);
      if (S1) spots.push([x, z, 1.0]);
      continue;
    }
    // 평대 · 원형 매대 · 기타
    const h = disp === 'floor' ? 0.3 : 0.8;
    if (it.shape === 'round') cyl(Math.min(w, d) / 2, h, mWood, x, h / 2, z, 48); else box(w, h, d, mWood, x, h / 2, z);
    goods(it.pt, x, z, Math.max(0.2, w - 0.3), Math.max(0.15, d - 0.3), h, n);
  }

  // 조명: 은은한 하늘빛 + 천장 매입등 격자 + 정점(S · 체험) 스포트
  const lux = S.lux || 0.8;
  root.add(new THREE.HemisphereLight(light, mix(cDark, 0x000000, 0.4), 0.55 * lux));
  const key = new THREE.DirectionalLight(light, 0.6 * lux); key.position.set(P.W * 0.3, 8, P.H * 1.2); key.target.position.set(P.W / 2, 0, P.H / 2);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); const sc = key.shadow.camera; sc.left = -P.W; sc.right = P.W; sc.top = P.H; sc.bottom = -P.H; sc.far = 40; key.shadow.bias = -0.0005;
  root.add(key, key.target);
  for (let gx = 1.2; gx < P.W; gx += 2.4) for (let gz = 1.2; gz < P.H; gz += 2.4) { const p = new THREE.PointLight(light, 1.2 * lux, 4.5, 2); p.position.set(gx, CEIL - 0.1, gz); root.add(p); }
  for (const [x, z, s] of spots) { const sp = new THREE.SpotLight(light, 14 * s * lux, 6, Math.PI / 9, 0.5, 1.6); sp.position.set(x, CEIL - 0.05, z); sp.target.position.set(x, 0.9, z); sp.castShadow = true; root.add(sp, sp.target); }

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
  R.controls.update();
}
