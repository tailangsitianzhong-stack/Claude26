import { Engine } from './engine';
import { freehubRate } from './ride';

/** A nearby rival, already converted into the listener's (camera's) local space: -z ahead, +x right. */
export interface GhostSound { id: string; x: number; y: number; z: number; v: number; pedalling: boolean; grounded: boolean; alive: boolean }

interface Voice { id: string | null; pan: PannerNode; roll: GainNode; rollF: BiquadFilterNode; hub: OscillatorNode; hubG: GainNode; chain: GainNode }

/**
 * Rivals you can hear: tyre roar and freehub ticks placed in 3D around you, so someone coming up
 * behind is heard before they're seen. A few fixed voices are reassigned to the nearest riders.
 */
export class GhostVoices {
  private voices: Voice[] = [];

  constructor(readonly e: Engine, slots = 3) {
    const c = e.ctx;
    const pulses = (() => {
      const n = 96, re = new Float32Array(n + 1), im = new Float32Array(n + 1);
      for (let k = 1; k <= n; k++) re[k] = 1;
      return c.createPeriodicWave(re, im);
    })();
    for (let i = 0; i < slots; i++) {
      const pan = c.createPanner();
      pan.panningModel = 'equalpower';
      pan.distanceModel = 'inverse'; pan.refDistance = 3; pan.rolloffFactor = 1.3; pan.maxDistance = 60;
      pan.connect(e.ride);
      const rollF = c.createBiquadFilter(); rollF.type = 'bandpass'; rollF.frequency.value = 600; rollF.Q.value = 1;
      const roll = c.createGain(); roll.gain.value = 0;
      e.noiseSource(0, false).connect(rollF).connect(roll).connect(pan);
      const hub = c.createOscillator(); hub.setPeriodicWave(pulses); hub.frequency.value = 20; hub.start();
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2200;
      const hubG = c.createGain(); hubG.gain.value = 0;
      hub.connect(hp).connect(hubG).connect(pan);
      const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 2300; cf.Q.value = 1.4;
      const chain = c.createGain(); chain.gain.value = 0;
      e.noiseSource(0, false).connect(cf).connect(chain).connect(pan);
      this.voices.push({ id: null, pan, roll, rollF, hub, hubG, chain });
    }
  }

  update(t: number, list: GhostSound[]): void {
    const wanted = new Set(list.map((g) => g.id));
    // free voices whose rider went away, keep the others on the same rider (no jumps)
    for (const v of this.voices) if (v.id && !wanted.has(v.id)) { v.id = null; this.silence(v, t); }
    for (const g of list) {
      let v = this.voices.find((x) => x.id === g.id);
      if (!v) { v = this.voices.find((x) => x.id === null); if (!v) continue; v.id = g.id; }
      const set = (p: AudioParam, x: number, tc = 0.05) => p.setTargetAtTime(x, t, tc);
      if (v.pan.positionX) { set(v.pan.positionX, g.x, 0.03); set(v.pan.positionY, g.y, 0.03); set(v.pan.positionZ, g.z, 0.03); }
      else (v.pan as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(g.x, g.y, g.z); // older Safari
      const k = Math.min(1, g.v / 18), ground = g.alive && g.grounded ? 1 : 0;
      set(v.roll.gain, ground * (0.05 + 0.25 * k));
      set(v.rollF.frequency, 250 + 45 * g.v);
      v.hub.frequency.setTargetAtTime(Math.max(2, freehubRate(g.v)), t, 0.03);
      set(v.hubG.gain, g.alive && !g.pedalling && g.v > 0.5 ? 0.12 : 0);
      set(v.chain.gain, g.alive && g.pedalling ? 0.06 : 0);
    }
  }

  private silence(v: Voice, t: number): void {
    for (const g of [v.roll, v.hubG, v.chain]) g.gain.setTargetAtTime(0, t, 0.05);
  }

  stop(t: number): void { for (const v of this.voices) { v.id = null; this.silence(v, t); } }
}
