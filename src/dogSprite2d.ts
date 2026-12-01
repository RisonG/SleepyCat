import tailUrl from './assets/dogs/golden/tail.png';
import bodyUrl from './assets/dogs/golden/body.png';
import headIdleUrl from './assets/dogs/golden/head_idle.png';
import headPantUrl from './assets/dogs/golden/head_pant.png';
import headSleepUrl from './assets/dogs/golden/head_sleep.png';
import headHappyUrl from './assets/dogs/golden/head_happy.png';
import headBarkUrl from './assets/dogs/golden/head_bark.png';
import headMouseUrl from './assets/dogs/golden/head_mouse.png';
import pawLeftUrl from './assets/dogs/golden/paw_left.png';
import pawRightUrl from './assets/dogs/golden/paw_right.png';
import peePoseUrl from './assets/dogs/golden/pose_pee_front3leg.png';

/**
 * SleepyCat sprite-based dog (2D). Layered, pre-aligned 1024×1024 artwork (downscaled to 512) is
 * stacked tail → body → head → paws and animated: tail wag around its pivot, breathing, head turn,
 * expression swaps (idle / pant / sleep / happy / bark / mouse-in-mouth), paw taps while typing,
 * a bite on click, and a full-pose swap for the leg-lift pee.
 */

export type DogHead = 'idle' | 'pant' | 'sleep' | 'happy' | 'bark' | 'mouse';

/** Dog skins that have sprite artwork (others keep the 3D/2D fallbacks). */
const SPRITE_SETS: Record<string, Record<string, string>> = {
  golden: {
    tail: tailUrl,
    body: bodyUrl,
    head_idle: headIdleUrl,
    head_pant: headPantUrl,
    head_sleep: headSleepUrl,
    head_happy: headHappyUrl,
    head_bark: headBarkUrl,
    head_mouse: headMouseUrl,
    paw_left: pawLeftUrl,
    paw_right: pawRightUrl,
    pee: peePoseUrl,
  },
};

/** Artwork URLs for a sprite dog (shared by the 2D renderer and the inflated 3D puppet). */
export function dogSpriteUrls(id: string | null | undefined): Record<string, string> | null {
  return id && Object.prototype.hasOwnProperty.call(SPRITE_SETS, id) ? SPRITE_SETS[id] : null;
}

export function hasDogSprite(id: string | null | undefined): boolean {
  return Boolean(id && Object.prototype.hasOwnProperty.call(SPRITE_SETS, id));
}

/** Normalised (0..1) anchor points taken from the artwork's layers.json. */
const PIVOT = {
  tail: [742 / 1024, 630 / 1024],
  pawLeft: [330 / 1024, 680 / 1024],
  pawRight: [690 / 1024, 680 / 1024],
  neck: [512 / 1024, 560 / 1024],
  belly: [512 / 1024, 760 / 1024],
} as const;
/** Where the front paws touch the desk inside the sprite canvas (0..1). */
export const DOG_SPRITE_PAW_LINE = 0.665;

export interface DogSpriteFrame {
  breath: number;
  lookX: number;
  lookY: number;
  wag: number;
  head: DogHead;
  /** 0..1 lift amount for each front paw (typing taps). */
  tapLeft: number;
  tapRight: number;
  /** 0..1 bite dip on mouse click. */
  bite: number;
  /** 0..1 progress of the pee pose, or null when not peeing. */
  pee: number | null;
  wagPhase: number;
  alpha: number;
  /** Canvas y where a standing dog's feet should land (just behind the keyboard). */
  standLine: number;
}

export class DogSprite2D {
  readonly id: string;
  private readonly imgs = new Map<string, HTMLImageElement>();

  constructor(id: string) {
    this.id = id;
    const set = SPRITE_SETS[id] || {};
    for (const [key, url] of Object.entries(set)) {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      this.imgs.set(key, img);
    }
  }

  get ready(): boolean {
    for (const k of ['tail', 'body', 'head_idle', 'paw_left', 'paw_right']) {
      const img = this.imgs.get(k);
      if (!img || !img.complete || img.naturalWidth === 0) return false;
    }
    return true;
  }

  private draw1(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, size: number): void {
    const img = this.imgs.get(key);
    if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, x, y, size, size);
  }

  /** Draws the dog into the square box (x, y, size) in logical canvas units. */
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, f: DogSpriteFrame): void {
    const smooth = (a: number, b: number, v: number) => {
      const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const poseAlpha = f.pee === null ? 0 : smooth(0, 0.08, f.pee) * (1 - smooth(0.9, 1, f.pee));
    const baseAlpha = (1 - poseAlpha) * f.alpha;
    const at = (p: readonly [number, number]) => [x + p[0] * size, y + p[1] * size] as const;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (baseAlpha > 0.01) {
      ctx.globalAlpha = baseAlpha;

      // Tail: wag around its root.
      const [tx, ty] = at(PIVOT.tail);
      const wagAngle = Math.sin(f.wagPhase) * (0.08 + 0.3 * f.wag);
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(wagAngle);
      ctx.translate(-tx, -ty);
      this.draw1(ctx, 'tail', x, y, size);
      ctx.restore();

      // Body: breathe from the belly line.
      const [bx, by] = at(PIVOT.belly);
      const breathScale = 1 + 0.012 * f.breath;
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(1 + 0.004 * f.breath, breathScale);
      ctx.translate(-bx, -by);
      this.draw1(ctx, 'body', x, y, size);
      ctx.restore();

      // Head: expression swap + gentle turn towards the cursor + bite dip.
      const [nx, ny] = at(PIVOT.neck);
      const headKey = `head_${f.head}`;
      ctx.save();
      ctx.translate(nx + f.lookX * size * 0.012, ny + f.lookY * size * 0.006 + f.bite * size * 0.014 - f.breath * size * 0.003);
      ctx.rotate(f.lookX * 0.07);
      ctx.scale(1 + f.bite * 0.02, 1 - f.bite * 0.03);
      ctx.translate(-nx, -ny);
      this.draw1(ctx, this.imgs.has(headKey) ? headKey : 'head_idle', x, y, size);
      ctx.restore();

      // Front paws: quick lift-and-press taps while typing.
      for (const [key, pivot, tap, side] of [
        ['paw_left', PIVOT.pawLeft, f.tapLeft, -1],
        ['paw_right', PIVOT.pawRight, f.tapRight, 1],
      ] as const) {
        const [px, py] = at(pivot);
        const lift = Math.sin(Math.min(1, tap) * Math.PI) * size * 0.035;
        ctx.save();
        ctx.translate(px, py - lift);
        ctx.rotate(side * -0.08 * Math.sin(Math.min(1, tap) * Math.PI));
        ctx.translate(-px, -py);
        this.draw1(ctx, key, x, y, size);
        ctx.restore();
      }
    }

    if (poseAlpha > 0.01) {
      // Full leg-lift pose replaces the lying layers: the dog stands up behind the keyboard, feet on
      // the desk just behind its back edge (feet sit at ~86% of the pose canvas).
      ctx.globalAlpha = poseAlpha * f.alpha;
      const ps = size * 0.95;
      this.draw1(ctx, 'pee', x + (size - ps) / 2, f.standLine - ps * 0.86, ps);
    }
    ctx.restore();
  }
}
