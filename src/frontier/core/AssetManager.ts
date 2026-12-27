import * as THREE from 'three';

export class AssetManager {
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.Material>();

  public registerTexture(key: string, tex: THREE.Texture): THREE.Texture {
    this.textures.set(key, tex);
    return tex;
  }

  public getTexture(key: string): THREE.Texture | undefined {
    return this.textures.get(key);
  }

  public registerGeometry<T extends THREE.BufferGeometry>(key: string, geo: T): T {
    this.geometries.set(key, geo);
    return geo;
  }

  public getGeometry(key: string): THREE.BufferGeometry | undefined {
    return this.geometries.get(key);
  }

  public registerMaterial<T extends THREE.Material>(key: string, mat: T): T {
    this.materials.set(key, mat);
    return mat;
  }

  public getMaterial(key: string): THREE.Material | undefined {
    return this.materials.get(key);
  }

  public getStats(): { textures: number; geometries: number; materials: number } {
    return {
      textures: this.textures.size,
      geometries: this.geometries.size,
      materials: this.materials.size,
    };
  }

  public dispose(): void {
    for (const tex of this.textures.values()) tex.dispose();
    for (const geo of this.geometries.values()) geo.dispose();
    for (const mat of this.materials.values()) mat.dispose();
    this.textures.clear();
    this.geometries.clear();
    this.materials.clear();
  }
}
