import * as THREE from 'three';
import {
  createArch,
  createBranchingTreeGeometry,
  createMolding,
  createSplineSweep,
  csgSubtract,
} from '../stageblock/geo.js';
import type { WorldMaterialHooks, WorldMaterialSet } from './materials.js';
import type { ChunkLandmarkPlacement, WorldGenerator } from './worldGen.js';

export type TreeSpecies = 'pine' | 'oak' | 'birch';

export interface FoliageTemplates {
  treeBarkGeometries: Record<TreeSpecies, THREE.BufferGeometry>;
  treeLeafGeometries: Record<TreeSpecies, THREE.BufferGeometry>;
  treeBarkMaterials: Record<TreeSpecies, THREE.Material>;
  treeLeafMaterials: Record<TreeSpecies, THREE.Material>;
  grassGeometries: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  grassMaterial: THREE.Material;
  boulderGeometries: [THREE.BufferGeometry, THREE.BufferGeometry];
  boulderMaterial: THREE.Material;
  update(dt: number, elapsed?: number): void;
  setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation): void;
  dispose(): void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addProceduralTreeVertexColors(
  geo: THREE.BufferGeometry,
  baseHex: string,
  tipHex: string,
  isLeaves: boolean,
  seed: number,
): void {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  geo.computeBoundingBox();
  const box = geo.boundingBox ?? new THREE.Box3();
  const minY = box.min.y;
  const spanY = Math.max(0.1, box.max.y - minY);

  const cBase = new THREE.Color(baseHex);
  const cTip = new THREE.Color(tipHex);
  const tmp = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hT = THREE.MathUtils.clamp((y - minY) / spanY, 0, 1);

    if (isLeaves) {
      const radial = Math.min(1, Math.hypot(x, z) / Math.max(0.5, spanY * 0.36));
      const n = 0.5 + 0.5 * Math.sin(x * 3.7 + y * 2.9 - z * 3.3 + seed);
      const t = THREE.MathUtils.clamp(hT * 0.55 + radial * 0.35 + (n - 0.5) * 0.25, 0, 1);
      tmp.copy(cBase).lerp(cTip, t);
    } else {
      // Root-to-crown AO and subtle bark mottling
      const rootAo = THREE.MathUtils.smoothstep(hT, 0.0, 0.22) * 0.35 + 0.65;
      const ring = 0.5 + 0.5 * Math.sin(y * 14.0 + Math.atan2(z, x) * 3.0 + seed);
      tmp.copy(cBase).lerp(cTip, ring * 0.4 + hT * 0.35).multiplyScalar(rootAo);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function smoothFoliageCanopyNormals(geo: THREE.BufferGeometry, seed: number): void {
  const pos = geo.getAttribute('position');
  if (!pos || pos.count === 0) return;

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * 4.3 + v.y * 3.7 + seed) *
      Math.cos(v.z * 4.1 - v.y * 2.9 + seed * 0.7);
    const scale = 1.0 + n * 0.08;
    pos.setXYZ(i, v.x * scale, v.y, v.z * scale);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const norm = geo.getAttribute('normal');
  const up = new THREE.Vector3(0, 1, 0);
  const tmpN = new THREE.Vector3();
  const radial = new THREE.Vector3();
  for (let i = 0; i < norm.count; i++) {
    tmpN.fromBufferAttribute(norm, i);
    radial.set(pos.getX(i), 0.35, pos.getZ(i));
    if (radial.lengthSq() > 1e-6) {
      radial.normalize();
      tmpN.lerp(radial, 0.24);
    }
    tmpN.lerp(up, 0.28).normalize();
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }
  norm.needsUpdate = true;
}

function buildGrassTuftGeometry(variant: number, seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed + variant * 193);
  const bladeCount = 12 + (variant % 2);
  const segsY = 3;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rootCol = new THREE.Color('#203516');
  const tipCol = new THREE.Color('#7ba647');
  const tmpCol = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  const tmpN = new THREE.Vector3();

  let vertCursor = 0;

  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.65;
    const cosA = Math.cos(az);
    const sinA = Math.sin(az);
    // Broad 0.65m meadow clump radius (~0.03..0.31m)
    const rOff = 0.03 + Math.sqrt(rng()) * 0.29;
    const bladeH = 0.26 + rng() * 0.42 + (variant === 1 ? 0.08 : 0);
    const bladeW = 0.042 + rng() * 0.028;
    const lean = 0.12 + rng() * 0.28;

    const baseX = cosA * rOff;
    const baseZ = sinA * rOff;

    for (let iy = 0; iy <= segsY; iy++) {
      const t = iy / segsY;
      const w = bladeW * (1 - t * 0.92);
      const y = -0.02 + t * bladeH;
      const out = t * t * lean;
      const cx = baseX + cosA * out;
      const cz = baseZ + sinA * out;

      // Tangent across blade width is perpendicular to radial azimuth
      const px = -sinA * w;
      const pz = cosA * w;

      // Upward-biased normal for soft meadow illumination without harsh dark backfaces
      tmpN.set(cosA * 0.35, 1.0, sinA * 0.35).lerp(up, 0.65).normalize();
      tmpCol.copy(rootCol).lerp(tipCol, Math.pow(t, 0.85));

      positions.push(cx - px, y, cz - pz, cx + px, y, cz + pz);
      normals.push(tmpN.x, tmpN.y, tmpN.z, tmpN.x, tmpN.y, tmpN.z);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b, tmpCol.r, tmpCol.g, tmpCol.b);
      uvs.push(0, t, 1, t);
    }

    for (let iy = 0; iy < segsY; iy++) {
      const a = vertCursor + iy * 2;
      const b0 = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b0, c, b0, d, c);
    }

    vertCursor += (segsY + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildBoulderGeometry(variant: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.getAttribute('position');
  const phase = (seed % 971) * 0.17 + variant * 2.3;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = Math.sin(v.x * 2.4 + phase) * Math.cos(v.y * 2.7 - phase * 0.5) * Math.sin(v.z * 2.1 + 1.3);
    const n2 = Math.sin(v.x * 5.2 - v.z * 4.8 + phase * 1.4) * 0.45;
    const strata = Math.abs(Math.sin(v.y * 4.5 + phase * 0.7)) * 0.16;
    const disp = 0.86 + n1 * 0.22 + n2 * 0.09 - strata;

    const sx = variant === 0 ? 1.12 : 0.96;
    const sy = variant === 0 ? 0.68 : 0.82;
    const sz = variant === 0 ? 0.94 : 1.14;

    v.set(v.x * sx * disp, v.y * sy * disp, v.z * sz * disp);
    // Flatten underside slightly and keep center around y = 0.22 so sink embeds solidly
    if (v.y < -0.35) {
      v.y = -0.35 + (v.y + 0.35) * 0.35;
    }
    pos.setXYZ(i, v.x, v.y + 0.22, v.z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function attachFoliageWindAndTranslucency(
  mat: THREE.MeshStandardMaterial,
  sharedUniforms: {
    uInfWindTime: { value: number };
    uInfSunDir: { value: THREE.Vector3 };
    uInfSunColor: { value: THREE.Color };
  },
  opts: {
    tag: string;
    invHeight: number;
    windAmp: number;
    translucency: number;
    isBark?: boolean;
  },
  hooks: WorldMaterialHooks,
): THREE.MeshStandardMaterial {
  if (!hooks.isWebGpu) {
    mat.customProgramCacheKey = () => `sb_inf_foliage_${opts.tag}_v1`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uInfWindTime = sharedUniforms.uInfWindTime;
      shader.uniforms.uInfSunDir = sharedUniforms.uInfSunDir;
      shader.uniforms.uInfSunColor = sharedUniforms.uInfSunColor;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
uniform float uInfWindTime;
varying vec3 vInfFolWorldPos;
varying vec3 vInfFolWorldN;`,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
{
  float infPhase = 0.0;
  #ifdef USE_INSTANCING
    infPhase = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.47;
  #endif
  float infH = clamp( max( position.y, 0.0 ) * ${opts.invHeight.toFixed(4)}, 0.0, 1.0 );
  float infGust = sin( uInfWindTime * 1.45 + infPhase + position.y * 0.65 ) * 0.72
    + sin( uInfWindTime * 2.75 + infPhase * 1.6 + position.x * 1.9 ) * 0.28;
  float infSway = infGust * ${opts.windAmp.toFixed(4)} * pow( infH, 1.6 );
  transformed.x += infSway;
  transformed.z += infSway * 0.55;
}`,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `#include <worldpos_vertex>
{
  vec4 infWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    infWp = batchingMatrix * infWp;
  #endif
  #ifdef USE_INSTANCING
    infWp = instanceMatrix * infWp;
  #endif
  infWp = modelMatrix * infWp;
  vInfFolWorldPos = infWp.xyz;

  vec3 infOn = objectNormal;
  #ifdef USE_BATCHING
    infOn = mat3( batchingMatrix ) * infOn;
  #endif
  #ifdef USE_INSTANCING
    infOn = mat3( instanceMatrix ) * infOn;
  #endif
  vInfFolWorldN = normalize( mat3( modelMatrix ) * infOn );
}`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
uniform vec3 uInfSunDir;
uniform vec3 uInfSunColor;
varying vec3 vInfFolWorldPos;
varying vec3 vInfFolWorldN;`,
        );

      if (!opts.isBark && opts.translucency > 0.001) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
{
  vec3 infView = normalize( cameraPosition - vInfFolWorldPos );
  vec3 infSun = normalize( uInfSunDir );
  vec3 infN = normalize( vInfFolWorldN );
  float infSunUp = smoothstep( -0.05, 0.25, infSun.y );
  float infBack = pow( clamp( dot( -infView, normalize( infSun + infN * 0.35 ) ), 0.0, 1.0 ), 2.8 );
  float infRim = pow( 1.0 - clamp( abs( dot( infN, infView ) ), 0.0, 1.0 ), 2.2 ) * max( dot( infN, infSun ) * 0.5 + 0.5, 0.0 );
  totalEmissiveRadiance += diffuseColor.rgb * uInfSunColor * ( infBack * 0.78 + infRim * 0.22 ) * ${opts.translucency.toFixed(3)} * infSunUp;
}`,
        );
      }
    };

    if (hooks.setupCsmMaterial) hooks.setupCsmMaterial(mat);
    if (hooks.applyAerialMist) hooks.applyAerialMist(mat);
  }

  return mat;
}

export function createFoliageTemplates(
  hooks: WorldMaterialHooks = {},
  mats?: WorldMaterialSet,
): FoliageTemplates {
  const sharedUniforms = {
    uInfWindTime: { value: 0 },
    uInfSunDir: {
      value: (hooks.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize(),
    },
    uInfSunColor: { value: new THREE.Color('#ffe4b0') },
  };

  const pineSet = createBranchingTreeGeometry({
    seed: 101,
    style: 'pine',
    height: 7.4,
    levels: 2,
    branchFactor: 3,
    radialSegments: 5,
    leafClusters: true,
  });
  const oakSet = createBranchingTreeGeometry({
    seed: 207,
    style: 'oak',
    height: 5.8,
    levels: 2,
    branchFactor: 3,
    radialSegments: 5,
    leafClusters: true,
  });
  const birchSet = createBranchingTreeGeometry({
    seed: 313,
    style: 'birch',
    height: 6.2,
    levels: 2,
    branchFactor: 3,
    radialSegments: 5,
    leafClusters: true,
  });

  addProceduralTreeVertexColors(pineSet.bark, '#463325', '#684c37', false, 1.1);
  addProceduralTreeVertexColors(oakSet.bark, '#43382e', '#665748', false, 2.3);
  addProceduralTreeVertexColors(birchSet.bark, '#9b968a', '#dcd8cc', false, 3.7);

  const pineLeaf = pineSet.foliage ?? new THREE.BufferGeometry();
  const oakLeaf = oakSet.foliage ?? new THREE.BufferGeometry();
  const birchLeaf = birchSet.foliage ?? new THREE.BufferGeometry();

  smoothFoliageCanopyNormals(pineLeaf, 1.7);
  smoothFoliageCanopyNormals(oakLeaf, 2.9);
  smoothFoliageCanopyNormals(birchLeaf, 4.1);

  addProceduralTreeVertexColors(pineLeaf, '#1d3d20', '#3e6d36', true, 1.7);
  addProceduralTreeVertexColors(oakLeaf, '#2d5724', '#639240', true, 2.9);
  addProceduralTreeVertexColors(birchLeaf, '#43722d', '#85af4d', true, 4.1);

  const treeBarkMaterials: Record<TreeSpecies, THREE.Material> = {
    pine: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_pine_bark',
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'pine_bark', invHeight: 1 / 7.2, windAmp: 0.03, translucency: 0, isBark: true },
      hooks,
    ),
    oak: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_oak_bark',
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'oak_bark', invHeight: 1 / 5.8, windAmp: 0.03, translucency: 0, isBark: true },
      hooks,
    ),
    birch: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_birch_bark',
        vertexColors: true,
        roughness: 0.85,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'birch_bark', invHeight: 1 / 6.2, windAmp: 0.035, translucency: 0, isBark: true },
      hooks,
    ),
  };

  const treeLeafMaterials: Record<TreeSpecies, THREE.Material> = {
    pine: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_pine_leaves',
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'pine_leaf', invHeight: 1 / 7.2, windAmp: 0.07, translucency: 0.32 },
      hooks,
    ),
    oak: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_oak_leaves',
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'oak_leaf', invHeight: 1 / 5.8, windAmp: 0.08, translucency: 0.42 },
      hooks,
    ),
    birch: attachFoliageWindAndTranslucency(
      new THREE.MeshStandardMaterial({
        name: 'inf_birch_leaves',
        vertexColors: true,
        roughness: 0.74,
        metalness: 0.0,
      }),
      sharedUniforms,
      { tag: 'birch_leaf', invHeight: 1 / 6.2, windAmp: 0.095, translucency: 0.48 },
      hooks,
    ),
  };

  const grassGeometries: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry] = [
    buildGrassTuftGeometry(0, 501),
    buildGrassTuftGeometry(1, 613),
    buildGrassTuftGeometry(2, 727),
  ];

  const grassMaterial = attachFoliageWindAndTranslucency(
    new THREE.MeshStandardMaterial({
      name: 'inf_alpine_grass',
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.0,
    }),
    sharedUniforms,
    { tag: 'grass', invHeight: 1.5, windAmp: 0.065, translucency: 0.45 },
    hooks,
  );

  const boulderGeometries: [THREE.BufferGeometry, THREE.BufferGeometry] = [
    buildBoulderGeometry(0, 809),
    buildBoulderGeometry(1, 919),
  ];

  const ownsBoulderMat = !mats;
  const boulderMaterial =
    mats?.weatheredStone ??
    new THREE.MeshStandardMaterial({
      name: 'inf_boulder_fallback',
      color: '#7c7870',
      roughness: 0.86,
      metalness: 0.02,
    });

  let simTime = 0;

  return {
    treeBarkGeometries: {
      pine: pineSet.bark,
      oak: oakSet.bark,
      birch: birchSet.bark,
    },
    treeLeafGeometries: {
      pine: pineLeaf,
      oak: oakLeaf,
      birch: birchLeaf,
    },
    treeBarkMaterials,
    treeLeafMaterials,
    grassGeometries,
    grassMaterial,
    boulderGeometries,
    boulderMaterial,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + Math.max(0, dt);
      sharedUniforms.uInfWindTime.value = simTime;
      if (hooks.sunDirection) {
        sharedUniforms.uInfSunDir.value.copy(hooks.sunDirection).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      sharedUniforms.uInfSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        sharedUniforms.uInfSunColor.value.set(color);
      }
    },
    dispose() {
      pineSet.bark.dispose();
      oakSet.bark.dispose();
      birchSet.bark.dispose();
      pineLeaf.dispose();
      oakLeaf.dispose();
      birchLeaf.dispose();
      for (const m of Object.values(treeBarkMaterials)) m.dispose();
      for (const m of Object.values(treeLeafMaterials)) m.dispose();
      for (const g of grassGeometries) g.dispose();
      grassMaterial.dispose();
      for (const g of boulderGeometries) g.dispose();
      if (ownsBoulderMat) boulderMaterial.dispose();
    },
  };
}

function stripChildStageblockMeta(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj !== root && obj.userData && 'stageblock' in obj.userData) {
      delete obj.userData.stageblock;
    }
  });
}

/**
 * Builds the hero Origin Sanctuary at `(0, sampleHeight(0, 0), 0)` combining
 * stepped stone plinths with a 0.45m foundation skirt, 4 weathered `createArch` ruins,
 * `createMolding` cornice fragments, a `csgSubtract` carved altar basin,
 * `polished-marble-sss` + `architectural-glass` core relic, and `createSplineSweep`
 * bronze astrolabe rings.
 */
export function createOriginSanctuary(
  worldGen: WorldGenerator,
  mats: WorldMaterialSet,
): THREE.Group {
  const groundY = worldGen.sampleHeight(0, 0);
  const root = new THREE.Group();
  root.name = 'origin_sanctuary';

  // 1. Stepped octagonal plinth with generous architectural margin & 0.49m skirt
  const lowerStepGeo = new THREE.CylinderGeometry(5.05, 5.42, 0.76, 8);
  const lowerStep = new THREE.Mesh(lowerStepGeo, mats.ruinStone);
  lowerStep.name = 'sanctuary_plinth_lower';
  lowerStep.position.y = -0.11; // spans [-0.49, +0.27]
  lowerStep.castShadow = true;
  lowerStep.receiveShadow = true;
  root.add(lowerStep);

  const upperStepGeo = new THREE.CylinderGeometry(3.92, 4.14, 0.28, 8);
  const upperStep = new THREE.Mesh(upperStepGeo, mats.ruinStone);
  upperStep.name = 'sanctuary_plinth_upper';
  upperStep.position.y = 0.41; // spans [+0.27, +0.55]
  upperStep.castShadow = true;
  upperStep.receiveShadow = true;
  root.add(upperStep);

  // 2. Four weathered archways framing cardinal axes
  const archAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  const archRadius = 2.75;
  for (let i = 0; i < archAngles.length; i++) {
    const ang = archAngles[i];
    const isPointed = i % 2 === 1;
    const arch = createArch({
      style: isPointed ? 'pointed' : 'semicircular',
      span: 1.55,
      height: isPointed ? 2.85 : 2.65,
      depth: 0.44,
      thickness: 0.3,
      bevel: 0.02,
      includeKeystone: true,
      includePiers: true,
      material: mats.ruinStone,
    });
    arch.name = `sanctuary_arch_${i}`;
    arch.position.set(Math.sin(ang) * archRadius, 0.5, Math.cos(ang) * archRadius);
    arch.rotation.y = ang;
    root.add(arch);

    // Cornice molding fragments crowning opposing arches
    if (i === 0 || i === 2) {
      const molding = createMolding({
        profile: 'cornice',
        width: 0.16,
        height: 0.2,
        length: 2.28,
        material: mats.ruinStone,
      });
      molding.name = `sanctuary_cornice_${i}`;
      molding.position.set(Math.sin(ang) * archRadius, 3.08, Math.cos(ang) * archRadius);
      molding.rotation.y = ang;
      root.add(molding);
    }
  }

  // 3. CSG-carved central stone altar basin
  const outerPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.12, 0.88, 8));
  outerPedestal.position.set(0, 0.44, 0);
  const innerCavity = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.46, 0.36, 8));
  innerCavity.position.set(0, 0.78, 0);
  const basinGeo = csgSubtract(outerPedestal, innerCavity);
  outerPedestal.geometry.dispose();
  innerCavity.geometry.dispose();

  const basinMesh = new THREE.Mesh(basinGeo, mats.weatheredStone);
  basinMesh.name = 'sanctuary_carved_basin';
  basinMesh.position.y = 0.52;
  basinMesh.castShadow = true;
  basinMesh.receiveShadow = true;
  root.add(basinMesh);

  // 4. Polished SSS marble core pillar + architectural glass relic crystal
  const marblePillarGeo = new THREE.CylinderGeometry(0.24, 0.34, 0.92, 8);
  const marblePillar = new THREE.Mesh(marblePillarGeo, mats.marbleRelic);
  marblePillar.name = 'sanctuary_marble_pillar';
  marblePillar.position.y = 1.44;
  marblePillar.castShadow = true;
  marblePillar.receiveShadow = true;
  root.add(marblePillar);

  const crystalGeo = new THREE.OctahedronGeometry(0.36, 0);
  crystalGeo.scale(0.85, 1.42, 0.85);
  const crystalMesh = new THREE.Mesh(crystalGeo, mats.glassRelic);
  crystalMesh.name = 'sanctuary_relic_crystal';
  crystalMesh.position.y = 2.38;
  crystalMesh.castShadow = true;
  crystalMesh.receiveShadow = false;
  root.add(crystalMesh);

  // 5. Bronze astrolabe rings swept via Rotation-Minimizing Frames
  const makeRingPath = (radius: number, count = 28): THREE.Vector3[] => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < count; k++) {
      const t = (k / count) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(t) * radius, 0, Math.sin(t) * radius));
    }
    return pts;
  };

  const outerAstrolabe = createSplineSweep({
    path: makeRingPath(0.82),
    closed: true,
    tubularSegments: 48,
    profile: { kind: 'chamfer-rect', width: 0.06, height: 0.04, bevel: 0.01 },
    material: mats.bronzeTrim,
  });
  outerAstrolabe.name = 'sanctuary_astrolabe_outer';
  outerAstrolabe.position.y = 2.38;
  outerAstrolabe.rotation.set(0.42, 0.3, 0.18);
  root.add(outerAstrolabe);

  const innerAstrolabe = createSplineSweep({
    path: makeRingPath(0.62),
    closed: true,
    tubularSegments: 40,
    profile: { kind: 'circle', radius: 0.022, sides: 10 },
    material: mats.bronzeTrim,
  });
  innerAstrolabe.name = 'sanctuary_astrolabe_inner';
  innerAstrolabe.position.y = 2.38;
  innerAstrolabe.rotation.set(-0.68, 0.9, -0.25);
  root.add(innerAstrolabe);

  // 6. Strip child stageblock tags so lens.ts treats sanctuary as one cohesive hero entity
  stripChildStageblockMeta(root);
  root.position.set(0, groundY, 0);
  root.userData.stageblock = {
    role: 'hero',
    relation: {
      kind: 'embeddedIn',
      targetName: 'infinite_terrain',
      depth: 0.45,
    },
  };

  return root;
}

/**
 * Builds a grounded procedural field landmark (`stone-arch`, `standing-monolith`, or `trail-cairn`)
 * with deep foundation skirts (>= 0.38m) so corners never hover even on coarse LOD 2 terrain.
 */
export function createProceduralLandmark(
  placement: ChunkLandmarkPlacement,
  mats: WorldMaterialSet,
  isLod0: boolean,
): THREE.Group {
  const rng = mulberry32(placement.seed);
  const group = new THREE.Group();
  group.name = `landmark_${placement.kind}_${Math.round(placement.x)}_${Math.round(placement.z)}`;

  if (placement.kind === 'stone-arch') {
    const plinthGeo = new THREE.BoxGeometry(3.2, 0.84, 1.35);
    const plinth = new THREE.Mesh(plinthGeo, mats.ruinStone);
    plinth.position.y = -0.24; // [-0.66 .. +0.18]
    plinth.castShadow = isLod0;
    plinth.receiveShadow = true;
    group.add(plinth);

    const arch = createArch({
      style: rng() < 0.5 ? 'semicircular' : 'pointed',
      span: 1.75,
      height: 2.9,
      depth: 0.52,
      thickness: 0.34,
      bevel: 0.02,
      includeKeystone: true,
      includePiers: true,
      material: mats.ruinStone,
    });
    arch.position.y = 0.14;
    arch.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) {
        c.castShadow = isLod0;
        c.receiveShadow = true;
      }
    });
    group.add(arch);
  } else if (placement.kind === 'standing-monolith') {
    const baseGeo = new THREE.CylinderGeometry(1.05, 1.28, 0.78, 6);
    const base = new THREE.Mesh(baseGeo, mats.weatheredStone);
    base.position.y = -0.22; // [-0.61 .. +0.17]
    base.castShadow = isLod0;
    base.receiveShadow = true;
    group.add(base);

    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.86, 3.15, 0.62));
    bodyMesh.position.set(0, 1.65, 0);
    const notchMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.85));
    notchMesh.position.set(0.32, 2.75, 0);
    notchMesh.rotation.z = Math.PI * 0.25;
    const obeliskGeo = csgSubtract(bodyMesh, notchMesh);
    bodyMesh.geometry.dispose();
    notchMesh.geometry.dispose();

    const obelisk = new THREE.Mesh(obeliskGeo, mats.ruinStone);
    obelisk.castShadow = isLod0;
    obelisk.receiveShadow = true;
    group.add(obelisk);

    const collarGeo = new THREE.TorusGeometry(0.48, 0.038, 8, 20);
    collarGeo.rotateX(Math.PI * 0.5);
    const collar = new THREE.Mesh(collarGeo, mats.bronzeTrim);
    collar.position.y = 1.95;
    collar.castShadow = isLod0;
    group.add(collar);
  } else {
    // 'trail-cairn': dry-stacked weathered stone cairn with embedded base slab
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.15, 0.72, 7);
    const base = new THREE.Mesh(baseGeo, mats.weatheredStone);
    base.position.y = -0.22; // [-0.58 .. +0.14]
    base.castShadow = isLod0;
    base.receiveShadow = true;
    group.add(base);

    let stackY = 0.12;
    const stoneCount = 5;
    for (let s = 0; s < stoneCount; s++) {
      const frac = s / (stoneCount - 1);
      const rx = THREE.MathUtils.lerp(0.54, 0.16, frac);
      const ry = THREE.MathUtils.lerp(0.24, 0.14, frac);
      const rz = THREE.MathUtils.lerp(0.46, 0.15, frac);
      const stoneGeo = new THREE.DodecahedronGeometry(1.0, 0);
      stoneGeo.scale(rx, ry, rz);
      const stone = new THREE.Mesh(stoneGeo, mats.weatheredStone);
      stone.position.set((rng() - 0.5) * 0.05, stackY + ry * 0.62, (rng() - 0.5) * 0.05);
      stone.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      stone.castShadow = isLod0;
      stone.receiveShadow = true;
      group.add(stone);
      stackY += ry * 1.32;
    }
  }

  stripChildStageblockMeta(group);
  group.position.set(placement.x, placement.y - placement.sink, placement.z);
  group.rotation.y = placement.yaw;
  group.scale.setScalar(placement.scale);
  group.userData.stageblock = isLod0
    ? {
        role: 'support',
        allowOverlap: true,
        relation: {
          kind: 'embeddedIn',
          targetName: 'infinite_terrain',
          depth: 0.35,
        },
      }
    : {
        role: 'terrain',
      };

  return group;
}
