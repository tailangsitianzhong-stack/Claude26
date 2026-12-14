/** Left/right hold input: left half of the screen steers left, right half steers right. */
export class Input {
  private pointers = new Map<number, number>(); // pointerId -> -1 | +1
  private keys = new Set<string>();
  onFirstInput?: () => void;

  constructor(target: HTMLElement, private zl: HTMLElement, private zr: HTMLElement) {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      this.pointers.set(e.pointerId, e.clientX < window.innerWidth / 2 ? -1 : 1);
      this.refresh();
      this.onFirstInput?.();
    };
    const move = (e: PointerEvent) => {
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, e.clientX < window.innerWidth / 2 ? -1 : 1);
        this.refresh();
      }
    };
    const up = (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.refresh(); };
    target.addEventListener('pointerdown', down);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => { this.keys.add(e.code); this.refresh(); this.onFirstInput?.(); });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this.refresh(); });
  }

  /** -1 (left) .. +1 (right); both sides held cancels out. */
  get steer(): number {
    let l = 0, r = 0;
    for (const v of this.pointers.values()) v < 0 ? (l = 1) : (r = 1);
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) l = 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) r = 1;
    return r - l;
  }

  private refresh(): void {
    const s = this.steer;
    this.zl.classList.toggle('on', s < 0);
    this.zr.classList.toggle('on', s > 0);
  }
}
