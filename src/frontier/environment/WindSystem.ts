import * as THREE from 'three';

export class WindSystem {
  public readonly direction = new THREE.Vector3(0.84, 0, -0.54).normalize();
  public baseSpeed = 6.0;
  public currentSpeed = 6.0;

  public update(timeSec: number, targetSpeed: number): void {
    this.baseSpeed = THREE.MathUtils.lerp(this.baseSpeed, targetSpeed, 0.03);
    const gust =
      Math.sin(timeSec * 0.37) * 0.22 +
      Math.sin(timeSec * 1.13 + 1.4) * 0.12;
    this.currentSpeed = Math.max(0.8, this.baseSpeed * (1.0 + gust));

    const yawShift = Math.sin(timeSec * 0.14) * 0.22;
    const baseYaw = -0.57;
    this.direction.set(Math.cos(baseYaw + yawShift), 0, Math.sin(baseYaw + yawShift)).normalize();
  }
}
