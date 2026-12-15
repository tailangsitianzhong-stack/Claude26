import { PID_RE, type BoardResponse, type Period, type SubmitResult } from '../shared/leaderboard';

/** Client for the solo ranking on the relay. Every call fails soft: the game never waits on it. */
export class Ranking {
  /** REST base (https://…) taken from the relay's wss:// URL; '' when there is no relay. */
  readonly base: string;
  /** This device's player id: a random secret that ties your runs to one ranking entry (no login). */
  private readonly pid: string;
  private token: Promise<string | null> = Promise.resolve(null);

  constructor(relayUrl: string) {
    this.base = relayUrl.replace(/^ws(s?):/, 'http$1:').replace(/\/$/, '');
    let pid = '';
    try { pid = localStorage.getItem('dh_pid') ?? ''; } catch { /* storage blocked */ }
    if (!PID_RE.test(pid)) {
      pid = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('dh_pid', pid); } catch { /* the entry then lasts for this visit only */ }
    }
    this.pid = pid;
  }

  get enabled(): boolean { return this.base !== ''; }

  private async call<T>(path: string, init?: RequestInit, ms = 8000): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const res = await fetch(this.base + path, { ...init, signal: ctl.signal });
      return (await res.json()) as T;
    } finally { clearTimeout(timer); }
  }

  /** Call when a run starts: asks the server for a single-use receipt for this run. */
  begin(): void {
    if (!this.enabled) return;
    this.token = this.call<{ ok: boolean; token?: string }>('/rank/start', { method: 'POST', body: '{}' })
      .then((r) => (r.ok && r.token ? r.token : null))
      .catch(() => null);
  }

  /** Call when the run ends. Returns the ranks, or null when it could not be submitted. */
  async submit(name: string, dist: number): Promise<SubmitResult | null> {
    const token = await this.token;
    this.token = Promise.resolve(null); // a receipt is single-use
    if (!token) return null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await this.call<SubmitResult | { ok: false; error: string }>('/rank/submit', {
          method: 'POST', body: JSON.stringify({ token, pid: this.pid, name, dist }),
        });
        if (r.ok) return r;
        if (r.error !== 'rate') return null; // rejected for good: retrying cannot help
      } catch { /* network trouble: try again */ }
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    return null;
  }

  board(period: Period): Promise<BoardResponse> {
    return this.call<BoardResponse>(`/rank?period=${period}`);
  }
}
