import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

export interface PreviewServerOptions {
  /** Target `.stageblock.json`, `.glb`/`.gltf`, built `dist/` folder, or Stageblock project dir. */
  target: string;
  /** Port to listen on (`0` picks any available ephemeral port; default `4180`). */
  port?: number;
  /** Bind host (default `'127.0.0.1'`). */
  host?: string;
}

export type PreviewTargetKind = 'dist-dir' | 'scene-spec' | 'glb-model';

export interface PreviewServerHandle {
  server: http.Server;
  url: string;
  port: number;
  target: string;
  kind: PreviewTargetKind;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
};

function buildAutoViewerHtml(kind: 'scene-spec' | 'glb-model', filename: string): string {
  const safeName = filename.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Stageblock Preview — ${safeName}</title>
  <style>
    html,body,#app{margin:0;width:100%;height:100%;overflow:hidden;background:#0f141d;color:#e6edf7;font-family:system-ui,sans-serif;}
    #hud{position:fixed;top:12px;left:12px;padding:8px 12px;border-radius:8px;background:rgba(15,20,29,0.82);border:1px solid rgba(148,163,184,0.28);font-size:12px;z-index:10;}
  </style>
  <script type="importmap">
  {"imports":{"three":"https://unpkg.com/three@0.174.0/build/three.module.js","three/addons/":"https://unpkg.com/three@0.174.0/examples/jsm/"}}
  </script>
</head>
<body>
  <div id="hud">Stageblock Instant Preview · <strong>${safeName}</strong></div>
  <div id="app"></div>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
    const app = document.getElementById('app');
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    app.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#141b26');
    const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 500);
    camera.position.set(6, 4, 8);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    scene.add(new THREE.HemisphereLight(0xc2daff, 0x2b2622, 1.0));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(8, 14, 10);
    scene.add(sun);
    const root = new THREE.Group();
    scene.add(root);
    if (${JSON.stringify(kind)} === 'glb-model') {
      const loader = new GLTFLoader();
      loader.load('/__preview_target__', (gltf) => {
        root.add(gltf.scene);
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const r = Math.max(size.length() * 0.5, 1);
        camera.position.set(center.x + r * 1.6, center.y + r * 0.9, center.z + r * 1.8);
        controls.target.copy(center);
        controls.update();
      });
    } else {
      const spec = await fetch('/__preview_target__').then((r) => r.json());
      for (const e of (spec.entities || [])) {
        const geo = e.kind === 'sphere'
          ? new THREE.SphereGeometry(e.radius ?? 0.6, 24, 18)
          : new THREE.BoxGeometry(e.size?.[0] ?? e.width ?? 1, e.size?.[1] ?? e.height ?? 1, e.size?.[2] ?? e.depth ?? 1);
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: e.material?.color ?? '#8ba3be', roughness: 0.62 }));
        if (Array.isArray(e.position)) mesh.position.set(...e.position);
        root.add(mesh);
      }
    }
    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
    (function loop() { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();
  </script>
</body>
</html>`;
}

/**
 * Starts a zero-config local preview HTTP server for any `.stageblock.json`, `.glb`/`.gltf`,
 * built `dist/` folder, or Stageblock project directory — with built-in `POST /__stageblock/patch`
 * persistence so the Director Studio overlay can write live edits straight back to disk.
 */
export async function startPreviewServer(opts: PreviewServerOptions): Promise<PreviewServerHandle> {
  const absTarget = path.resolve(opts.target);
  const stat = await fs.stat(absTarget);

  let kind: PreviewTargetKind;
  let serveRoot: string;
  let singleFilePath: string | null = null;
  let patchBaseDir: string;

  if (stat.isDirectory()) {
    const distCandidate = path.join(absTarget, 'dist', 'index.html');
    const directIndex = path.join(absTarget, 'index.html');
    const specCandidate = path.join(absTarget, 'scene.stageblock.json');
    if (await fs.access(distCandidate).then(() => true).catch(() => false)) {
      kind = 'dist-dir';
      serveRoot = path.join(absTarget, 'dist');
      patchBaseDir = absTarget;
    } else if (await fs.access(directIndex).then(() => true).catch(() => false)) {
      kind = 'dist-dir';
      serveRoot = absTarget;
      patchBaseDir = absTarget;
    } else if (await fs.access(specCandidate).then(() => true).catch(() => false)) {
      kind = 'scene-spec';
      serveRoot = absTarget;
      singleFilePath = specCandidate;
      patchBaseDir = absTarget;
    } else {
      throw new Error(
        `Directory "${absTarget}" has no dist/index.html, index.html, or scene.stageblock.json to preview.`,
      );
    }
  } else {
    const ext = path.extname(absTarget).toLowerCase();
    serveRoot = path.dirname(absTarget);
    singleFilePath = absTarget;
    patchBaseDir = path.dirname(absTarget);
    if (ext === '.glb' || ext === '.gltf') {
      kind = 'glb-model';
    } else if (ext === '.json') {
      kind = 'scene-spec';
    } else if (ext === '.html') {
      kind = 'dist-dir';
    } else {
      throw new Error(`Unsupported preview file "${absTarget}". Expected .json, .glb, .gltf, .html, or a directory.`);
    }
  }

  const host = opts.host ?? '127.0.0.1';
  const reqPort = opts.port ?? 4180;

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url ?? '/', `http://${host}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Bi-directional Director Studio live patch persistence endpoint
    if (req.method === 'POST' && pathname === '/__stageblock/patch') {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(body) as unknown;
        const outFile = path.join(patchBaseDir, '.stageblock', 'studio.patch.json');
        await fs.mkdir(path.dirname(outFile), { recursive: true });
        await fs.writeFile(outFile, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK', writtenPath: outFile }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ERROR', error: String(err) }));
      }
      return;
    }

    if (singleFilePath && (kind === 'glb-model' || kind === 'scene-spec')) {
      if (pathname === '/' || pathname === '/index.html') {
        const html = buildAutoViewerHtml(kind, path.basename(singleFilePath));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (pathname === '/__preview_target__') {
        const data = await fs.readFile(singleFilePath);
        const ext = path.extname(singleFilePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        res.end(data);
        return;
      }
    }

    const relPath =
      pathname === '/'
        ? singleFilePath && path.extname(singleFilePath).toLowerCase() === '.html'
          ? path.basename(singleFilePath)
          : 'index.html'
        : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(serveRoot, relPath);
    if (!resolved.startsWith(path.resolve(serveRoot))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const data = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(reqPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : reqPort;
  const url = `http://${host}:${actualPort}/`;

  return {
    server,
    url,
    port: actualPort,
    target: absTarget,
    kind,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
