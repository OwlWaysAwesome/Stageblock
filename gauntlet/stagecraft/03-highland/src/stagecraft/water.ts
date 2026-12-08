import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export type WaterMode = 'reflective-pool' | 'open-sea';

export interface WaterOptions {
  mode?: WaterMode;
  waterLevel?: number;
  size?: [number, number] | { radius: number };
  deepColor?: THREE.ColorRepresentation;
  shallowColor?: THREE.ColorRepresentation;
  roughness?: number;
  waveSpeed?: number;
  waveScale?: number;
  caustics?: boolean;
  shoreFoam?: boolean;
  reflectionTextureSize?: number;
  /** Optional sun direction vector (e.g. rig.sunDirection) for coupled specular glints. */
  sunDirection?: THREE.Vector3;
  /** Optional sun color for specular highlights. */
  sunColor?: THREE.ColorRepresentation;
  /** Optional sky horizon color for open-sea reflections. */
  skyHorizonColor?: THREE.ColorRepresentation;
  /** Optional sky zenith color for open-sea reflections. */
  skyTopColor?: THREE.ColorRepresentation;
  /** Surface opacity (default 0.96). */
  opacity?: number;
}

export interface WaterHandle {
  mesh: THREE.Mesh;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

function createSubdividedDiscGeometry(
  radius: number,
  rings = 36,
  segments = 64,
): THREE.BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 0, 1];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      positions.push(cosT * rad, sinT * rad, 0);
      normals.push(0, 0, 1);
      uvs.push(0.5 + 0.5 * frac * cosT, 0.5 + 0.5 * frac * sinT);
    }
  }

  // Center fan
  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    indices.push(0, 1 + s, 1 + next);
  }

  // Concentric rings
  for (let r = 1; r < rings; r++) {
    const rowStart = 1 + (r - 1) * segments;
    const nextRowStart = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      const a = rowStart + s;
      const b = rowStart + next;
      const c = nextRowStart + s;
      const d = nextRowStart + next;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const SHARED_WATER_HELPERS = /* glsl */ `
float scWaterSanitize( float x ) {
  bool bad = !( x >= 0.0 || x < 0.0 ) || !( x > -65000.0 && x < 65000.0 );
  return bad ? 0.0 : clamp( x, 0.0, 20.0 );
}

float scWaterHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float scWaterNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = scWaterHash21( i );
  float b = scWaterHash21( i + vec2( 1.0, 0.0 ) );
  float c = scWaterHash21( i + vec2( 0.0, 1.0 ) );
  float d = scWaterHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}

// Organic domain-warped cellular caustics (no axis-aligned weave in top-down views)
float scWaterCausticPattern( vec2 p, float t ) {
  mat2 rot1 = mat2( 0.80, -0.60, 0.60, 0.80 );
  mat2 rot2 = mat2( -0.36, -0.93, 0.93, -0.36 );

  vec2 warp = vec2(
    scWaterNoise2( p * 0.65 + vec2( t * 0.14, -t * 0.11 ) ),
    scWaterNoise2( rot1 * p * 0.72 + vec2( -t * 0.12, t * 0.16 ) + vec2( 7.3, 13.1 ) )
  ) - 0.5;

  vec2 q1 = rot1 * ( p * 0.85 + warp * 1.15 ) + vec2( t * 0.19, -t * 0.13 );
  vec2 q2 = rot2 * ( p * 1.28 - warp * 0.95 ) + vec2( -t * 0.16, t * 0.21 );

  float n1 = scWaterNoise2( q1 );
  float n2 = scWaterNoise2( q2 + vec2( 19.7, 5.4 ) );
  float ridge1 = 1.0 - abs( n1 * 2.0 - 1.0 );
  float ridge2 = 1.0 - abs( n2 * 2.0 - 1.0 );
  float cell = ridge1 * ridge2;
  return pow( clamp( cell, 0.0001, 1.0 ), 3.2 );
}

// De-correlated multi-directional capillary ripples with irrational frequency/angle ratios
vec2 scRippleGrad( vec2 p, float t, float scale ) {
  vec2 g = vec2( 0.0 );
  float s = max( scale, 0.05 );

  // Subtle low-frequency phase warp breaks up any periodic diagonal banding
  float warp = ( scWaterNoise2( p * ( 0.35 * s ) + vec2( t * 0.08, -t * 0.06 ) ) - 0.5 ) * 2.4;

  vec2 d1 = vec2( 0.934, 0.357 );
  float ph1 = dot( p, d1 ) * ( 1.93 * s ) + t * 1.07 + warp;
  g += d1 * cos( ph1 ) * 0.014;

  vec2 d2 = vec2( -0.241, 0.970 );
  float ph2 = dot( p, d2 ) * ( 3.17 * s ) - t * 1.38 + warp * 0.8;
  g += d2 * cos( ph2 ) * 0.010;

  vec2 d3 = vec2( 0.618, -0.786 );
  float ph3 = dot( p, d3 ) * ( 5.41 * s ) + t * 1.79 - warp * 0.6;
  g += d3 * cos( ph3 ) * 0.0065;

  vec2 d4 = vec2( -0.874, -0.486 );
  float ph4 = dot( p, d4 ) * ( 8.73 * s ) - t * 2.17 + warp * 0.5;
  g += d4 * cos( ph4 ) * 0.004;

  vec2 d5 = vec2( 0.129, 0.992 );
  float ph5 = dot( p, d5 ) * ( 13.1 * s ) + t * 2.63;
  g += d5 * cos( ph5 ) * 0.0025;

  return g;
}
`;

function createReflectivePool(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#0a2533');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#1b5c63');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.08, 0.02, 0.85);
  const waveSpeed = opts.waveSpeed ?? 0.7;
  const waveScale = opts.waveScale ?? 1.0;
  const caustics = opts.caustics ?? false;
  const shoreFoam = opts.shoreFoam ?? false;
  const texSize = Math.max(128, Math.round(opts.reflectionTextureSize ?? 512));
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.96, 0.1, 1.0);

  const reflectorShader = {
    name: 'StagecraftReflectivePoolShader',
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        color: { value: null },
        tDiffuse: { value: null },
        textureMatrix: { value: null },
        uTime: { value: 0 },
        uDeepColor: { value: deepColor },
        uShallowColor: { value: shallowColor },
        uSunDir: { value: sunDir },
        uSunColor: { value: sunColor },
        uWaveSpeed: { value: waveSpeed },
        uWaveScale: { value: waveScale },
        uRoughness: { value: roughness },
        uCaustics: { value: caustics ? 1.0 : 0.0 },
        uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
        uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
        uIsCircle: { value: isCircle ? 1.0 : 0.0 },
        uOpacity: { value: opacity },
      },
    ]),
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = position.xy;
        vReflectUv = textureMatrix * vec4( position, 1.0 );
        vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec3 color;
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uShoreFoam;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uOpacity;

      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec2 grad = scRippleGrad( vWorldPos.xz, t, uWaveScale );
        float rippleAmp = 0.65 + uRoughness * 1.4;
        vec3 N = normalize( vec3( -grad.x * rippleAmp, 1.0, -grad.y * rippleAmp ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;

        // Perspective-safe, clamped planar reflection UV with grazing-weighted ripple perturbation
        // (keeps top-down / steep views crisp and organic without weave distortion)
        float safeW = max( abs( vReflectUv.w ), 0.0001 );
        vec2 baseUv = vReflectUv.xy / safeW;
        float distAtten = clamp( 1.0 / ( 1.0 + camDist * 0.02 ), 0.2, 1.0 );
        float steepDamp = mix( 1.0, 0.25, smoothstep( 0.45, 0.95, clamp( V.y, 0.0, 1.0 ) ) );
        vec2 distort = N.xz * ( 0.065 + uRoughness * 0.05 ) * distAtten * steepDamp;
        vec2 reflUv = clamp( baseUv + distort, vec2( 0.002 ), vec2( 0.998 ) );

        vec3 reflRaw = texture2D( tDiffuse, reflUv ).rgb;
        vec3 reflColor = vec3(
          scWaterSanitize( reflRaw.r ),
          scWaterSanitize( reflRaw.g ),
          scWaterSanitize( reflRaw.b )
        );

        // Edge proximity for shallow tint & optional shore foam
        float edgeNorm = uIsCircle > 0.5
          ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
          : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
        float shallowFactor = smoothstep( 0.55, 1.0, edgeNorm );

        vec3 waterBody = mix( uDeepColor, uShallowColor, shallowFactor * 0.7 + 0.15 );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale, t );
          waterBody += uShallowColor * cPat * ( 0.14 + 0.22 * shallowFactor );
        }

        // Physical Schlick Fresnel attenuated by micro-roughness
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.04, 0.92, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.55 );

        vec3 col = mix( waterBody, reflColor * color, fresnel );

        // Coupled crisp sun specular highlight
        vec3 L = normalize( uSunDir );
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 320.0, 24.0, uRoughness );
        float specStrength = mix( 1.8, 0.25, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float foamNoise = 0.5 + 0.5 * sin( vWorldPos.x * 4.5 + t * 1.4 ) * cos( vWorldPos.z * 4.2 - t * 1.1 );
          float foamMask = smoothstep( 0.90, 0.995, edgeNorm + foamNoise * 0.035 );
          col = mix( col, vec3( 0.86, 0.91, 0.94 ), foamMask * 0.55 );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  };

  const reflector = new Reflector(geometry, {
    color: 0xffffff,
    textureWidth: texSize,
    textureHeight: texSize,
    clipBias: 0.003,
    shader: reflectorShader,
    multisample: 0,
  });

  const mat = reflector.material as THREE.ShaderMaterial;
  mat.fog = true;
  mat.transparent = opacity < 0.999;
  mat.depthWrite = true;

  // Skip planar reflection pass during overrideMaterial passes (GTAO / clay) and ortho cameras
  const rawOnBeforeRender = reflector.onBeforeRender;
  reflector.onBeforeRender = function (
    this: THREE.Object3D,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geom: THREE.BufferGeometry,
    material: THREE.Material,
    group: THREE.Group,
  ) {
    if (scene.overrideMaterial !== null) return;
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    rawOnBeforeRender.call(this, renderer, scene, camera, geom, material, group);
  };

  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = waterLevel;
  reflector.name = 'stagecraft_reflective_pool';
  reflector.receiveShadow = false;
  reflector.castShadow = false;
  reflector.userData.stagecraft = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh: reflector,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      mat.uniforms.uTime.value = simTime;
    },
    dispose() {
      geometry.dispose();
      reflector.dispose();
    },
  };
}

function createOpenSea(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#072035');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#15616d');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.14, 0.03, 0.85);
  const waveSpeed = opts.waveSpeed ?? 1.0;
  const waveScale = opts.waveScale ?? 1.0;
  const caustics = opts.caustics ?? false;
  const shoreFoam = opts.shoreFoam ?? true;
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const skyHorizonColor = new THREE.Color(opts.skyHorizonColor ?? '#b7cde0');
  const skyTopColor = new THREE.Color(opts.skyTopColor ?? '#2f5b8c');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.98, 0.1, 1.0);

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uDeepColor: { value: deepColor },
      uShallowColor: { value: shallowColor },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
      uSkyHorizonColor: { value: skyHorizonColor },
      uSkyTopColor: { value: skyTopColor },
      uWaveSpeed: { value: waveSpeed },
      uWaveScale: { value: waveScale },
      uRoughness: { value: roughness },
      uCaustics: { value: caustics ? 1.0 : 0.0 },
      uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
      uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
      uIsCircle: { value: isCircle ? 1.0 : 0.0 },
      uOpacity: { value: opacity },
    },
  ]);

  const material = new THREE.ShaderMaterial({
    name: 'StagecraftOpenSeaShader',
    fog: true,
    transparent: opacity < 0.999,
    depthWrite: true,
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveScale;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = position.xy;
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );

        float t = uTime * uWaveSpeed;
        float k = max( uWaveScale, 0.1 ) * 0.22;

        // 4 layered Gerstner-inspired wave trains with analytical partial derivatives
        vec2 p = worldPos.xz;
        float h = 0.0;
        vec2 dh = vec2( 0.0 );

        vec2 d1 = normalize( vec2( 0.85, 0.52 ) );
        float ph1 = dot( p, d1 ) * ( 1.0 * k ) + t * 1.1;
        h += sin( ph1 ) * 0.24;
        dh += d1 * cos( ph1 ) * ( 0.24 * k );

        vec2 d2 = normalize( vec2( -0.45, 0.89 ) );
        float ph2 = dot( p, d2 ) * ( 1.65 * k ) - t * 1.35;
        h += sin( ph2 ) * 0.14;
        dh += d2 * cos( ph2 ) * ( 0.14 * 1.65 * k );

        vec2 d3 = normalize( vec2( 0.28, -0.96 ) );
        float ph3 = dot( p, d3 ) * ( 2.8 * k ) + t * 1.75;
        h += sin( ph3 ) * 0.07;
        dh += d3 * cos( ph3 ) * ( 0.07 * 2.8 * k );

        vec2 d4 = normalize( vec2( -0.93, -0.36 ) );
        float ph4 = dot( p, d4 ) * ( 4.3 * k ) - t * 2.1;
        h += sin( ph4 ) * 0.035;
        dh += d4 * cos( ph4 ) * ( 0.035 * 4.3 * k );

        worldPos.y += h;
        vWorldPos = worldPos.xyz;
        vWaveNormal = normalize( vec3( -dh.x, 1.0, -dh.y ) );
        vCrest = clamp( ( h + 0.15 ) / 0.65, 0.0, 1.0 );

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizonColor;
      uniform vec3 uSkyTopColor;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uShoreFoam;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uOpacity;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec2 microGrad = scRippleGrad( vWorldPos.xz, t, uWaveScale * 1.35 );
        vec3 baseN = normalize( vWaveNormal );
        vec3 N = normalize( vec3( baseN.x - microGrad.x * 1.6, max( baseN.y, 0.15 ), baseN.z - microGrad.y * 1.6 ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;
        vec3 L = normalize( uSunDir );

        // Analytical sky reflection with sun scatter
        vec3 R = reflect( -V, N );
        float skyT = pow( clamp( max( R.y, 0.0 ), 0.0001, 1.0 ), 0.55 );
        vec3 skyRefl = mix( uSkyHorizonColor, uSkyTopColor, skyT );
        float reflSun = pow( clamp( max( dot( R, L ), 0.0 ), 0.0001, 1.0 ), 24.0 );
        skyRefl += uSunColor * reflSun * 0.45;

        // Subsurface crest glow when sunlight transmits through thin wave peaks
        float sss = pow( clamp( max( dot( V, -L + N * 0.45 ), 0.0 ), 0.0001, 1.0 ), 3.0 ) * vCrest;
        vec3 waterBody = mix( uDeepColor, uShallowColor, clamp( vCrest * 0.45 + sss * 0.75, 0.0, 1.0 ) );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale * 0.65, t );
          waterBody += uShallowColor * cPat * 0.16;
        }

        // Physical Fresnel
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.03, 0.92, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.45 );

        vec3 col = mix( waterBody, skyRefl, fresnel );

        // Coupled sun glitter path
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 260.0, 22.0, uRoughness );
        float specStrength = mix( 2.2, 0.35, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float waveBreak = sin( vWorldPos.x * 1.9 + t * 1.2 ) * cos( vWorldPos.z * 2.1 - t * 0.9 );
          float crestFoam = smoothstep( 0.72, 0.96, vCrest + waveBreak * 0.12 );
          float edgeNorm = uIsCircle > 0.5
            ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
            : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
          float edgeFoam = smoothstep( 0.93, 0.995, edgeNorm + waveBreak * 0.03 );
          float foamMask = clamp( max( crestFoam * 0.45, edgeFoam * 0.6 ), 0.0, 0.85 );
          col = mix( col, vec3( 0.88, 0.93, 0.96 ), foamMask );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = waterLevel;
  mesh.name = 'stagecraft_open_sea';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stagecraft = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      material.uniforms.uTime.value = simTime;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createWater(opts: WaterOptions = {}): WaterHandle {
  const mode: WaterMode = opts.mode ?? 'reflective-pool';
  const defaultSize: [number, number] = mode === 'reflective-pool' ? [20, 20] : [220, 220];
  const sizeSpec = opts.size ?? defaultSize;

  let geometry: THREE.BufferGeometry;
  let halfSize: [number, number];
  let isCircle = false;

  if (Array.isArray(sizeSpec)) {
    const w = Math.max(sizeSpec[0], 0.5);
    const d = Math.max(sizeSpec[1], 0.5);
    halfSize = [w * 0.5, d * 0.5];
    geometry =
      mode === 'open-sea'
        ? new THREE.PlaneGeometry(w, d, 96, 96)
        : new THREE.PlaneGeometry(w, d, 1, 1);
  } else {
    const r = Math.max(sizeSpec.radius, 0.5);
    halfSize = [r, r];
    isCircle = true;
    geometry =
      mode === 'open-sea'
        ? createSubdividedDiscGeometry(r, 36, 64)
        : new THREE.CircleGeometry(r, 64);
  }

  if (mode === 'reflective-pool') {
    return createReflectivePool(opts, geometry, halfSize, isCircle);
  }
  return createOpenSea(opts, geometry, halfSize, isCircle);
}
