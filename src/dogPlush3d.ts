import * as THREE from 'three';
import type { CatSkinConfig } from './catSkins';
import type { DogPose } from './dog3d';

/**
 * SleepyCat plush dog (step 1: static look + breathing).
 *
 * The whole body is ONE smooth surface: a signed-distance field built from soft-blended primitives
 * (head, muzzle, cheeks, floppy ears, chest, lying body, haunches, front legs, tail) is meshed with
 * Surface Nets, then shaded with a plush wrap-lighting shader. Colours are painted per vertex from the
 * nearest region (cream muzzle/chest/paws, darker ears). Eyes, nose and mouth are separate crisp
 * meshes projected onto the face. Same local frame as the cat (`catRoot`): y up from the desk,
 * +z towards the camera.
 */

type V3 = [number, number, number];

interface Prim {
  kind: 'ell' | 'cap';
  /** ellipsoid centre / capsule start */
  a: THREE.Vector3;
  /** capsule end */
  b?: THREE.Vector3;
  /** ellipsoid radii, or [ra, rb] for a tapered capsule */
  r: V3;
  /** inverse rotation applied to (p - a) for ellipsoids */
  inv?: THREE.Matrix3;
  /** smooth-union radius when merged into the shape */
  k: number;
  color: THREE.Color;
  /** paint-only primitives tint the surface but don't change the shape */
  paint?: boolean;
  /** colour influence falloff (smaller = crisper patch edge) */
  tau?: number;
}

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

function ell(c: V3, r: V3, color: THREE.Color, k = 0.12, rot?: V3, extra: Partial<Prim> = {}): Prim {
  let inv: THREE.Matrix3 | undefined;
  if (rot) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot));
    inv = new THREE.Matrix3().setFromMatrix4(m).transpose();
  }
  return { kind: 'ell', a: new THREE.Vector3(...c), r, inv, k, color, ...extra };
}

function cap(a: V3, b: V3, ra: number, rb: number, color: THREE.Color, k = 0.1, extra: Partial<Prim> = {}): Prim {
  return { kind: 'cap', a: new THREE.Vector3(...a), b: new THREE.Vector3(...b), r: [ra, rb, 0], k, color, ...extra };
}

function sdPrim(p: THREE.Vector3, pr: Prim): number {
  if (pr.kind === 'ell') {
    tmp.subVectors(p, pr.a);
    if (pr.inv) tmp.applyMatrix3(pr.inv);
    const [rx, ry, rz] = pr.r;
    const k0 = Math.hypot(tmp.x / rx, tmp.y / ry, tmp.z / rz);
    const k1 = Math.hypot(tmp.x / (rx * rx), tmp.y / (ry * ry), tmp.z / (rz * rz));
    return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  }
  const b = pr.b!;
  const pa = tmp.subVectors(p, pr.a);
  const ba = tmp2.subVectors(b, pr.a);
  const h = Math.max(0, Math.min(1, pa.dot(ba) / ba.dot(ba)));
  const dx = pa.x - ba.x * h;
  const dy = pa.y - ba.y * h;
  const dz = pa.z - ba.z * h;
  return Math.hypot(dx, dy, dz) - (pr.r[0] + (pr.r[1] - pr.r[0]) * h);
}

function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

interface DogDesign {
  prims: Prim[];
  eyes: { pos: V3; r: number }[];
  nose: { pos: V3; r: V3 };
  mouthY: number;
  bounds: { min: V3; max: V3 };
}

function goldenDesign(skin: CatSkinConfig): DogDesign {
  const fur = new THREE.Color(skin.furColor || '#e6b26a');
  const cream = new THREE.Color(skin.bellyBibColor || '#f7dfb4');
  const ear = new THREE.Color(skin.earOuterColor || '#d49a52');
  const furShade = fur.clone().lerp(ear, 0.35);
  const prims: Prim[] = [
    // Lying body: chest up front, long soft body going back, round haunches.
    ell([0, 0.5, 0.12], [0.5, 0.44, 0.42], fur, 0.16),
    ell([0, 0.42, -0.42], [0.52, 0.38, 0.62], fur, 0.22),
    ell([0.4, 0.32, -0.72], [0.3, 0.3, 0.36], furShade, 0.16),
    ell([-0.4, 0.32, -0.72], [0.3, 0.3, 0.36], furShade, 0.16),
    ell([0.6, 0.1, -0.5], [0.15, 0.09, 0.22], fur, 0.08),
    ell([-0.6, 0.1, -0.5], [0.15, 0.09, 0.22], fur, 0.08),
    // Neck & big chibi head.
    cap([0, 0.62, 0.14], [0, 1.08, 0.2], 0.3, 0.27, fur, 0.14),
    ell([0, 1.36, 0.2], [0.5, 0.45, 0.45], fur, 0.14),
    // Fluffy cheeks and a short rounded muzzle.
    ell([0.29, 1.21, 0.38], [0.21, 0.17, 0.17], fur, 0.1),
    ell([-0.29, 1.21, 0.38], [0.21, 0.17, 0.17], fur, 0.1),
    ell([0, 1.19, 0.56], [0.21, 0.16, 0.2], cream, 0.1),
    // Floppy ears hanging beside the head (small blend so they stay distinct).
    ell([0.48, 1.25, 0.12], [0.15, 0.3, 0.1], ear, 0.05, [0.0, 0.0, 0.32]),
    ell([-0.48, 1.25, 0.12], [0.15, 0.3, 0.1], ear, 0.05, [0.0, 0.0, -0.32]),
    // Front legs reaching forward onto the keyboard, round paws.
    cap([0.27, 0.48, 0.24], [0.32, 0.36, 0.74], 0.13, 0.12, fur, 0.1),
    cap([-0.27, 0.48, 0.24], [-0.32, 0.36, 0.74], 0.13, 0.12, fur, 0.1),
    ell([0.32, 0.33, 0.82], [0.16, 0.1, 0.17], cream, 0.08),
    ell([-0.32, 0.33, 0.82], [0.16, 0.1, 0.17], cream, 0.08),
    // Fluffy tail curling up behind on the right.
    cap([0.3, 0.5, -1.0], [0.56, 0.78, -1.02], 0.11, 0.14, fur, 0.1),
    cap([0.56, 0.78, -1.02], [0.64, 1.05, -0.92], 0.14, 0.1, fur, 0.08),
    // Paint-only patches: cream chest bib & face blaze, darker ear tips.
    ell([0, 0.62, 0.5], [0.3, 0.32, 0.18], cream, 0, undefined, { paint: true, tau: 0.06 }),
    ell([0, 1.3, 0.62], [0.09, 0.16, 0.06], cream, 0, undefined, { paint: true, tau: 0.04 }),
  ];
  return {
    prims,
    eyes: [
      { pos: [0.19, 1.39, 0.6], r: 0.078 },
      { pos: [-0.19, 1.39, 0.6], r: 0.078 },
    ],
    nose: { pos: [0, 1.25, 0.77], r: [0.085, 0.062, 0.06] },
    mouthY: 1.12,
    bounds: { min: [-0.95, -0.05, -1.3], max: [0.95, 1.95, 1.08] },
  };
}

class DogField {
  private readonly shape: Prim[];
  private readonly all: Prim[];
  constructor(prims: Prim[]) {
    this.all = prims;
    this.shape = prims.filter((p) => !p.paint);
  }
  sdf(p: THREE.Vector3): number {
    let d = Infinity;
    for (const pr of this.shape) d = smin(d, sdPrim(p, pr), pr.k);
    return d;
  }
  normal(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const e = 0.004;
    const q = new THREE.Vector3();
    const dx = this.sdf(q.set(p.x + e, p.y, p.z)) - this.sdf(q.set(p.x - e, p.y, p.z));
    const dy = this.sdf(q.set(p.x, p.y + e, p.z)) - this.sdf(q.set(p.x, p.y - e, p.z));
    const dz = this.sdf(q.set(p.x, p.y, p.z + e)) - this.sdf(q.set(p.x, p.y, p.z - e));
    return out.set(dx, dy, dz).normalize();
  }
  color(p: THREE.Vector3, out: THREE.Color): THREE.Color {
    let wsum = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (const pr of this.all) {
      const d = Math.max(0, sdPrim(p, pr));
      const w = Math.exp(-d / (pr.tau ?? 0.05)) * (pr.paint ? 4 : 1);
      wsum += w;
      r += pr.color.r * w;
      g += pr.color.g * w;
      b += pr.color.b * w;
    }
    return out.setRGB(r / wsum, g / wsum, b / wsum);
  }
  /** Moves a point onto the surface along the gradient (a few Newton steps). */
  project(p: THREE.Vector3): THREE.Vector3 {
    const n = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      const d = this.sdf(p);
      this.normal(p, n);
      p.addScaledVector(n, -d);
    }
    return p;
  }
}

/** Naive Surface Nets over a regular grid → smooth indexed triangle mesh. */
function meshField(field: DogField, bounds: DogDesign['bounds'], step: number): THREE.BufferGeometry {
  const [x0, y0, z0] = bounds.min;
  const nx = Math.ceil((bounds.max[0] - x0) / step) + 1;
  const ny = Math.ceil((bounds.max[1] - y0) / step) + 1;
  const nz = Math.ceil((bounds.max[2] - z0) / step) + 1;
  const vals = new Float32Array(nx * ny * nz);
  const p = new THREE.Vector3();
  const id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) vals[id(i, j, k)] = field.sdf(p.set(x0 + i * step, y0 + j * step, z0 + k * step));

  const cx = nx - 1;
  const cy = ny - 1;
  const cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const cid = (i: number, j: number, k: number) => i + cx * (j + cy * k);
  const pos: number[] = [];
  const corner = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const cv = new Float32Array(8);
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = vals[id(i + corner[c][0], j + corner[c][1], k + corner[c][2])];
          cv[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of edges) {
          const va = cv[a];
          const vb = cv[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += corner[a][0] + (corner[b][0] - corner[a][0]) * t;
          sy += corner[a][1] + (corner[b][1] - corner[a][1]) * t;
          sz += corner[a][2] + (corner[b][2] - corner[a][2]) * t;
          n++;
        }
        cellVert[cid(i, j, k)] = pos.length / 3;
        pos.push(x0 + (i + sx / n) * step, y0 + (j + sy / n) * step, z0 + (k + sz / n) * step);
      }

  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < cz; k++)
    for (let j = 1; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const inside = vals[id(i, j, k)] < 0;
        if (inside === vals[id(i + 1, j, k)] < 0) continue;
        quad(cellVert[cid(i, j, k)], cellVert[cid(i, j - 1, k)], cellVert[cid(i, j - 1, k - 1)], cellVert[cid(i, j, k - 1)], !inside);
      }
  for (let k = 1; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 1; i < cx; i++) {
        const inside = vals[id(i, j, k)] < 0;
        if (inside === vals[id(i, j + 1, k)] < 0) continue;
        quad(cellVert[cid(i, j, k)], cellVert[cid(i, j, k - 1)], cellVert[cid(i - 1, j, k - 1)], cellVert[cid(i - 1, j, k)], !inside);
      }
  for (let k = 0; k < cz; k++)
    for (let j = 1; j < cy; j++)
      for (let i = 1; i < cx; i++) {
        const inside = vals[id(i, j, k)] < 0;
        if (inside === vals[id(i, j, k + 1)] < 0) continue;
        quad(cellVert[cid(i, j, k)], cellVert[cid(i - 1, j, k)], cellVert[cid(i - 1, j - 1, k)], cellVert[cid(i, j - 1, k)], !inside);
      }

  // Fix winding against the field gradient (robust regardless of axis conventions).
  const nrm = new THREE.Vector3();
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const pc = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3) {
    pa.fromArray(pos, idx[t] * 3);
    pb.fromArray(pos, idx[t + 1] * 3);
    pc.fromArray(pos, idx[t + 2] * 3);
    const fn = new THREE.Vector3().subVectors(pb, pa).cross(tmp2.subVectors(pc, pa));
    const centroid = pa.add(pb).add(pc).multiplyScalar(1 / 3);
    field.normal(centroid, nrm);
    if (fn.dot(nrm) < 0) {
      const s = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = s;
    }
  }

  const normals = new Float32Array(pos.length);
  const colors = new Float32Array(pos.length);
  const c = new THREE.Color();
  for (let v = 0; v < pos.length; v += 3) {
    p.set(pos[v], pos[v + 1], pos[v + 2]);
    field.normal(p, nrm);
    normals.set([nrm.x, nrm.y, nrm.z], v);
    field.color(p, c);
    colors.set([c.r, c.g, c.b], v);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(idx);
  return geo;
}

/** Soft plush shading: wrapped key light, sky/ground tint, rim glow, gentle contact darkening. */
function plushMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vColor;
      varying vec3 vN;
      varying vec3 vView;
      varying float vY;
      void main() {
        vColor = color;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - wp.xyz);
        vY = position.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying vec3 vN;
      varying vec3 vView;
      varying float vY;
      void main() {
        vec3 n = normalize(vN);
        vec3 L = normalize(vec3(-0.45, 0.85, 0.6));
        float wrap = clamp((dot(n, L) + 0.55) / 1.55, 0.0, 1.0);
        float sky = 0.5 + 0.5 * n.y;
        vec3 col = vColor * (0.5 + 0.42 * wrap + 0.16 * sky);
        float rim = pow(1.0 - clamp(dot(n, vView), 0.0, 1.0), 2.6);
        col += vec3(1.0, 0.96, 0.88) * rim * 0.22;
        col *= mix(0.78, 1.0, smoothstep(0.0, 0.28, vY));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
    vertexColors: true,
  });
}

function makeShadowTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.32)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.12)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class DogPlush3D {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private readonly eyes: THREE.Group[] = [];
  private readonly mat = plushMaterial();
  private phase = 0;
  private blinkT = 0;
  private nextBlink = 2.5;
  private builtKey = '';

  constructor(scene: THREE.Scene, home: THREE.Vector3, scale: number) {
    this.root.position.copy(home);
    this.root.scale.setScalar(scale);
    this.root.visible = false;
    scene.add(this.root);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 2.6),
      new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, 0.004, -0.15);
    this.root.add(shadow, this.body);
  }

  get visible(): boolean {
    return this.root.visible;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  setSkin(skin: CatSkinConfig): void {
    // Meshing takes ~1 s: only rebuild when the look actually changes.
    const key = JSON.stringify([skin.id, skin.furColor, skin.bellyBibColor, skin.earOuterColor]);
    if (key === this.builtKey && this.mesh) return;
    this.builtKey = key;
    this.body.clear();
    this.eyes.length = 0;
    this.mesh?.geometry.dispose();
    const design = goldenDesign(skin);
    const field = new DogField(design.prims);
    const geo = meshField(field, design.bounds, 0.022);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.body.add(this.mesh);

    const unlit = (color: string) => new THREE.MeshBasicMaterial({ color });
    // Eyes: big glossy chibi eyes sitting on the face surface.
    for (const e of design.eyes) {
      const pos = field.project(new THREE.Vector3(...e.pos));
      const n = field.normal(pos, new THREE.Vector3());
      const eye = new THREE.Group();
      eye.position.copy(pos).addScaledVector(n, e.r * 0.25);
      eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      // Layers sit progressively in FRONT of each other (eye front surface is at z = 0.55·r).
      const ball = new THREE.Mesh(new THREE.SphereGeometry(e.r, 24, 16), unlit('#6b4020'));
      ball.scale.z = 0.55;
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(e.r * 0.62, 20, 12), unlit('#120a06'));
      pupil.position.z = e.r * 0.22;
      pupil.scale.z = 0.55;
      const shine = new THREE.Mesh(new THREE.SphereGeometry(e.r * 0.3, 14, 8), unlit('#ffffff'));
      shine.position.set(-e.r * 0.3, e.r * 0.32, e.r * 0.5);
      shine.scale.z = 0.3;
      const shine2 = new THREE.Mesh(new THREE.SphereGeometry(e.r * 0.13, 10, 6), unlit('#ffffff'));
      shine2.position.set(e.r * 0.32, -e.r * 0.3, e.r * 0.5);
      shine2.scale.z = 0.3;
      const iris = pupil;
      eye.add(ball, iris, shine, shine2);
      this.body.add(eye);
      this.eyes.push(eye);
    }
    // Nose: glossy dark button at the muzzle tip.
    const nosePos = field.project(new THREE.Vector3(...design.nose.pos));
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), unlit('#2b2220'));
    nose.position.copy(nosePos);
    nose.scale.set(...design.nose.r);
    const noseShine = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), unlit('#8c7f7a'));
    noseShine.position.set(-0.025, 0.03, 0.045).add(nosePos);
    noseShine.scale.set(0.022, 0.012, 0.01);
    // Mouth: small "w" smile under the nose.
    const mouthMat = unlit('#3b2a22');
    for (const s of [-1, 1]) {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.009, 6, 16, Math.PI), mouthMat);
      const mp = field.project(new THREE.Vector3(s * 0.05, design.mouthY, 0.75));
      arc.position.copy(mp).add(new THREE.Vector3(0, 0.02, 0.006));
      arc.rotation.z = Math.PI;
      this.body.add(arc);
    }
    this.body.add(nose, noseShine);
  }

  update(p: DogPose): void {
    if (!this.root.visible || !this.mesh) return;
    const dt = Math.min(0.05, Math.max(0.001, p.dt));
    this.phase += dt * 2.0;
    const breath = Math.sin(this.phase) * 0.012 * (1 - 0.4 * p.sleep);
    this.body.scale.set(1 + breath * 0.5, 1 + breath, 1 + breath * 0.5);
    this.blinkT += dt;
    if (this.blinkT > this.nextBlink) {
      this.blinkT = 0;
      this.nextBlink = 2.2 + Math.random() * 3.5;
    }
    const blink = this.blinkT < 0.14 ? Math.sin((this.blinkT / 0.14) * Math.PI) : 0;
    const open = Math.max(0.08, 1 - Math.max(blink, p.sleep));
    for (const e of this.eyes) e.scale.y = open;
  }
}
