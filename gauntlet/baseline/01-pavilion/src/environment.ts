import * as THREE from 'three';
import { createGroundTextures, createTravertineTextures } from './textures.ts';

export interface EnvironmentRig {
  group: THREE.Group;
  envMap: THREE.Texture;
  update: (elapsed: number) => void;
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uTime;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise(p);
      p = p * 2.03 + vec2(17.1, 9.4);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunDir = normalize(uSunDir);

    float elev = clamp(dir.y, -0.25, 1.0);
    float up = max(dir.y, 0.0);

    // Rich golden-hour palette: luminous amber-apricot horizon -> warm rose -> twilight cobalt zenith
    vec3 horizonColor = vec3(0.98, 0.58, 0.28);
    vec3 midSkyColor = vec3(0.76, 0.44, 0.38);
    vec3 upperSkyColor = vec3(0.26, 0.34, 0.52);
    vec3 zenithColor = vec3(0.11, 0.18, 0.34);

    vec3 sky = mix(horizonColor, midSkyColor, smoothstep(0.0, 0.17, up));
    sky = mix(sky, upperSkyColor, smoothstep(0.14, 0.46, up));
    sky = mix(sky, zenithColor, smoothstep(0.42, 0.92, up));

    // Warm azimuthal solar haze along the horizon
    float sunDot = max(dot(dir, sunDir), 0.0);
    float horizGlow = exp(-abs(dir.y) * 5.0);
    sky += vec3(0.98, 0.50, 0.16) * pow(sunDot, 2.0) * horizGlow * 0.62;

    // Broad atmospheric Mie glow & crisp sun disk
    sky += vec3(1.0, 0.78, 0.44) * pow(sunDot, 10.0) * 0.72;
    sky += vec3(1.0, 0.94, 0.74) * pow(sunDot, 96.0) * 1.25;
    float sunDisk = smoothstep(0.9991, 0.9997, dot(dir, sunDir));
    sky += vec3(3.4, 2.7, 1.75) * sunDisk;

    // Soft golden-lit cirrus clouds high across the sky
    if (dir.y > 0.02) {
      vec2 cloudUV = dir.xz / (dir.y + 0.18) * 1.35 + vec2(uTime * 0.004, uTime * 0.0015);
      float n1 = fbm(cloudUV * vec2(1.4, 0.7));
      float n2 = fbm(cloudUV * 2.6 + vec2(3.1, -1.7));
      float cloud = smoothstep(0.50, 0.78, n1 * 0.72 + n2 * 0.38);
      cloud *= smoothstep(0.02, 0.15, dir.y) * (1.0 - smoothstep(0.56, 0.92, dir.y));

      vec3 cloudShadow = vec3(0.40, 0.31, 0.38);
      vec3 cloudLit = vec3(1.0, 0.76, 0.46) + vec3(0.52, 0.35, 0.15) * pow(sunDot, 4.0);
      vec3 cloudCol = mix(cloudShadow, cloudLit, 0.40 + 0.60 * pow(sunDot, 1.8));
      sky = mix(sky, cloudCol, cloud * 0.44);
    }

    // Warm sunlit limestone earth bounce below horizon for accurate PMREM reflections
    if (elev < 0.0) {
      vec3 groundColor = vec3(0.38, 0.27, 0.18);
      sky = mix(horizonColor * 0.82, groundColor, smoothstep(0.0, -0.22, elev));
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

function createSkyMaterial(sunDirection: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uTime: { value: 0 },
    },
    side: THREE.BackSide,
    depthWrite: false,
  });
}

function terrainHeightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r <= 16.2) return -0.05;
  const t = Math.min(1, (r - 16.2) / 40.0);
  const smooth = t * t * (3 - 2 * t);
  const ridge1 = Math.sin(x * 0.038 + 0.8) * Math.cos(z * 0.034 - 0.5) * 4.4;
  const ridge2 = Math.sin(x * 0.08 - z * 0.065) * 1.5;
  const basinDip = -0.45 * Math.exp(-Math.pow((r - 23) / 11, 2));
  const distantRise = Math.max(0, (r - 40) * 0.082);
  return -0.05 + basinDip + smooth * (ridge1 + ridge2 + distantRise);
}

function createTerrainMesh(anisotropy: number): THREE.Mesh {
  const groundTex = createGroundTextures(anisotropy);
  const geom = new THREE.PlaneGeometry(280, 280, 108, 108);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cDryGrass = new THREE.Color(0x9a8662);
  const cOliveSlope = new THREE.Color(0x6d6e4c);
  const cLimestone = new THREE.Color(0xb69f7d);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = terrainHeightAt(x, z);
    pos.setY(i, y);

    const r = Math.hypot(x, z);
    const patch = 0.5 + 0.5 * Math.sin(x * 0.09 + z * 0.06) * Math.cos(z * 0.08 - x * 0.05);
    const hillBlend = THREE.MathUtils.smoothstep(r, 18, 52);
    tmp.copy(cLimestone).lerp(cDryGrass, hillBlend * 0.72);
    tmp.lerp(cOliveSlope, hillBlend * patch * 0.58);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    map: groundTex.map,
    bumpMap: groundTex.bumpMap,
    bumpScale: 0.03,
    roughnessMap: groundTex.roughnessMap,
    roughness: 0.96,
    metalness: 0.0,
    vertexColors: true,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function createSanctuaryPlaza(anisotropy: number): THREE.Group {
  const plazaGroup = new THREE.Group();

  const plazaTex = createTravertineTextures(anisotropy, {
    seed: 211,
    warmth: 0.22,
    darken: 0.16,
    ashlarRows: 8,
    ashlarCols: 8,
    repeatX: 7,
    repeatY: 7,
  });

  const plazaGeom = new THREE.CylinderGeometry(16.2, 16.5, 0.24, 72, 1);
  const plazaMat = new THREE.MeshStandardMaterial({
    map: plazaTex.map,
    bumpMap: plazaTex.bumpMap,
    bumpScale: 0.022,
    roughnessMap: plazaTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.01,
  });
  const plazaMesh = new THREE.Mesh(plazaGeom, plazaMat);
  plazaMesh.position.y = -0.12;
  plazaMesh.receiveShadow = true;
  plazaGroup.add(plazaMesh);

  const curbTex = createTravertineTextures(anisotropy, {
    seed: 223,
    warmth: 0.15,
    darken: 0.1,
    ashlarRows: 2,
    ashlarCols: 6,
    repeatX: 14,
    repeatY: 1,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex.map,
    bumpMap: curbTex.bumpMap,
    bumpScale: 0.02,
    roughnessMap: curbTex.roughnessMap,
    roughness: 0.82,
    metalness: 0.02,
  });

  const curbProfile: THREE.Vector2[] = [
    new THREE.Vector2(15.72, -0.02),
    new THREE.Vector2(15.72, 0.14),
    new THREE.Vector2(15.78, 0.18),
    new THREE.Vector2(16.28, 0.18),
    new THREE.Vector2(16.34, 0.14),
    new THREE.Vector2(16.34, -0.18),
  ];
  const curbGeom = new THREE.LatheGeometry(curbProfile, 72);
  const curbMesh = new THREE.Mesh(curbGeom, curbMat);
  curbMesh.castShadow = true;
  curbMesh.receiveShadow = true;
  plazaGroup.add(curbMesh);

  // Low classical stone boundary pedestals along the outer rear rim
  const postGeom = new THREE.BoxGeometry(0.52, 0.56, 0.52);
  const capGeom = new THREE.BoxGeometry(0.62, 0.1, 0.62);
  const postAngles: number[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    if (Math.cos(angle) > 0.72) continue;
    postAngles.push(angle);
  }

  const posts = new THREE.InstancedMesh(postGeom, curbMat, postAngles.length);
  const caps = new THREE.InstancedMesh(capGeom, curbMat, postAngles.length);
  posts.castShadow = true;
  posts.receiveShadow = true;
  caps.castShadow = true;
  caps.receiveShadow = true;

  const dummy = new THREE.Object3D();
  postAngles.forEach((angle, idx) => {
    const r = 16.02;
    const x = Math.sin(angle) * r;
    const z = Math.cos(angle) * r;
    dummy.position.set(x, 0.42, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    posts.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(x, 0.74, z);
    dummy.updateMatrix();
    caps.setMatrixAt(idx, dummy.matrix);
  });
  posts.instanceMatrix.needsUpdate = true;
  caps.instanceMatrix.needsUpdate = true;
  plazaGroup.add(posts, caps);

  return plazaGroup;
}

/**
 * Builds an organic, sculpted multi-tuft Mediterranean cypress foliage geometry
 * with layered irregular boughs so trees read as natural evergreens rather than smooth cones.
 */
function createOrganicCypressGeometry(): THREE.BufferGeometry {
  const heightSegs = 28;
  const radialSegs = 14;
  const totalHeight = 9.4;

  const positions: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = v * totalHeight;

    // Classic narrow flame silhouette with undulating bough tiers
    let baseR = 0;
    if (v < 0.06) {
      baseR = THREE.MathUtils.lerp(0.18, 0.78, v / 0.06);
    } else if (v < 0.25) {
      baseR = THREE.MathUtils.lerp(0.78, 0.88, (v - 0.06) / 0.19);
    } else {
      const t = (v - 0.25) / 0.75;
      baseR = 0.88 * Math.pow(1 - t, 1.18);
    }

    // Layered foliage tiers along height
    const tierWave = 1.0 + 0.16 * Math.sin(v * Math.PI * 11.0) * (1.0 - v * 0.5);

    for (let ir = 0; ir <= radialSegs; ir++) {
      const theta = (ir / radialSegs) * Math.PI * 2;
      // Organic angular tufts that vary by height tier
      const lobe =
        1.0 +
        0.18 * Math.sin(theta * 5.0 + v * 14.0) +
        0.11 * Math.cos(theta * 3.0 - v * 9.0);
      const r = Math.max(0, baseR * tierWave * lobe);
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      positions.push(x, y, z);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ir = 0; ir < radialSegs; ir++) {
      const a = iy * stride + ir;
      const b = a + 1;
      const c = (iy + 1) * stride + ir;
      const d = c + 1;
      indices.push(a, d, b, a, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Distant Mediterranean cypress groves clustered organically along the rolling ridges.
 */
function createDistantCypresses(): THREE.Group {
  const cypressGroup = new THREE.Group();

  const foliageGeom = createOrganicCypressGeometry();
  const trunkGeom = new THREE.CylinderGeometry(0.15, 0.24, 1.3, 7);

  const foliageMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a4730),
    roughness: 0.94,
    metalness: 0.0,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x4b3a2b),
    roughness: 0.96,
    metalness: 0.0,
  });

  // Curated natural hillside groves (groups of 2-4 cypresses) well beyond the sanctuary plaza
  const groveCenters: Array<{ angle: number; dist: number; count: number }> = [
    { angle: -2.55, dist: 38, count: 4 },
    { angle: -2.05, dist: 46, count: 3 },
    { angle: -1.55, dist: 34, count: 3 },
    { angle: -1.12, dist: 50, count: 4 },
    { angle: 1.08, dist: 36, count: 3 },
    { angle: 1.55, dist: 48, count: 4 },
    { angle: 2.02, dist: 35, count: 3 },
    { angle: 2.52, dist: 44, count: 4 },
    { angle: 3.05, dist: 54, count: 3 },
  ];

  const placements: Array<{ x: number; z: number; scaleY: number; scaleR: number; rotY: number; tilt: number }> = [];
  let seed = 613;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (const grove of groveCenters) {
    const gx = Math.sin(grove.angle) * grove.dist;
    const gz = Math.cos(grove.angle) * grove.dist;
    for (let i = 0; i < grove.count; i++) {
      const spreadA = rand() * Math.PI * 2;
      const spreadR = i === 0 ? 0 : 1.9 + rand() * 3.8;
      const x = gx + Math.cos(spreadA) * spreadR;
      const z = gz + Math.sin(spreadA) * spreadR;
      const scaleY = 0.72 + rand() * 0.68;
      const scaleR = 0.78 + rand() * 0.32;
      placements.push({
        x,
        z,
        scaleY,
        scaleR,
        rotY: rand() * Math.PI * 2,
        tilt: (rand() - 0.5) * 0.04,
      });
    }
  }

  const foliageInst = new THREE.InstancedMesh(foliageGeom, foliageMat, placements.length);
  const trunkInst = new THREE.InstancedMesh(trunkGeom, trunkMat, placements.length);
  foliageInst.castShadow = true;
  foliageInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  placements.forEach((p, idx) => {
    const groundY = terrainHeightAt(p.x, p.z);

    // Seat trunk firmly into hillside with foliage starting low (natural grounded look)
    dummy.position.set(p.x, groundY + 0.45, p.z);
    dummy.rotation.set(p.tilt, p.rotY, -p.tilt * 0.5);
    dummy.scale.set(p.scaleR, 1, p.scaleR);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(p.x, groundY + 0.72, p.z);
    dummy.scale.set(p.scaleR, p.scaleY, p.scaleR);
    dummy.updateMatrix();
    foliageInst.setMatrixAt(idx, dummy.matrix);

    color.setHSL(0.24 + (idx % 5) * 0.009, 0.24, 0.21 + (idx % 4) * 0.025);
    foliageInst.setColorAt(idx, color);
  });

  trunkInst.instanceMatrix.needsUpdate = true;
  foliageInst.instanceMatrix.needsUpdate = true;
  if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;

  cypressGroup.add(trunkInst, foliageInst);
  return cypressGroup;
}

export function createEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDirection: THREE.Vector3,
  anisotropy: number
): EnvironmentRig {
  const group = new THREE.Group();

  const skyGeom = new THREE.SphereGeometry(195, 48, 32);
  const skyMat = createSkyMaterial(sunDirection);
  const skyDome = new THREE.Mesh(skyGeom, skyMat);
  group.add(skyDome);

  // PMREM golden-hour IBL
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const envSkyMat = createSkyMaterial(sunDirection);
  const envSkyMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 20), envSkyMat);
  envScene.add(envSkyMesh);
  const envRT = pmremGenerator.fromScene(envScene, 0.035);
  const envMap = envRT.texture;
  envSkyMesh.geometry.dispose();
  envSkyMat.dispose();
  pmremGenerator.dispose();

  group.add(createTerrainMesh(anisotropy));
  group.add(createSanctuaryPlaza(anisotropy));
  group.add(createDistantCypresses());

  return {
    group,
    envMap,
    update: (elapsed: number) => {
      skyMat.uniforms.uTime.value = elapsed;
    },
  };
}
