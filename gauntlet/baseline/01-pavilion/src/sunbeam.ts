import * as THREE from 'three';

export interface SunbeamRig {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

/**
 * Builds an open sheared frustum whose top and bottom rings remain strictly horizontal,
 * aligning flush with the horizontal oculus aperture at top and the horizontal basin water at bottom.
 */
function createShearedShaftGeometry(
  topCenter: THREE.Vector3,
  topRadius: number,
  bottomCenter: THREE.Vector3,
  bottomRadius: number,
  radialSegs = 48,
  heightSegs = 28
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const cx = THREE.MathUtils.lerp(bottomCenter.x, topCenter.x, v);
    const cy = THREE.MathUtils.lerp(bottomCenter.y, topCenter.y, v);
    const cz = THREE.MathUtils.lerp(bottomCenter.z, topCenter.z, v);
    const r = THREE.MathUtils.lerp(bottomRadius, topRadius, v);

    for (let ir = 0; ir <= radialSegs; ir++) {
      const u = ir / radialSegs;
      const theta = u * Math.PI * 2;
      const x = cx + Math.cos(theta) * r;
      const z = cz + Math.sin(theta) * r;
      positions.push(x, cy, z);
      uvs.push(u, v);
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
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createVolumetricRayMaterial(options: {
  opacity: number;
  fresnelPower: number;
  streakIntensity: number;
  colorTop: THREE.Color;
  colorBottom: THREE.Color;
  blending?: THREE.Blending;
}): THREE.ShaderMaterial {
  const blending = options.blending ?? THREE.AdditiveBlending;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: options.opacity },
      uFresnelPower: { value: options.fresnelPower },
      uStreakIntensity: { value: options.streakIntensity },
      uColorTop: { value: options.colorTop },
      uColorBottom: { value: options.colorBottom },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uFresnelPower;
      uniform float uStreakIntensity;
      uniform vec3 uColorTop;
      uniform vec3 uColorBottom;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = abs(dot(normalize(vWorldNormal), V));
        // Silky atmospheric edge falloff with zero visible geometric contour
        float edgeFade = pow(ndotv, uFresnelPower);

        // Soft seamless fade into the oculus opening and onto the water surface
        float topFade = smoothstep(1.0, 0.86, vUv.y);
        float bottomFade = smoothstep(0.0, 0.14, vUv.y);
        float verticalProfile = mix(0.76, 1.18, vUv.y);

        // Subtle longitudinal sunlit-dust god-ray streaks
        float a = vUv.x * 6.2831853;
        float s1 = 0.5 + 0.5 * sin(a * 6.0 + uTime * 0.18 + vUv.y * 0.9);
        float s2 = 0.5 + 0.5 * sin(a * 11.0 - uTime * 0.14 - vUv.y * 0.6);
        float s3 = 0.5 + 0.5 * cos(a * 17.0 + uTime * 0.10);
        float streaks = mix(1.0, 0.48 + 0.52 * (s1 * 0.5 + s2 * 0.32 + s3 * 0.18), uStreakIntensity);

        float shimmer = 0.95 + 0.05 * sin(vUv.y * 7.0 + uTime * 0.45 + sin(a * 2.0));

        vec3 col = mix(uColorBottom, uColorTop, vUv.y);
        float alpha = clamp(uOpacity * edgeFade * topFade * bottomFade * verticalProfile * streaks * shimmer, 0.0, 1.0);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createDustMotes(
  topCenter: THREE.Vector3,
  topRadius: number,
  bottomCenter: THREE.Vector3,
  bottomRadius: number
): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const count = 260;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);

  let seed = 887;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    const t = 0.05 + rand() * 0.9;
    const cx = THREE.MathUtils.lerp(bottomCenter.x, topCenter.x, t);
    const cy = THREE.MathUtils.lerp(bottomCenter.y, topCenter.y, t);
    const cz = THREE.MathUtils.lerp(bottomCenter.z, topCenter.z, t);
    const maxR = THREE.MathUtils.lerp(bottomRadius, topRadius, t) * 0.9;
    const r = Math.sqrt(rand()) * maxR;
    const theta = rand() * Math.PI * 2;

    positions[i * 3] = cx + Math.cos(theta) * r;
    positions[i * 3 + 1] = cy;
    positions[i * 3 + 2] = cz + Math.sin(theta) * r;

    phases[i] = rand() * Math.PI * 2;
    sizes[i] = 18 + rand() * 28;
    speeds[i] = 0.12 + rand() * 0.3;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geom.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      attribute float aSpeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        float t = uTime * aSpeed + aPhase;
        p.x += sin(t * 0.85) * 0.2;
        p.z += cos(t * 0.72) * 0.2;
        p.y += sin(t * 0.55) * 0.26;

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = aSize * uPixelRatio / max(-mvPosition.z, 1.0);

        float twinkle = 0.45 + 0.55 * sin(uTime * (1.1 + aSpeed * 1.8) + aPhase * 3.0);
        vAlpha = twinkle * 0.72;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c);
        if (d > 0.5) discard;
        float soft = pow(1.0 - d * 2.0, 2.2);
        vec3 col = vec3(1.0, 0.90, 0.64);
        gl_FragColor = vec4(col * soft * vAlpha, soft * vAlpha);
      }
    `,
  });

  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  return { points, material };
}

export function createOculusSunbeam(
  oculusY: number,
  oculusRadius: number,
  basinWaterY: number
): SunbeamRig {
  const group = new THREE.Group();

  // Slanted golden shaft passing cleanly through the oculus and landing squarely inside the sunken bronze basin
  const topCenter = new THREE.Vector3(-0.22, oculusY + 0.06, -0.05);
  const bottomCenter = new THREE.Vector3(0.48, basinWaterY, 0.1);

  const outerTopR = oculusRadius * 0.88;
  const outerBotR = 1.62;
  const midTopR = oculusRadius * 0.68;
  const midBotR = 1.24;
  const coreTopR = oculusRadius * 0.42;
  const coreBotR = 0.78;

  // Layer 1: Subtle warm atmospheric veil for visibility against bright golden sky
  const hazeGeom = createShearedShaftGeometry(topCenter, outerTopR, bottomCenter, outerBotR, 48, 24);
  const hazeMat = createVolumetricRayMaterial({
    opacity: 0.12,
    fresnelPower: 2.35,
    streakIntensity: 0.35,
    colorTop: new THREE.Color(0xffe6b2),
    colorBottom: new THREE.Color(0xffc26e),
    blending: THREE.NormalBlending,
  });
  const hazeShaft = new THREE.Mesh(hazeGeom, hazeMat);
  hazeShaft.renderOrder = 2;
  group.add(hazeShaft);

  // Layer 2: Translucent golden god-ray sheath (preserves background architecture visibility)
  const midGeom = createShearedShaftGeometry(topCenter, midTopR, bottomCenter, midBotR, 48, 28);
  const midMat = createVolumetricRayMaterial({
    opacity: 0.22,
    fresnelPower: 2.35,
    streakIntensity: 0.75,
    colorTop: new THREE.Color(0xffe5a8),
    colorBottom: new THREE.Color(0xffb85c),
    blending: THREE.AdditiveBlending,
  });
  const midShaft = new THREE.Mesh(midGeom, midMat);
  midShaft.renderOrder = 3;
  group.add(midShaft);

  // Layer 3: Delicate bright solar ray filaments along the core
  const coreGeom = createShearedShaftGeometry(topCenter, coreTopR, bottomCenter, coreBotR, 48, 28);
  const coreMat = createVolumetricRayMaterial({
    opacity: 0.2,
    fresnelPower: 2.65,
    streakIntensity: 0.92,
    colorTop: new THREE.Color(0xfff4d6),
    colorBottom: new THREE.Color(0xffcf7e),
    blending: THREE.AdditiveBlending,
  });
  const coreShaft = new THREE.Mesh(coreGeom, coreMat);
  coreShaft.renderOrder = 4;
  group.add(coreShaft);

  // Soft sunlit mist shimmer hovering right above the bronze basin water
  const splashGeom = new THREE.CircleGeometry(1.65, 44);
  splashGeom.rotateX(-Math.PI / 2);
  const splashMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float d = length(vUv - vec2(0.5)) * 2.0;
        float glow = exp(-d * d * 3.6) * (1.0 - smoothstep(0.60, 1.0, d));
        float pulse = 0.94 + 0.06 * sin(uTime * 1.6);
        vec3 col = vec3(1.0, 0.82, 0.48);
        gl_FragColor = vec4(col, glow * 0.26 * pulse);
      }
    `,
  });
  const splashMesh = new THREE.Mesh(splashGeom, splashMat);
  splashMesh.position.set(bottomCenter.x, basinWaterY + 0.025, bottomCenter.z);
  splashMesh.renderOrder = 5;
  group.add(splashMesh);

  // Floating golden dust motes lazily drifting inside the shaft
  const motes = createDustMotes(topCenter, outerTopR, bottomCenter, outerBotR);
  motes.points.renderOrder = 6;
  group.add(motes.points);

  // Focused golden SpotLight aimed right through the oculus onto the sunken bronze basin
  const beamDir = new THREE.Vector3().subVectors(topCenter, bottomCenter).normalize();
  const spotPos = topCenter.clone().addScaledVector(beamDir, 4.4);

  const oculusSpot = new THREE.SpotLight(0xffd488, 155, 24, 0.21, 0.56, 1.4);
  oculusSpot.position.copy(spotPos);
  oculusSpot.target.position.copy(bottomCenter);
  oculusSpot.castShadow = true;
  oculusSpot.shadow.mapSize.set(1024, 1024);
  oculusSpot.shadow.camera.near = 2.0;
  oculusSpot.shadow.camera.far = 22.0;
  oculusSpot.shadow.bias = -0.0005;
  oculusSpot.shadow.normalBias = 0.02;
  group.add(oculusSpot, oculusSpot.target);

  // Warm golden bounce light radiating from the sunlit bronze basin up into the coffered dome
  const basinBounce = new THREE.PointLight(0xffaa46, 20, 16, 1.65);
  basinBounce.position.set(bottomCenter.x * 0.5, basinWaterY + 1.25, bottomCenter.z * 0.5);
  group.add(basinBounce);

  return {
    group,
    update: (elapsed: number) => {
      hazeMat.uniforms.uTime.value = elapsed;
      midMat.uniforms.uTime.value = elapsed;
      coreMat.uniforms.uTime.value = elapsed;
      splashMat.uniforms.uTime.value = elapsed;
      motes.material.uniforms.uTime.value = elapsed;
      basinBounce.intensity = 19.5 + Math.sin(elapsed * 2.1) * 1.2 + Math.cos(elapsed * 3.3) * 0.6;
    },
  };
}
