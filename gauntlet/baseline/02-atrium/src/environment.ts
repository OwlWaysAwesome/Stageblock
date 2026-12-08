import * as THREE from 'three';

/**
 * Generates a custom HDR PMREM environment map tailored to the moody brutalist atrium:
 * dark charcoal enclosure, cool overcast zenith skylight slot, and subtle warm low uplights.
 * Gives the weathered bronze monolith and damp concrete physically coherent reflections.
 */
export function createAtriumEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090c10);

  // Dark brutalist interior walls
  const shellGeo = new THREE.BoxGeometry(24, 18, 30);
  const shellMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x1b212b),
    side: THREE.BackSide,
  });
  const shell = new THREE.Mesh(shellGeo, shellMat);
  envScene.add(shell);

  // Cool overcast zenith skylight slot (primary HDR reflection source for bronze & stone)
  const skylightGeo = new THREE.PlaneGeometry(5.2, 24);
  const skylightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(4.0, 4.7, 5.6), // Cool HDR overcast sky
    side: THREE.DoubleSide,
  });
  const skylight = new THREE.Mesh(skylightGeo, skylightMat);
  skylight.position.set(0, 8.85, 0);
  skylight.rotation.x = Math.PI / 2;
  envScene.add(skylight);

  // Soft cool skylight baffle bounce strips flanking the slot
  const baffleGeo = new THREE.PlaneGeometry(4.5, 24);
  const baffleMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(1.15, 1.38, 1.64),
    side: THREE.DoubleSide,
  });
  const leftBaffle = new THREE.Mesh(baffleGeo, baffleMat);
  leftBaffle.position.set(-4.2, 8.2, 0);
  leftBaffle.rotation.x = Math.PI / 2;
  leftBaffle.rotation.y = 0.28;
  envScene.add(leftBaffle);

  const rightBaffle = new THREE.Mesh(baffleGeo, baffleMat);
  rightBaffle.position.set(4.2, 8.2, 0);
  rightBaffle.rotation.x = Math.PI / 2;
  rightBaffle.rotation.y = -0.28;
  envScene.add(rightBaffle);

  // Subtle warm architectural uplight bands grazing lower walls (gives bronze edges warm rim glints)
  const warmMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(1.9, 1.08, 0.48),
    side: THREE.DoubleSide,
  });
  const warmSoftMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.85, 0.46, 0.2),
    side: THREE.DoubleSide,
  });

  const warmStripGeo = new THREE.PlaneGeometry(1.4, 4.2);
  const warmPositions: Array<[number, number, number, number]> = [
    [-11.6, -4.5, -8, Math.PI / 2],
    [-11.6, -4.5, 0, Math.PI / 2],
    [-11.6, -4.5, 8, Math.PI / 2],
    [11.6, -4.5, -8, -Math.PI / 2],
    [11.6, -4.5, 0, -Math.PI / 2],
    [11.6, -4.5, 8, -Math.PI / 2],
  ];
  for (const [x, y, z, ry] of warmPositions) {
    const strip = new THREE.Mesh(warmStripGeo, warmSoftMat);
    strip.position.set(x, y, z);
    strip.rotation.y = ry;
    envScene.add(strip);
  }

  // Dais uplight hotspots directly below (reflected warmly on bronze bevels & underside facets)
  const daisGlowGeo = new THREE.PlaneGeometry(1.0, 1.0);
  const daisOffsets: Array<[number, number]> = [
    [-2.4, -2.4],
    [2.4, -2.4],
    [-2.4, 2.4],
    [2.4, 2.4],
  ];
  for (const [dx, dz] of daisOffsets) {
    const glow = new THREE.Mesh(daisGlowGeo, warmMat);
    glow.position.set(dx, -6.5, dz);
    glow.rotation.x = -Math.PI / 2;
    envScene.add(glow);
  }

  // Dark cool-tinted floor reflection bounce
  const floorBounceGeo = new THREE.PlaneGeometry(24, 30);
  const floorBounceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.16, 0.21, 0.27),
  });
  const floorBounce = new THREE.Mesh(floorBounceGeo, floorBounceMat);
  floorBounce.position.set(0, -8.85, 0);
  floorBounce.rotation.x = -Math.PI / 2;
  envScene.add(floorBounce);

  const envRT = pmrem.fromScene(envScene, 0.035);

  // Clean up temporary resources
  shellGeo.dispose();
  shellMat.dispose();
  skylightGeo.dispose();
  skylightMat.dispose();
  baffleGeo.dispose();
  baffleMat.dispose();
  warmStripGeo.dispose();
  warmMat.dispose();
  warmSoftMat.dispose();
  daisGlowGeo.dispose();
  floorBounceGeo.dispose();
  floorBounceMat.dispose();
  pmrem.dispose();

  return envRT.texture;
}
