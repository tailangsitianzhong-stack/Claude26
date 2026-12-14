interface Ptr { side: -1 | 1; x0: number; y0: number; t0: number; swiped: boolean }

/**
 * Left half of the screen = steer left, right half = steer right (hold to lean harder).
 * A quick upward swipe = jump; the finger that swiped stops steering until it is lifted.
 */
export class Input {
  private pointers = new Map<number, Ptr>();
  private keys = new Set<string>();
  private jumpQueued = false;
  /** Called on every fresh press (touch or key): used for start / retry. */
  onPress?: () => void;

  constructor(target: HTMLElement, private zl: HTMLElement, private zr: HTMLElement) {
    const sideOf = (e: PointerEvent): -1 | 1 => (e.clientX < window.innerWidth / 2 ? -1 : 1);
    target.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest?.('.ui')) return; // buttons / text fields are not steering
      e.preventDefault();
      this.pointers.set(e.pointerId, { side: sideOf(e), x0: e.clientX, y0: e.clientY, t0: performance.now(), swiped: false });
      this.refresh();
      this.onPress?.();
    });
    target.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (!p.swiped && p.y0 - e.clientY > 40 && performance.now() - p.t0 < 600) {
        p.swiped = true;
        this.jumpQueued = true;
      }
      if (!p.swiped) p.side = sideOf(e);
      this.refresh();
    });
    const up = (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.refresh(); };
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.repeat || (e.target as Element).closest?.('input, .ui')) return;
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') this.jumpQueued = true;
      this.refresh();
      this.onPress?.();
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this.refresh(); });
  }

  /** -1 (left) .. +1 (right); both sides held cancels out. */
  get steer(): number {
    let l = 0, r = 0;
    for (const p of this.pointers.values()) if (!p.swiped) p.side < 0 ? (l = 1) : (r = 1);
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) l = 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) r = 1;
    return r - l;
  }

  /** True once per jump gesture. */
  consumeJump(): boolean {
    const j = this.jumpQueued;
    this.jumpQueued = false;
    return j;
  }

  private refresh(): void {
    const s = this.steer;
    this.zl.classList.toggle('on', s < 0);
    this.zr.classList.toggle('on', s > 0);
  }
}
