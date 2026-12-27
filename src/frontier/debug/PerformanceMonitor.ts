import * as THREE from 'three';

export interface PerfSnapshot {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
}

export class PerformanceMonitor {
  private frames = 0;
  private accumTime = 0;
  private lastMs = 16.6;
  public snapshot: PerfSnapshot = {
    fps: 60,
    frameMs: 16.6,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
  };

  public tick(deltaSec: number, renderer: THREE.WebGLRenderer): boolean {
    this.frames++;
    this.accumTime += deltaSec;
    this.lastMs = deltaSec * 1000;
    if (this.accumTime >= 0.35) {
      const fps = Math.round(this.frames / this.accumTime);
      this.snapshot = {
        fps,
        frameMs: Math.round(this.lastMs * 10) / 10,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
      this.frames = 0;
      this.accumTime = 0;
      return true;
    }
    return false;
  }
}
