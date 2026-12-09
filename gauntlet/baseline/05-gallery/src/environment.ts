import * as THREE from 'three';

export interface GalleryLightingRig {
  envMap: THREE.Texture;
  dispose: () => void;
}

/**
 * Generates a procedural gallery PMREM environment map with a bright architectural
 * overhead skylight softbox, matte off-white plaster walls, and warm pale oak floor bounce.
 */
function createGalleryEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0xe6e2da);

  // Room enclosure (back-side faces)
  const wallMat = new THREE.MeshBasicMaterial({ color: 0xeae6df, side: THREE.BackSide });
  const roomBox = new THREE.Mesh(new THREE.BoxGeometry(16, 8, 14), wallMat);
  roomBox.position.set(0, 4, 0);
  envScene.add(roomBox);

  // Warm pale oak floor bounce panel
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 14),
    new THREE.MeshBasicMaterial({ color: 0xcab494 })
  );
  floorBounce.rotation.x = -Math.PI / 2;
  floorBounce.position.y = 0.05;
  envScene.add(floorBounce);

  // Main bright overhead skylight luminous diffuser
  const skyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(9.6, 5.2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.25, 3.35) })
  );
  skyPanel.rotation.x = Math.PI / 2;
  skyPanel.position.set(0, 7.85, -0.5);
  envScene.add(skyPanel);

  // Architectural skylight louver dark-gray ribs visible in reflections (vitrine & ceramic!)
  const ribMat = new THREE.MeshBasicMaterial({ color: 0xd6d2ca });
  for (let i = -4; i <= 4; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.25, 5.2), ribMat);
    rib.position.set(i * 1.05, 7.65, -0.5);
    envScene.add(rib);
  }

  // Subtle warm museum track highlight orbs for sharp metallic/ceramic specular glints
  const spotOrbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.0, 3.55, 2.9) });
  const orbPositions: [number, number, number][] = [
    [-3.1, 7.1, 1.3],
    [0.0, 7.1, 1.3],
    [3.1, 7.1, 1.3],
  ];
  for (const [x, y, z] of orbPositions) {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), spotOrbMat);
    orb.position.set(x, y, z);
    envScene.add(orb);
  }

  // Subtle darker doorway opening on right wall for natural reflection contrast
  const portalPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 4.2),
    new THREE.MeshBasicMaterial({ color: 0xbcb6ac })
  );
  portalPanel.rotation.y = -Math.PI / 2;
  portalPanel.position.set(7.9, 2.1, -2.2);
  envScene.add(portalPanel);

  const renderTarget = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();

  // Clean up temporary geometries and materials
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });

  return renderTarget.texture;
}

/**
 * Sets up the museum lighting rig: diffused angled overhead skylight casting subtle
 * architectural louver shadows, warm oak floor bounce, and curated track accents.
 */
export function setupGalleryLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): GalleryLightingRig {
  const envMap = createGalleryEnvMap(renderer);
  scene.environment = envMap;

  // Cool-neutral daylight sky overhead + warm pale oak floor bounce below
  const hemiLight = new THREE.HemisphereLight(0xf2f5fa, 0xb89b78, 0.52);
  hemiLight.position.set(0, 6, 0);
  scene.add(hemiLight);

  // Primary angled daylight through the coffered skylight & architectural louvers
  const skylight = new THREE.DirectionalLight(0xfff8ec, 2.35);
  skylight.position.set(3.6, 10.6, 2.8);
  skylight.target.position.set(0.0, 1.0, 0.0);
  skylight.castShadow = true;
  skylight.shadow.mapSize.set(2048, 2048);
  skylight.shadow.camera.near = 2.0;
  skylight.shadow.camera.far = 24.0;
  skylight.shadow.camera.left = -10.5;
  skylight.shadow.camera.right = 10.5;
  skylight.shadow.camera.top = 10.5;
  skylight.shadow.camera.bottom = -10.5;
  skylight.shadow.bias = -0.00045;
  skylight.shadow.normalBias = 0.022;
  skylight.shadow.radius = 2.6;
  scene.add(skylight);
  scene.add(skylight.target);

  // Subtle cool architectural skylight bounce fill from opposite upper quadrant
  const coolFill = new THREE.DirectionalLight(0xeaf0f9, 0.32);
  coolFill.position.set(-5.0, 5.5, 4.2);
  coolFill.target.position.set(0.5, 1.2, -1.5);
  scene.add(coolFill);
  scene.add(coolFill.target);

  // Subtle warm floor-bounce uplight to softly lift plinth undersides & basalt carving
  const warmBounce = new THREE.PointLight(0xdfc296, 0.95, 14, 1.6);
  warmBounce.position.set(0, 0.85, 0.3);
  scene.add(warmBounce);

  // Three curated warm-white museum track spotlights grazing the three sculptures from south track
  const spotConfigs: {
    pos: [number, number, number];
    target: [number, number, number];
    intensity: number;
    angle: number;
    color: number;
  }[] = [
    // Left plinth: carved dark basalt (raking warm key to sculpt chiselled volcanic stone facets)
    {
      pos: [-2.15, 4.82, 3.12],
      target: [-2.95, 1.52, -1.6],
      intensity: 19.5,
      angle: 0.36,
      color: 0xfff3e2,
    },
    // Center plinth: brushed-brass mechanical sculpture inside glass vitrine
    {
      pos: [0.25, 4.82, 3.12],
      target: [0.0, 1.48, -2.1],
      intensity: 14.5,
      angle: 0.38,
      color: 0xfff3e0,
    },
    // Right plinth: glazed celadon-ash ceramic vessel
    {
      pos: [2.65, 4.82, 3.12],
      target: [2.95, 1.48, -1.3],
      intensity: 12.5,
      angle: 0.38,
      color: 0xfff2e2,
    },
  ];

  for (const cfg of spotConfigs) {
    const spot = new THREE.SpotLight(cfg.color, cfg.intensity, 12, cfg.angle, 0.78, 1.45);
    spot.position.set(...cfg.pos);
    spot.target.position.set(...cfg.target);
    scene.add(spot);
    scene.add(spot.target);
  }

  // Quiet warm indirect wash inside the adjoining right-side gallery alcove
  const alcoveLight = new THREE.PointLight(0xf5e2c6, 3.2, 8.5, 1.6);
  alcoveLight.position.set(8.2, 3.7, -2.3);
  scene.add(alcoveLight);

  return {
    envMap,
    dispose: () => {
      envMap.dispose();
    },
  };
}
