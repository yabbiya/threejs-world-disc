// =====================================================================
//  World Disc — 원형 세계 디스크 위의 인류 문명 진화사 (12초 무한 루프)
//
//  루프 설계 원칙
//  - 모든 움직임은 "루프 진행도 p (0~1)" 하나로 계산한다.
//  - 회전/주기 운동은 p 에 '정수' 배수를 곱한 값만 쓴다 → p=0 과 p=1 의 모습이 완전히 같다.
//  - 원반은 12초에 정확히 한 바퀴. 시대 i 는 원반 위 각도 i·90° 에 놓여 있어서,
//    원반이 돌면 시대가 차례로 카메라 앞을 지나간다.
// =====================================================================
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ---------------------------------------------------------------- 기본값
const LOOP = 12; // 초
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const R = 12; // 원반 반지름
const SECTOR = Math.PI / 2; // 시대 하나가 차지하는 각도(90°)

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const fract = (x) => x - Math.floor(x);
const wave = (p, cycles, phase = 0) => Math.sin(TAU * (p * cycles + phase)); // 루프와 맞물리는 사인파

// 항상 같은 배치가 나오도록 시드 고정 난수
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261217);
const rr = (a, b) => a + (b - a) * rand();

// 원반 위 극좌표 → 원반 로컬 좌표. θ=0 이 카메라 정면(+Z).
const polar = (theta, r, y = 0) => new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r);

// 시대 가중치: u 는 "시대 단위" 위치(0~4 순환). 두 시대 사이에서 부드럽게 섞인다.
function eraBlend(u) {
  u = ((u % 4) + 4) % 4;
  const i = Math.floor(u);
  const t = smooth(0.28, 0.72, u - i);
  const w = [0, 0, 0, 0];
  w[i] += 1 - t;
  w[(i + 1) % 4] += t;
  return w;
}

// ---------------------------------------------------------------- 렌더러 · 장면 · 카메라
const canvas = document.querySelector('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x000000, 0.02);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 400);
// 세로 녹화(?record + 세로 창) 여부. 쇼츠는 화면이 좁고 길어서 옆에서 보면 원반 양끝이 잘리고
// 위아래가 하늘·바닥으로 비므로, 이때만 카메라를 높여 내려다본다. 공개 데모 화면은 그대로 둔다.
const IS_RECORD = new URLSearchParams(location.search).has('record');

const world = new THREE.Group(); // 회전하는 원반과 그 위 모든 것
scene.add(world);

const updaters = []; // (p, w) => void, 매 프레임 호출
// 시대별 '활동도': 산업 시설의 불빛·연기, AI 도시의 네온이 해당 시대에만 켜지도록
const level = { industry: 1, ai: 1 };
const aiNeon = []; // { m: material, base: Color }
const regNeon = (m) => (aiNeon.push({ m, base: m.color.clone() }), m);

// ---------------------------------------------------------------- 재질 · 메시 도우미
const matCache = new Map();
function M(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.88, metalness: 0, ...opts }));
  }
  return matCache.get(key);
}
// 블룸(빛 번짐)에 걸리도록 1 보다 밝은 색을 쓰는 발광 재질
function neon(hex, k = 2.4, extra = {}) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), ...extra });
}
function mesh(geo, mat, { cast = true, recv = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = recv;
  return m;
}
// 원반 위 (θ, r) 에 배치하고, 정면이 원반 바깥(카메라 쪽)을 보도록 돌린다.
function place(obj, theta, r, y = 0) {
  obj.position.copy(polar(theta, r, y));
  obj.rotation.y = theta;
  world.add(obj);
  return obj;
}

// 창문 텍스처(캔버스로 직접 그림)
function windowTexture({ bg, lit, off, cols = 4, rows = 10, chance = 0.55, frame = 2 }) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 64, 128);
  const cw = 64 / cols;
  const ch = 128 / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      g.fillStyle = rand() < chance ? lit[Math.floor(rand() * lit.length)] : off;
      g.fillRect(x * cw + frame, y * ch + frame, cw - frame * 2, ch - frame * 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

// 공용 지오메트리(같은 모양은 한 번만 만든다)
const GEO = {
  trunk: new THREE.CylinderGeometry(0.07, 0.11, 0.6, 5),
  cone1: new THREE.ConeGeometry(0.62, 0.95, 6),
  cone2: new THREE.ConeGeometry(0.48, 0.8, 6),
  cone3: new THREE.ConeGeometry(0.32, 0.65, 6),
  blob: new THREE.IcosahedronGeometry(0.55, 0),
  rock: new THREE.DodecahedronGeometry(0.3, 0),
  box: new THREE.BoxGeometry(1, 1, 1),
  puff: new THREE.IcosahedronGeometry(0.32, 0),
  orb: new THREE.IcosahedronGeometry(0.07, 0),
  tetra: new THREE.TetrahedronGeometry(0.09, 0),
};

function makePine(scale = 1, color = 0x2f6b3a) {
  const g = new THREE.Group();
  const t = mesh(GEO.trunk, M(0x5a3b25));
  t.position.y = 0.3;
  g.add(t);
  [GEO.cone1, GEO.cone2, GEO.cone3].forEach((geo, i) => {
    const c = mesh(geo, M(color));
    c.position.y = 0.8 + i * 0.42;
    c.rotation.y = rand() * TAU;
    g.add(c);
  });
  g.scale.setScalar(scale);
  return g;
}
function makeRoundTree(scale = 1, color = 0x4f8a3a) {
  const g = new THREE.Group();
  const t = mesh(GEO.trunk, M(0x6a4528));
  t.position.y = 0.3;
  t.scale.y = 1.4;
  g.add(t);
  const c = mesh(GEO.blob, M(color));
  c.position.y = 1.05;
  c.scale.set(1, 0.9, 1);
  c.rotation.set(rand(), rand(), rand());
  g.add(c);
  g.scale.setScalar(scale);
  return g;
}
function makePerson(color) {
  const g = new THREE.Group();
  const body = mesh(new THREE.CapsuleGeometry(0.13, 0.28, 2, 6), M(color));
  body.position.y = 0.3;
  const head = mesh(new THREE.IcosahedronGeometry(0.1, 0), M(0xc98d62));
  head.position.y = 0.62;
  g.add(body, head);
  return g;
}

// =====================================================================
//  1. 원반(World Disc) 본체
// =====================================================================
const ERA_GROUND = [0x4c7a32, 0x5b4b3d, 0x1b2133, 0x6a7a4e].map((h) => new THREE.Color(h));

function buildDisc() {
  // 윗면: 각도에 따라 시대별 땅색이 섞인다
  const top = new THREE.RingGeometry(0.0001, R, 144, 16);
  top.rotateX(-Math.PI / 2);
  const pos = top.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const center = new THREE.Color(0x6b6a46);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const th = Math.atan2(x, z);
    const w = eraBlend(th / SECTOR);
    c.setRGB(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      c.r += ERA_GROUND[k].r * w[k];
      c.g += ERA_GROUND[k].g * w[k];
      c.b += ERA_GROUND[k].b * w[k];
    }
    c.lerp(center, 1 - smooth(1.6, 3.2, r));
    const jitter = 0.9 + 0.2 * fract(Math.sin(i * 12.9898) * 43758.5453);
    colors.set([c.r * jitter, c.g * jitter, c.b * jitter], i * 3);
    // 자연 구역(숲·폐허)만 살짝 울퉁불퉁하게
    const nature = w[0] + w[3];
    if (r < R - 0.4 && r > 0.5) pos.setY(i, (jitter - 1) * 0.35 * nature);
  }
  top.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  top.computeVertexNormals();
  const topMesh = mesh(top, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }), { cast: false });
  world.add(topMesh);

  // 옆면 흙층
  const side = mesh(new THREE.CylinderGeometry(R, R * 0.96, 1.1, 96, 1, true), M(0x6b4a32), { cast: false });
  side.position.y = -0.55;
  world.add(side);
  const lip = mesh(new THREE.TorusGeometry(R, 0.12, 4, 96), M(0x3f5a2c), { cast: false });
  lip.rotation.x = Math.PI / 2;
  lip.position.y = -0.04;
  world.add(lip);

  // 아래쪽: 떠 있는 섬처럼 울퉁불퉁한 암석 뿌리(높이에 따라 지층 색)
  const under = new THREE.ConeGeometry(R * 0.96, 9, 28, 6);
  under.rotateX(Math.PI);
  const up = under.attributes.position;
  const ucol = new Float32Array(up.count * 3);
  const strata = [0x6b4a32, 0x5a443c, 0x4a3b3a, 0x3a3036, 0x2c2630].map((h) => new THREE.Color(h));
  const vmap = new Map(); // 이음매 정점이 같은 값으로 움직이도록
  for (let i = 0; i < up.count; i++) {
    const x = up.getX(i), y = up.getY(i), z = up.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    if (!vmap.has(key)) vmap.set(key, [rr(-0.5, 0.5), rr(-0.35, 0.35)]);
    const [n1, n2] = vmap.get(key);
    if (y < 4.4 && y > -4.4) {
      up.setX(i, x * (1 + n1 * 0.12));
      up.setZ(i, z * (1 + n1 * 0.12));
      up.setY(i, y + n2);
    }
    const band = clamp(Math.floor(((4.5 - y) / 9) * strata.length), 0, strata.length - 1);
    const sc = strata[band];
    ucol.set([sc.r, sc.g, sc.b], i * 3);
  }
  under.setAttribute('color', new THREE.BufferAttribute(ucol, 3));
  under.computeVertexNormals();
  const underMesh = mesh(under, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }), { cast: false });
  underMesh.position.y = -1.1 - 4.5;
  world.add(underMesh);

  // 원반 아래 떠다니는 바위들
  for (let i = 0; i < 10; i++) {
    const rock = mesh(new THREE.DodecahedronGeometry(rr(0.4, 1.1), 0), M(0x4a3d3c), { cast: false });
    const th = rr(0, TAU);
    const r = rr(9, 14);
    const y = rr(-8, -2.5);
    rock.position.copy(polar(th, r, y));
    rock.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    world.add(rock);
    const ph = rand();
    updaters.push((p) => {
      rock.position.y = y + 0.35 * wave(p, 2, ph);
      rock.rotation.y = TAU * p + ph * 6;
    });
  }
}

// 원반 중심: 모든 시대를 지켜보는 "시간의 나무"
function buildCenterTree() {
  const g = new THREE.Group();
  const hill = mesh(new THREE.CylinderGeometry(1.9, 2.5, 0.45, 9), M(0x6a6c48));
  hill.position.y = 0.1;
  g.add(hill);
  const trunk = mesh(new THREE.CylinderGeometry(0.18, 0.42, 2.6, 7), M(0x5a3c28));
  trunk.position.y = 1.6;
  g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const b = mesh(new THREE.CylinderGeometry(0.06, 0.13, 1.3, 5), M(0x5a3c28));
    const a = (i / 3) * TAU;
    b.position.set(Math.sin(a) * 0.45, 2.6, Math.cos(a) * 0.45);
    b.rotation.set(Math.cos(a) * 0.7, 0, -Math.sin(a) * 0.7);
    g.add(b);
  }
  const leafMats = [M(0x4f8a3a), M(0x6a9a3c), M(0x3d7a3a)];
  const blobs = [];
  for (let i = 0; i < 7; i++) {
    const s = rr(0.7, 1.15);
    const blob = mesh(new THREE.IcosahedronGeometry(s, 0), leafMats[i % 3]);
    const a = (i / 7) * TAU;
    const rad = i === 0 ? 0 : rr(0.6, 1.0);
    blob.position.set(Math.sin(a) * rad, 3.3 + rr(-0.2, 0.6) + (i === 0 ? 0.6 : 0), Math.cos(a) * rad);
    blob.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    g.add(blob);
    blobs.push(blob);
  }
  world.add(g);
  updaters.push((p) => {
    blobs.forEach((b, i) => (b.position.x += 0.0012 * wave(p, 3, i * 0.13)));
  });
}

// =====================================================================
//  2. 시대 ① 불의 발견 — 울창한 야생 숲과 모닥불 (θ = 0°)
// =====================================================================
const FIRE_POS = polar(0, 8.0);
let fireLight;

function buildForest() {
  const avoid = [
    { p: FIRE_POS, r: 2.4 },
    { p: polar(45 * DEG, 6.6), r: 1.3 }, // 풍차 자리
  ];
  const greens = [0x2f6b3a, 0x3c7d3a, 0x285c34, 0x4a8a3c, 0x5b8f3a];
  const trees = [];
  let tries = 0;
  while (trees.length < 70 && tries++ < 2000) {
    const th = rr(-62, 58) * DEG;
    const r = rr(2.6, 11.3);
    const pt = polar(th, r);
    if (avoid.some((a) => a.p.distanceTo(pt) < a.r)) continue;
    if (trees.some((t) => t.position.distanceTo(pt) < 0.75)) continue;
    // 강 근처는 비워 둔다
    if (Math.abs(th - riverTheta(r)) < 0.09 && r > 3) continue;
    const s = rr(0.75, 1.45);
    const tree = rand() < 0.65 ? makePine(s, greens[Math.floor(rand() * greens.length)]) : makeRoundTree(s * 0.9, greens[Math.floor(rand() * greens.length)]);
    tree.position.copy(pt);
    tree.rotation.y = rand() * TAU;
    world.add(tree);
    trees.push(tree);
  }
  trees.forEach((t, i) => {
    const ph = rand();
    updaters.push((p) => {
      t.rotation.z = 0.035 * wave(p, 3, ph);
    });
  });

  // 바위
  for (let i = 0; i < 14; i++) {
    const rock = mesh(GEO.rock, M(0x77736a));
    rock.position.copy(polar(rr(-55, 55) * DEG, rr(3, 11.4), 0.05));
    rock.scale.setScalar(rr(0.6, 1.8));
    rock.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    world.add(rock);
  }

  // ---- 모닥불
  const camp = new THREE.Group();
  camp.position.copy(FIRE_POS);
  world.add(camp);
  for (let i = 0; i < 9; i++) {
    const s = mesh(GEO.rock, M(0x6d6860));
    const a = (i / 9) * TAU;
    s.position.set(Math.cos(a) * 0.55, 0.06, Math.sin(a) * 0.55);
    s.scale.setScalar(0.55);
    camp.add(s);
  }
  for (let i = 0; i < 3; i++) {
    const log = mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 5), M(0x4a2f1c));
    log.rotation.set(Math.PI / 2 - 0.35, (i / 3) * TAU, 0, 'YXZ');
    log.position.y = 0.16;
    camp.add(log);
  }
  const flameDefs = [
    { r: 0.3, h: 0.95, c: 0xff5a14, k: 3.2 },
    { r: 0.22, h: 0.75, c: 0xff9a2a, k: 3.6 },
    { r: 0.13, h: 0.5, c: 0xffe27a, k: 4.0 },
  ];
  const flames = flameDefs.map((d) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(d.r, d.h, 5), neon(d.c, d.k));
    f.position.y = 0.2 + d.h / 2;
    camp.add(f);
    return f;
  });
  fireLight = new THREE.PointLight(0xff8a3a, 30, 14, 1.6);
  fireLight.position.y = 0.9;
  camp.add(fireLight);

  // 불티(embers): 2초 수명 × 6회 = 정확히 12초 주기
  const EMB = 90;
  const eg = new THREE.BufferGeometry();
  const ep = new Float32Array(EMB * 3);
  const ec = new Float32Array(EMB * 3);
  eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
  eg.setAttribute('color', new THREE.BufferAttribute(ec, 3));
  const embers = new THREE.Points(
    eg,
    new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  embers.frustumCulled = false;
  camp.add(embers);
  const eSeeds = Array.from({ length: EMB }, () => [rand(), rand(), rand()]);

  // 불가에 둘러앉은 사람들 + 원시 움막
  const ppl = [0, 1, 2, 3].map((i) => {
    const person = makePerson([0x7a4a2a, 0x8a5a32, 0x6a3f28, 0x93633a][i]);
    const a = (i / 4) * TAU + 0.4;
    person.position.set(Math.cos(a) * 1.25, 0, Math.sin(a) * 1.25);
    person.lookAt(camp.position.x, 0, camp.position.z); // 대략 불 쪽
    person.rotation.set(0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0);
    person.scale.setScalar(0.9);
    camp.add(person);
    return person;
  });
  [-1, 1].forEach((side, i) => {
    const tent = mesh(new THREE.ConeGeometry(0.75, 1.5, 6), M(i ? 0x9a7650 : 0x8a6a48));
    tent.position.set(side * 2.0, 0.75, -0.9 - i * 0.5);
    camp.add(tent);
  });

  updaters.push((p) => {
    flames.forEach((f, i) => {
      const s = 1 + 0.2 * wave(p, 37, i * 0.31) + 0.1 * wave(p, 59, i * 0.17);
      f.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      f.rotation.y = TAU * p * (5 + i);
    });
    fireLight.intensity = 30 * (0.88 + 0.08 * wave(p, 41) + 0.05 * wave(p, 67, 0.3));
    for (let i = 0; i < EMB; i++) {
      const [a, b, c] = eSeeds[i];
      const life = fract(p * 6 + a);
      const ang = b * TAU + life * 2.5;
      ep[i * 3] = Math.cos(ang) * (0.08 + life * 0.6 * c);
      ep[i * 3 + 1] = 0.3 + life * 3.2;
      ep[i * 3 + 2] = Math.sin(ang) * (0.08 + life * 0.6 * c);
      const k = (1 - life) * smooth(0, 0.08, life) * 3;
      ec[i * 3] = 1.0 * k;
      ec[i * 3 + 1] = 0.42 * k * (1 - life * 0.6);
      ec[i * 3 + 2] = 0.08 * k;
    }
    eg.attributes.position.needsUpdate = true;
    eg.attributes.color.needsUpdate = true;
    ppl.forEach((pp, i) => (pp.position.y = 0.015 * wave(p, 6, i * 0.25)));
  });

  // ---- 숲과 산업 사이: 돌집 마을과 풍차 (농경 시대로 가는 다리)
  const mill = new THREE.Group();
  const tower = mesh(new THREE.CylinderGeometry(0.45, 0.7, 2.4, 7), M(0xd8c8a8));
  tower.position.y = 1.2;
  const cap = mesh(new THREE.ConeGeometry(0.6, 0.7, 7), M(0x7a4a32));
  cap.position.y = 2.75;
  const hub = new THREE.Group();
  hub.position.set(0, 2.2, 0.62);
  for (let i = 0; i < 4; i++) {
    const blade = mesh(new THREE.BoxGeometry(0.18, 1.5, 0.03), M(0xeee2c8));
    blade.position.y = 0.75;
    const arm = new THREE.Group();
    arm.rotation.z = (i / 4) * TAU;
    arm.add(blade);
    hub.add(arm);
  }
  mill.add(tower, cap, hub);
  place(mill, 45 * DEG, 6.6);
  updaters.push((p) => (hub.rotation.z = -TAU * p * 2));

  for (let i = 0; i < 5; i++) {
    const hut = new THREE.Group();
    const w = mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.55, 7), M(0xb09a7a));
    w.position.y = 0.27;
    const roof = mesh(new THREE.ConeGeometry(0.58, 0.55, 7), M(0x8a6a3a));
    roof.position.y = 0.82;
    hut.add(w, roof);
    place(hut, rr(32, 58) * DEG, rr(3.5, 10.5));
  }
  // 밭
  for (let i = 0; i < 3; i++) {
    const field = mesh(new THREE.BoxGeometry(1.4, 0.06, 0.9), M([0xc9b25a, 0x9aa84a, 0xb59a4a][i]), { cast: false });
    place(field, (40 + i * 7) * DEG, 9.4 - i * 0.3, 0.03);
  }
}

// ---- 숲과 폐허 사이를 흐르는 강과 원반 끝 폭포
function riverTheta(r) {
  return (-28 - (r / R) * 14) * DEG;
}
function buildRiver() {
  const W = 0.5;
  const pts = [];
  for (let i = 0; i <= 50; i++) {
    const r = 2.6 + (i / 50) * (R - 2.6);
    pts.push(polar(riverTheta(r) + 0.05 * Math.sin(i * 0.5), r, 0.05));
  }
  const verts = [];
  const idx = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const t = b.clone().sub(a).normalize();
    const n = new THREE.Vector3(-t.z, 0, t.x).multiplyScalar(W * (0.6 + 0.4 * (i / pts.length)));
    verts.push(pts[i].x + n.x, 0.05, pts[i].z + n.z, pts[i].x - n.x, 0.05, pts[i].z - n.z);
    if (i < pts.length - 1) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  rg.setIndex(idx);
  rg.computeVertexNormals();
  const water = new THREE.MeshStandardMaterial({ color: 0x3a86c0, roughness: 0.15, metalness: 0.1, emissive: 0x0a2a44, flatShading: true });
  world.add(mesh(rg, water, { cast: false }));

  // 폭포: 줄무늬 텍스처를 아래로 흘려 보낸다 (오프셋이 정수 주기 → 이음매 없음)
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d');
  for (let y = 0; y < 128; y += 4) {
    const v = 180 + Math.floor(rand() * 75);
    g.fillStyle = `rgba(${v - 40},${v},255,${0.5 + rand() * 0.5})`;
    g.fillRect(0, y, 32, 3);
  }
  for (let x = 0; x < 32; x += 2) {
    g.fillStyle = `rgba(255,255,255,${rand() * 0.25})`;
    g.fillRect(x, 0, 1, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  const fallMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, color: new THREE.Color(0xbfe4ff).multiplyScalar(1.15) });
  const end = pts[pts.length - 1];
  const thEnd = Math.atan2(end.x, end.z);
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 7.5, 1, 6), fallMat);
  place(fall, thEnd, R + 0.12, -3.7);
  // 폭포 아래로 갈수록 살짝 바깥으로 휘게
  const fp = fall.geometry.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const y = fp.getY(i);
    fp.setZ(i, Math.pow((3.75 - y) / 7.5, 2) * 0.9);
  }
  updaters.push((p) => (tex.offset.y = p * 4));
}

// =====================================================================
//  3. 시대 ② 산업혁명 — 톱니바퀴와 굴뚝의 도시 (θ = 90°)
// =====================================================================
function gearGeometry(pitchR, teeth, depth = 0.16, thick = 0.22) {
  const shape = new THREE.Shape();
  const ro = pitchR + depth / 2;
  const ri = pitchR - depth / 2;
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const pts = [
      [ri, a],
      [ro, a + step * 0.12],
      [ro, a + step * 0.48],
      [ri, a + step * 0.6],
    ];
    pts.forEach(([r, ang], j) => {
      const x = Math.cos(ang) * r;
      const y = Math.sin(ang) * r;
      if (i === 0 && j === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
  }
  shape.closePath();
  const hub = new THREE.Path();
  hub.absarc(0, 0, pitchR * 0.16, 0, TAU, true);
  shape.holes.push(hub);
  if (pitchR > 0.6) {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      const h = new THREE.Path();
      h.absarc(Math.cos(a) * pitchR * 0.52, Math.sin(a) * pitchR * 0.52, pitchR * 0.17, 0, TAU, true);
      shape.holes.push(h);
    }
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 10 });
  geo.translate(0, 0, -thick / 2);
  return geo;
}

// 구동 기어 A(톱니 nA) 와 맞물리는 기어 C 를 각도 ψ 방향에 붙인다.
// 이빨이 서로 끼도록 초기 위상을 계산하고, 회전비는 nA/nC (정수 배가 되도록 톱니 수 선택).
function meshedGear(parent, driver, nA, pitchA, nC, pitchC, psi, mat) {
  const g = mesh(gearGeometry(pitchC, nC), mat);
  g.position.set(driver.position.x + Math.cos(psi) * (pitchA + pitchC), driver.position.y + Math.sin(psi) * (pitchA + pitchC), driver.position.z);
  const k = nA / nC;
  const stepC = TAU / nC;
  const off = psi * (1 + k) + Math.PI - 1.08 * stepC;
  parent.add(g);
  return { mesh: g, update: (thA) => (g.rotation.z = -thA * k + off) };
}

function buildIndustrial() {
  const brick = M(0x8a4a36);
  const brickDark = M(0x5e3428);
  const soot = M(0x2e2a28);
  const warmWin = windowTexture({ bg: '#3a2219', lit: ['#ffcf7a', '#ffb050', '#ffe0a0'], off: '#1a0f0a', cols: 4, rows: 3, chance: 0.75, frame: 4 });

  const winMat = new THREE.MeshStandardMaterial({ color: 0x8a4a36, flatShading: true, roughness: 0.9, emissive: 0xffffff, emissiveMap: warmWin, emissiveIntensity: 1.6, map: warmWin });
  updaters.push(() => (winMat.emissiveIntensity = 0.1 + 1.5 * level.industry));

  // 공장: 톱니형 지붕
  function factory(w, h, d) {
    const g = new THREE.Group();
    const body = mesh(GEO.box, [winMat, winMat, brickDark, brickDark, winMat, winMat]);
    body.scale.set(w, h, d);
    body.position.y = h / 2;
    g.add(body);
    const n = Math.max(2, Math.round(w / 0.8));
    for (let i = 0; i < n; i++) {
      const roof = mesh(new THREE.CylinderGeometry(0.45, 0.45, d, 3, 1), soot);
      roof.rotation.set(-Math.PI / 2, 0, 0); // 삼각기둥을 눕혀 꼭짓점이 위로
      roof.scale.set(w / n / 0.78, 1, 0.9);
      roof.position.set(-w / 2 + (i + 0.5) * (w / n), h + 0.2, 0);
      g.add(roof);
    }
    return g;
  }
  place(factory(2.8, 1.5, 1.7), 78 * DEG, 7.2);
  place(factory(2.0, 2.1, 1.5), 101 * DEG, 9.2);
  place(factory(2.2, 1.2, 1.4), 113 * DEG, 5.4);
  place(factory(1.6, 1.0, 1.2), 68 * DEG, 4.4);

  // 연립 주택
  for (let i = 0; i < 9; i++) {
    const hgrp = new THREE.Group();
    const hh = rr(0.7, 1.2);
    const body = mesh(GEO.box, [winMat, winMat, brickDark, brickDark, winMat, winMat]);
    body.scale.set(0.7, hh, 0.7);
    body.position.y = hh / 2;
    const roof = mesh(new THREE.ConeGeometry(0.56, 0.45, 4), soot);
    roof.position.y = hh + 0.22;
    roof.rotation.y = Math.PI / 4;
    const ch = mesh(GEO.box, brick);
    ch.scale.set(0.12, 0.35, 0.12);
    ch.position.set(0.18, hh + 0.35, 0.1);
    hgrp.add(body, roof, ch);
    place(hgrp, rr(62, 122) * DEG, rr(10.3, 11.3));
  }

  // 굴뚝 + 연기
  const chimneys = [
    [74, 9.2, 3.6],
    [90, 6.0, 4.4],
    [104, 7.3, 3.4],
    [119, 9.6, 3.0],
    [84, 4.0, 2.8],
  ];
  chimneys.forEach(([deg, r, h], ci) => {
    const ch = new THREE.Group();
    const stack = mesh(new THREE.CylinderGeometry(0.22, 0.34, h, 8), brick);
    stack.position.y = h / 2;
    const band = mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 8), soot);
    band.position.y = h - 0.1;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.2, 8), neon(0xff7a2a, 2.2));
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = h + 0.02;
    ch.add(stack, band, glow);
    place(ch, deg * DEG, r);

    const puffs = [];
    const N = 9;
    for (let j = 0; j < N; j++) {
      const m = new THREE.Mesh(GEO.puff, new THREE.MeshStandardMaterial({ color: 0x8c8682, flatShading: true, transparent: true, depthWrite: false, roughness: 1 }));
      m.castShadow = false;
      ch.add(m);
      puffs.push({ m, seed: j / N, spin: rand() * 3 });
    }
    updaters.push((p) => {
      for (const pf of puffs) {
        const life = fract(p * 3 + pf.seed + ci * 0.17);
        const s = 0.35 + life * 1.5;
        pf.m.position.set(life * life * 1.6, h + 0.2 + life * 3.6, life * 0.6 * Math.sin(pf.spin));
        pf.m.scale.setScalar(s);
        pf.m.rotation.set(pf.spin + life * 2, pf.spin, 0);
        pf.m.material.opacity = 0.75 * smooth(0, 0.08, life) * (1 - life) * level.industry;
        pf.m.visible = level.industry > 0.02;
        pf.m.material.color.setScalar(0.55 - life * 0.15 + 0.05);
      }
    });
  });

  // 거대한 톱니바퀴 장치 (정면을 향함)
  const gearRig = new THREE.Group();
  const bronze = new THREE.MeshStandardMaterial({ color: 0xb48a4a, metalness: 0.75, roughness: 0.38, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0x5a5a62, metalness: 0.8, roughness: 0.45, flatShading: true });
  // 받침 프레임
  [-1.5, 1.5].forEach((x) => {
    const leg = mesh(GEO.box, soot);
    leg.scale.set(0.18, 3.6, 0.18);
    leg.position.set(x, 1.8, -0.3);
    gearRig.add(leg);
  });
  const beam = mesh(GEO.box, soot);
  beam.scale.set(3.4, 0.18, 0.18);
  beam.position.set(0, 3.5, -0.3);
  gearRig.add(beam);

  const nA = 16, pA = 1.05;
  const A = mesh(gearGeometry(pA, nA), bronze);
  A.position.set(0, 2.0, 0);
  gearRig.add(A);
  const B = meshedGear(gearRig, A, nA, pA, 8, 0.525, -30 * DEG, iron); // 2배속
  const C = meshedGear(gearRig, A, nA, pA, 12, 0.7875, 150 * DEG, iron); // 4/3배
  // A 를 3바퀴 돌리면 C 는 정확히 4바퀴 → 루프가 맞는다
  const axle = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.6, 8), soot);
  axle.rotation.x = Math.PI / 2;
  axle.position.copy(A.position);
  gearRig.add(axle);
  place(gearRig, 92 * DEG, 10.3);
  updaters.push((p) => {
    const thA = TAU * p * 3;
    A.rotation.z = thA;
    B.update(thA);
    C.update(thA);
  });

  // 공장 벽의 작은 톱니
  const wallGear = mesh(gearGeometry(0.45, 10), bronze);
  wallGear.position.set(0.6, 1.2, 0.88);
  const wallHost = new THREE.Group();
  wallHost.add(wallGear);
  place(wallHost, 78 * DEG, 7.2);
  updaters.push((p) => (wallGear.rotation.z = -TAU * p * 5));

  // 가스등
  for (let i = 0; i < 7; i++) {
    const lamp = new THREE.Group();
    const pole = mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.2, 5), soot);
    pole.position.y = 0.6;
    const bulb = new THREE.Mesh(GEO.orb, neon(0xffc070, 4));
    bulb.position.y = 1.22;
    bulb.scale.setScalar(1.4);
    lamp.add(pole, bulb);
    place(lamp, (66 + i * 8.5) * DEG, 8.4);
  }
  // 석탄 더미와 광차
  for (let i = 0; i < 4; i++) {
    const coal = mesh(new THREE.DodecahedronGeometry(0.45, 0), M(0x1e1c1c));
    coal.scale.set(1, 0.5, 1);
    place(coal, rr(70, 115) * DEG, rr(3.2, 5.5), 0.1);
  }

  // 산업 → AI 사이: 송전탑과 전선
  const pylonPos = [
    [126, 7.8],
    [136, 9.6],
    [146, 8.6],
  ];
  const tops = [];
  pylonPos.forEach(([deg, r]) => {
    const py = new THREE.Group();
    const legs = mesh(new THREE.CylinderGeometry(0.05, 0.4, 3.2, 4, 1, true), new THREE.MeshStandardMaterial({ color: 0x6a6a70, wireframe: true }));
    legs.position.y = 1.6;
    const arm = mesh(GEO.box, M(0x55555c));
    arm.scale.set(1.2, 0.06, 0.06);
    arm.position.y = 3.0;
    py.add(legs, arm);
    place(py, deg * DEG, r);
    tops.push(polar(deg * DEG, r, 3.0));
  });
  const wireMat = new THREE.LineBasicMaterial({ color: 0x2a2a2a });
  for (let i = 0; i < tops.length - 1; i++) {
    const a = tops[i], b = tops[i + 1];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y -= 0.6;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)), wireMat));
  }

  // 용광로 불빛
  const furnace = new THREE.PointLight(0xff7a30, 14, 9, 1.6);
  furnace.position.copy(polar(92 * DEG, 7.5, 1.2));
  world.add(furnace);
  updaters.push((p) => (furnace.intensity = 14 * (0.85 + 0.15 * wave(p, 9)) * level.industry));
}

// =====================================================================
//  4. 시대 ③ AI 미래 도시 — 네온과 데이터 빛줄기 (θ = 180°)
// =====================================================================
const AI_TH = Math.PI;
const HOLO_POS = polar(AI_TH, 7.0, 3.4);
let neonLights = [];

function buildAI() {
  const cyanTex = windowTexture({ bg: '#0a0e1c', lit: ['#39e1ff', '#9ff3ff', '#ffffff', '#6a7cff'], off: '#0c1222', cols: 5, rows: 14, chance: 0.45, frame: 2 });
  const pinkTex = windowTexture({ bg: '#120a1c', lit: ['#ff4fd8', '#ffa0f0', '#b07cff'], off: '#140c22', cols: 4, rows: 12, chance: 0.4, frame: 2 });
  const glassA = new THREE.MeshStandardMaterial({ color: 0x141a2c, metalness: 0.6, roughness: 0.3, emissive: 0xffffff, emissiveMap: cyanTex, emissiveIntensity: 1.0, flatShading: true });
  const glassB = new THREE.MeshStandardMaterial({ color: 0x1a1428, metalness: 0.6, roughness: 0.3, emissive: 0xffffff, emissiveMap: pinkTex, emissiveIntensity: 1.0, flatShading: true });
  updaters.push(() => {
    glassA.emissiveIntensity = glassB.emissiveIntensity = 0.08 + 1.0 * level.ai;
    for (const n of aiNeon) {
      n.m.color.copy(n.base).multiplyScalar(level.ai);
      n.m.visible = level.ai > 0.02;
    }
    cyan.opacity = pink.opacity = red.opacity = smooth(0, 0.6, level.ai);
  });
  const roofMat = M(0x0e1220, { metalness: 0.5, roughness: 0.4 });
  const solid = { transparent: true }; // 꺼질 때 검게 남지 않고 투명하게 사라지도록
  const cyan = regNeon(neon(0x39e1ff, 3, solid));
  const pink = regNeon(neon(0xff3fd0, 3, solid));
  const red = regNeon(neon(0xff2a2a, 4, solid));

  // 바닥의 빛나는 데이터 격자
  const gridPts = [];
  for (let d = 146; d <= 214; d += 6) {
    const a = polar(d * DEG, 2.6, 0.03), b = polar(d * DEG, 11.6, 0.03);
    gridPts.push(a, b);
  }
  for (const r of [3.5, 5.5, 7.5, 9.5, 11.4]) {
    for (let d = 146; d < 214; d += 2) {
      gridPts.push(polar(d * DEG, r, 0.03), polar((d + 2) * DEG, r, 0.03));
    }
  }
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(gridPts),
    regNeon(new THREE.LineBasicMaterial({ color: new THREE.Color(0x2ab8ff).multiplyScalar(1.4), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })),
  );
  world.add(grid);

  // 타워들
  const towers = [];
  let tries = 0;
  while (towers.length < 16 && tries++ < 1500) {
    const th = rr(148, 213) * DEG;
    const r = rr(3.3, 11.2);
    const pt = polar(th, r);
    const holoFlat = HOLO_POS.clone().setY(0);
    if (pt.distanceTo(holoFlat) < 2.3) continue;
    const fw = rr(0.6, 1.2);
    if (towers.some((t) => t.pt.distanceTo(pt) < (t.fw + fw) * 0.75)) continue;
    // 바깥쪽(카메라 쪽)은 낮게, 안쪽은 높게 → 시야를 가리지 않는 스카이라인
    const h = rr(2.0, 3.6) + (1 - r / R) * rr(3.0, 5.0);
    towers.push({ pt, th, r, fw, h });
  }
  towers.forEach((t, i) => {
    const g = new THREE.Group();
    const hex = rand() < 0.4;
    const mat = rand() < 0.65 ? glassA : glassB;
    let body;
    if (hex) {
      body = mesh(new THREE.CylinderGeometry(t.fw * 0.55, t.fw * 0.62, t.h, 6), [mat, roofMat, roofMat]);
    } else {
      body = mesh(GEO.box, [mat, mat, roofMat, roofMat, mat, mat]);
      body.scale.set(t.fw, t.h, t.fw);
    }
    body.position.y = t.h / 2;
    g.add(body);
    // 네온 띠
    const bandMat = i % 3 === 0 ? pink : cyan;
    for (let y = 1.2; y < t.h - 0.2; y += rr(1.1, 1.8)) {
      const band = new THREE.Mesh(hex ? new THREE.CylinderGeometry(t.fw * 0.6, t.fw * 0.6, 0.05, 6) : GEO.box, bandMat);
      if (!hex) band.scale.set(t.fw + 0.04, 0.05, t.fw + 0.04);
      band.position.y = y;
      g.add(band);
    }
    // 옥상 안테나 + 깜빡이는 경고등(1초 주기 = 루프에 12번)
    if (t.h > 4.5) {
      const ant = mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.9, 4), M(0x8890a0));
      ant.position.y = t.h + 0.45;
      const beacon = new THREE.Mesh(GEO.orb, red);
      beacon.position.y = t.h + 0.92;
      g.add(ant, beacon);
      const ph = rand();
      updaters.push((p) => (beacon.visible = fract(p * 12 + ph) < 0.5));
    }
    g.position.copy(t.pt);
    g.rotation.y = t.th + (hex ? 0 : rr(-0.3, 0.3));
    world.add(g);
    t.top = t.pt.clone().setY(t.h);
  });

  // 데이터 빔: 하늘로 솟는 빛기둥과 위로 흐르는 데이터 패킷
  const beamMat = regNeon(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39e1ff).multiplyScalar(1.6), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
  const beamTowers = towers.filter((t) => t.h > 4).slice(0, 4);
  beamTowers.forEach((t, bi) => {
    const len = 14;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 6, 1, true), beamMat);
    beam.position.copy(t.top).add(new THREE.Vector3(0, len / 2, 0));
    world.add(beam);
    const packets = [];
    for (let k = 0; k < 6; k++) {
      const pk = new THREE.Mesh(GEO.box, bi % 2 ? pink : cyan);
      pk.scale.set(0.09, 0.32, 0.09);
      world.add(pk);
      packets.push({ pk, seed: k / 6 });
    }
    updaters.push((p) => {
      for (const { pk, seed } of packets) {
        const f = fract(p * 4 + seed + bi * 0.21);
        pk.position.set(t.top.x, t.top.y + f * len, t.top.z);
        pk.scale.y = 0.32 * (1 - f * 0.5);
      }
    });
  });

  // 타워 사이를 잇는 데이터 아크
  const arcMat = regNeon(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3fd0).multiplyScalar(1.5), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
  const sorted = towers.toSorted((a, b) => a.th - b.th);
  const arcs = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i].top, b = sorted[i + 1].top;
    if (a.distanceTo(b) > 5.5) continue;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += 1.6;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    world.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.02, 4), arcMat));
    arcs.push(curve);
  }
  // 아크 → 홀로그램 연결
  towers.filter((t) => t.h > 3.5).slice(0, 5).forEach((t) => {
    const mid = t.top.clone().add(HOLO_POS).multiplyScalar(0.5);
    mid.y += 1.2;
    const curve = new THREE.QuadraticBezierCurve3(t.top, mid, HOLO_POS);
    world.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.018, 4), beamMat));
    arcs.push(curve);
  });
  const arcPackets = [];
  arcs.forEach((curve, ai) => {
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(GEO.orb, ai % 2 ? cyan : pink);
      m.scale.setScalar(1.3);
      world.add(m);
      arcPackets.push({ m, curve, seed: k / 2 + ai * 0.13, dir: ai % 2 ? 1 : -1 });
    }
  });
  updaters.push((p) => {
    for (const a of arcPackets) {
      let f = fract(p * 3 + a.seed);
      if (a.dir < 0) f = 1 - f;
      a.curve.getPoint(f, a.m.position);
    }
  });

  // 중앙 AI 홀로그램 코어
  const holo = new THREE.Group();
  holo.position.copy(HOLO_POS);
  world.add(holo);
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), regNeon(neon(0x9ff3ff, 2.0)));
  const shell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.95, 1),
    regNeon(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39e1ff).multiplyScalar(1.2), wireframe: true, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false })),
  );
  const rings = [0, 1, 2].map((i) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35 + i * 0.28, 0.025, 6, 64), i === 1 ? pink : cyan);
    holo.add(ring);
    return ring;
  });
  holo.add(core, shell);
  const pedestal = mesh(new THREE.CylinderGeometry(0.6, 0.9, 0.5, 8), M(0x1a2030, { metalness: 0.6, roughness: 0.3 }));
  pedestal.position.copy(HOLO_POS).setY(0.25);
  world.add(pedestal);
  const lightCone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.7, HOLO_POS.y - 0.5, 16, 1, true),
    regNeon(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39e1ff).multiplyScalar(1.2), transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
  );
  lightCone.position.copy(HOLO_POS).setY(0.5 + (HOLO_POS.y - 0.5) / 2);
  world.add(lightCone);

  // 바닥으로 퍼져 나가는 스캔 링
  const scans = [0, 1].map(() => {
    const s = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 64),
      regNeon(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39e1ff).multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
    );
    s.rotation.x = -Math.PI / 2;
    s.position.copy(HOLO_POS).setY(0.06);
    world.add(s);
    return s;
  });

  // 드론
  const drones = [];
  for (let i = 0; i < 6; i++) {
    const d = new THREE.Group();
    const body = mesh(new THREE.OctahedronGeometry(0.12, 0), M(0xdde6f0, { metalness: 0.5, roughness: 0.3 }));
    const led = new THREE.Mesh(GEO.orb, i % 2 ? pink : cyan);
    led.position.y = -0.1;
    d.add(body, led);
    world.add(d);
    drones.push({ d, r: 2.0 + (i % 3) * 0.7, y: 2.0 + (i % 3) * 1.2, k: i % 2 ? 1 : -2, ph: i / 6 });
  }

  updaters.push((p) => {
    holo.rotation.y = TAU * p * 2;
    shell.rotation.x = TAU * p;
    core.rotation.y = -TAU * p * 3;
    core.scale.setScalar(1 + 0.08 * wave(p, 12));
    rings[0].rotation.set(Math.PI / 2 + 0.3 * wave(p, 1), TAU * p * 2, 0);
    rings[1].rotation.set(TAU * p * 2, 0.6, 0);
    rings[2].rotation.set(0.9, TAU * p * -2, TAU * p);
    holo.position.y = HOLO_POS.y + 0.12 * wave(p, 4);
    scans.forEach((s, i) => {
      const f = fract(p * 3 + i * 0.5);
      s.scale.setScalar(1 + f * 6);
      s.material.opacity = 0.9 * (1 - f);
    });
    for (const dr of drones) {
      const a = TAU * (p * dr.k + dr.ph);
      dr.d.position.set(HOLO_POS.x + Math.cos(a) * dr.r, dr.y + 0.2 * wave(p, 3, dr.ph), HOLO_POS.z + Math.sin(a) * dr.r);
      dr.d.rotation.y = -a;
    }
  });

  // 네온 조명
  const l1 = new THREE.PointLight(0x39e1ff, 22, 12, 1.5);
  l1.position.copy(HOLO_POS);
  const l2 = new THREE.PointLight(0xff3fd0, 14, 10, 1.5);
  l2.position.copy(polar(200 * DEG, 9, 2.5));
  world.add(l1, l2);
  neonLights = [l1, l2];
}

// =====================================================================
//  5. 시대 ④ 자연의 회귀 — 덩굴로 덮이는 폐허 (θ = 270°)
// =====================================================================
// 성장도 g: 폐허가 카메라 쪽으로 다가오는 동안(p 0.52→0.8) 자라고,
// 원반 뒤편으로 넘어간 뒤(p 0.12→0.3) 몰래 되돌아간다. g(0)=g(1)=1 → 루프 이음매 없음.
function ruinsGrowth(p) {
  if (p < 0.12) return 1;
  if (p < 0.3) return 1 - smooth(0.12, 0.3, p);
  if (p < 0.52) return 0;
  if (p < 0.8) return smooth(0.52, 0.8, p);
  return 1;
}

function buildRuins() {
  const concreteTex = windowTexture({ bg: '#8c8a80', lit: ['#2a2b2c', '#1e2022'], off: '#3a3c3a', cols: 4, rows: 10, chance: 0.6, frame: 2 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xb8b4a8, map: concreteTex, flatShading: true, roughness: 1 });
  const concreteTop = M(0x77786c);
  const moss = M(0x4a7a34);
  const vineMat = M(0x3f7a2c);
  const leafMat = M(0x5a9a3a);

  const ruins = [];
  let tries = 0;
  while (ruins.length < 9 && tries++ < 1500) {
    const th = rr(238, 300) * DEG;
    const r = rr(3.3, 10.8);
    const pt = polar(th, r);
    const fw = rr(0.7, 1.2);
    if (ruins.some((t) => t.pt.distanceTo(pt) < (t.fw + fw) * 0.85)) continue;
    const h = rr(1.4, 2.4) + (1 - r / R) * rr(1.5, 3.2);
    ruins.push({ pt, th, r, fw, h });
  }

  const vines = [];
  const leaves = [];
  ruins.forEach((t, i) => {
    const g = new THREE.Group();
    const body = mesh(GEO.box, [concrete, concrete, concreteTop, concreteTop, concrete, concrete]);
    body.scale.set(t.fw, t.h, t.fw);
    body.position.y = t.h / 2;
    g.add(body);
    // 부서진 꼭대기 조각
    for (let k = 0; k < 3; k++) {
      const chunk = mesh(GEO.box, concreteTop);
      chunk.scale.set(t.fw * rr(0.3, 0.55), rr(0.2, 0.6), t.fw * rr(0.3, 0.55));
      chunk.position.set(rr(-0.2, 0.2) * t.fw, t.h + chunk.scale.y / 2 - 0.05, rr(-0.2, 0.2) * t.fw);
      chunk.rotation.set(rr(-0.3, 0.3), rr(0, 3), rr(-0.3, 0.3));
      g.add(chunk);
    }
    // 이끼 덮개
    const cap = mesh(new THREE.BoxGeometry(t.fw * 1.02, 0.08, t.fw * 1.02), moss);
    cap.position.y = t.h + 0.02;
    g.add(cap);
    g.position.copy(t.pt);
    g.rotation.set(rr(-0.12, 0.12), t.th + rr(-0.4, 0.4), rr(-0.14, 0.14));
    world.add(g);

    // 나선형 덩굴 (drawRange 로 자라나는 모습 연출)
    const turns = rr(2.2, 3.5);
    const pts = [];
    const rad = t.fw * 0.74;
    const ph0 = rand() * TAU;
    for (let k = 0; k <= 60; k++) {
      const f = k / 60;
      const a = ph0 + f * turns * TAU;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, f * (t.h + 0.1), Math.sin(a) * rad));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const RADIAL = 5;
    const SEG = 140;
    const tube = new THREE.TubeGeometry(curve, SEG, 0.055, RADIAL);
    const vine = mesh(tube, vineMat);
    g.add(vine);
    const delay = rand() * 0.25;
    vines.push({ tube, total: SEG * RADIAL * 6, delay });
    for (let k = 0; k < 22; k++) {
      const f = (k + rand() * 0.5) / 22;
      const lf = mesh(GEO.tetra, leafMat, { cast: false });
      curve.getPoint(f, lf.position);
      lf.position.multiplyScalar(1.08).setY(lf.position.y);
      lf.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      g.add(lf);
      leaves.push({ lf, f, delay, s: rr(0.8, 1.6) });
    }
  });

  // 쓰러진 빌딩
  const fallen = mesh(GEO.box, [concrete, concrete, concreteTop, concreteTop, concrete, concrete]);
  fallen.scale.set(0.9, 4.2, 0.9);
  fallen.rotation.set(0, 0, Math.PI / 2 - 0.08);
  const fallenHost = new THREE.Group();
  fallen.position.y = 0.45;
  fallenHost.add(fallen);
  place(fallenHost, 262 * DEG, 10.4);

  // 잔해
  for (let i = 0; i < 26; i++) {
    const rb = mesh(GEO.box, i % 3 ? concreteTop : concrete);
    rb.scale.set(rr(0.15, 0.5), rr(0.1, 0.3), rr(0.15, 0.5));
    rb.position.copy(polar(rr(236, 304) * DEG, rr(3, 11.4), 0.08));
    rb.rotation.set(rand(), rand() * 3, rand());
    world.add(rb);
  }

  // 다시 자라는 나무와 꽃
  const sprouts = [];
  for (let i = 0; i < 24; i++) {
    const th = rr(232, 312) * DEG;
    const r = rr(3, 11.3);
    const pt = polar(th, r);
    if (ruins.some((t) => t.pt.distanceTo(pt) < t.fw)) continue;
    const s = rr(0.6, 1.25);
    const t = rand() < 0.5 ? makeRoundTree(s, [0x6a9a3c, 0x5b8f3a, 0x7aa84a][i % 3]) : makePine(s, 0x3c7d3a);
    t.position.copy(pt);
    t.rotation.y = rand() * TAU;
    world.add(t);
    sprouts.push({ t, s, delay: rand() * 0.45 });
  }
  const flowerCols = [0xff8ab0, 0xffe07a, 0xffffff, 0xc89aff];
  const flowers = [];
  for (let i = 0; i < 60; i++) {
    const f = mesh(GEO.orb, M(flowerCols[i % 4], { emissive: flowerCols[i % 4], emissiveIntensity: 0.25 }), { cast: false });
    f.position.copy(polar(rr(230, 320) * DEG, rr(2.8, 11.5), 0.08));
    world.add(f);
    flowers.push({ f, delay: rand() * 0.6 });
  }
  // 사슴 두 마리
  const deers = [];
  [
    [252, 8.2],
    [287, 6.6],
  ].forEach(([deg, r], i) => {
    const d = new THREE.Group();
    const fur = M(0xa0703f);
    const body = mesh(GEO.box, fur);
    body.scale.set(0.6, 0.28, 0.24);
    body.position.y = 0.5;
    d.add(body);
    [[-0.22, -0.08], [-0.22, 0.08], [0.22, -0.08], [0.22, 0.08]].forEach(([x, z]) => {
      const leg = mesh(GEO.box, fur);
      leg.scale.set(0.05, 0.38, 0.05);
      leg.position.set(x, 0.19, z);
      d.add(leg);
    });
    const neck = new THREE.Group();
    neck.position.set(0.27, 0.6, 0);
    const head = mesh(GEO.box, fur);
    head.scale.set(0.24, 0.15, 0.14);
    head.position.set(0.12, 0.18, 0);
    const antler = mesh(new THREE.ConeGeometry(0.03, 0.22, 4), M(0xe8dcc0));
    antler.position.set(0.08, 0.34, 0.05);
    neck.add(head, antler);
    d.add(neck);
    place(d, deg * DEG, r);
    d.rotation.y += i ? 2.2 : -0.8;
    deers.push({ neck, ph: i * 0.4 });
  });

  // 반딧불
  const FF = 50;
  const fg = new THREE.BufferGeometry();
  const fp = new Float32Array(FF * 3);
  fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
  const ffBase = Array.from({ length: FF }, () => [rr(228, 318) * DEG, rr(3, 11), rr(0.4, 2.2), rand()]);
  const fireflies = new THREE.Points(fg, new THREE.PointsMaterial({ color: new THREE.Color(0xd8ff7a).multiplyScalar(2.2), size: 0.08, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  fireflies.frustumCulled = false;
  world.add(fireflies);

  updaters.push((p) => {
    const g = ruinsGrowth(p);
    for (const v of vines) {
      const k = smooth(v.delay, v.delay + 0.75, g);
      const count = Math.floor(k * (v.total / 30)) * 30;
      v.tube.setDrawRange(0, count);
    }
    for (const l of leaves) {
      const k = smooth(l.delay + l.f * 0.7, l.delay + l.f * 0.7 + 0.08, g);
      l.lf.scale.setScalar(k * l.s);
      l.lf.visible = k > 0.01;
    }
    for (const s of sprouts) {
      const k = smooth(s.delay, s.delay + 0.5, g);
      s.t.scale.setScalar(Math.max(0.001, k * s.s));
      s.t.visible = k > 0.01;
      s.t.rotation.z = 0.03 * wave(p, 3, s.delay);
    }
    for (const fl of flowers) {
      const k = smooth(fl.delay + 0.3, fl.delay + 0.4, g);
      fl.f.scale.setScalar(k * 1.3);
      fl.f.visible = k > 0.01;
    }
    for (const d of deers) d.neck.rotation.z = -0.5 + 0.5 * (0.5 + 0.5 * wave(p, 2, d.ph));
    for (let i = 0; i < FF; i++) {
      const [th, r, y, ph] = ffBase[i];
      fp[i * 3] = Math.sin(th) * r + 0.3 * wave(p, 2, ph);
      fp[i * 3 + 1] = y + 0.25 * wave(p, 3, ph + 0.2);
      fp[i * 3 + 2] = Math.cos(th) * r + 0.3 * wave(p, 2, ph + 0.25);
    }
    fg.attributes.position.needsUpdate = true;
    fireflies.material.opacity = 0.2 + 0.8 * g;
  });
}

// ---- 하늘 위 구름 (원반과 함께 돈다)
function buildClouds() {
  const cm = new THREE.MeshStandardMaterial({ color: 0xf4eee8, flatShading: true, roughness: 1, transparent: true, opacity: 0.92 });
  for (let i = 0; i < 7; i++) {
    const c = new THREE.Group();
    const n = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(rr(0.6, 1.1), 0), cm);
      b.position.set(k * 0.8 - n * 0.4, rr(-0.2, 0.3), rr(-0.3, 0.3));
      b.scale.y = 0.65;
      c.add(b);
    }
    const th = (i / 7) * TAU + rr(-0.2, 0.2);
    const y = rr(9.5, 12);
    c.position.copy(polar(th, rr(8, 14), y));
    c.rotation.y = th;
    world.add(c);
    const ph = rand();
    updaters.push((p) => (c.position.y = y + 0.3 * wave(p, 1, ph)));
  }
}

// =====================================================================
//  하늘 · 별 · 시대별 대기(조명/안개) 설정
// =====================================================================
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(180, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      bottom: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top, horizon, bottom, sunDir, sunColor;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 c = mix(horizon, top, smoothstep(0.0, 0.55, h));
        c = mix(c, bottom, smoothstep(0.0, -0.45, h));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        c += sunColor * (pow(s, 280.0) * 6.0 + pow(s, 8.0) * 0.35);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }),
);
sky.frustumCulled = false;
sky.renderOrder = -1;
scene.add(sky);

const stars = (() => {
  const n = 900;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = rand() * TAU;
    const v = rr(0.05, 1);
    const r = 150;
    const c = Math.sqrt(1 - v * v);
    arr.set([Math.cos(u) * c * r, v * r, Math.sin(u) * c * r], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const s = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.1, sizeAttenuation: true, transparent: true, depthWrite: false, fog: false }));
  scene.add(s);
  return s;
})();

const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 0.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 80 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// 시대별 분위기: 따뜻한 불빛 → 매연의 황혼 → 차가운 네온의 밤 → 여명의 자연광
const ERAS = [
  { skyTop: 0x1d1838, horizon: 0xe08a5e, bottom: 0x2a1a28, fog: 0x6e4654, fogD: 0.019, sun: 0xffa865, sunI: 1.7, sunEl: 0.2, sunAz: -0.9, hemiSky: 0xffb68a, hemiGr: 0x2a1c22, hemiI: 0.55, exposure: 1.0, bloom: 0.55, stars: 0.35, neon: 0.0 },
  { skyTop: 0x4a4550, horizon: 0xc89a72, bottom: 0x3a2e28, fog: 0x8a7462, fogD: 0.03, sun: 0xffd2a0, sunI: 1.4, sunEl: 0.42, sunAz: -0.4, hemiSky: 0xd8bea0, hemiGr: 0x3a2e24, hemiI: 0.7, exposure: 1.0, bloom: 0.4, stars: 0.0, neon: 0.2 },
  { skyTop: 0x02030c, horizon: 0x24165a, bottom: 0x05050f, fog: 0x0e0c2a, fogD: 0.021, sun: 0x6a8cff, sunI: 0.7, sunEl: 0.62, sunAz: 0.4, hemiSky: 0x3a4aa8, hemiGr: 0x06060f, hemiI: 0.4, exposure: 1.0, bloom: 0.72, stars: 1.0, neon: 1.0 },
  { skyTop: 0x6f9fd6, horizon: 0xffd0ae, bottom: 0x6a6a7a, fog: 0xd9c4b6, fogD: 0.016, sun: 0xffe2c2, sunI: 2.3, sunEl: 0.16, sunAz: 0.9, hemiSky: 0xcfe4ff, hemiGr: 0x4a5a38, hemiI: 0.85, exposure: 1.0, bloom: 0.32, stars: 0.05, neon: 0.0 },
].map((e) => {
  const o = { ...e };
  for (const k of ['skyTop', 'horizon', 'bottom', 'fog', 'sun', 'hemiSky', 'hemiGr']) o[k] = new THREE.Color(e[k]);
  return o;
});

const _c = new THREE.Color();
function mixColor(target, key, w) {
  target.setRGB(0, 0, 0);
  for (let i = 0; i < 4; i++) {
    _c.copy(ERAS[i][key]).multiplyScalar(w[i]);
    target.add(_c);
  }
  return target;
}
const mixNum = (key, w) => ERAS.reduce((s, e, i) => s + e[key] * w[i], 0);

function applyAtmosphere(w) {
  const u = sky.material.uniforms;
  mixColor(u.top.value, 'skyTop', w);
  mixColor(u.horizon.value, 'horizon', w);
  mixColor(u.bottom.value, 'bottom', w);
  mixColor(scene.fog.color, 'fog', w);
  // 세로 녹화는 카메라가 약 2배 멀어서 같은 농도면 안개에 묻힌다 → 거리에 맞춰 절반으로
  scene.fog.density = mixNum('fogD', w) * (IS_RECORD && camera.aspect < 1 ? 0.5 : 1);
  mixColor(sun.color, 'sun', w);
  sun.intensity = mixNum('sunI', w);
  const el = mixNum('sunEl', w);
  const az = mixNum('sunAz', w);
  sun.position.set(Math.sin(az) * Math.cos(el) * 40, Math.sin(el) * 40 + 4, -Math.cos(az) * Math.cos(el) * 18 + 6);
  u.sunDir.value.copy(sun.position).normalize();
  u.sunColor.value.copy(sun.color).multiplyScalar(0.6);
  mixColor(hemi.color, 'hemiSky', w);
  mixColor(hemi.groundColor, 'hemiGr', w);
  hemi.intensity = mixNum('hemiI', w);
  renderer.toneMappingExposure = mixNum('exposure', w);
  bloom.strength = mixNum('bloom', w);
  stars.material.opacity = mixNum('stars', w);
  const n = mixNum('neon', w);
  if (neonLights.length) {
    neonLights[0].intensity = 6 + 22 * n;
    neonLights[1].intensity = 4 + 14 * n;
  }
}

// =====================================================================
//  후처리: 빛 번짐(Bloom)
// =====================================================================
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.6, 0.55, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// =====================================================================
//  장면 조립
// =====================================================================
buildDisc();
buildCenterTree();
buildRiver();
buildForest();
buildIndustrial();
buildAI();
buildRuins();
buildClouds();

// =====================================================================
//  카메라: 시네마틱 흔들림 + 마우스/터치 드래그로 살짝 둘러보기
// =====================================================================
const cam = { yaw: 0, pitch: 0, zoom: 0, yawT: 0, pitchT: 0, zoomT: 0, idle: 99, dragging: false, lx: 0, ly: 0 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const lookTarget = new THREE.Vector3();

canvas.addEventListener('pointerdown', (e) => {
  cam.dragging = true;
  cam.lx = e.clientX;
  cam.ly = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!cam.dragging) return;
  const dx = e.clientX - cam.lx;
  const dy = e.clientY - cam.ly;
  cam.lx = e.clientX;
  cam.ly = e.clientY;
  cam.yawT = clamp(cam.yawT - dx * 0.0035, -0.65, 0.65);
  cam.pitchT = clamp(cam.pitchT + dy * 0.0025, -0.28, 0.45);
  cam.idle = 0;
});
const endDrag = () => {
  cam.dragging = false;
  cam.idle = 0;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    cam.zoomT = clamp(cam.zoomT + e.deltaY * 0.01, -7, 8);
    cam.idle = 0;
  },
  { passive: false },
);

function updateCamera(dt, p) {
  if (!cam.dragging) {
    cam.idle += dt;
    if (cam.idle > 2.5) {
      // 손을 떼고 잠시 후 원래 시네마틱 구도로 천천히 복귀
      const k = 1 - Math.exp(-dt * 0.8);
      cam.yawT += (0 - cam.yawT) * k;
      cam.pitchT += (0 - cam.pitchT) * k;
      cam.zoomT += (0 - cam.zoomT) * k * 0.5;
    }
  }
  const k = 1 - Math.exp(-dt * 6);
  cam.yaw += (cam.yawT - cam.yaw) * k;
  cam.pitch += (cam.pitchT - cam.pitch) * k;
  cam.zoom += (cam.zoomT - cam.zoom) * k;

  const sway = reducedMotion.matches ? 0 : 1;
  const aspect = camera.aspect;
  const shorts = IS_RECORD && aspect < 1;
  const fit = shorts ? 1.8 : aspect < 1 ? 1.55 : aspect < 1.4 ? 1.2 : 1; // 세로 화면이면 뒤로 물러남
  const yaw = cam.yaw + 0.07 * wave(p, 2) * sway;
  // 각 시대가 정면에 오는 순간 살짝 다가감(cos 4주기 = 시대 4개)
  const dist = (21.5 - 1.6 * (0.5 + 0.5 * Math.cos(TAU * p * 4)) * sway) * fit + cam.zoom;
  const height = 7.0 + cam.pitch * 14 + 0.45 * wave(p, 4, 0.15) * sway + (shorts ? 14 : 0);
  camera.position.set(Math.sin(yaw) * dist, height, Math.cos(yaw) * dist);
  const lean = shorts ? 1.2 : 4.6; // 쇼츠는 원반 앞쪽 가장자리 대신 중앙을 바라봐야 좌우가 덜 잘린다
  lookTarget.set(Math.sin(yaw) * lean, (shorts ? -1.5 : 1.5) + cam.pitch * 2, Math.cos(yaw) * lean);
  camera.lookAt(lookTarget);
  sky.position.copy(camera.position);
  stars.position.copy(camera.position);
}

// =====================================================================
//  HUD · 일시정지 · 전체화면
// =====================================================================
const captions = [...document.querySelectorAll('.caption')];
const bar = document.querySelector('#bar');
const btnPause = document.querySelector('#btn-pause');
const btnFs = document.querySelector('#btn-fs');
const help = document.querySelector('#help');

let playing = true;
function setPlaying(v) {
  playing = v;
  btnPause.textContent = v ? '일시정지' : '재생';
}
btnPause.addEventListener('click', () => setPlaying(!playing));

// 전체화면 API 는 일부 환경(iPhone Safari 등)에서 지원되지 않으므로 기능 감지 후에만 노출
const fsSupported = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
function toggleFullscreen() {
  if (!fsSupported) return;
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
if (fsSupported) {
  btnFs.hidden = false;
  btnFs.addEventListener('click', toggleFullscreen);
  canvas.addEventListener('dblclick', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    btnFs.textContent = document.fullscreenElement ? '전체 화면 종료' : '전체 화면';
  });
  help.textContent += ' · 더블클릭/F: 전체 화면';
}
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    setPlaying(!playing);
  } else if (e.code === 'KeyF') {
    toggleFullscreen();
  }
});

function updateHUD(p, w) {
  captions.forEach((c, i) => {
    const o = smooth(0.55, 0.95, w[i]);
    c.style.opacity = o.toFixed(3);
  });
  bar.style.scale = `${p.toFixed(4)} 1`;
}

// =====================================================================
//  크기 대응 · 메인 루프
// =====================================================================
function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? 52 : 40;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.resolution.set(w, h);
}
window.addEventListener('resize', onResize);
onResize();

const timer = new THREE.Timer();
timer.connect(document);
let elapsed = 0;

// 녹화 모드(?record): 실시간 재생을 멈추고, 바깥(녹화 스크립트)에서 __renderAt(초)로 한 장면씩 그린다
const RECORD = new URLSearchParams(location.search).has('record');
if (RECORD) document.documentElement.classList.add('record');

function frame() {
  timer.update();
  const dt = clamp(timer.getDelta(), 0, 0.1);
  // 모션 줄이기 설정이면 속도를 절반으로 (움직임 자체는 유지)
  const speed = reducedMotion.matches ? 0.5 : 1;
  if (playing) elapsed += dt * speed;
  drawScene(dt);
}

function drawScene(dt) {
  const p = fract(elapsed / LOOP);

  world.rotation.y = -p * TAU; // 12초에 정확히 한 바퀴
  const w = eraBlend(p * 4);
  level.industry = clamp(w[1] + 0.45 * w[2] + 0.1 * w[0], 0, 1);
  level.ai = clamp(w[2] + 0.15 * w[1], 0, 1);
  applyAtmosphere(w);
  for (const f of updaters) f(p, w);
  updateCamera(dt, p);
  updateHUD(p, w);
  composer.render();
}
if (!RECORD) renderer.setAnimationLoop(frame);
document.querySelector('#loading').hidden = true;

// 디버그/검증용: 특정 시점으로 이동 (예: __seek(6) → 6초 지점)
Object.assign(window, {
  renderer,
  scene,
  __seek: (sec) => {
    elapsed = sec;
  },
  __pause: (v = true) => setPlaying(!v),
  // 정확히 sec 초 시점의 장면을 한 번 그린다 (녹화용). 카메라 감속(dt)은 0 으로 둔다.
  __renderAt: (sec) => {
    elapsed = sec;
    drawScene(0);
    return true;
  },
});
