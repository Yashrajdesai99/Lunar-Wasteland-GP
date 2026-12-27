import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import { FrontierAssetLoader } from '../assets/AssetLoader';
import {
  patchTerrainStandardMaterial,
  type TerrainShaderUniforms,
} from '../shaders/terrain/terrainShader';

export class TerrainMaterials {
  public readonly lodMaterials: THREE.MeshStandardMaterial[] = [];
  public readonly lodUniforms: TerrainShaderUniforms[] = [];
  public readonly horizonMaterial: THREE.MeshStandardMaterial;
  private wireframe = false;
  private lodDebug = false;

  constructor(assets: AssetManager, anisotropy: number) {
    const loader = new FrontierAssetLoader(assets, anisotropy);
    const tex = loader.getTerrainTextures();

    const lodTints = [0x4be06b, 0xf2c200, 0xe05538]; // LOD0 green, LOD1 amber, LOD2 rust-red
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.9,
        metalness: 0.02,
        envMapIntensity: 0.72,
      });
      const uni = patchTerrainStandardMaterial(mat, tex, lodTints[i]);
      assets.registerMaterial(`terrain:lod${i}`, mat);
      this.lodMaterials.push(mat);
      this.lodUniforms.push(uni);
    }

    this.horizonMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.01,
      envMapIntensity: 0.55,
    });
    const hUni = patchTerrainStandardMaterial(this.horizonMaterial, tex, 0x6b7f9a);
    this.lodUniforms.push(hUni);
    assets.registerMaterial('terrain:horizon', this.horizonMaterial);
  }

  public setWireframe(enabled: boolean): void {
    this.wireframe = enabled;
    for (const mat of this.lodMaterials) mat.wireframe = enabled;
    this.horizonMaterial.wireframe = enabled;
  }

  public isWireframe(): boolean {
    return this.wireframe;
  }

  public setLodDebug(enabled: boolean): void {
    this.lodDebug = enabled;
    for (const u of this.lodUniforms) u.uLodDebug.value = enabled ? 1.0 : 0.0;
  }

  public isLodDebug(): boolean {
    return this.lodDebug;
  }
}
