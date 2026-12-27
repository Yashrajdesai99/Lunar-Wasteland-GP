import * as THREE from 'three';

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly terrainGroup = new THREE.Group();
  public readonly horizonGroup = new THREE.Group();
  public readonly roadGroup = new THREE.Group();
  public readonly landmarkGroup = new THREE.Group();
  public readonly propGroup = new THREE.Group();
  public readonly weatherGroup = new THREE.Group();
  public readonly effectsGroup = new THREE.Group();
  public readonly debugGroup = new THREE.Group();
  public readonly fog: THREE.FogExp2;

  constructor() {
    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0xcab092, 0.00042);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xb89f83);

    this.terrainGroup.name = 'terrain';
    this.horizonGroup.name = 'horizon';
    this.roadGroup.name = 'roads';
    this.landmarkGroup.name = 'landmarks';
    this.propGroup.name = 'props';
    this.weatherGroup.name = 'weather';
    this.effectsGroup.name = 'effects';
    this.debugGroup.name = 'debug';

    this.scene.add(
      this.horizonGroup,
      this.terrainGroup,
      this.roadGroup,
      this.landmarkGroup,
      this.propGroup,
      this.effectsGroup,
      this.weatherGroup,
      this.debugGroup
    );
  }

  public setFog(colorHex: number, density: number): void {
    this.fog.color.setHex(colorHex);
    this.fog.density = density;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(colorHex);
    }
  }

  public setEnvironment(envMap: THREE.Texture | null): void {
    this.scene.environment = envMap;
  }

  public dispose(): void {
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          mat.dispose();
        }
      }
    });
    this.scene.clear();
  }
}
