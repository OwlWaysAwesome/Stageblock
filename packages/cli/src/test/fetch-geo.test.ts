import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import ts from 'typescript';
import {
  getBoolFlag,
  getSignedNumberFlag,
  parseArgv,
} from '../args.js';
import { runDoctor } from '../doctor.js';
import {
  decodeTerrariumPixel,
  fetchGeo,
  latLonToLocalMeters,
  parseOsmBuildingHeight,
  parseOverpassGeoContext,
  runFetchGeoCommand,
} from '../fetchGeo.js';
import type { GeoContextData } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const TILES_TS_PATH = path.join(REPO_ROOT, 'registry', 'blocks', 'tiles.ts');

async function resolveThreeDir(): Promise<string> {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'layout', 'node_modules', 'three'),
    path.join(REPO_ROOT, 'node_modules', 'three'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'package.json'));
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Could not locate three package in: ${candidates.join(', ')}`);
}

function encodeTerrariumRgb(elevMeters: number): [number, number, number] {
  const shifted = elevMeters + 32768;
  const r = Math.floor(shifted / 256);
  const rem = shifted - r * 256;
  const g = Math.floor(rem);
  const b = Math.round((rem - g) * 256);
  return [
    Math.max(0, Math.min(255, r)),
    Math.max(0, Math.min(255, g)),
    Math.max(0, Math.min(255, b)),
  ];
}

async function createSyntheticTerrariumPng(
  width: number,
  height: number,
  elevFn: (px: number, py: number) => number,
): Promise<Uint8Array> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = encodeTerrariumRgb(elevFn(x, y));
      const idx = (y * width + x) * 3;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }
  const buf = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  return new Uint8Array(buf);
}

function buildOverpassFixture(originLat: number, originLon: number) {
  // 1 degree lat ~= 111320m -> 10m ~= 10 / 111320
  const dLat = 10 / 111320;
  const dLon = 10 / (111320 * Math.cos((originLat * Math.PI) / 180));
  return {
    elements: [
      // Building 1: explicit height "24 m"
      { type: 'node', id: 1, lat: originLat + dLat, lon: originLon + dLon },
      { type: 'node', id: 2, lat: originLat + dLat, lon: originLon + 3 * dLon },
      { type: 'node', id: 3, lat: originLat + 3 * dLat, lon: originLon + 3 * dLon },
      { type: 'node', id: 4, lat: originLat + 3 * dLat, lon: originLon + dLon },
      {
        type: 'way',
        id: 101,
        nodes: [1, 2, 3, 4, 1],
        tags: { building: 'commercial', height: '24 m', name: 'Civic Tower', 'building:colour': '#d8cfc4' },
      },
      // Building 2: levels * 3.2 (4 levels => 12.8m)
      { type: 'node', id: 11, lat: originLat - 3 * dLat, lon: originLon - 3 * dLon },
      { type: 'node', id: 12, lat: originLat - 3 * dLat, lon: originLon - dLon },
      { type: 'node', id: 13, lat: originLat - dLat, lon: originLon - dLon },
      { type: 'node', id: 14, lat: originLat - dLat, lon: originLon - 3 * dLon },
      {
        type: 'way',
        id: 102,
        nodes: [11, 12, 13, 14, 11],
        tags: { building: 'apartments', 'building:levels': '4', min_height: '1.5 m' },
      },
      // Building 3: residential default (6.4m)
      { type: 'node', id: 21, lat: originLat + 4 * dLat, lon: originLon - 3 * dLon },
      { type: 'node', id: 22, lat: originLat + 4 * dLat, lon: originLon - dLon },
      { type: 'node', id: 23, lat: originLat + 5 * dLat, lon: originLon - dLon },
      { type: 'node', id: 24, lat: originLat + 5 * dLat, lon: originLon - 3 * dLon },
      {
        type: 'way',
        id: 103,
        nodes: [21, 22, 23, 24, 21],
        tags: { building: 'house' },
      },
      // Degenerate collinear building (must be skipped cleanly)
      { type: 'node', id: 31, lat: originLat, lon: originLon },
      { type: 'node', id: 32, lat: originLat, lon: originLon + dLon },
      { type: 'node', id: 33, lat: originLat, lon: originLon + 2 * dLon },
      {
        type: 'way',
        id: 104,
        nodes: [31, 32, 33, 31],
        tags: { building: 'yes' },
      },
      // Road
      { type: 'node', id: 41, lat: originLat, lon: originLon - 5 * dLon },
      { type: 'node', id: 42, lat: originLat, lon: originLon + 5 * dLon },
      {
        type: 'way',
        id: 201,
        nodes: [41, 42],
        tags: { highway: 'primary', name: 'Main Ave' },
      },
      // Closed water basin
      { type: 'node', id: 51, lat: originLat - 4 * dLat, lon: originLon + 2 * dLon },
      { type: 'node', id: 52, lat: originLat - 4 * dLat, lon: originLon + 4 * dLon },
      { type: 'node', id: 53, lat: originLat - 5 * dLat, lon: originLon + 4 * dLon },
      { type: 'node', id: 54, lat: originLat - 5 * dLat, lon: originLon + 2 * dLon },
      {
        type: 'way',
        id: 301,
        nodes: [51, 52, 53, 54, 51],
        tags: { natural: 'water', name: 'Plaza Basin' },
      },
    ],
  };
}

describe('args.ts signed numbers & boolean flags', () => {
  it('parses negative and zero WGS84 coordinates and supports getSignedNumberFlag', () => {
    const parsed = parseArgv([
      'fetch-geo',
      '--lat',
      '-33.8568',
      '--lon',
      '-73.9857',
      '--offset',
      '-.5',
      '--zero',
      '0',
      '--fetch',
      '--auto-height',
      '--delight',
      '--estimate-normals',
      '--decal',
      '--ktx2',
      '--install-skill',
      '--force',
      '--json',
    ]);

    assert.equal(getSignedNumberFlag(parsed, 'lat'), -33.8568);
    assert.equal(getSignedNumberFlag(parsed.flags, 'lon'), -73.9857);
    assert.equal(getSignedNumberFlag(parsed, 'offset'), -0.5);
    assert.equal(getSignedNumberFlag(parsed, 'zero'), 0);
    assert.equal(getSignedNumberFlag(parsed, 'missing', 42), 42);
    assert.equal(getSignedNumberFlag(parsed, 'missing'), undefined);

    assert.equal(getBoolFlag(parsed.flags, 'fetch'), true);
    assert.equal(getBoolFlag(parsed.flags, 'auto-height'), true);
    assert.equal(getBoolFlag(parsed.flags, 'delight'), true);
    assert.equal(getBoolFlag(parsed.flags, 'estimate-normals'), true);
    assert.equal(getBoolFlag(parsed.flags, 'decal'), true);
    assert.equal(getBoolFlag(parsed.flags, 'ktx2'), true);
    assert.equal(getBoolFlag(parsed.flags, 'install-skill'), true);
    assert.equal(getBoolFlag(parsed.flags, 'force'), true);
    assert.equal(getBoolFlag(parsed.flags, 'json'), true);

    assert.throws(() => parseArgv(['fetch-geo', '--lat', '-notanumber']), /requires a value/i);
    assert.throws(() => parseArgv(['fetch-geo', '--lat']), /requires a value/i);
  });
});

describe('fetchGeo.ts GIS fetching, DEM resampling, and provider fallbacks', () => {
  it('parses OSM building heights, footprints, local tangent frame, and Terrarium elevation formula', () => {
    assert.equal(parseOsmBuildingHeight({ height: '24 m' }), 24);
    assert.equal(parseOsmBuildingHeight({ height: '18.5meters' }), 18.5);
    assert.equal(parseOsmBuildingHeight({ 'building:levels': '5' }), 16);
    assert.equal(parseOsmBuildingHeight({ building: 'house' }), 6.4);
    assert.equal(parseOsmBuildingHeight({ building: 'residential' }), 6.4);
    assert.equal(parseOsmBuildingHeight({ building: 'yes' }), 9.6);

    const [eastX, northZ] = latLonToLocalMeters(37.7759, -122.4184, 37.7749, -122.4194);
    assert.ok(eastX > 0, 'East longitude must map to +X');
    assert.ok(northZ < 0, 'North latitude must map to -Z');

    assert.ok(Math.abs(decodeTerrariumPixel(128, 0, 0) - 0) < 1e-6);
    assert.ok(Math.abs(decodeTerrariumPixel(128, 120, 128) - 120.5) < 1e-6);

    const overpass = buildOverpassFixture(37.7749, -122.4194);
    const parsed = parseOverpassGeoContext(overpass, { lat: 37.7749, lon: -122.4194 });
    assert.equal(parsed.buildings.length, 3, 'Degenerate collinear building should be filtered');
    assert.equal(parsed.buildings[0].heightMeters, 24);
    assert.equal(parsed.buildings[0].footprint.length, 4, 'Closing vertex must be stripped');
    assert.equal(parsed.buildings[1].heightMeters, 12.8);
    assert.equal(parsed.buildings[1].minHeightMeters, 1.5);
    assert.equal(parsed.buildings[2].heightMeters, 6.4);
    assert.equal(parsed.roads.length, 1);
    assert.equal(parsed.roads[0].widthMeters, 11);
    assert.equal(parsed.water.length, 1);
    assert.equal(parsed.water[0].closed, true);
  });

  it('fetches keyless OSM + Terrarium DEM, writes geo + manifest files, and passes stageblock doctor', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-fetch-geo-'));
    try {
      const lat = -33.8568;
      const lon = 151.2153;
      const overpassFixture = buildOverpassFixture(lat, lon);
      // North (py=0) higher (150m), South (py=255) lower (50m)
      const tilePng = await createSyntheticTerrariumPng(256, 256, (px, py) => 100 + (128 - py) * 0.25 + (px - 128) * 0.1);

      const fakeFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('overpass')) {
          return new Response(JSON.stringify(overpassFixture), { status: 200 });
        }
        if (url.includes('terrarium')) {
          return new Response(Buffer.from(tilePng), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      };

      const projectDir = path.join(tmpDir, 'proj');
      const outDir = path.join(projectDir, 'public', 'assets', 'geo');
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'geo-test', dependencies: { three: '0.174.0' } }),
      );

      const parsed = parseArgv([
        'fetch-geo',
        '--lat',
        String(lat),
        '--lon',
        String(lon),
        '--radius',
        '150',
        '--grid-size',
        '17',
        '--zoom',
        '14',
        '--out',
        outDir,
        '--name',
        'sydney_harbour',
        '--json',
      ]);

      const result = await runFetchGeoCommand(parsed, { fetchImpl: fakeFetch, env: {} });
      assert.equal(result.status, 'OK');
      assert.equal(result.activeProvider, 'osm');
      assert.equal(result.fallbackUsed, false);
      assert.equal(result.demProvider, 'terrarium');
      assert.equal(result.buildingCount, 3);
      assert.equal(result.roadCount, 1);
      assert.equal(result.waterCount, 1);
      assert.equal(result.manifest.type, 'geo');
      assert.equal(result.manifest.files.geo, 'sydney_harbour.geo.json');

      // Row-major [row=z][col=x]: center (row=8, col=8) must be 0
      assert.equal(result.data.dem.heightsMeters.length, 17 * 17);
      assert.ok(Math.abs(result.data.dem.heightsMeters[8 * 17 + 8]) < 1e-6);
      // North edge (row=0) must be higher than South edge (row=16)
      assert.ok(result.data.dem.heightsMeters[0 * 17 + 8] > result.data.dem.heightsMeters[16 * 17 + 8]);

      const diskGeo = JSON.parse(await fs.readFile(result.geoPath, 'utf8')) as GeoContextData;
      assert.equal(diskGeo.id, 'sydney_harbour');
      assert.equal(diskGeo.origin.lat, lat);

      // Verify doctor passes cleanly with geo manifest (no missing files, no errors)
      const doc = await runDoctor({ dir: projectDir });
      assert.equal(doc.assets.count, 1);
      assert.equal(doc.assets.missingFiles.length, 0);
      assert.equal(doc.assets.manifests[0].type, 'geo');
      assert.notEqual(doc.status, 'ERROR');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('probes Google 3D Tiles and Cesium Ion without persisting raw secrets, and falls back cleanly when missing or failing', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-fetch-geo-3dtiles-'));
    try {
      const lat = 40.7484;
      const lon = -73.9857;
      const overpassFixture = buildOverpassFixture(lat, lon);
      const secretGoogleKey = 'AIzaSySUPERSECRETKEY123456';
      const secretCesiumToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.SECRET';

      // 1) Missing keys -> clean fallback to OSM + DEM
      const noKeyRes = await fetchGeo({
        lat,
        lon,
        outDir: path.join(tmpDir, 'nokey'),
        name: 'nokey',
        provider: 'google-3dtiles',
        demProvider: 'flat',
        env: {},
        fetchImpl: async () => new Response(JSON.stringify(overpassFixture), { status: 200 }),
      });
      assert.equal(noKeyRes.activeProvider, 'osm');
      assert.equal(noKeyRes.fallbackUsed, true);
      assert.ok((noKeyRes.warnings?.length ?? 0) > 0);
      assert.equal(noKeyRes.demProvider, 'flat');

      const noCesiumRes = await fetchGeo({
        lat,
        lon,
        outDir: path.join(tmpDir, 'nocesium'),
        name: 'nocesium',
        provider: 'cesium-ion',
        demProvider: 'flat',
        env: {},
        fetchImpl: async () => new Response(JSON.stringify(overpassFixture), { status: 200 }),
      });
      assert.equal(noCesiumRes.activeProvider, 'osm');
      assert.equal(noCesiumRes.fallbackUsed, true);
      assert.ok((noCesiumRes.warnings?.length ?? 0) > 0);

      // 2) Google 3D Tiles valid probe -> secret never persisted to disk
      const googleOutDir = path.join(tmpDir, 'google');
      const googleRes = await fetchGeo({
        lat,
        lon,
        outDir: googleOutDir,
        name: 'empire_google',
        provider: 'auto',
        demProvider: 'open-elevation',
        gridSize: 10, // even gridSize test
        env: { GOOGLE_3D_TILES_API_KEY: secretGoogleKey },
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://tile.googleapis.com/')) {
            assert.ok(url.includes(encodeURIComponent(secretGoogleKey)));
            return new Response(JSON.stringify({ asset: { version: '1.1' } }), { status: 200 });
          }
          if (url.includes('open-elevation')) {
            const body = JSON.parse(String(init?.body)) as { locations: unknown[] };
            return new Response(
              JSON.stringify({
                results: body.locations.map((_, idx) => ({ elevation: 20 + idx * 0.5 })),
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify(overpassFixture), { status: 200 });
        },
      });
      assert.equal(googleRes.activeProvider, 'google-3dtiles');
      assert.equal(googleRes.fallbackUsed, false);
      assert.equal(googleRes.data.tiles3d?.validated, true);
      assert.equal(googleRes.data.tiles3d?.rootUrl, 'https://tile.googleapis.com/v1/3dtiles/root.json');
      assert.equal(googleRes.demProvider, 'open-elevation');

      const googleGeoText = await fs.readFile(googleRes.geoPath, 'utf8');
      const googleManifestText = await fs.readFile(googleRes.manifestPath, 'utf8');
      assert.ok(!googleGeoText.includes(secretGoogleKey), 'Raw Google API key leaked to .geo.json');
      assert.ok(!googleManifestText.includes(secretGoogleKey), 'Raw Google API key leaked to .manifest.json');

      // 3) Cesium Ion valid probe -> bearer token & query token stripped
      const cesiumOutDir = path.join(tmpDir, 'cesium');
      const cesiumRes = await fetchGeo({
        lat,
        lon,
        outDir: cesiumOutDir,
        name: 'empire_cesium',
        provider: 'cesium-ion',
        demProvider: 'flat',
        cesiumAssetId: 2275207,
        env: { CESIUM_ION_TOKEN: secretCesiumToken },
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://api.cesium.com/')) {
            const headers = init?.headers as Record<string, string>;
            assert.equal(headers.Authorization, `Bearer ${secretCesiumToken}`);
            return new Response(
              JSON.stringify({
                url: `https://assets.ion.cesium.com/2275207/tileset.json?accessToken=${secretCesiumToken}`,
                attributions: [{ html: 'Google 3D Tiles' }],
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify(overpassFixture), { status: 200 });
        },
      });
      assert.equal(cesiumRes.activeProvider, 'cesium-ion');
      assert.equal(cesiumRes.data.tiles3d?.validated, true);
      assert.equal(
        cesiumRes.data.tiles3d?.rootUrl,
        'https://assets.ion.cesium.com/2275207/tileset.json',
      );
      const cesiumGeoText = await fs.readFile(cesiumRes.geoPath, 'utf8');
      assert.ok(!cesiumGeoText.includes(secretCesiumToken), 'Raw Cesium token leaked to .geo.json');

      // 4) Failed 3D Tiles probe + failed Overpass + failed DEM -> graceful fallback-flat without throwing
      const failRes = await fetchGeo({
        lat,
        lon,
        outDir: path.join(tmpDir, 'fail_probe'),
        name: 'fail_probe',
        provider: 'google-3dtiles',
        demProvider: 'terrarium',
        env: { GOOGLE_3D_TILES_API_KEY: secretGoogleKey },
        fetchImpl: async () => new Response('Forbidden', { status: 403 }),
      });
      assert.equal(failRes.activeProvider, 'osm');
      assert.equal(failRes.fallbackUsed, true);
      assert.equal(failRes.data.tiles3d?.validated, false);
      assert.equal(failRes.demProvider, 'fallback-flat');
      assert.equal(failRes.buildingCount, 0);
      assert.ok((failRes.warnings?.length ?? 0) >= 3);
      const failGeoText = await fs.readFile(failRes.geoPath, 'utf8');
      assert.ok(!failGeoText.includes(secretGoogleKey));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('registry/blocks/tiles.ts Stage Kit module', () => {
  let tmpDir = '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let THREE: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tiles: any;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-tiles-block-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-tiles-harness', private: true, type: 'module' }) + '\n',
    );

    const source = await fs.readFile(TILES_TS_PATH, 'utf8');
    // Verify zero external dependencies invariant
    const pre = ts.preProcessFile(source, true, true);
    for (const imp of pre.importedFiles) {
      const ok = imp.fileName === 'three' || imp.fileName.startsWith('./');
      assert.ok(ok, `tiles.ts must not import external dependency "${imp.fileName}"`);
      assert.ok(!imp.fileName.includes('assets'), 'tiles.ts must not import ./assets');
    }

    const transpiled = ts.transpileModule(source, {
      fileName: 'tiles.ts',
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        strict: true,
      },
    });
    const diagErrors = (transpiled.diagnostics ?? []).filter(
      (d) => d.category === ts.DiagnosticCategory.Error,
    );
    assert.equal(diagErrors.length, 0, `tiles.ts TS errors: ${JSON.stringify(diagErrors)}`);

    const outJs = path.join(tmpDir, 'tiles.mjs');
    await fs.writeFile(outJs, transpiled.outputText, 'utf8');
    THREE = await import(
      pathToFileURL(path.join(tmpDir, 'node_modules', 'three', 'build', 'three.module.js')).href
    );
    tiles = await import(pathToFileURL(outJs).href);
  });

  after(async () => {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('buildGeoTerrainGeometry creates valid indexed terrain with +Y upward normals', () => {
    const dem = {
      provider: 'terrarium',
      gridSize: 5,
      extentMeters: 40,
      minElevationMeters: 0,
      maxElevationMeters: 4,
      originElevationMeters: 100,
      heightsMeters: [
        2, 2, 2, 2, 2,
        1, 1, 1, 1, 1,
        0, 0, 0, 0, 0,
        -1, -1, -1, -1, -1,
        -2, -2, -2, -2, -2,
      ],
    };
    const geo = tiles.buildGeoTerrainGeometry(dem);
    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const idx = geo.getIndex();
    assert.ok(pos && norm && uv && idx);
    assert.equal(pos.count, 25);
    assert.equal(idx.count, 4 * 4 * 6);

    // Every triangle winding normal must have positive +Y component
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const triN = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) {
      a.fromBufferAttribute(pos, idx.getX(t));
      b.fromBufferAttribute(pos, idx.getX(t + 1));
      c.fromBufferAttribute(pos, idx.getX(t + 2));
      e1.subVectors(b, a);
      e2.subVectors(c, a);
      triN.crossVectors(e1, e2).normalize();
      assert.ok(triN.y > 0.5, `Expected upward terrain triangle normal, got y=${triN.y}`);
    }
    geo.dispose();
  });

  it('buildBuildingGeometry enforces positive outward winding for CW & CCW footprints and guards degenerate polygons', () => {
    // Degenerate <3 vertices & collinear zero-area footprints
    const emptySmall = tiles.buildBuildingGeometry([[0, 0], [5, 0]], 10);
    assert.ok(emptySmall.getIndex() !== null);
    assert.equal(emptySmall.getAttribute('position').count, 0);
    emptySmall.dispose();

    const emptyCollinear = tiles.buildBuildingGeometry([[0, 0], [5, 0], [10, 0]], 10);
    assert.ok(emptyCollinear.getIndex() !== null);
    assert.equal(emptyCollinear.getAttribute('position').count, 0);
    emptyCollinear.dispose();

    const footprints: Array<{ label: string; pts: Array<[number, number]> }> = [
      {
        label: 'CCW L-shape',
        pts: [
          [-6, -6],
          [6, -6],
          [6, 0],
          [0, 0],
          [0, 6],
          [-6, 6],
        ],
      },
      {
        label: 'CW L-shape',
        pts: [
          [-6, 6],
          [0, 6],
          [0, 0],
          [6, 0],
          [6, -6],
          [-6, -6],
        ],
      },
    ];

    for (const { label, pts } of footprints) {
      const geo = tiles.buildBuildingGeometry(pts, 15, 1, 2);
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      const uv = geo.getAttribute('uv');
      const idx = geo.getIndex();
      assert.ok(pos && norm && uv && idx, `${label}: missing attributes or index`);
      assert.ok(pos.count > 0 && idx.count >= 12);

      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      const p2 = new THREE.Vector3();
      const n0 = new THREE.Vector3();
      const n1 = new THREE.Vector3();
      const n2 = new THREE.Vector3();
      const e1 = new THREE.Vector3();
      const e2 = new THREE.Vector3();
      const triN = new THREE.Vector3();

      let roofTris = 0;
      let floorTris = 0;
      let wallTris = 0;

      for (let t = 0; t < idx.count; t += 3) {
        const i0 = idx.getX(t);
        const i1 = idx.getX(t + 1);
        const i2 = idx.getX(t + 2);
        p0.fromBufferAttribute(pos, i0);
        p1.fromBufferAttribute(pos, i1);
        p2.fromBufferAttribute(pos, i2);
        n0.fromBufferAttribute(norm, i0);
        n1.fromBufferAttribute(norm, i1);
        n2.fromBufferAttribute(norm, i2);

        e1.subVectors(p1, p0);
        e2.subVectors(p2, p0);
        triN.crossVectors(e1, e2).normalize();

        assert.ok(
          triN.dot(n0) > 0.99 && triN.dot(n1) > 0.99 && triN.dot(n2) > 0.99,
          `${label}: triangle ${t / 3} winding opposes vertex normal (triN=${triN.toArray()}, n0=${n0.toArray()})`,
        );

        if (n0.y > 0.9) roofTris++;
        else if (n0.y < -0.9) floorTris++;
        else wallTris++;
      }

      assert.ok(roofTris >= 4, `${label}: expected roof triangles`);
      assert.ok(floorTris >= 4, `${label}: expected floor triangles`);
      assert.ok(wallTris >= 12, `${label}: expected wall triangles`);
      geo.dispose();
    }
  });

  it('createGeoContext tags groups properly, interpolates elevation, and grounds objects', () => {
    const data: GeoContextData = {
      version: 1,
      id: 'plaza',
      origin: { lat: 37.7749, lon: -122.4194, radiusMeters: 20, elevationMeters: 10 },
      activeProvider: 'osm',
      fallbackUsed: false,
      dem: {
        provider: 'terrarium',
        gridSize: 3,
        extentMeters: 40,
        minElevationMeters: 10,
        maxElevationMeters: 14,
        originElevationMeters: 12,
        heightsMeters: [
          0, 0, 2,
          0, 0, 2,
          -2, -2, 0,
        ],
      },
      buildings: [
        {
          id: 'b1',
          name: 'Hall',
          footprint: [[-10, -10], [-4, -10], [-4, -4], [-10, -4]],
          centroid: [-7, -7],
          heightMeters: 12,
          minHeightMeters: 0,
        },
        {
          id: 'b2',
          name: 'Annex',
          footprint: [[-3, -10], [2, -10], [2, -4], [-3, -4]],
          centroid: [-0.5, -7],
          heightMeters: 8,
          minHeightMeters: 0,
        },
      ],
      roads: [
        {
          id: 'r1',
          highway: 'residential',
          points: [[-15, 5], [0, 5], [15, 5]],
          widthMeters: 6,
        },
      ],
      water: [],
    };

    const ctx = tiles.createGeoContext(data);
    assert.deepEqual(ctx.terrainMesh.userData.stageblock, { role: 'terrain' });
    assert.deepEqual(ctx.buildingsGroup.userData.stageblock, {
      role: 'support',
      allowOverlap: true,
      relation: { kind: 'embeddedIn', targetName: 'plaza_terrain', depth: 0.5 },
    });
    assert.equal(ctx.buildingsGroup.children.length, 2);
    for (const child of ctx.buildingsGroup.children) {
      assert.equal(
        child.userData.stageblock,
        undefined,
        'Individual building meshes must NOT carry userData.stageblock',
      );
    }
    assert.deepEqual(ctx.roadsGroup.userData.stageblock, {
      role: 'terrain',
      excludeFromGtao: true,
      allowOverlap: true,
      allowFloat: true,
    });

    // Bilinear sampleElevation check at (10, 0) -> midpoint between col=1 (0) and col=2 (2) = 1.0
    assert.ok(Math.abs(ctx.sampleElevation(10, 0) - 1.0) < 1e-6);

    const monument = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 2));
    // BoxGeometry is centered at y=0 (min.y = -2), grounding at (10, 0) with sink=0.25 puts min.y = 0.75
    ctx.groundObject(monument, 10, 0, 0.25);
    const box = new THREE.Box3().setFromObject(monument);
    assert.ok(Math.abs(box.min.y - 0.75) < 1e-5, `Expected grounded min.y=0.75, got ${box.min.y}`);

    monument.geometry.dispose();
    ctx.dispose();
  });

  it('loadGeoContext loads manifest URLs and live keyless OSM + portable DecompressionStream Terrarium PNG', async () => {
    const lat = 48.8566;
    const lon = 2.3522;
    const overpassFixture = buildOverpassFixture(lat, lon);
    const pngBytes = await createSyntheticTerrariumPng(64, 64, (px, py) => 80 + (py / 63) * 10 + (px / 63) * 5);

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://example.test/assets/paris.manifest.json') {
        return new Response(
          JSON.stringify({
            id: 'paris',
            type: 'geo',
            files: { geo: 'paris.geo.json' },
            metrics: { totalBytes: 100 },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://example.test/assets/paris.geo.json') {
        const geoData: GeoContextData = {
          version: 1,
          id: 'paris',
          origin: { lat, lon, radiusMeters: 100, elevationMeters: 35 },
          activeProvider: 'osm',
          fallbackUsed: false,
          dem: {
            provider: 'flat',
            gridSize: 9,
            extentMeters: 200,
            minElevationMeters: 0,
            maxElevationMeters: 0,
            originElevationMeters: 0,
            heightsMeters: new Array(81).fill(0),
          },
          buildings: [],
          roads: [],
          water: [],
        };
        return new Response(JSON.stringify(geoData), { status: 200 });
      }
      if (url.includes('overpass')) {
        return new Response(JSON.stringify(overpassFixture), { status: 200 });
      }
      if (url.includes('terrarium')) {
        return new Response(Buffer.from(pngBytes), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    // 1) Manifest URL loading
    const manifestCtx = await tiles.loadGeoContext({
      url: 'https://example.test/assets/paris.manifest.json',
      fetchImpl: fakeFetch,
    });
    assert.equal(manifestCtx.data.id, 'paris');
    manifestCtx.dispose();

    // 2) Live keyless OSM + portable PNG decoder (DecompressionStream('deflate')) + missing-key fallback
    const liveCtx = await tiles.loadGeoContext({
      lat,
      lon,
      radiusMeters: 120,
      gridSize: 11,
      zoom: 14,
      provider: 'google-3dtiles', // no googleApiKey -> clean fallback
      fetchImpl: fakeFetch,
    });
    assert.equal(liveCtx.data.activeProvider, 'osm');
    assert.equal(liveCtx.data.fallbackUsed, true);
    assert.equal(liveCtx.data.dem.provider, 'terrarium');
    assert.ok(liveCtx.data.dem.maxElevationMeters > liveCtx.data.dem.minElevationMeters);
    assert.equal(liveCtx.buildingsGroup.children.length, 3);
    assert.equal(liveCtx.roadsGroup.children.length, 1);
    liveCtx.dispose();
  });

  it('regression: loadGeoContext redacts secrets in probe error warnings and rejects gridSize < 2', async () => {
    const secretGoogleKey = 'AIzaSySECRET_LEAK_GUARD_999';
    const secretCesiumToken = 'eyJhbGciOiJIUzI1NiJ9.CESIUM_SECRET_GUARD';

    const throwingGoogleFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('tile.googleapis.com')) {
        throw new Error(`request to ${url} failed`);
      }
      if (url.includes('overpass')) {
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const googleCtx = await tiles.loadGeoContext({
      lat: 35,
      lon: 139,
      radiusMeters: 100,
      gridSize: 9,
      provider: 'google-3dtiles',
      demProvider: 'flat',
      googleApiKey: secretGoogleKey,
      fetchImpl: throwingGoogleFetch,
    });
    assert.equal(googleCtx.data.activeProvider, 'osm');
    assert.equal(googleCtx.data.fallbackUsed, true);
    assert.ok((googleCtx.data.warnings?.length ?? 0) >= 1);
    const googleWarningsJoined = (googleCtx.data.warnings ?? []).join('\n');
    assert.ok(!googleWarningsJoined.includes(secretGoogleKey), 'Google API key leaked into warnings');
    assert.ok(googleWarningsJoined.includes('REDACTED'));
    googleCtx.dispose();

    const throwingCesiumFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('api.cesium.com')) {
        throw new Error(`fetch failed for ${url}?accessToken=${secretCesiumToken} with ${secretCesiumToken}`);
      }
      if (url.includes('overpass')) {
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const cesiumCtx = await tiles.loadGeoContext({
      lat: 35,
      lon: 139,
      radiusMeters: 100,
      gridSize: 9,
      provider: 'cesium-ion',
      demProvider: 'flat',
      cesiumToken: secretCesiumToken,
      fetchImpl: throwingCesiumFetch,
    });
    assert.equal(cesiumCtx.data.activeProvider, 'osm');
    assert.equal(cesiumCtx.data.fallbackUsed, true);
    const cesiumWarningsJoined = (cesiumCtx.data.warnings ?? []).join('\n');
    assert.ok(!cesiumWarningsJoined.includes(secretCesiumToken), 'Cesium token leaked into warnings');
    assert.ok(cesiumWarningsJoined.includes('REDACTED'));
    cesiumCtx.dispose();

    await assert.rejects(
      tiles.loadGeoContext({
        lat: 35,
        lon: 139,
        radiusMeters: 100,
        gridSize: 1,
        demProvider: 'terrarium',
        fetchImpl: async () => new Response('{}', { status: 200 }),
      }),
      /Invalid gridSize/i,
    );

    await assert.rejects(
      tiles.loadGeoContext({
        lat: 35,
        lon: 139,
        radiusMeters: 0,
        gridSize: 9,
        demProvider: 'flat',
        fetchImpl: async () => new Response('{}', { status: 200 }),
      }),
      /Invalid radiusMeters/i,
    );

    assert.throws(
      () =>
        tiles.buildGeoTerrainGeometry({
          provider: 'flat',
          gridSize: 1,
          extentMeters: 100,
          minElevationMeters: 0,
          maxElevationMeters: 0,
          originElevationMeters: 0,
          heightsMeters: [0],
        }),
      /Invalid dem\.gridSize/i,
    );
  });
});
