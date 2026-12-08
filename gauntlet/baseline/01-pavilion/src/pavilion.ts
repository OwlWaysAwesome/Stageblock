import * as THREE from 'three';
import {
  createBronzeTextures,
  createOpusSectileFloorTextures,
  createTravertineTextures,
} from './textures.ts';

export interface PavilionRig {
  group: THREE.Group;
  oculusCenter: THREE.Vector3;
  oculusRadius: number;
  basinWaterY: number;
  basinRadius: number;
  update: (elapsed: number) => void;
}

const COLUMN_COUNT = 8;
const COLONNADE_RADIUS = 5.3;
const STYLOBATE_Y = 1.28;
const ARCH_SPRING_Y = 6.48;
const ENTABLATURE_Y = 8.5;
const DOME_SPRING_Y = 9.42;
const DOME_CENTER_Y = 6.32;
const DOME_INNER_R = 5.78;
const DOME_OUTER_R = 6.2;
const OCULUS_RADIUS = 1.56;
const BASIN_WATER_Y = 1.19;
const BASIN_INNER_RADIUS = 1.94;

/**
 * Helper to append a quad (a, b, c, d) in counter-clockwise winding order for outward normals.
 */
function pushQuad(
  positions: number[],
  uvs: number[],
  indices: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  uvA: [number, number],
  uvB: [number, number],
  uvC: [number, number],
  uvD: [number, number]
): void {
  const base = positions.length / 3;
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
  uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1], uvD[0], uvD[1]);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Creates a classical fluted column shaft with subtle entasis and smooth apophyge terminations.
 */
function createFlutedShaftGeometry(
  height: number,
  radiusBottom: number,
  radiusTop: number,
  fluteCount = 20
): THREE.BufferGeometry {
  const segsPerFlute = 6;
  const radialSegs = fluteCount * segsPerFlute;
  const heightSegs = 28;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = v * height;

    // Classical entasis: slight convex swell peaking around 1/3 shaft height
    const linearR = THREE.MathUtils.lerp(radiusBottom, radiusTop, v);
    const entasis = 0.015 * Math.sin(Math.pow(v, 0.85) * Math.PI);
    const baseR = linearR + entasis;

    // Fade flutes smoothly to zero near bottom & top fillets
    const fadeBottom = THREE.MathUtils.smoothstep(v, 0.015, 0.065);
    const fadeTop = 1.0 - THREE.MathUtils.smoothstep(v, 0.935, 0.985);
    const fluteStrength = fadeBottom * fadeTop;
    const maxFluteDepth = baseR * 0.072;

    for (let ir = 0; ir <= radialSegs; ir++) {
      const u = ir / radialSegs;
      const theta = u * Math.PI * 2;

      // Local phase within a single flute [0, 1): narrow flat fillet around edges, concave hollow in middle
      const phase = (ir % segsPerFlute) / segsPerFlute;
      let carve = 0;
      if (phase > 0.14 && phase < 0.86) {
        const localT = (phase - 0.14) / 0.72;
        carve = Math.sin(localT * Math.PI);
      }

      const r = baseR - maxFluteDepth * carve * fluteStrength;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      positions.push(x, y, z);
      uvs.push(u * 2.5, v * 3.0);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ir = 0; ir < radialSegs; ir++) {
      const a = iy * stride + ir;
      const b = a + 1;
      const c = (iy + 1) * stride + ir;
      const d = c + 1;
      // Outward-facing CCW triangles (theta goes +X -> +Z, so decreasing theta or checking cross):
      // Wait: x = cos(t), z = sin(t) goes clockwise viewed from +Y, so tangent +t is (-sin, 0, cos).
      // (+y) x (+t) = (-cos, 0, -sin) which points INWARD!
      // Therefore (+t) x (+y) = (+cos, 0, +sin) points OUTWARD -> triangle (a, b, d) and (a, d, c)!
      indices.push(a, d, b);
      indices.push(a, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds one cylindrically curved stone arch + spandrel bay spanning 45 deg between two adjacent columns.
 * Centered at angle = 0 (mid-bay), spanning [-PI/8, +PI/8] along COLONNADE_RADIUS.
 */
function createCurvedArchBayGeometry(): THREE.BufferGeometry {
  const halfBay = Math.PI / COLUMN_COUNT; // PI / 8 = 22.5 deg
  const pierHalf = 0.095; // aligns cleanly with 1.04m column abacus
  const archHalf = halfBay - pierHalf;
  const archRadius = archHalf * COLONNADE_RADIUS; // ~1.578m semicircular arch radius
  const rIn = COLONNADE_RADIUS - 0.34;
  const rOut = COLONNADE_RADIUS + 0.34;
  const y0 = ARCH_SPRING_Y;
  const yTop = ENTABLATURE_Y;

  // Build sorted angular samples with extra resolution near the semicircular arch springings
  const angles: number[] = [];
  const pierSteps = 3;
  const archSteps = 28;
  for (let i = 0; i < pierSteps; i++) {
    angles.push(-halfBay + (i / pierSteps) * pierHalf);
  }
  for (let i = 0; i <= archSteps; i++) {
    // Cosine distribution clusters vertices near the steep vertical sides of the semicircle
    const u = -Math.cos((i / archSteps) * Math.PI);
    angles.push(u * archHalf);
  }
  for (let i = 1; i <= pierSteps; i++) {
    angles.push(archHalf + (i / pierSteps) * pierHalf);
  }

  const getArchY = (alpha: number): number => {
    const absA = Math.abs(alpha);
    if (absA >= archHalf) return y0;
    const u = absA / archHalf;
    return y0 + archRadius * Math.sqrt(Math.max(0, 1 - u * u));
  };

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pt = (r: number, alpha: number, y: number): THREE.Vector3 =>
    new THREE.Vector3(Math.sin(alpha) * r, y, Math.cos(alpha) * r);

  const uvScale = 0.28;

  for (let i = 0; i < angles.length - 1; i++) {
    const a0 = angles[i];
    const a1 = angles[i + 1];
    const yB0 = getArchY(a0);
    const yB1 = getArchY(a1);

    const u0 = a0 * COLONNADE_RADIUS * uvScale;
    const u1 = a1 * COLONNADE_RADIUS * uvScale;

    // Outer curved face (normal outward +R):
    // Viewed from outside (+R), a0 (left) -> a1 (right) goes +X when around +Z.
    // Quad CCW from outside: (a0, yB0) -> (a1, yB1) -> (a1, yTop) -> (a0, yTop)
    pushQuad(
      positions,
      uvs,
      indices,
      pt(rOut, a0, yB0),
      pt(rOut, a1, yB1),
      pt(rOut, a1, yTop),
      pt(rOut, a0, yTop),
      [u0, yB0 * uvScale],
      [u1, yB1 * uvScale],
      [u1, yTop * uvScale],
      [u0, yTop * uvScale]
    );

    // Inner curved face (normal inward -R):
    // Viewed from inside, a1 is left and a0 is right -> CCW: (a1, yB1) -> (a0, yB0) -> (a0, yTop) -> (a1, yTop)
    pushQuad(
      positions,
      uvs,
      indices,
      pt(rIn, a1, yB1),
      pt(rIn, a0, yB0),
      pt(rIn, a0, yTop),
      pt(rIn, a1, yTop),
      [u1, yB1 * uvScale],
      [u0, yB0 * uvScale],
      [u0, yTop * uvScale],
      [u1, yTop * uvScale]
    );

    // Underside intrados soffit (normal downward / toward arch center):
    // From below, CCW: (rIn, a0) -> (rIn, a1) -> (rOut, a1) -> (rOut, a0)
    pushQuad(
      positions,
      uvs,
      indices,
      pt(rIn, a0, yB0),
      pt(rIn, a1, yB1),
      pt(rOut, a1, yB1),
      pt(rOut, a0, yB0),
      [u0, 0],
      [u1, 0],
      [u1, (rOut - rIn) * uvScale],
      [u0, (rOut - rIn) * uvScale]
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds proud curved stone archivolt voussoir blocks and a sculpted projecting keystone for one arch bay.
 */
function createCurvedArchivoltGeometry(): THREE.BufferGeometry {
  const halfBay = Math.PI / COLUMN_COUNT;
  const pierHalf = 0.095;
  const archHalf = halfBay - pierHalf;
  const archRadius = archHalf * COLONNADE_RADIUS;
  const y0 = ARCH_SPRING_Y;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const voussoirCount = 13; // odd count so center piece (index 6) is the sculpted keystone
  const centerIdx = Math.floor(voussoirCount / 2);

  const pt = (r: number, alpha: number, y: number): THREE.Vector3 =>
    new THREE.Vector3(Math.sin(alpha) * r, y, Math.cos(alpha) * r);

  const uvScale = 0.35;

  for (let v = 0; v < voussoirCount; v++) {
    const isKeystone = v === centerIdx;
    const gap = 0.008;
    const phi0 = (v / voussoirCount) * Math.PI + gap;
    const phi1 = ((v + 1) / voussoirCount) * Math.PI - gap;

    const rInnerArc = archRadius - (isKeystone ? 0.03 : 0.01);
    const rOuterArc = archRadius + (isKeystone ? 0.37 : 0.25);

    const rCylIn = COLONNADE_RADIUS - (isKeystone ? 0.42 : 0.385);
    const rCylOut = COLONNADE_RADIUS + (isKeystone ? 0.42 : 0.385);

    // Map polar arch point (rad, phi) onto cylinder (alpha, y)
    const mapArch = (rad: number, phi: number): [number, number] => {
      const arcX = -Math.cos(phi) * rad;
      const alpha = arcX / COLONNADE_RADIUS;
      const y = y0 + Math.sin(phi) * rad;
      return [alpha, y];
    };

    const [aIn0, yIn0] = mapArch(rInnerArc, phi0);
    const [aIn1, yIn1] = mapArch(rInnerArc, phi1);
    const [aOut0, yOut0] = mapArch(rOuterArc, phi0);
    const [aOut1, yOut1] = mapArch(rOuterArc, phi1);

    const oIn0 = pt(rCylOut, aIn0, yIn0);
    const oIn1 = pt(rCylOut, aIn1, yIn1);
    const oOut0 = pt(rCylOut, aOut0, yOut0);
    const oOut1 = pt(rCylOut, aOut1, yOut1);

    const iIn0 = pt(rCylIn, aIn0, yIn0);
    const iIn1 = pt(rCylIn, aIn1, yIn1);
    const iOut0 = pt(rCylIn, aOut0, yOut0);
    const iOut1 = pt(rCylIn, aOut1, yOut1);

    const u0 = phi0 * uvScale;
    const u1 = phi1 * uvScale;

    // Outer face (+R)
    pushQuad(positions, uvs, indices, oIn0, oIn1, oOut1, oOut0, [u0, 0], [u1, 0], [u1, 0.3], [u0, 0.3]);
    // Inner face (-R)
    pushQuad(positions, uvs, indices, iIn1, iIn0, iOut0, iOut1, [u1, 0], [u0, 0], [u0, 0.3], [u1, 0.3]);
    // Extrados top face
    pushQuad(positions, uvs, indices, oOut0, oOut1, iOut1, iOut0, [u0, 0], [u1, 0], [u1, 0.5], [u0, 0.5]);
    // Intrados bottom face
    pushQuad(positions, uvs, indices, iIn0, iIn1, oIn1, oIn0, [u0, 0], [u1, 0], [u1, 0.5], [u0, 0.5]);
    // Left radial joint cap (phi0)
    pushQuad(positions, uvs, indices, iIn0, oIn0, oOut0, iOut0, [0, 0], [0.5, 0], [0.5, 0.3], [0, 0.3]);
    // Right radial joint cap (phi1)
    pushQuad(positions, uvs, indices, oIn1, iIn1, iOut1, oOut1, [0, 0], [0.5, 0], [0.5, 0.3], [0, 0.3]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a single curved structural stone rib following the spherical shallow dome meridian.
 */
function createDomeRibGeometry(
  sphereRadius: number,
  phiStart: number,
  phiEnd: number,
  depthProjection: number, // negative = projecting inward into dome ceiling, positive = exterior rib
  widthBase: number,
  widthTop: number
): THREE.BufferGeometry {
  const segs = 22;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rShell = sphereRadius;
  const rFace = sphereRadius + depthProjection;

  const evalRing = (t: number) => {
    const phi = THREE.MathUtils.lerp(phiStart, phiEnd, t);
    const halfW = THREE.MathUtils.lerp(widthBase, widthTop, t) * 0.5;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    // Base anchored slightly inside shell to prevent any seam gap
    const baseR = rShell - Math.sign(depthProjection) * 0.04;
    const faceR = rFace;

    // Rib sits in the +Z meridian plane (x = ±halfW, z = r*sinP, y = center + r*cosP)
    const pBL = new THREE.Vector3(-halfW, DOME_CENTER_Y + baseR * cosP, baseR * sinP);
    const pBR = new THREE.Vector3(halfW, DOME_CENTER_Y + baseR * cosP, baseR * sinP);
    const pFL = new THREE.Vector3(-halfW * 0.88, DOME_CENTER_Y + faceR * cosP, faceR * sinP);
    const pFR = new THREE.Vector3(halfW * 0.88, DOME_CENTER_Y + faceR * cosP, faceR * sinP);
    return { pBL, pBR, pFL, pFR };
  };

  const rings = [];
  for (let i = 0; i <= segs; i++) {
    rings.push(evalRing(i / segs));
  }

  const inward = depthProjection < 0;

  for (let i = 0; i < segs; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const v0 = (i / segs) * 2.5;
    const v1 = ((i + 1) / segs) * 2.5;

    if (inward) {
      // Exposed underside face (facing inward/downward toward pavilion center)
      pushQuad(positions, uvs, indices, r0.pFR, r0.pFL, r1.pFL, r1.pFR, [0, v0], [0.4, v0], [0.4, v1], [0, v1]);
      // Left side wall (-X)
      pushQuad(positions, uvs, indices, r0.pFL, r0.pBL, r1.pBL, r1.pFL, [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
      // Right side wall (+X)
      pushQuad(positions, uvs, indices, r0.pBR, r0.pFR, r1.pFR, r1.pBR, [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
    } else {
      // Exposed exterior top face (facing outward/upward)
      pushQuad(positions, uvs, indices, r0.pFL, r0.pFR, r1.pFR, r1.pFL, [0, v0], [0.4, v0], [0.4, v1], [0, v1]);
      // Left side wall (-X)
      pushQuad(positions, uvs, indices, r0.pBL, r0.pFL, r1.pFL, r1.pBL, [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
      // Right side wall (+X)
      pushQuad(positions, uvs, indices, r0.pFR, r0.pBR, r1.pBR, r1.pFR, [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Custom GLSL animated sunlit reflective water shader for the sunken bronze basin.
 */
function createBasinWaterMaterial(sunDirection: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone().normalize() },
      uBeamCenter: { value: new THREE.Vector2(0.48, 0.1) },
      uBeamRadius: { value: 1.52 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vLocalXZ;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vLocalXZ = position.xz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec2 uBeamCenter;
      uniform float uBeamRadius;

      varying vec3 vWorldPos;
      varying vec2 vLocalXZ;

      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }

      // Organic Voronoi edge distance for authentic shimmering underwater caustic webs
      float causticLayer(vec2 p, float t) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float md = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g);
            o = 0.5 + 0.42 * sin(t + 6.2831 * o);
            vec2 r = g + o - f;
            float d = dot(r, r);
            md = min(md, d);
          }
        }
        return pow(clamp(sqrt(md), 0.0, 1.0), 3.2);
      }

      float waveHeight(vec2 p, float t) {
        float r = length(p);
        float w = sin(r * 13.0 - t * 1.35) * 0.0065;
        w += sin(p.x * 8.4 + p.y * 5.2 + t * 1.0) * 0.0038;
        w += cos(p.x * 6.5 - p.y * 10.6 - t * 0.85) * 0.0034;
        w += sin((p.x * 0.7 - p.y * 0.7) * 16.0 - t * 1.7) * 0.002;
        return w;
      }

      void main() {
        vec2 p = vLocalXZ;
        float r = length(p);
        float eps = 0.022;

        float h0 = waveHeight(p, uTime);
        float hx = waveHeight(p + vec2(eps, 0.0), uTime);
        float hz = waveHeight(p + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3((h0 - hx) / eps, 1.0, (h0 - hz) / eps));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 R = reflect(-V, N);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
        fresnel = clamp(0.14 + 0.86 * fresnel, 0.0, 1.0);

        // Reflected golden sky & bright circular oculus opening overhead
        vec3 shadowDomeRefl = vec3(0.20, 0.16, 0.13);
        vec3 goldenSkyRefl = mix(vec3(0.96, 0.62, 0.34), vec3(0.34, 0.42, 0.60), smoothstep(0.0, 0.85, max(R.y, 0.0)));
        float oculusMask = smoothstep(0.84, 0.94, R.y);
        vec3 reflColor = mix(shadowDomeRefl, goldenSkyRefl * 1.38, oculusMask * 0.85 + 0.24);

        // Deep patinated bronze underwater basin & subtle submerged central omphalos
        vec3 deepWater = vec3(0.08, 0.072, 0.055);
        vec3 shallowBronze = vec3(0.36, 0.24, 0.12);
        float edgeShallow = smoothstep(1.28, 1.94, r);
        float centerBoss = smoothstep(0.58, 0.04, r);
        vec3 baseWater = mix(deepWater, shallowBronze, clamp(edgeShallow * 0.62 + centerBoss * 0.52, 0.0, 1.0));

        // Organic dual-layer animated Voronoi caustics inside the oculus sunbeam pool
        float distBeam = length(vWorldPos.xz - uBeamCenter);
        float beamMask = smoothstep(uBeamRadius * 1.08, uBeamRadius * 0.18, distBeam);

        vec2 cUv = p * 2.35 + N.xz * 0.55;
        float cA = causticLayer(cUv, uTime * 0.95);
        float cB = causticLayer(cUv * 1.38 + vec2(3.7, -2.1), -uTime * 0.78);
        float caustic = clamp((cA + cB) * 1.15, 0.0, 1.6);

        vec3 beamGlow = vec3(1.18, 0.78, 0.34) * beamMask * (0.28 + caustic * 0.95);

        // Crisp golden specular sparkles on water micro-ripples
        vec3 beamLightDir = normalize(vec3(-0.10, 0.99, -0.02));
        vec3 H1 = normalize(beamLightDir + V);
        float spec1 = pow(max(dot(N, H1), 0.0), 140.0) * beamMask * 2.8;

        vec3 H2 = normalize(uSunDir + V);
        float spec2 = pow(max(dot(N, H2), 0.0), 80.0) * 0.45;

        vec3 color = mix(baseWater, reflColor, fresnel * 0.76);
        color += beamGlow * 0.72;
        color += vec3(1.0, 0.90, 0.65) * (spec1 + spec2);

        float alpha = mix(0.78, 0.94, clamp(fresnel + beamMask * 0.14, 0.0, 1.0));
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
}

export function createPavilion(
  sunDirection: THREE.Vector3,
  anisotropy: number
): PavilionRig {
  const group = new THREE.Group();

  // Shared procedural PBR materials
  const travertineMainTex = createTravertineTextures(anisotropy, {
    seed: 101,
    warmth: 0.12,
    darken: 0.0,
    ashlarRows: 5,
    ashlarCols: 3,
    repeatX: 2,
    repeatY: 2,
  });
  const travertinePlinthTex = createTravertineTextures(anisotropy, {
    seed: 137,
    warmth: 0.22,
    darken: 0.12,
    ashlarRows: 4,
    ashlarCols: 6,
    repeatX: 6,
    repeatY: 2,
  });
  const travertineColumnTex = createTravertineTextures(anisotropy, {
    seed: 173,
    warmth: 0.08,
    darken: -0.04,
    ashlarRows: 0,
    ashlarCols: 0,
    repeatX: 1,
    repeatY: 1,
  });
  const floorTex = createOpusSectileFloorTextures(anisotropy);
  const bronzeTex = createBronzeTextures(anisotropy);

  const travertineMat = new THREE.MeshStandardMaterial({
    map: travertineMainTex.map,
    bumpMap: travertineMainTex.bumpMap,
    bumpScale: 0.024,
    roughnessMap: travertineMainTex.roughnessMap,
    roughness: 0.78,
    metalness: 0.02,
  });

  const plinthMat = new THREE.MeshStandardMaterial({
    map: travertinePlinthTex.map,
    bumpMap: travertinePlinthTex.bumpMap,
    bumpScale: 0.026,
    roughnessMap: travertinePlinthTex.roughnessMap,
    roughness: 0.82,
    metalness: 0.02,
  });

  const columnMat = new THREE.MeshStandardMaterial({
    map: travertineColumnTex.map,
    bumpMap: travertineColumnTex.bumpMap,
    bumpScale: 0.018,
    roughnessMap: travertineColumnTex.roughnessMap,
    roughness: 0.72,
    metalness: 0.02,
  });

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex.map,
    bumpMap: floorTex.bumpMap,
    bumpScale: 0.018,
    roughness: 0.88,
    metalness: 0.01,
    envMapIntensity: 0.42,
  });

  const bronzeMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x9b7444),
    map: bronzeTex.map,
    bumpMap: bronzeTex.bumpMap,
    bumpScale: 0.016,
    roughnessMap: bronzeTex.roughnessMap,
    roughness: 0.36,
    metalness: 0.9,
    envMapIntensity: 1.5,
  });

  const burnishedBronzeMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc29356),
    map: bronzeTex.map,
    bumpMap: bronzeTex.bumpMap,
    bumpScale: 0.008,
    roughness: 0.24,
    metalness: 0.95,
    envMapIntensity: 1.85,
  });

  // ---------------------------------------------------------------------------
  // 1. STEPPED CIRCULAR PLINTH (CREPIDOMA) & RECESSED SUNKEN WELL
  // ---------------------------------------------------------------------------
  const plinthProfile: THREE.Vector2[] = [
    new THREE.Vector2(8.46, -0.05),
    new THREE.Vector2(8.42, 0.0),
    new THREE.Vector2(8.42, 0.28),
    new THREE.Vector2(8.39, 0.305),
    new THREE.Vector2(7.88, 0.305),

    new THREE.Vector2(7.88, 0.58),
    new THREE.Vector2(7.85, 0.605),
    new THREE.Vector2(7.36, 0.605),

    new THREE.Vector2(7.36, 0.88),
    new THREE.Vector2(7.33, 0.905),
    new THREE.Vector2(6.84, 0.905),

    // Stylobate drum with slight top cornice bevel
    new THREE.Vector2(6.84, 1.24),
    new THREE.Vector2(6.87, 1.26),
    new THREE.Vector2(6.84, STYLOBATE_Y),
    new THREE.Vector2(2.46, STYLOBATE_Y),

    // Molded travertine coping curb encircling the sunken bronze basin
    new THREE.Vector2(2.44, 1.36),
    new THREE.Vector2(2.38, 1.395),
    new THREE.Vector2(2.22, 1.395),
    new THREE.Vector2(2.17, 1.35),

    // Sunken basin stone well interior
    new THREE.Vector2(2.16, 0.72),
    new THREE.Vector2(2.04, 0.66),
    new THREE.Vector2(2.04, 0.56),
    new THREE.Vector2(0.0, 0.56),
  ];

  const plinthGeom = new THREE.LatheGeometry(plinthProfile, 72);
  const plinthMesh = new THREE.Mesh(plinthGeom, plinthMat);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // Inlaid opus sectile radial stone floor on top of the stylobate
  const floorGeom = new THREE.RingGeometry(2.43, 6.81, 72, 1);
  floorGeom.rotateX(-Math.PI / 2);
  const fPos = floorGeom.attributes.position;
  const fUv = floorGeom.attributes.uv;
  for (let i = 0; i < fPos.count; i++) {
    const x = fPos.getX(i);
    const z = fPos.getZ(i);
    fUv.setXY(i, 0.5 + x / (2 * 6.82), 0.5 + z / (2 * 6.82));
  }
  const floorMesh = new THREE.Mesh(floorGeom, floorMat);
  floorMesh.position.y = STYLOBATE_Y + 0.005;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // ---------------------------------------------------------------------------
  // 2. SUNKEN SCULPTED BRONZE BASIN & ANIMATED SUNLIT WATER
  // ---------------------------------------------------------------------------
  const basinProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.56),
    new THREE.Vector2(1.38, 0.56),
    new THREE.Vector2(1.38, 0.64),
    new THREE.Vector2(1.44, 0.68),
    new THREE.Vector2(1.56, 0.76),
    new THREE.Vector2(1.78, 0.94),
    new THREE.Vector2(1.98, 1.16),
    new THREE.Vector2(2.14, 1.32),
    new THREE.Vector2(2.22, 1.39),
    new THREE.Vector2(2.17, 1.445),
    new THREE.Vector2(2.02, 1.445),
    new THREE.Vector2(1.95, 1.36),
    // Concave inner bowl curving down to submerged central omphalos
    new THREE.Vector2(1.91, 1.19),
    new THREE.Vector2(1.72, 1.00),
    new THREE.Vector2(1.38, 0.85),
    new THREE.Vector2(0.86, 0.78),
    new THREE.Vector2(0.56, 0.80),
    new THREE.Vector2(0.38, 0.91),
    new THREE.Vector2(0.24, 1.03),
    new THREE.Vector2(0.11, 1.11),
    new THREE.Vector2(0.0, 1.135),
  ];
  const basinGeom = new THREE.LatheGeometry(basinProfile, 64);
  const basinMesh = new THREE.Mesh(basinGeom, bronzeMat);
  basinMesh.castShadow = true;
  basinMesh.receiveShadow = true;
  group.add(basinMesh);

  // Burnished bronze decorative lip molding ring & beaded rim accents
  const rimTorus = new THREE.Mesh(
    new THREE.TorusGeometry(2.09, 0.052, 14, 64),
    burnishedBronzeMat
  );
  rimTorus.rotation.x = Math.PI / 2;
  rimTorus.position.y = 1.425;
  rimTorus.castShadow = true;
  rimTorus.receiveShadow = true;
  group.add(rimTorus);

  // 24 sculptural bronze bosses around the basin lip
  const bossGeom = new THREE.SphereGeometry(0.052, 10, 8);
  const bossInst = new THREE.InstancedMesh(bossGeom, burnishedBronzeMat, 24);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 2.09, 1.455, Math.cos(a) * 2.09);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(1.0, 0.62, 1.35);
    dummy.updateMatrix();
    bossInst.setMatrixAt(i, dummy.matrix);
  }
  bossInst.instanceMatrix.needsUpdate = true;
  bossInst.castShadow = true;
  group.add(bossInst);

  // Animated golden sunlit water surface
  const waterMat = createBasinWaterMaterial(sunDirection);
  const waterGeom = new THREE.CircleGeometry(BASIN_INNER_RADIUS, 64);
  waterGeom.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(waterGeom, waterMat);
  waterMesh.position.y = BASIN_WATER_Y;
  group.add(waterMesh);

  // ---------------------------------------------------------------------------
  // 3. EIGHT CLASSICAL FLUTED COLUMNS WITH ATTIC BASES & CAPITALS
  // ---------------------------------------------------------------------------
  const colPlinthGeom = new THREE.BoxGeometry(1.08, 0.2, 1.08);
  const atticBaseProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.51, 0.0),
    new THREE.Vector2(0.52, 0.04),
    new THREE.Vector2(0.50, 0.09),
    new THREE.Vector2(0.46, 0.12),
    new THREE.Vector2(0.42, 0.16),
    new THREE.Vector2(0.425, 0.21),
    new THREE.Vector2(0.465, 0.25),
    new THREE.Vector2(0.465, 0.295),
    new THREE.Vector2(0.42, 0.32),
    new THREE.Vector2(0.382, 0.34),
  ];
  const atticBaseGeom = new THREE.LatheGeometry(atticBaseProfile, 32);

  const shaftHeight = 3.94;
  const shaftGeom = createFlutedShaftGeometry(shaftHeight, 0.382, 0.335, 20);

  // Capital bell / echinus + astragal profile (y = 5.76 to 6.24, height 0.48)
  const capitalBellProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.335, 0.0),
    new THREE.Vector2(0.375, 0.03),
    new THREE.Vector2(0.375, 0.07),
    new THREE.Vector2(0.335, 0.095),
    new THREE.Vector2(0.345, 0.15),
    new THREE.Vector2(0.385, 0.24),
    new THREE.Vector2(0.445, 0.35),
    new THREE.Vector2(0.495, 0.43),
    new THREE.Vector2(0.51, 0.48),
  ];
  const capitalBellGeom = new THREE.LatheGeometry(capitalBellProfile, 32);
  const abacusGeom = new THREE.BoxGeometry(1.06, 0.12, 1.06);
  const impostGeom = new THREE.BoxGeometry(0.98, 0.12, 0.78);

  // Sculpted stylized acanthus leaf geometry for capitals (8 per column = 64 total instanced)
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(0.085, 0.08, 0.075, 0.2);
  leafShape.quadraticCurveTo(0.05, 0.3, 0, 0.33);
  leafShape.quadraticCurveTo(-0.05, 0.3, -0.075, 0.2);
  leafShape.quadraticCurveTo(-0.085, 0.08, 0, 0);
  const leafGeom = new THREE.ExtrudeGeometry(leafShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  leafGeom.translate(0, 0, -0.016);

  // Corner volute scroll bolsters under the abacus corners (4 per column = 32 total instanced)
  const voluteGeom = new THREE.TorusGeometry(0.075, 0.034, 10, 18);

  const colPlinths = new THREE.InstancedMesh(colPlinthGeom, travertineMat, COLUMN_COUNT);
  const colBases = new THREE.InstancedMesh(atticBaseGeom, columnMat, COLUMN_COUNT);
  const colShafts = new THREE.InstancedMesh(shaftGeom, columnMat, COLUMN_COUNT);
  const colBells = new THREE.InstancedMesh(capitalBellGeom, columnMat, COLUMN_COUNT);
  const colAbaci = new THREE.InstancedMesh(abacusGeom, travertineMat, COLUMN_COUNT);
  const colImposts = new THREE.InstancedMesh(impostGeom, travertineMat, COLUMN_COUNT);
  const colLeaves = new THREE.InstancedMesh(leafGeom, columnMat, COLUMN_COUNT * 8);
  const colVolutes = new THREE.InstancedMesh(voluteGeom, columnMat, COLUMN_COUNT * 4);

  for (const inst of [
    colPlinths,
    colBases,
    colShafts,
    colBells,
    colAbaci,
    colImposts,
    colLeaves,
    colVolutes,
  ]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  }

  let leafIdx = 0;
  let voluteIdx = 0;
  for (let k = 0; k < COLUMN_COUNT; k++) {
    // Offset by PI/8 so front (+Z) looks directly between two columns into the sunken bronze basin
    const angle = (k / COLUMN_COUNT) * Math.PI * 2 + Math.PI / COLUMN_COUNT;
    const cx = Math.sin(angle) * COLONNADE_RADIUS;
    const cz = Math.cos(angle) * COLONNADE_RADIUS;

    dummy.scale.set(1, 1, 1);

    // Plinth block (y = 1.28 to 1.48)
    dummy.position.set(cx, STYLOBATE_Y + 0.1, cz);
    dummy.rotation.set(0, angle, 0);
    dummy.updateMatrix();
    colPlinths.setMatrixAt(k, dummy.matrix);

    // Attic base (y = 1.48 to 1.82)
    dummy.position.set(cx, STYLOBATE_Y + 0.2, cz);
    dummy.updateMatrix();
    colBases.setMatrixAt(k, dummy.matrix);

    // Fluted shaft (y = 1.82 to 5.76)
    dummy.position.set(cx, STYLOBATE_Y + 0.54, cz);
    dummy.updateMatrix();
    colShafts.setMatrixAt(k, dummy.matrix);

    // Capital bell (y = 5.76 to 6.24)
    const capBaseY = STYLOBATE_Y + 0.54 + shaftHeight;
    dummy.position.set(cx, capBaseY, cz);
    dummy.updateMatrix();
    colBells.setMatrixAt(k, dummy.matrix);

    // Square molded abacus (y = 6.24 to 6.36)
    dummy.position.set(cx, capBaseY + 0.54, cz);
    dummy.updateMatrix();
    colAbaci.setMatrixAt(k, dummy.matrix);

    // Impost block supporting arch springers (y = 6.36 to 6.48)
    dummy.position.set(cx, capBaseY + 0.66, cz);
    dummy.updateMatrix();
    colImposts.setMatrixAt(k, dummy.matrix);

    // 8 acanthus collar leaves around the capital bell
    for (let l = 0; l < 8; l++) {
      const la = angle + (l / 8) * Math.PI * 2;
      const lr = 0.375;
      dummy.position.set(cx + Math.sin(la) * lr, capBaseY + 0.08, cz + Math.cos(la) * lr);
      dummy.rotation.set(0.26, la, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      colLeaves.setMatrixAt(leafIdx++, dummy.matrix);
    }

    // 4 corner volute scrolls supporting abacus corners
    for (let v = 0; v < 4; v++) {
      const va = angle + (v / 4) * Math.PI * 2 + Math.PI / 4;
      const vr = 0.49;
      dummy.position.set(cx + Math.sin(va) * vr, capBaseY + 0.44, cz + Math.cos(va) * vr);
      dummy.rotation.set(0, va + Math.PI / 2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      colVolutes.setMatrixAt(voluteIdx++, dummy.matrix);
    }
  }

  for (const inst of [
    colPlinths,
    colBases,
    colShafts,
    colBells,
    colAbaci,
    colImposts,
    colLeaves,
    colVolutes,
  ]) {
    inst.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // 4. EIGHT CURVED STONE ARCHES, ARCHIVOLTS, KEYSTONES & SPANDREL MEDALLIONS
  // ---------------------------------------------------------------------------
  const archBayGeom = createCurvedArchBayGeometry();
  const archivoltGeom = createCurvedArchivoltGeometry();

  const archBays = new THREE.InstancedMesh(archBayGeom, travertineMat, COLUMN_COUNT);
  const archivolts = new THREE.InstancedMesh(archivoltGeom, columnMat, COLUMN_COUNT);
  archBays.castShadow = true;
  archBays.receiveShadow = true;
  archivolts.castShadow = true;
  archivolts.receiveShadow = true;

  for (let k = 0; k < COLUMN_COUNT; k++) {
    // Bays are centered at k * PI/4 (midway between columns at k*PI/4 ± PI/8)
    const bayAngle = (k / COLUMN_COUNT) * Math.PI * 2;
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, bayAngle, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    archBays.setMatrixAt(k, dummy.matrix);
    archivolts.setMatrixAt(k, dummy.matrix);
  }
  archBays.instanceMatrix.needsUpdate = true;
  archivolts.instanceMatrix.needsUpdate = true;
  group.add(archBays, archivolts);

  // Decorative carved stone medallions (roundels) in the spandrels above each column
  const medallionGeom = new THREE.CylinderGeometry(0.24, 0.27, 0.08, 24);
  medallionGeom.rotateX(Math.PI / 2);
  const medallions = new THREE.InstancedMesh(medallionGeom, columnMat, COLUMN_COUNT * 2);
  medallions.castShadow = true;
  medallions.receiveShadow = true;
  let medIdx = 0;
  for (let k = 0; k < COLUMN_COUNT; k++) {
    const colAngle = (k / COLUMN_COUNT) * Math.PI * 2 + Math.PI / COLUMN_COUNT;
    for (const r of [COLONNADE_RADIUS + 0.36, COLONNADE_RADIUS - 0.36]) {
      dummy.position.set(Math.sin(colAngle) * r, 7.66, Math.cos(colAngle) * r);
      dummy.rotation.set(0, colAngle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      medallions.setMatrixAt(medIdx++, dummy.matrix);
    }
  }
  medallions.instanceMatrix.needsUpdate = true;
  group.add(medallions);

  // ---------------------------------------------------------------------------
  // 5. CIRCULAR ENTABLATURE, FRIEZE, DENTILS & PROJECTING CORNICE
  // ---------------------------------------------------------------------------
  const entablatureProfile: THREE.Vector2[] = [
    // Start at bottom inner edge -> go outward along underside -> up outer profile -> across top -> down inner profile
    new THREE.Vector2(4.92, ENTABLATURE_Y),
    new THREE.Vector2(5.72, ENTABLATURE_Y),
    // Outer lower architrave fasciae
    new THREE.Vector2(5.72, 8.62),
    new THREE.Vector2(5.78, 8.64),
    new THREE.Vector2(5.78, 8.74),
    // Outer recessed frieze
    new THREE.Vector2(5.70, 8.76),
    new THREE.Vector2(5.70, 9.04),
    // Outer cornice bed molding & projecting corona overhang
    new THREE.Vector2(5.84, 9.08),
    new THREE.Vector2(5.86, 9.16),
    new THREE.Vector2(6.14, 9.21),
    new THREE.Vector2(6.16, 9.36),
    new THREE.Vector2(6.10, DOME_SPRING_Y),
    // Top terrace shelf supporting dome
    new THREE.Vector2(4.72, DOME_SPRING_Y),
    // Inner projecting cornice lip
    new THREE.Vector2(4.66, 9.36),
    new THREE.Vector2(4.68, 9.20),
    new THREE.Vector2(4.88, 9.14),
    new THREE.Vector2(4.90, 8.74),
    new THREE.Vector2(4.86, 8.64),
    new THREE.Vector2(4.92, 8.62),
    new THREE.Vector2(4.92, ENTABLATURE_Y),
  ];
  const entablatureGeom = new THREE.LatheGeometry(entablatureProfile, 72);
  const entablatureMesh = new THREE.Mesh(entablatureGeom, travertineMat);
  entablatureMesh.castShadow = true;
  entablatureMesh.receiveShadow = true;
  group.add(entablatureMesh);

  // Instanced rhythmic dentil blocks under exterior & interior cornice overhangs
  const dentilGeom = new THREE.BoxGeometry(0.11, 0.11, 0.14);
  const extDentils = 96;
  const intDentils = 80;
  const dentils = new THREE.InstancedMesh(dentilGeom, columnMat, extDentils + intDentils);
  dentils.castShadow = true;
  dentils.receiveShadow = true;
  let dIdx = 0;
  for (let i = 0; i < extDentils; i++) {
    const a = (i / extDentils) * Math.PI * 2;
    const r = 5.91;
    dummy.position.set(Math.sin(a) * r, 9.13, Math.cos(a) * r);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dentils.setMatrixAt(dIdx++, dummy.matrix);
  }
  for (let i = 0; i < intDentils; i++) {
    const a = (i / intDentils) * Math.PI * 2;
    const r = 4.78;
    dummy.position.set(Math.sin(a) * r, 9.14, Math.cos(a) * r);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dentils.setMatrixAt(dIdx++, dummy.matrix);
  }
  dentils.instanceMatrix.needsUpdate = true;
  group.add(dentils);

  // ---------------------------------------------------------------------------
  // 6. RIBBED & COFFERED SHALLOW DOME WITH CENTRAL OCULUS
  // ---------------------------------------------------------------------------
  const phiStart = Math.asin(4.88 / DOME_INNER_R); // ~1.005 rad (57.6 deg from zenith)
  const phiOculusIn = Math.asin(OCULUS_RADIUS / DOME_INNER_R); // ~0.273 rad (15.6 deg)
  const phiOculusOut = Math.asin(1.9 / DOME_OUTER_R); // ~0.311 rad

  const domeProfile: THREE.Vector2[] = [];

  // Pantheon-inspired stepped travertine exterior buttress rings (y = 9.42 -> 10.62)
  domeProfile.push(
    new THREE.Vector2(5.84, DOME_SPRING_Y),
    new THREE.Vector2(5.84, 9.74),
    new THREE.Vector2(5.58, 9.76),
    new THREE.Vector2(5.58, 10.08),
    new THREE.Vector2(5.26, 10.10),
    new THREE.Vector2(5.26, 10.42),
    new THREE.Vector2(4.92, 10.44)
  );

  // Smooth shallow dome outer extrados climbing to the oculus collar
  const phiExtStart = Math.asin(4.92 / DOME_OUTER_R);
  const extSteps = 18;
  for (let i = 0; i <= extSteps; i++) {
    const phi = THREE.MathUtils.lerp(phiExtStart, phiOculusOut, i / extSteps);
    domeProfile.push(
      new THREE.Vector2(Math.sin(phi) * DOME_OUTER_R, DOME_CENTER_Y + Math.cos(phi) * DOME_OUTER_R)
    );
  }

  // Molded travertine oculus compression ring collar
  const yOcTop = DOME_CENTER_Y + Math.cos(phiOculusOut) * DOME_OUTER_R;
  const yOcIn = DOME_CENTER_Y + Math.cos(phiOculusIn) * DOME_INNER_R;
  domeProfile.push(
    new THREE.Vector2(1.96, yOcTop + 0.05),
    new THREE.Vector2(1.96, yOcTop + 0.24),
    new THREE.Vector2(1.88, yOcTop + 0.28),
    new THREE.Vector2(OCULUS_RADIUS + 0.03, yOcTop + 0.28),
    new THREE.Vector2(OCULUS_RADIUS, yOcTop + 0.22),
    new THREE.Vector2(OCULUS_RADIUS, yOcIn)
  );

  // Smooth inner shallow dome vault sweeping downward & outward to inner cornice
  const intSteps = 22;
  for (let i = 1; i <= intSteps; i++) {
    const phi = THREE.MathUtils.lerp(phiOculusIn, phiStart, i / intSteps);
    domeProfile.push(
      new THREE.Vector2(Math.sin(phi) * DOME_INNER_R, DOME_CENTER_Y + Math.cos(phi) * DOME_INNER_R)
    );
  }
  domeProfile.push(new THREE.Vector2(4.88, DOME_SPRING_Y));

  const domeGeom = new THREE.LatheGeometry(domeProfile, 72);
  const domeMesh = new THREE.Mesh(domeGeom, columnMat);
  domeMesh.castShadow = true;
  domeMesh.receiveShadow = true;
  group.add(domeMesh);

  // Patinated bronze inner oculus collar trim echoing the sunken bronze basin below
  const oculusBronzeProfile: THREE.Vector2[] = [
    new THREE.Vector2(OCULUS_RADIUS + 0.08, yOcTop + 0.27),
    new THREE.Vector2(OCULUS_RADIUS - 0.03, yOcTop + 0.27),
    new THREE.Vector2(OCULUS_RADIUS - 0.045, yOcTop + 0.16),
    new THREE.Vector2(OCULUS_RADIUS - 0.045, yOcIn - 0.05),
    new THREE.Vector2(OCULUS_RADIUS + 0.04, yOcIn - 0.08),
  ];
  const oculusBronzeMesh = new THREE.Mesh(
    new THREE.LatheGeometry(oculusBronzeProfile, 64),
    burnishedBronzeMat
  );
  oculusBronzeMesh.castShadow = true;
  group.add(oculusBronzeMesh);

  // Carved stone interior compression ring encircling the oculus where all 16 ribs terminate cleanly
  const oculusCompProfile: THREE.Vector2[] = [
    new THREE.Vector2(OCULUS_RADIUS + 0.01, yOcIn + 0.02),
    new THREE.Vector2(OCULUS_RADIUS + 0.01, yOcIn - 0.24),
    new THREE.Vector2(OCULUS_RADIUS + 0.34, yOcIn - 0.24),
    new THREE.Vector2(OCULUS_RADIUS + 0.34, yOcIn - 0.04),
  ];
  const oculusCompRing = new THREE.Mesh(
    new THREE.LatheGeometry(oculusCompProfile, 64),
    travertineMat
  );
  oculusCompRing.castShadow = true;
  oculusCompRing.receiveShadow = true;
  group.add(oculusCompRing);

  // Interior primary structural stone ribs (8 aligned over the columns, anchored into cornice & oculus ring)
  const primaryInRibGeom = createDomeRibGeometry(
    DOME_INNER_R,
    phiStart + 0.025,
    phiOculusIn + 0.005,
    -0.25,
    0.42,
    0.24
  );
  const primaryInRibs = new THREE.InstancedMesh(primaryInRibGeom, travertineMat, COLUMN_COUNT);
  primaryInRibs.castShadow = true;
  primaryInRibs.receiveShadow = true;

  // Interior secondary meridian ribs (8 aligned over the arch crowns, flush with coffer rings)
  const secondaryInRibGeom = createDomeRibGeometry(
    DOME_INNER_R,
    phiStart + 0.025,
    phiOculusIn + 0.005,
    -0.165,
    0.26,
    0.16
  );
  const secondaryInRibs = new THREE.InstancedMesh(secondaryInRibGeom, travertineMat, COLUMN_COUNT);
  secondaryInRibs.castShadow = true;
  secondaryInRibs.receiveShadow = true;

  // Exterior monumental stone ribs climbing the shallow dome extrados (8 over columns)
  const exteriorRibGeom = createDomeRibGeometry(
    DOME_OUTER_R,
    phiExtStart + 0.02,
    phiOculusOut - 0.005,
    0.22,
    0.42,
    0.24
  );
  const exteriorRibs = new THREE.InstancedMesh(exteriorRibGeom, travertineMat, COLUMN_COUNT);
  exteriorRibs.castShadow = true;
  exteriorRibs.receiveShadow = true;

  for (let k = 0; k < COLUMN_COUNT; k++) {
    const colAngle = (k / COLUMN_COUNT) * Math.PI * 2 + Math.PI / COLUMN_COUNT;
    const archAngle = (k / COLUMN_COUNT) * Math.PI * 2;

    dummy.position.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);

    dummy.rotation.set(0, colAngle, 0);
    dummy.updateMatrix();
    primaryInRibs.setMatrixAt(k, dummy.matrix);
    exteriorRibs.setMatrixAt(k, dummy.matrix);

    dummy.rotation.set(0, archAngle, 0);
    dummy.updateMatrix();
    secondaryInRibs.setMatrixAt(k, dummy.matrix);
  }
  primaryInRibs.instanceMatrix.needsUpdate = true;
  secondaryInRibs.instanceMatrix.needsUpdate = true;
  exteriorRibs.instanceMatrix.needsUpdate = true;
  group.add(primaryInRibs, secondaryInRibs, exteriorRibs);

  // 3 crisp rectangular architectural coffer ring beams (matching secondary rib depth cleanly)
  const cofferPhis = [0.81, 0.61, 0.43];
  for (const phi of cofferPhis) {
    const dPhi = 0.024;
    const rOuter = DOME_INNER_R + 0.03;
    const rInner = DOME_INNER_R - 0.165;
    const pA = new THREE.Vector2(Math.sin(phi + dPhi) * rOuter, DOME_CENTER_Y + Math.cos(phi + dPhi) * rOuter);
    const pB = new THREE.Vector2(Math.sin(phi + dPhi) * rInner, DOME_CENTER_Y + Math.cos(phi + dPhi) * rInner);
    const pC = new THREE.Vector2(Math.sin(phi - dPhi) * rInner, DOME_CENTER_Y + Math.cos(phi - dPhi) * rInner);
    const pD = new THREE.Vector2(Math.sin(phi - dPhi) * rOuter, DOME_CENTER_Y + Math.cos(phi - dPhi) * rOuter);
    const cofferRingGeom = new THREE.LatheGeometry([pD, pC, pB, pA], 64);
    const ringMesh = new THREE.Mesh(cofferRingGeom, travertineMat);
    ringMesh.castShadow = true;
    ringMesh.receiveShadow = true;
    group.add(ringMesh);
  }

  return {
    group,
    oculusCenter: new THREE.Vector3(0, yOcIn + 0.14, 0),
    oculusRadius: OCULUS_RADIUS,
    basinWaterY: BASIN_WATER_Y,
    basinRadius: BASIN_INNER_RADIUS,
    update: (elapsed: number) => {
      waterMat.uniforms.uTime.value = elapsed;
    },
  };
}
