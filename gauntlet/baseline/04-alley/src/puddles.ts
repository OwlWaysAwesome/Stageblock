import * as THREE from 'three';
import { LOWER_Y, MID_Y, UPPER_Y } from './alleyLayout';

interface PuddlePlaneConfig {
  x: number;
  y: number;
  z: number;
  width: number;
  length: number;
  seed: number;
  rtSize: number;
  neonTintStrength: number;
}

interface PuddleInstance {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  renderTarget: THREE.WebGLRenderTarget;
  virtualCamera: THREE.PerspectiveCamera;
  textureMatrix: THREE.Matrix4;
  worldY: number;
}

const PUDDLE_VERTEX_SHADER = /* glsl */ `
  uniform mat4 uTextureMatrix;
  varying vec4 vReflectUv;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vReflectUv = uTextureMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const PUDDLE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uReflectionMap;
  uniform float uTime;
  uniform float uSeed;
  uniform float uNeonTint;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec4 vReflectUv;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = p * 2.07 + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return v;
  }

  // Animated concentric raindrop ripples in world XZ space
  vec2 computeRainRipples(vec2 xz, float time) {
    vec2 grad = vec2(0.0);

    // 2 staggered grids of raindrop impacts
    for (int layer = 0; layer < 2; layer++) {
      float scale = layer == 0 ? 1.55 : 2.35;
      float speed = layer == 0 ? 1.15 : 1.45;
      vec2 p = xz * scale + vec2(float(layer) * 13.7, uSeed * 5.1);
      vec2 cell = floor(p);
      vec2 local = fract(p);

      for (int ox = -1; ox <= 1; ox++) {
        for (int oy = -1; oy <= 1; oy++) {
          vec2 c = cell + vec2(float(ox), float(oy));
          float rnd = hash21(c + float(layer) * 41.3);
          float phase = fract(time * 0.55 * speed + rnd);
          vec2 center = vec2(hash21(c * 1.7 + 3.1), hash21(c * 2.3 + 9.7));
          vec2 diff = (local - (vec2(float(ox), float(oy)) + center));
          float dist = length(diff);
          float radius = phase * 0.85;
          float band = dist - radius;
          float envelope = exp(-band * band * 110.0) * (1.0 - phase) * (1.0 - phase);
          float wave = sin(band * 46.0) * envelope;
          vec2 dir = dist > 0.001 ? diff / dist : vec2(0.0);
          grad += dir * wave * 0.016;
        }
      }
    }

    // Subtle micro wind capillary shimmer
    float wind1 = sin(xz.x * 9.0 + xz.y * 5.0 + time * 2.2) * 0.0022;
    float wind2 = cos(xz.x * 6.5 - xz.y * 11.0 + time * 1.7) * 0.0022;
    grad += vec2(wind1, wind2);

    return grad;
  }

  void main() {
    // Organic puddle silhouette mask
    vec2 centered = (vUv - 0.5) * 2.0;
    float radialDist = length(centered * vec2(1.05, 0.96));
    float edgeNoise = fbm(vWorldPos.xz * 0.85 + vec2(uSeed * 7.3, uSeed * 3.1));
    float microCobble = valueNoise(vWorldPos.xz * 6.5);

    // Puddle fills crevices between stones near the edge
    float puddleField = 1.0 - radialDist + (edgeNoise - 0.48) * 0.72 + (microCobble - 0.5) * 0.14;
    float mask = smoothstep(0.06, 0.24, puddleField);
    if (mask < 0.01) discard;

    // Raindrop ripple normal perturbation
    vec2 rippleGrad = computeRainRipples(vWorldPos.xz, uTime);
    vec3 normal = normalize(vec3(-rippleGrad.x * 2.8, 1.0, -rippleGrad.y * 2.8));

    // View vector & Schlick Fresnel
    vec3 viewVec = normalize(cameraPosition - vWorldPos);
    float ndotv = max(dot(normal, viewVec), 0.0);
    float fresnel = 0.06 + 0.90 * pow(1.0 - ndotv, 3.6);

    // Sample planar reflection with ripple UV distortion
    vec4 projUv = vReflectUv;
    float distScale = max(projUv.w, 0.2);
    projUv.x += rippleGrad.x * distScale * 1.9;
    projUv.y += rippleGrad.y * distScale * 1.9;

    vec2 reflCoord = clamp(projUv.xy / projUv.w, 0.002, 0.998);
    vec3 reflected = texture2D(uReflectionMap, reflCoord).rgb;

    // Soft blur/stretch sample for liquid rain sheen on bright lights
    vec2 stretch = vec2(0.0, 0.009) + rippleGrad * 0.35;
    vec3 reflectedBlur = (
      texture2D(uReflectionMap, clamp(reflCoord + stretch, 0.002, 0.998)).rgb +
      texture2D(uReflectionMap, clamp(reflCoord - stretch, 0.002, 0.998)).rgb
    ) * 0.5;

    // Blend crisp reflection with subtle wet vertical streak for bright lantern/neon cores
    float luma = dot(reflectedBlur, vec3(0.299, 0.587, 0.114));
    vec3 reflColor = mix(reflected, max(reflected, reflectedBlur * 1.18), smoothstep(0.35, 1.4, luma));

    // Subtle distant cyan-magenta atmospheric neon shimmer across ripples
    float rippleSpark = clamp(length(rippleGrad) * 42.0, 0.0, 1.0);
    vec3 neonAccent = mix(vec3(0.05, 0.55, 0.72), vec3(0.68, 0.10, 0.42), smoothstep(-1.4, 1.4, vWorldPos.x));
    reflColor += neonAccent * uNeonTint * (0.04 + 0.14 * rippleSpark) * (0.35 + 0.65 * fresnel);

    // Deep dark rain-soaked cobblestone floor beneath shallow water
    vec3 darkWaterBase = vec3(0.012, 0.016, 0.024);
    vec3 waterColor = mix(darkWaterBase, reflColor * 0.96, clamp(fresnel * 1.15, 0.28, 0.96));

    // Subtle wet rim sheen right at the puddle meniscus
    float edgeHighlight = smoothstep(0.06, 0.16, puddleField) * (1.0 - smoothstep(0.16, 0.34, puddleField));
    waterColor += reflColor * edgeHighlight * 0.15;

    // Exponential squared distance fog matching scene.fog
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
    waterColor = mix(waterColor, uFogColor, clamp(fogFactor, 0.0, 1.0));

    float alpha = mask * mix(0.76, 0.95, fresnel);
    gl_FragColor = vec4(waterColor, alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class PuddleSystem {
  public readonly group = new THREE.Group();
  private readonly instances: PuddleInstance[] = [];

  // Reusable math scratch objects (zero per-frame allocations)
  private readonly reflectorPlane = new THREE.Plane();
  private readonly normal = new THREE.Vector3();
  private readonly reflectorWorldPos = new THREE.Vector3();
  private readonly cameraWorldPos = new THREE.Vector3();
  private readonly rotationMatrix = new THREE.Matrix4();
  private readonly lookAtPos = new THREE.Vector3();
  private readonly clipPlane = new THREE.Vector4();
  private readonly view = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly q = new THREE.Vector4();

  constructor(fogColor: THREE.Color, fogDensity: number) {
    this.group.name = 'RainPuddles';

    const configs: PuddlePlaneConfig[] = [
      // Foreground upper landing puddle catching front overhanging lanterns
      {
        x: -0.2,
        y: UPPER_Y + 0.012,
        z: 5.55,
        width: 2.85,
        length: 2.35,
        seed: 1.7,
        rtSize: 384,
        neonTintStrength: 0.18,
      },
      // Hero mid-landing puddle: prime focal reflection of warm lanterns, shoji, & distant neon
      {
        x: 0.15,
        y: MID_Y + 0.012,
        z: -2.9,
        width: 3.65,
        length: 4.85,
        seed: 4.2,
        rtSize: 512,
        neonTintStrength: 0.55,
      },
      // Lower alley rain pool: wide liquid mirror catching cyan-magenta neon & warm lanterns
      {
        x: -0.1,
        y: LOWER_Y + 0.012,
        z: -14.8,
        width: 4.15,
        length: 7.4,
        seed: 8.9,
        rtSize: 512,
        neonTintStrength: 1.0,
      },
    ];

    for (const cfg of configs) {
      const renderTarget = new THREE.WebGLRenderTarget(cfg.rtSize, cfg.rtSize, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });

      const textureMatrix = new THREE.Matrix4();

      const material = new THREE.ShaderMaterial({
        uniforms: {
          uReflectionMap: { value: renderTarget.texture },
          uTextureMatrix: { value: textureMatrix },
          uTime: { value: 0 },
          uSeed: { value: cfg.seed },
          uNeonTint: { value: cfg.neonTintStrength },
          uFogColor: { value: fogColor.clone() },
          uFogDensity: { value: fogDensity },
        },
        vertexShader: PUDDLE_VERTEX_SHADER,
        fragmentShader: PUDDLE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
      });

      const geom = new THREE.PlaneGeometry(cfg.width, cfg.length, 1, 1);
      const mesh = new THREE.Mesh(geom, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cfg.x, cfg.y, cfg.z);
      mesh.renderOrder = 2;

      this.group.add(mesh);

      this.instances.push({
        mesh,
        material,
        renderTarget,
        virtualCamera: new THREE.PerspectiveCamera(),
        textureMatrix,
        worldY: cfg.y,
      });
    }
  }

  public updateReflections(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    elapsedTime: number
  ): void {
    // Ensure world matrices are fresh (especially on frame 1 before main render)
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();

    // Hide all puddles so reflections never self-intersect or recurse
    this.group.visible = false;

    const prevRenderTarget = renderer.getRenderTarget();
    const prevXrEnabled = renderer.xr.enabled;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    const prevShadowNeedsUpdate = renderer.shadowMap.needsUpdate;

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;

    for (const inst of this.instances) {
      inst.material.uniforms.uTime.value = elapsedTime;

      // Skip rendering reflection if camera is beneath the water plane
      if (camera.position.y <= inst.worldY + 0.02) {
        continue;
      }

      const mesh = inst.mesh;
      this.reflectorWorldPos.setFromMatrixPosition(mesh.matrixWorld);
      this.cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);

      this.rotationMatrix.extractRotation(mesh.matrixWorld);
      this.normal.set(0, 0, 1).applyMatrix4(this.rotationMatrix);

      this.view.subVectors(this.reflectorWorldPos, this.cameraWorldPos);
      if (this.view.dot(this.normal) > 0) continue;

      this.view.reflect(this.normal).negate().add(this.reflectorWorldPos);

      this.rotationMatrix.extractRotation(camera.matrixWorld);
      this.lookAtPos.set(0, 0, -1).applyMatrix4(this.rotationMatrix).add(this.cameraWorldPos);

      this.target.subVectors(this.reflectorWorldPos, this.lookAtPos);
      this.target.reflect(this.normal).negate().add(this.reflectorWorldPos);

      const vc = inst.virtualCamera;
      vc.position.copy(this.view);
      vc.up.set(0, 1, 0).applyMatrix4(this.rotationMatrix).reflect(this.normal);
      vc.lookAt(this.target);
      vc.far = camera.far;
      vc.updateMatrixWorld();
      vc.projectionMatrix.copy(camera.projectionMatrix);

      // Build texture projection matrix
      inst.textureMatrix.set(
        0.5, 0.0, 0.0, 0.5,
        0.0, 0.5, 0.0, 0.5,
        0.0, 0.0, 0.5, 0.5,
        0.0, 0.0, 0.0, 1.0
      );
      inst.textureMatrix.multiply(vc.projectionMatrix);
      inst.textureMatrix.multiply(vc.matrixWorldInverse);
      inst.textureMatrix.multiply(mesh.matrixWorld);

      // Lengyel oblique near-plane clipping so geometry below the puddle is clipped
      this.reflectorPlane.setFromNormalAndCoplanarPoint(this.normal, this.reflectorWorldPos);
      this.reflectorPlane.applyMatrix4(vc.matrixWorldInverse);

      this.clipPlane.set(
        this.reflectorPlane.normal.x,
        this.reflectorPlane.normal.y,
        this.reflectorPlane.normal.z,
        this.reflectorPlane.constant
      );

      const proj = vc.projectionMatrix;
      this.q.x = (Math.sign(this.clipPlane.x) + proj.elements[8]) / proj.elements[0];
      this.q.y = (Math.sign(this.clipPlane.y) + proj.elements[9]) / proj.elements[5];
      this.q.z = -1.0;
      this.q.w = (1.0 + proj.elements[10]) / proj.elements[14];

      this.clipPlane.multiplyScalar(2.0 / this.clipPlane.dot(this.q));

      proj.elements[2] = this.clipPlane.x;
      proj.elements[6] = this.clipPlane.y;
      proj.elements[10] = this.clipPlane.z + 1.0 - 0.004;
      proj.elements[14] = this.clipPlane.w;

      renderer.setRenderTarget(inst.renderTarget);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      renderer.render(scene, vc);
    }

    renderer.xr.enabled = prevXrEnabled;
    renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
    renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate;
    renderer.setRenderTarget(prevRenderTarget);

    this.group.visible = true;
  }

  public dispose(): void {
    for (const inst of this.instances) {
      inst.mesh.geometry.dispose();
      inst.material.dispose();
      inst.renderTarget.dispose();
    }
  }
}
