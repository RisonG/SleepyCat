import * as THREE from 'three';
import type { CatSkinConfig } from './catSkins';
import { dogSpriteUrls, type DogHead } from './dogSprite2d';

/**
 * SleepyCat "inflated illustration" dog: each artwork layer (tail, body, head, paws, pee pose) is
 * turned into a soft 3D pillow whose outline comes from the layer's own alpha mask (distance-field
 * inflation, like Monster Mash). The illustration is mapped 1:1 on the front, so from the camera it
 * looks exactly like the drawing (fur fringe cut by alpha test), while the parts have real depth and
 * normals: the head turns and nods in 3D, the tail swings around its root, paws lift, and the
 * expression heads are swapped as textures on the same head geometry.
 */

export interface DogPuppetPose {
  dt: number;
  lookX: number;
  lookY: number;
  wag: number;
  sleep: number;
  head: DogHead;
  tapLeft: number;
  tapRight: number;
  bite: number;
  pee: number | null;
}

/** Canvas (1024 px artwork) size in model units, and where it sits in the cat's local frame. */
const S = 2.7;
const PAW_LINE = 0.665;
const PAW_Y = 0.36;
const CANVAS_CY = PAW_Y + (PAW_LINE - 0.5) * S;
const toModel = (u: number, v: number): [number, number] => [(u - 0.5) * S, CANVAS_CY + (0.5 - v) * S];

const GRID = 150;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

/** Builds a closed "pillow" mesh from an image's alpha mask. Positions are in model units. */
function inflate(img: HTMLImageElement, depth: number): THREE.BufferGeometry {
  const c = document.createElement('canvas');
  c.width = c.height = GRID;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, GRID, GRID);
  const a = g.getImageData(0, 0, GRID, GRID).data;
  const N = GRID;
  const inside = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) inside[i] = a[i * 4 + 3] > 90 ? 1 : 0;
  // Dilate by 1 so the geometry fully covers the soft fur fringe; alpha test trims it exactly.
  const cover = new Uint8Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++)
        for (let dx = -1; dx <= 1 && !on; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < N && yy < N && a[(yy * N + xx) * 4 + 3] > 8) on = 1;
        }
      cover[y * N + x] = on;
    }
  // Chamfer distance to the outside (in cells).
  const INF = 1e9;
  const d = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) d[i] = inside[i] ? INF : 0;
  const relax = (x: number, y: number, dx: number, dy: number, w: number) => {
    const xx = x + dx;
    const yy = y + dy;
    const nd = xx < 0 || yy < 0 || xx >= N || yy >= N ? w : d[yy * N + xx] + w;
    if (nd < d[y * N + x]) d[y * N + x] = nd;
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (!inside[y * N + x]) continue;
      relax(x, y, -1, 0, 1);
      relax(x, y, 0, -1, 1);
      relax(x, y, -1, -1, 1.414);
      relax(x, y, 1, -1, 1.414);
    }
  for (let y = N - 1; y >= 0; y--)
    for (let x = N - 1; x >= 0; x--) {
      if (!inside[y * N + x]) continue;
      relax(x, y, 1, 0, 1);
      relax(x, y, 0, 1, 1);
      relax(x, y, 1, 1, 1.414);
      relax(x, y, -1, 1, 1.414);
    }
  let dmax = 1;
  for (let i = 0; i < N * N; i++) if (inside[i] && d[i] > dmax) dmax = d[i];
  const R = Math.max(2, dmax * 0.85);
  const h = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const t = Math.min(1, (inside[i] ? d[i] : 0) / R);
    h[i] = depth * Math.sqrt(t * (2 - t)); // round balloon profile
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const front = new Int32Array(N * N).fill(-1);
  const back = new Int32Array(N * N).fill(-1);
  const cell = S / N;
  for (const side of [1, -1] as const) {
    const map = side > 0 ? front : back;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        if (!cover[i]) continue;
        const u = (x + 0.5) / N;
        const v = (y + 0.5) / N;
        const [mx, my] = toModel(u, v);
        map[i] = pos.length / 3;
        pos.push(mx, my, side * h[i] * (side > 0 ? 1 : 0.55));
        uv.push(u, 1 - v);
        const hx = (h[Math.min(N - 1, x + 1) + y * N] - h[Math.max(0, x - 1) + y * N]) / (2 * cell);
        const hy = (h[x + Math.max(0, y - 1) * N] - h[x + Math.min(N - 1, y + 1) * N]) / (2 * cell);
        const n = new THREE.Vector3(-hx * side, -hy * side, side).normalize();
        nrm.push(n.x, n.y, n.z);
      }
  }
  const idx: number[] = [];
  for (let y = 0; y < N - 1; y++)
    for (let x = 0; x < N - 1; x++) {
      for (const [map, flip] of [
        [front, false],
        [back, true],
      ] as const) {
        const a0 = map[y * N + x];
        const b0 = map[y * N + x + 1];
        const c0 = map[(y + 1) * N + x];
        const d0 = map[(y + 1) * N + x + 1];
        const tri = (p: number, q: number, r: number) => {
          if (p < 0 || q < 0 || r < 0) return;
          if (flip) idx.push(p, r, q);
          else idx.push(p, q, r);
        };
        tri(a0, c0, b0);
        tri(b0, c0, d0);
      }
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  return geo;
}

function puppetMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, opacity: { value: 1 } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      uniform float opacity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vec4 tex = texture2D(map, vUv);
        if (tex.a < 0.45) discard;
        vec3 n = normalize(vN);
        vec3 L = normalize(vec3(-0.4, 0.8, 0.75));
        // The artwork already contains its painted shading: add only a light touch of real 3D light.
        float lit = 0.86 + 0.2 * max(dot(n, L), 0.0) - 0.06 * (1.0 - max(n.z, 0.0));
        float rim = pow(1.0 - clamp(dot(n, vView), 0.0, 1.0), 3.0) * 0.08;
        gl_FragColor = vec4(tex.rgb * lit + rim, opacity);
        #include <colorspace_fragment>
      }
    `,
    transparent: false,
  });
}

interface Part {
  group: THREE.Group;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

export class DogPuppet3D {
  readonly root = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly textures = new Map<string, THREE.Texture>();
  private parts: Record<string, Part> = {};
  private loadedFor = '';
  private loading: Promise<void> | null = null;
  private phase = 0;
  private wagPhase = 0;
  private lookX = 0;
  private lookY = 0;
  private currentHead = 'head_idle';
  private blinkT = 0;
  private nextBlink = 3;

  constructor(scene: THREE.Scene, home: THREE.Vector3, scale: number) {
    this.root.position.copy(home);
    this.root.scale.setScalar(scale);
    this.root.visible = false;
    this.root.add(this.rig);
    scene.add(this.root);
  }

  get visible(): boolean {
    return this.root.visible;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  setSkin(skin: CatSkinConfig): void {
    if (this.loadedFor === skin.id || !dogSpriteUrls(skin.id)) return;
    this.loadedFor = skin.id;
    this.loading = this.build(skin.id);
  }

  private async build(id: string): Promise<void> {
    const urls = dogSpriteUrls(id)!;
    const entries = await Promise.all(Object.entries(urls).map(async ([k, u]) => [k, await loadImage(u)] as const));
    const imgs = new Map(entries);
    if (this.loadedFor !== id) return;
    this.rig.clear();
    this.parts = {};
    for (const [k, img] of imgs) {
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      this.textures.set(k, tex);
    }
    // Pivots (artwork px / 1024) from layers.json; depth = inflation thickness, z = layer order.
    const spec: Array<[string, string, number, number, [number, number]]> = [
      ['tail', 'tail', 0.16, -0.32, [742, 630]],
      ['body', 'body', 0.34, 0.0, [512, 760]],
      ['head', 'head_idle', 0.3, 0.2, [512, 560]],
      ['pawL', 'paw_left', 0.1, 0.42, [330, 680]],
      ['pawR', 'paw_right', 0.1, 0.42, [690, 680]],
      ['pee', 'pee', 0.3, 0.1, [512, 880]],
    ];
    for (const [name, key, depth, z, pivotPx] of spec) {
      const img = imgs.get(key);
      if (!img) continue;
      const geo = inflate(img, depth);
      const [px, py] = toModel(pivotPx[0] / 1024, pivotPx[1] / 1024);
      geo.translate(-px, -py, 0);
      const mat = puppetMaterial(this.textures.get(key)!);
      const mesh = new THREE.Mesh(geo, mat);
      if (name === 'pawL' || name === 'pawR') {
        // Like the 2D layout, front paws always rest ON TOP of the keyboard's back edge.
        mat.depthTest = false;
        mesh.renderOrder = 30;
      }
      const group = new THREE.Group();
      group.position.set(px, py, z);
      if (name === 'pee') {
        // The standing pose has its feet lower in the canvas than the lying paws: stand it on the desk.
        group.position.y += 0.2;
        group.scale.setScalar(0.95);
      }
      group.add(mesh);
      this.rig.add(group);
      this.parts[name] = { group, mesh, mat };
    }
    if (this.parts.pee) this.parts.pee.group.visible = false;
    this.currentHead = 'head_idle';
  }

  update(p: DogPuppetPose): void {
    if (!this.root.visible || !this.parts.body) return;
    const dt = Math.min(0.05, Math.max(0.001, p.dt));
    this.phase += dt * 2.0;
    const breath = Math.sin(this.phase) * (1 - 0.4 * p.sleep);

    const k = 1 - Math.exp(-7 * dt);
    this.lookX += (p.lookX - this.lookX) * k;
    this.lookY += (p.lookY - this.lookY) * k;

    const { body, head, tail, pawL, pawR, pee } = this.parts;
    body.group.scale.set(1 + breath * 0.004, 1 + breath * 0.012, 1 + breath * 0.01);

    if (head) {
      // Real 3D head turn & nod around the neck; bite dips the chin.
      head.group.rotation.y = this.lookX * 0.32 * (1 - p.sleep);
      head.group.rotation.x = -this.lookY * 0.16 * (1 - p.sleep) + 0.1 * p.sleep + p.bite * 0.12;
      head.group.rotation.z = -this.lookX * 0.05;
      head.group.position.y = toModel(0, 560 / 1024)[1] + breath * 0.012;
      this.blinkT += dt;
      if (this.blinkT > this.nextBlink) {
        this.blinkT = 0;
        this.nextBlink = 2.4 + Math.random() * 3.5;
      }
      const blinking = p.head === 'idle' && this.blinkT < 0.13;
      const key = `head_${blinking ? 'sleep' : p.head}`;
      if (key !== this.currentHead && this.textures.has(key)) {
        this.currentHead = key;
        head.mat.uniforms.map.value = this.textures.get(key);
      }
    }
    if (tail) {
      this.wagPhase += dt * (2.4 + 13 * p.wag);
      tail.group.rotation.z = Math.sin(this.wagPhase) * (0.1 + 0.32 * p.wag);
      tail.group.rotation.y = Math.sin(this.wagPhase * 0.5) * 0.25 * p.wag;
    }
    for (const [paw, tap, side] of [
      [pawL, p.tapLeft, -1],
      [pawR, p.tapRight, 1],
    ] as const) {
      if (!paw) continue;
      const lift = Math.sin(Math.min(1, tap) * Math.PI);
      paw.group.position.y = toModel(0, 680 / 1024)[1] + lift * 0.09;
      paw.group.rotation.x = -lift * 0.35;
      paw.group.rotation.z = side * -0.06 * lift;
    }

    // Leg-lift pee: swap to the full standing pose (its own inflated mesh) and back.
    const peeOn = p.pee !== null && p.pee > 0.04 && p.pee < 0.96;
    if (pee) pee.group.visible = peeOn;
    for (const part of [body, head, tail, pawL, pawR]) if (part) part.group.visible = !peeOn;
  }

  /** True while the artwork is still loading (engine keeps the cat hidden meanwhile). */
  get pending(): boolean {
    return this.loading !== null && !this.parts.body;
  }
}
