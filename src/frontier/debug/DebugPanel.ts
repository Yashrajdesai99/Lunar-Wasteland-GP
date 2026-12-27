import {
  type CameraMode,
  QUALITY_PRESETS,
  type QualityPresetId,
  REGIONS,
  WEATHER_PRESETS,
  type WeatherId,
} from '../core/WorldConfig';
import { type PerfSnapshot } from './PerformanceMonitor';
import { type WorldInspectorData } from './WorldInspector';

export interface DebugPanelCallbacks {
  onToggleWireframe: (on: boolean) => void;
  onToggleChunkBounds: (on: boolean) => void;
  onToggleCollision: (on: boolean) => void;
  onToggleLodDebug: (on: boolean) => void;
  onWeatherChange: (id: WeatherId) => void;
  onWeatherIntensity: (v: number) => void;
  onTimeOfDay: (hour: number) => void;
  onQualityChange: (id: QualityPresetId) => void;
  onCameraMode: (mode: CameraMode) => void;
  onTeleport: (x: number, z: number, yaw: number) => void;
}

/**
 * Collapsible developer inspection panel toggled via `~` / `Tab` / top-right button.
 * Never obstructs normal ground-level exploration.
 */
export class DebugPanel {
  private readonly toggleBtn: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly regionNameEl: HTMLElement;
  private readonly regionSubEl: HTMLElement;
  private readonly values = new Map<string, HTMLElement>();
  private open = false;
  private wireframe = false;
  private bounds = false;
  private collision = false;
  private lodDebug = false;
  private cameraButtons = new Map<CameraMode, HTMLButtonElement>();

  constructor(root: HTMLElement, cb: DebugPanelCallbacks) {
    // Minimal top-left current-region badge
    const badge = document.createElement('div');
    badge.className = 'lf-hud-corner lf-region-badge';
    badge.innerHTML = `<div class="lf-region-label">REGION</div><div class="lf-region-name">SCARRED DUNES</div><div class="lf-region-label" style="margin-top:2px;letter-spacing:0.08em;text-transform:none;">Wind-carved dunes &amp; buried highway convoy</div>`;
    root.appendChild(badge);
    this.regionNameEl = badge.querySelector('.lf-region-name')!;
    this.regionSubEl = badge.querySelectorAll('.lf-region-label')[1] as HTMLElement;

    // Toggle button
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'lf-debug-toggle';
    this.toggleBtn.textContent = 'DEV [`]';
    this.toggleBtn.addEventListener('click', () => this.toggle());
    root.appendChild(this.toggleBtn);

    // Panel body
    this.panel = document.createElement('aside');
    this.panel.className = 'lf-debug-panel';
    this.panel.setAttribute('aria-label', 'Developer Inspector');
    this.panel.innerHTML = `
      <div class="lf-debug-section">
        <h3 class="lf-debug-heading">Performance</h3>
        <div class="lf-stat-grid">
          <span class="lf-stat-k">FPS / Frame</span><span class="lf-stat-v" data-k="fps">--</span>
          <span class="lf-stat-k">Draw Calls</span><span class="lf-stat-v" data-k="draws">--</span>
          <span class="lf-stat-k">Triangles</span><span class="lf-stat-v" data-k="tris">--</span>
          <span class="lf-stat-k">Chunks</span><span class="lf-stat-v" data-k="chunks">--</span>
          <span class="lf-stat-k">Instances</span><span class="lf-stat-v" data-k="assets">--</span>
          <span class="lf-stat-k">Colliders</span><span class="lf-stat-v" data-k="colliders">--</span>
          <span class="lf-stat-k">Camera XYZ</span><span class="lf-stat-v" data-k="cam">--</span>
          <span class="lf-stat-k">Player XYZ</span><span class="lf-stat-v" data-k="player">--</span>
          <span class="lf-stat-k">Region</span><span class="lf-stat-v" data-k="region">--</span>
          <span class="lf-stat-k">Weather</span><span class="lf-stat-v" data-k="weather">--</span>
          <span class="lf-stat-k">Renderer</span><span class="lf-stat-v" data-k="gpu" style="max-width:165px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">--</span>
        </div>
      </div>
      <div class="lf-debug-section">
        <h3 class="lf-debug-heading">Atmosphere</h3>
        <div class="lf-control-row">
          <label for="lf-weather">Weather</label>
          <select id="lf-weather">
            ${Object.values(WEATHER_PRESETS)
              .map((w) => `<option value="${w.id}">${w.label}</option>`)
              .join('')}
          </select>
        </div>
        <div class="lf-control-row">
          <label for="lf-intensity">Intensity</label>
          <input id="lf-intensity" type="range" min="0" max="1.5" step="0.05" value="1.0" />
        </div>
        <div class="lf-control-row">
          <label for="lf-tod">Time of Day</label>
          <input id="lf-tod" type="range" min="6.5" max="18.0" step="0.1" value="15.2" />
        </div>
        <div class="lf-control-row">
          <label for="lf-quality">Quality</label>
          <select id="lf-quality">
            ${Object.values(QUALITY_PRESETS)
              .map((q) => `<option value="${q.id}" ${q.id === 'high' ? 'selected' : ''}>${q.label}</option>`)
              .join('')}
          </select>
        </div>
      </div>
      <div class="lf-debug-section">
        <h3 class="lf-debug-heading">Camera Mode</h3>
        <div class="lf-toggle-grid" style="grid-template-columns:1fr 1fr 1fr;">
          <button type="button" class="lf-btn active" data-cam="first_person">1ST</button>
          <button type="button" class="lf-btn" data-cam="third_person">3RD</button>
          <button type="button" class="lf-btn" data-cam="aerial">AERIAL</button>
        </div>
      </div>
      <div class="lf-debug-section">
        <h3 class="lf-debug-heading">Debug Overlays</h3>
        <div class="lf-toggle-grid">
          <button type="button" class="lf-btn" data-dbg="wire">Wireframe</button>
          <button type="button" class="lf-btn" data-dbg="bounds">Chunk Bounds</button>
          <button type="button" class="lf-btn" data-dbg="col">Colliders</button>
          <button type="button" class="lf-btn" data-dbg="lod">LOD Tint</button>
        </div>
      </div>
      <div class="lf-debug-section">
        <h3 class="lf-debug-heading">Jump to Region</h3>
        <div class="lf-jump-grid">
          ${REGIONS.map(
            (r) =>
              `<button type="button" class="lf-btn" data-jump="${r.id}">${r.name.replace('ALKALI ', '').replace('BURNING ', '')}</button>`
          ).join('')}
        </div>
      </div>
    `;
    root.appendChild(this.panel);

    this.panel.querySelectorAll('[data-k]').forEach((el) => {
      this.values.set(el.getAttribute('data-k')!, el as HTMLElement);
    });

    (this.panel.querySelector('#lf-weather') as HTMLSelectElement).addEventListener('change', (e) => {
      cb.onWeatherChange((e.target as HTMLSelectElement).value as WeatherId);
    });
    (this.panel.querySelector('#lf-intensity') as HTMLInputElement).addEventListener('input', (e) => {
      cb.onWeatherIntensity(parseFloat((e.target as HTMLInputElement).value));
    });
    (this.panel.querySelector('#lf-tod') as HTMLInputElement).addEventListener('input', (e) => {
      cb.onTimeOfDay(parseFloat((e.target as HTMLInputElement).value));
    });
    (this.panel.querySelector('#lf-quality') as HTMLSelectElement).addEventListener('change', (e) => {
      cb.onQualityChange((e.target as HTMLSelectElement).value as QualityPresetId);
    });

    this.panel.querySelectorAll('[data-cam]').forEach((btn) => {
      const m = btn.getAttribute('data-cam') as CameraMode;
      this.cameraButtons.set(m, btn as HTMLButtonElement);
      btn.addEventListener('click', () => {
        cb.onCameraMode(m);
        this.setActiveCamera(m);
      });
    });

    const wireToggle = (attr: string, get: () => boolean, set: (v: boolean) => void) => {
      const b = this.panel.querySelector(`[data-dbg="${attr}"]`) as HTMLButtonElement;
      b.addEventListener('click', () => {
        const next = !get();
        set(next);
        b.classList.toggle('active', next);
      });
    };
    wireToggle('wire', () => this.wireframe, (v) => {
      this.wireframe = v;
      cb.onToggleWireframe(v);
    });
    wireToggle('bounds', () => this.bounds, (v) => {
      this.bounds = v;
      cb.onToggleChunkBounds(v);
    });
    wireToggle('col', () => this.collision, (v) => {
      this.collision = v;
      cb.onToggleCollision(v);
    });
    wireToggle('lod', () => this.lodDebug, (v) => {
      this.lodDebug = v;
      cb.onToggleLodDebug(v);
    });

    this.panel.querySelectorAll('[data-jump]').forEach((btn) => {
      const id = btn.getAttribute('data-jump');
      const r = REGIONS.find((reg) => reg.id === id);
      if (r) {
        btn.addEventListener('click', () => cb.onTeleport(r.spawnX, r.spawnZ, r.spawnYaw));
      }
    });
  }

  public toggle(): void {
    this.open = !this.open;
    this.panel.classList.toggle('open', this.open);
    this.toggleBtn.classList.toggle('active', this.open);
  }

  public setActiveCamera(mode: CameraMode): void {
    for (const [m, b] of this.cameraButtons.entries()) {
      b.classList.toggle('active', m === mode);
    }
  }

  public setQualitySelect(id: QualityPresetId): void {
    const sel = this.panel.querySelector('#lf-quality') as HTMLSelectElement;
    if (sel) sel.value = id;
  }

  public setRegionHeader(name: string, subtitle: string): void {
    if (this.regionNameEl.textContent !== name) {
      this.regionNameEl.textContent = name;
      this.regionSubEl.textContent = subtitle;
    }
  }

  public updateTelemetry(perf: PerfSnapshot, info: WorldInspectorData): void {
    this.set('fps', `${perf.fps} (${perf.frameMs.toFixed(1)} ms)`);
    this.set('draws', String(perf.drawCalls));
    this.set('tris', `${(perf.triangles / 1000).toFixed(1)}k`);
    this.set('chunks', `${info.activeChunks} (${info.pendingChunks} q)`);
    this.set('assets', String(info.loadedInstances));
    this.set('colliders', info.colliderSummary);
    this.set('cam', info.camPos);
    this.set('player', info.playerPos);
    this.set('region', info.regionName);
    this.set('weather', info.weatherLabel);
    this.set('gpu', info.gpuName);
  }

  private set(k: string, v: string): void {
    const el = this.values.get(k);
    if (el && el.textContent !== v) el.textContent = v;
  }
}
