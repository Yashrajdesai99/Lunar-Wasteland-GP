import RAPIER from '@dimforge/rapier3d-compat';

export class PhysicsWorld {
  public rapier!: typeof RAPIER;
  public world!: RAPIER.World;
  private accumulator = 0;
  private readonly fixedDt = 1 / 60;
  private initialized = false;

  public async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.rapier = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -19.62, z: 0 });
    this.initialized = true;
  }

  public isReady(): boolean {
    return this.initialized;
  }

  public step(deltaSec: number): void {
    if (!this.initialized) return;
    this.accumulator = Math.min(this.accumulator + deltaSec, 0.1);
    while (this.accumulator >= this.fixedDt) {
      this.world.step();
      this.accumulator -= this.fixedDt;
    }
  }

  public dispose(): void {
    if (this.initialized && this.world) {
      this.world.free();
      this.initialized = false;
    }
  }
}
