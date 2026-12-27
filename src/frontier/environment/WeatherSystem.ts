import * as THREE from 'three';
import { WEATHER_PRESETS, type WeatherId } from '../core/WorldConfig';

export interface ActiveWeatherState {
  fogDensity: number;
  fogColor: THREE.Color;
  hazeStrength: number;
  cloudCover: number;
  cloudDarkness: number;
  sunIntensityScale: number;
  ambientScale: number;
  windSpeed: number;
  dustOpacity: number;
  dustScale: number;
  exposureOffset: number;
}

export class WeatherSystem {
  private currentId: WeatherId = 'clear';
  private readonly tmpFogC = new THREE.Color();
  private readonly tmpBaseFogC = new THREE.Color();

  private intensity = 1.0;

  public readonly state: ActiveWeatherState = {
    fogDensity: WEATHER_PRESETS.clear.fogDensity,
    fogColor: new THREE.Color(WEATHER_PRESETS.clear.fogColor),
    hazeStrength: WEATHER_PRESETS.clear.hazeStrength,
    cloudCover: WEATHER_PRESETS.clear.cloudCover,
    cloudDarkness: WEATHER_PRESETS.clear.cloudDarkness,
    sunIntensityScale: WEATHER_PRESETS.clear.sunIntensityScale,
    ambientScale: WEATHER_PRESETS.clear.ambientScale,
    windSpeed: WEATHER_PRESETS.clear.windSpeed,
    dustOpacity: WEATHER_PRESETS.clear.dustOpacity,
    dustScale: WEATHER_PRESETS.clear.dustScale,
    exposureOffset: WEATHER_PRESETS.clear.exposureOffset,
  };

  public getWeatherId(): WeatherId {
    return this.currentId;
  }

  public getWeatherLabel(): string {
    return WEATHER_PRESETS[this.currentId].label;
  }

  public setWeather(id: WeatherId): void {
    this.currentId = id;
  }

  public getIntensity(): number {
    return this.intensity;
  }

  public setIntensity(v: number): void {
    this.intensity = THREE.MathUtils.clamp(v, 0, 1.5);
  }

  public update(deltaSec: number): void {
    const p = WEATHER_PRESETS[this.currentId];
    const base = WEATHER_PRESETS.clear;
    const rate = 1 - Math.exp(-deltaSec * 1.6);
    const t = this.intensity;

    const targetFogD = THREE.MathUtils.lerp(base.fogDensity, p.fogDensity, t);
    this.tmpBaseFogC.setHex(base.fogColor);
    this.tmpFogC.setHex(p.fogColor);
    this.tmpBaseFogC.lerp(this.tmpFogC, Math.min(1, t));

    this.state.fogDensity = THREE.MathUtils.lerp(this.state.fogDensity, targetFogD, rate);
    this.state.fogColor.lerp(this.tmpBaseFogC, rate);
    this.state.hazeStrength = THREE.MathUtils.lerp(
      this.state.hazeStrength,
      THREE.MathUtils.lerp(base.hazeStrength, p.hazeStrength, t),
      rate
    );
    this.state.cloudCover = THREE.MathUtils.lerp(
      this.state.cloudCover,
      THREE.MathUtils.clamp(THREE.MathUtils.lerp(base.cloudCover, p.cloudCover, t), 0.05, 0.96),
      rate
    );
    this.state.cloudDarkness = THREE.MathUtils.lerp(
      this.state.cloudDarkness,
      THREE.MathUtils.clamp(THREE.MathUtils.lerp(base.cloudDarkness, p.cloudDarkness, t), 0, 0.85),
      rate
    );
    this.state.sunIntensityScale = THREE.MathUtils.lerp(
      this.state.sunIntensityScale,
      THREE.MathUtils.lerp(base.sunIntensityScale, p.sunIntensityScale, t),
      rate
    );
    this.state.ambientScale = THREE.MathUtils.lerp(
      this.state.ambientScale,
      THREE.MathUtils.lerp(base.ambientScale, p.ambientScale, t),
      rate
    );
    this.state.windSpeed = THREE.MathUtils.lerp(
      this.state.windSpeed,
      THREE.MathUtils.lerp(base.windSpeed, p.windSpeed, t),
      rate
    );
    this.state.dustOpacity = THREE.MathUtils.lerp(
      this.state.dustOpacity,
      THREE.MathUtils.clamp(THREE.MathUtils.lerp(base.dustOpacity, p.dustOpacity, t), 0.05, 0.95),
      rate
    );
    this.state.dustScale = THREE.MathUtils.lerp(
      this.state.dustScale,
      THREE.MathUtils.lerp(base.dustScale, p.dustScale, t),
      rate
    );
    this.state.exposureOffset = THREE.MathUtils.lerp(
      this.state.exposureOffset,
      THREE.MathUtils.lerp(base.exposureOffset, p.exposureOffset, t),
      rate
    );
  }
}
