export const DUST_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aOffset;

  uniform float uTime;
  uniform vec3 uCenter;
  uniform vec3 uBoxSize;
  uniform vec3 uWindDir;
  uniform float uWindSpeed;
  uniform float uPixelRatio;
  uniform float uScale;

  varying float vAlpha;

  void main() {
    vec3 p = aOffset;
    // Scroll particles continuously with wind and wrap around player box
    vec3 travel = uWindDir * (uTime * (uWindSpeed * 0.55 + 1.8));
    p += travel;
    // Vertical drifting turbulence
    p.y += sin(uTime * 1.1 + aPhase * 6.2831) * 1.4;

    // Seamless toroidal wrap around camera/player center
    vec3 rel = mod(p - uCenter + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
    vec3 wp = uCenter + rel;

    vec4 mvPos = modelViewMatrix * vec4(wp, 1.0);
    float dist = -mvPos.z;
    // Fade gracefully at near clip and box boundary so zero pops appear
    float edgeFade = 1.0 - smoothstep(uBoxSize.x * 0.34, uBoxSize.x * 0.5, length(rel.xz));
    float nearFade = smoothstep(2.0, 12.0, dist);
    vAlpha = edgeFade * nearFade * (0.45 + 0.55 * sin(aPhase * 12.0 + uTime * 1.4) * 0.5 + 0.25);

    gl_PointSize = clamp((aSize * uScale * uPixelRatio * 220.0) / max(dist, 1.0), 1.0, 72.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const DUST_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying float vAlpha;

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float r = length(c);
    if (r > 0.5) discard;
    float soft = pow(1.0 - r * 2.0, 1.65);
    gl_FragColor = vec4(uColor, soft * vAlpha * uOpacity);
  }
`;
