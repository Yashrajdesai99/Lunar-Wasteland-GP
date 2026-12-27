import './styles/main.css';
import { FrontierGame } from './core/Game';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

  root.innerHTML = `
    <div class="lf-canvas-host" id="lf-canvas-host"></div>
    <div class="lf-reticle"></div>
    <div class="lf-hint-bar">
      <span><kbd>Click</kbd>Look</span>
      <span><kbd>WASD</kbd>Move</span>
      <span><kbd>Shift</kbd>Sprint</span>
      <span><kbd>Space</kbd>Jump</span>
      <span><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd>/<kbd>C</kbd>Camera</span>
      <span><kbd>\`</kbd>Inspector</span>
    </div>
    <div class="lf-loader" id="lf-loader">
      <h1 class="lf-loader-title">THE LAST FRONTIER</h1>
      <div class="lf-loader-sub">Post-Apocalyptic Desert Open World</div>
      <div class="lf-loader-bar-wrap"><div class="lf-loader-bar" id="lf-loader-bar"></div></div>
      <div class="lf-loader-status" id="lf-loader-status">BOOTING SYSTEMS</div>
    </div>
  `;

  const host = document.getElementById('lf-canvas-host')!;
  const loader = document.getElementById('lf-loader')!;
  const bar = document.getElementById('lf-loader-bar')!;
  const statusEl = document.getElementById('lf-loader-status')!;

  const game = new FrontierGame(host, root);
  game
    .init({
      onProgress: (pct, status) => {
        bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        statusEl.textContent = status;
      },
      onReady: () => {
        window.setTimeout(() => loader.classList.add('hidden'), 300);
      },
    })
    .catch((err) => {
      console.error('Failed to initialize THE LAST FRONTIER:', err);
      root.innerHTML = `
        <div class="lf-error-box">
          <div class="lf-error-card">
            <h1 style="font-family:var(--font-display);margin:0 0 8px 0;font-size:2rem;letter-spacing:0.08em;">WORLD BOOT FAILED</h1>
            <p style="font-family:var(--font-mono);font-size:0.78rem;color:#c9baa3;">${String(
              err instanceof Error ? err.message : err
            )}</p>
          </div>
        </div>
      `;
    });

  window.addEventListener('beforeunload', () => game.dispose());
}

bootstrap();
