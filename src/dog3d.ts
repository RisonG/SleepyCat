import * as THREE from 'three';
import type { CatSkinConfig } from './catSkins';

/**
 * SleepyCat dedicated sitting-dog model (stage 10a: static look + breathing, blink, head follow and
 * front paws that track the engine's paw targets).
 *
 * The original cat is a single lathe "mochi" whose head is the top of the body, which cannot express
 * a muzzle, a neck or long legs. Dogs therefore get their own rig, built in the same local frame as
 * the cat (`catRoot`: y up from the desk, +z towards the camera, scale 0.9) so the shared behaviour
 * engine (emotions, typing, cursor) keeps driving it. Only lit Lambert materials are used, so the
 * private lights added here never affect the cat's custom shaders or the keyboard.
 */

export interface DogPose {
  dt: number;
  /** -1..1 cursor direction (screen space). */
  lookX: number;
  lookY: number;
  /** World-space paw targets computed by the engine (left = s:-1, right = s:+1). */
  pawLeft: THREE.Vector3 | null;
  pawRight: THREE.Vector3 | null;
  /** 0..1 extra tail wag energy. */
  wag: number;
  /** 0..1 how asleep the pet is (closes eyes, lowers head). */
  sleep: number;
}

interface DogLook {
  body: string;
  head: string;
  muzzle: string;
  chest: string;
  ear: string;
  legs: string;
  paws: string;
  tail: string;
  tailTip: string;
  nose: string;
  eye: string;
  blaze: string | null;
}

type DogBuild = 'golden' | 'bichon' | 'collie' | 'pug';

const UP = new THREE.Vector3(0, 1, 0);

function makeShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.34)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.14)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function lighten(hex: string, amt: number): string {
  const c = new THREE.Color(hex);
  c.lerp(new THREE.Color('#ffffff'), amt);
  return `#${c.getHexString()}`;
}

function buildFor(skin: CatSkinConfig): DogBuild {
  if (skin.id === 'bichon') return 'bichon';
  if (skin.id === 'pug' || skin.pattern === 'siamese') return 'pug';
  if (skin.id === 'border-collie' || skin.pattern === 'bicolor') return 'collie';
  return 'golden';
}

function resolveLook(skin: CatSkinConfig): DogLook {
  const fur = skin.furColor || '#e2a65a';
  const bib = skin.bellyBibColor || lighten(fur, 0.45);
  const pattern = skin.pattern || 'solid';
  if (pattern === 'bicolor') {
    // Border collie: dark coat with white blaze, muzzle, chest and legs.
    const dark = skin.flankColor || skin.maskColor || '#1c1c20';
    return {
      body: dark,
      head: skin.maskColor || dark,
      muzzle: fur,
      chest: fur,
      ear: skin.earOuterColor || dark,
      legs: fur,
      paws: skin.pawColor || fur,
      tail: skin.tailColor || dark,
      tailTip: skin.tailTipColor || fur,
      nose: skin.noseColor || '#141416',
      eye: skin.eyeColorTop || '#4a2a10',
      blaze: fur,
    };
  }
  if (pattern === 'siamese') {
    // Pug: fawn coat, black mask & ears.
    return {
      body: fur,
      head: fur,
      muzzle: skin.maskColor || '#2a211c',
      chest: lighten(fur, 0.15),
      ear: skin.earOuterColor || skin.maskColor || '#2a211c',
      legs: fur,
      paws: skin.pawColor || fur,
      tail: skin.tailColor || fur,
      tailTip: skin.tailTipColor || fur,
      nose: skin.noseColor || '#1a1410',
      eye: skin.eyeColorTop || '#24160c',
      blaze: null,
    };
  }
  return {
    body: fur,
    head: fur,
    muzzle: lighten(bib, 0.1),
    chest: bib,
    ear: skin.earOuterColor || fur,
    legs: skin.armColor || fur,
    paws: skin.pawColor || fur,
    tail: skin.tailColor || fur,
    tailTip: skin.tailTipColor || skin.tailColor || fur,
    nose: skin.noseColor || '#2a1c14',
    eye: skin.eyeColorTop || '#4a2a10',
    blaze: null,
  };
}

export class DogModel3D {
  readonly root = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly tailPivot = new THREE.Group();
  private readonly mats = new Map<string, THREE.MeshLambertMaterial>();
  private readonly eyes: THREE.Group[] = [];
  private readonly legs: Array<{ s: -1 | 1; leg: THREE.Mesh; paw: THREE.Mesh; shoulder: THREE.Vector3 }> = [];
  private readonly sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  private readonly legGeo = new THREE.CylinderGeometry(0.85, 1, 1, 18, 1);
  private built = false;
  private phase = 0;
  private blinkT = 0;
  private nextBlink = 2.5;
  private lookX = 0;
  private lookY = 0;
  private wagPhase = 0;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  constructor(scene: THREE.Scene, home: THREE.Vector3, scale: number) {
    this.root.position.copy(home);
    this.root.scale.setScalar(scale);
    this.root.visible = false;
    scene.add(this.root);

    // Private soft lighting for the dog's Lambert materials (cat/keyboard use unlit/custom shaders).
    const hemi = new THREE.HemisphereLight('#fffaf0', '#8a7f74', 1.9);
    hemi.position.set(0, 3, 0);
    const key = new THREE.DirectionalLight('#ffffff', 1.25);
    key.position.set(-1.2, 3.2, 2.6);
    this.root.add(hemi, key);

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 1.6),
      new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, 0.004, 0.02);
    this.root.add(shadow);
    this.root.add(this.bodyGroup);
  }

  get visible(): boolean {
    return this.root.visible;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  private mat(color: string): THREE.MeshLambertMaterial {
    let m = this.mats.get(color);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color });
      this.mats.set(color, m);
    }
    return m;
  }

  private blob(
    parent: THREE.Object3D,
    color: string,
    pos: [number, number, number],
    scale: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.sphereGeo, this.mat(color));
    m.position.set(...pos);
    m.scale.set(...scale);
    m.rotation.set(...rot);
    parent.add(m);
    return m;
  }

  /** (Re)builds the whole rig for a dog skin. Cheap: a few dozen primitives. */
  setSkin(skin: CatSkinConfig): void {
    if (this.built) {
      for (const child of [...this.bodyGroup.children]) this.bodyGroup.remove(child);
      this.headPivot.clear();
      this.head.clear();
      this.tailPivot.clear();
      this.eyes.length = 0;
      this.legs.length = 0;
    }
    this.built = true;
    const build = buildFor(skin);
    const look = resolveLook(skin);
    const g = this.bodyGroup;

    // --- Haunches (sitting hind legs) & hind feet: slim, tucked under the body.
    for (const s of [-1, 1] as const) {
      this.blob(g, look.body, [s * 0.3, 0.3, -0.16], [0.27, 0.3, 0.42], [0, 0, -s * 0.12]);
      this.blob(g, look.paws, [s * 0.36, 0.045, 0.16], [0.11, 0.06, 0.17]);
    }

    // --- Torso: upright, deep chest and slim waist (dogs are taller and leaner than the cat);
    // small breeds (pug, bichon) are shorter and stockier.
    const chestW = build === 'pug' ? 0.39 : build === 'bichon' ? 0.35 : 0.3;
    const torsoH = build === 'pug' ? 0.47 : build === 'bichon' ? 0.5 : 0.58;
    const torsoY = 0.24 + torsoH;
    const torsoTop = torsoY + torsoH * 0.95;
    this.blob(g, look.body, [0, torsoY, -0.04], [chestW, torsoH, 0.3 + (chestW - 0.3) * 0.6], [-0.16, 0, 0]);
    this.blob(g, look.chest, [0, torsoY + 0.12, 0.17], [chestW * 0.78, torsoH * 0.76, 0.14], [-0.2, 0, 0]);
    if (build === 'bichon') {
      // Fluffy round coat.
      this.blob(g, look.body, [0, torsoY + torsoH * 0.45, 0.02], [0.36, 0.24, 0.32]);
    }

    // --- Neck (separate from the head, unlike the cat).
    const neckLen = build === 'pug' ? 0.12 : build === 'bichon' ? 0.2 : 0.3;
    const neckW = build === 'pug' ? 1.3 : 1;
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14 * neckW, 0.2 * neckW, neckLen + 0.12, 18),
      this.mat(look.body),
    );
    neck.position.set(0, torsoTop - 0.09 + neckLen * 0.5, 0.06);
    neck.rotation.x = 0.22;
    g.add(neck);
    this.blob(g, look.chest, [0, torsoTop - 0.07 + neckLen * 0.35, 0.16], [0.13 * neckW, 0.17, 0.08], [0.22, 0, 0]);

    // --- Head on a pivot at the top of the neck so it can turn and nod.
    this.headPivot.position.set(0, torsoTop - 0.01 + neckLen, 0.1);
    // Slightly oversized head & eyes keep the dogs cute next to the chubby cats.
    this.head.scale.setScalar(1.12);
    g.add(this.headPivot);
    this.headPivot.add(this.head);
    const headR = build === 'bichon' ? 0.31 : build === 'pug' ? 0.29 : 0.26;
    this.head.position.set(0, 0.16, 0.02);
    this.blob(this.head, look.head, [0, 0, 0], [headR, headR * 0.92, headR * 0.95]);

    // Muzzle: long (golden/collie), short (bichon), flat & wide (pug).
    const muz =
      build === 'pug'
        ? { pos: [0, -0.07, 0.22], scale: [0.16, 0.12, 0.1] }
        : build === 'bichon'
          ? { pos: [0, -0.06, 0.24], scale: [0.12, 0.1, 0.13] }
          : build === 'collie'
            ? { pos: [0, -0.06, 0.28], scale: [0.11, 0.1, 0.2] }
            : { pos: [0, -0.06, 0.27], scale: [0.13, 0.11, 0.2] };
    const muzzle = this.blob(this.head, look.muzzle, muz.pos as [number, number, number], muz.scale as [number, number, number]);
    const noseZ = muzzle.position.z + muzzle.scale.z * 0.92;
    this.blob(this.head, look.nose, [0, muzzle.position.y + muzzle.scale.y * 0.55, noseZ], [0.06, 0.045, 0.045]);
    // Little smile under the nose.
    const smile = new THREE.Mesh(
      new THREE.TorusGeometry(0.035, 0.007, 6, 18, Math.PI),
      this.mat(build === 'pug' ? '#120c0a' : '#3a2a22'),
    );
    smile.position.set(0, muzzle.position.y - muzzle.scale.y * 0.25, noseZ - 0.03);
    smile.rotation.z = Math.PI;
    this.head.add(smile);

    if (look.blaze) {
      // Border-collie white blaze running from the forehead into the muzzle.
      this.blob(this.head, look.blaze, [0, 0.06, headR * 0.86], [0.05, 0.16, 0.05]);
    }

    // Eyes: dark rounds with a catchlight; blink scales the eye group on Y.
    const eyeY = build === 'pug' ? 0.04 : 0.06;
    const eyeX = build === 'pug' ? 0.13 : 0.11;
    const eyeR = (build === 'pug' ? 0.055 : 0.045) * 1.15;
    for (const s of [-1, 1] as const) {
      const eye = new THREE.Group();
      eye.position.set(s * eyeX, eyeY, headR * 0.82);
      this.blob(eye, look.eye, [0, 0, 0], [eyeR, eyeR, eyeR * 0.6]);
      this.blob(eye, '#0b0806', [0, 0, eyeR * 0.3], [eyeR * 0.62, eyeR * 0.62, eyeR * 0.4]);
      this.blob(eye, '#ffffff', [s * -eyeR * 0.3, eyeR * 0.35, eyeR * 0.55], [eyeR * 0.24, eyeR * 0.24, eyeR * 0.12]);
      this.head.add(eye);
      this.eyes.push(eye);
    }

    // Ears.
    for (const s of [-1, 1] as const) {
      const pivot = new THREE.Group();
      this.head.add(pivot);
      if (build === 'golden' || build === 'bichon') {
        // Long floppy ears hanging beside the head.
        pivot.position.set(s * headR * 0.82, headR * 0.45, -0.02);
        pivot.rotation.z = s * 0.18;
        const len = build === 'golden' ? 0.22 : 0.18;
        this.blob(pivot, look.ear, [0, -len, 0], [0.09, len, 0.06]);
      } else if (build === 'collie') {
        // Semi-erect ears with the tips folding forward.
        pivot.position.set(s * headR * 0.55, headR * 0.85, -0.02);
        pivot.rotation.set(0.15, 0, -s * 0.35);
        this.blob(pivot, look.ear, [0, 0.1, 0], [0.075, 0.12, 0.035]);
        this.blob(pivot, look.ear, [0, 0.19, 0.04], [0.05, 0.06, 0.03], [0.9, 0, 0]);
      } else {
        // Pug: small folded button ears.
        pivot.position.set(s * headR * 0.78, headR * 0.6, 0.0);
        pivot.rotation.set(0.6, 0, -s * 0.9);
        this.blob(pivot, look.ear, [0, 0.05, 0], [0.08, 0.075, 0.025]);
      }
    }

    // --- Front legs: long and straight from the chest; the paws follow the engine's paw targets.
    for (const s of [-1, 1] as const) {
      const leg = new THREE.Mesh(this.legGeo, this.mat(look.legs));
      const paw = new THREE.Mesh(this.sphereGeo, this.mat(look.paws));
      paw.scale.set(0.085, 0.055, 0.11);
      g.add(leg, paw);
      this.legs.push({ s, leg, paw, shoulder: new THREE.Vector3(s * chestW * 0.56, torsoY + 0.1, 0.16) });
    }

    // --- Tail: curved tube up behind the dog, wagging around its base.
    this.tailPivot.position.set(0.05, 0.28, -0.38);
    g.add(this.tailPivot);
    const curved = build === 'pug';
    const tailCurve = new THREE.CatmullRomCurve3(
      curved
        ? [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.08, 0.16, -0.06), new THREE.Vector3(0.16, 0.22, 0.02), new THREE.Vector3(0.12, 0.14, 0.06)]
        : [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.22, 0.1, -0.08), new THREE.Vector3(0.42, 0.32, -0.08), new THREE.Vector3(0.52, 0.58, -0.04)],
    );
    const tailRadius = build === 'golden' || build === 'collie' ? 0.06 : 0.05;
    const tail = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 24, tailRadius, 10, false), this.mat(look.tail));
    this.tailPivot.add(tail);
    const tip = tailCurve.getPoint(1);
    this.blob(this.tailPivot, look.tailTip, [tip.x, tip.y, tip.z], [tailRadius * 1.25, tailRadius * 1.5, tailRadius * 1.25]);
  }

  update(p: DogPose): void {
    if (!this.root.visible || !this.built) return;
    const dt = Math.min(0.05, Math.max(0.001, p.dt));
    this.phase += dt * 2.0;

    // Breathing.
    const breath = Math.sin(this.phase) * 0.012 * (1 - 0.4 * p.sleep);
    this.bodyGroup.scale.set(1 + breath * 0.6, 1 + breath, 1 + breath * 0.6);

    // Head follows the cursor; droops when sleepy.
    const k = 1 - Math.exp(-8 * dt);
    this.lookX += (p.lookX - this.lookX) * k;
    this.lookY += (p.lookY - this.lookY) * k;
    this.headPivot.rotation.y = this.lookX * 0.42 * (1 - p.sleep);
    this.headPivot.rotation.x = -this.lookY * 0.22 * (1 - p.sleep) + 0.35 * p.sleep;
    this.headPivot.rotation.z = -this.lookX * 0.06;

    // Blink (and keep eyes shut while sleeping).
    this.blinkT += dt;
    if (this.blinkT > this.nextBlink) {
      this.blinkT = 0;
      this.nextBlink = 2.2 + Math.random() * 3.5;
    }
    const blink = this.blinkT < 0.14 ? Math.sin((this.blinkT / 0.14) * Math.PI) : 0;
    const open = Math.max(0.08, 1 - Math.max(blink, p.sleep));
    for (const e of this.eyes) e.scale.y = open;

    // Tail wag: gentle sway at rest, fast wide wag when happy.
    this.wagPhase += dt * (2.2 + 14 * p.wag);
    this.tailPivot.rotation.y = Math.sin(this.wagPhase) * (0.18 + 0.55 * p.wag);
    this.tailPivot.rotation.z = Math.sin(this.wagPhase) * 0.12 * p.wag;

    // Front legs: straight from shoulder to the paw target (engine world coords -> local).
    for (const l of this.legs) {
      const target = l.s < 0 ? p.pawLeft : p.pawRight;
      const end = this.tmpA;
      if (target) {
        end.copy(target);
        this.root.worldToLocal(end);
      } else {
        end.set(l.s * 0.2, 0.05, 0.4);
      }
      const start = l.shoulder;
      const dir = this.tmpB.copy(end).sub(start);
      const len = Math.max(0.05, dir.length());
      l.leg.position.copy(start).addScaledVector(dir, 0.5);
      l.leg.scale.set(0.07, len, 0.07);
      l.leg.quaternion.setFromUnitVectors(UP, dir.normalize());
      l.paw.position.copy(end);
      l.paw.rotation.set(0, 0, 0);
    }
  }
}
