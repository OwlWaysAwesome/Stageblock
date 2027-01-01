import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { assertContainedPath, isLoopbackHostname } from './security.js';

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
  const safeName = filename
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
    import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
    RectAreaLightUniformsLib.init();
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

    function makeMat(m, matMap) {
      if (typeof m === 'string' && matMap.has(m)) return matMap.get(m);
      const src = m && typeof m === 'object' ? m : {};
      const side = src.side === 'double' ? THREE.DoubleSide : src.side === 'back' ? THREE.BackSide : THREE.FrontSide;
      const opacity = typeof src.opacity === 'number' ? src.opacity : 1;
      const matOpts = {
        color: src.color ?? '#8ba3be',
        roughness: src.roughness ?? 0.62,
        metalness: src.metalness ?? 0.08,
        side,
        opacity,
        transparent: Boolean(src.transparent || opacity < 0.999),
      };
      if (src.emissive !== undefined) {
        matOpts.emissive = new THREE.Color(src.emissive);
        matOpts.emissiveIntensity = typeof src.emissiveIntensity === 'number' ? src.emissiveIntensity : 1;
      }
      return new THREE.MeshStandardMaterial(matOpts);
    }

    function applyTransform(obj, e) {
      if (e.name) obj.name = e.name;
      if (Array.isArray(e.position)) obj.position.set(e.position[0] ?? 0, e.position[1] ?? 0, e.position[2] ?? 0);
      if (Array.isArray(e.rotation)) {
        if (e.rotation.length === 4) obj.quaternion.set(e.rotation[0], e.rotation[1], e.rotation[2], e.rotation[3]);
        else obj.rotation.set(e.rotation[0] ?? 0, e.rotation[1] ?? 0, e.rotation[2] ?? 0);
      }
      if (typeof e.scale === 'number') obj.scale.setScalar(e.scale);
      else if (Array.isArray(e.scale)) obj.scale.set(e.scale[0] ?? 1, e.scale[1] ?? 1, e.scale[2] ?? 1);
      if (typeof e.visible === 'boolean') obj.visible = e.visible;
    }

    function buildEntityObj(e, matMap) {
      const p = e.params || {};
      const matRef = e.materialRef ?? (typeof e.material === 'string' ? e.material : undefined);
      const mat = matRef && matMap.has(matRef) ? matMap.get(matRef) : makeMat(e.material, matMap);
      let obj;
      if (e.kind === 'group') {
        obj = new THREE.Group();
      } else if (e.kind === 'area-light') {
        const g = new THREE.Group();
        const w = p.width ?? e.width ?? 2.4, h = p.height ?? e.height ?? 1.2;
        const col = new THREE.Color(p.color ?? '#fff4e6');
        const light = new THREE.RectAreaLight(col, p.intensity ?? 4.5, w, h);
        g.add(light);
        if (p.showPanel !== false) {
          const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: '#111', emissive: col, emissiveIntensity: p.panelEmissiveIntensity ?? 2.4, side: THREE.DoubleSide }));
          panel.rotation.y = Math.PI;
          panel.position.z = 0.008;
          g.add(panel);
        }
        obj = g;
      } else if (e.kind === 'wall') {
        const w = p.width ?? e.width ?? 6, h = p.height ?? e.height ?? 3.2, t = p.thickness ?? p.depth ?? e.depth ?? 0.25;
        const s = new THREE.Shape();
        s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath();
        for (const op of (p.openings || [])) {
          const ow = Math.min(Math.max(Number(op.width ?? 1.2), 0.15), Math.max(0.15, w - 0.12));
          const oy = Math.min(Math.max(0.002, Number(op.y ?? (op.kind === 'door' ? 0.002 : 0.95))), Math.max(0.002, h - 0.2));
          const oh = Math.min(Math.max(Number(op.height ?? 1.4), 0.15), Math.max(0.15, h - oy - 0.05));
          const maxOx = Math.max(0, w / 2 - ow / 2 - 0.06);
          const ox = Math.max(-maxOx, Math.min(maxOx, Number(op.x ?? 0)));
          const hole = new THREE.Path();
          hole.moveTo(ox - ow / 2, oy); hole.lineTo(ox + ow / 2, oy); hole.lineTo(ox + ow / 2, oy + oh); hole.lineTo(ox - ow / 2, oy + oh); hole.closePath();
          s.holes.push(hole);
        }
        const geo = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
        geo.translate(0, 0, -t / 2);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'staircase') {
        const g = new THREE.Group();
        const w = p.width ?? e.width ?? 1.2, h = p.height ?? e.height ?? 2.4;
        const steps = Math.max(2, Math.round(p.steps ?? Math.ceil(h / 0.18)));
        const run = p.run ?? h * 1.45, rise = h / steps, tread = run / steps;
        for (let i = 0; i < steps; i++) {
          const sh = (i + 1) * rise;
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, sh, tread + 0.01), mat);
          m.position.set(0, sh / 2, (i + 0.5) * tread);
          g.add(m);
        }
        obj = g;
      } else if (e.kind === 'column') {
        const h = p.height ?? e.height ?? 4, r = p.radius ?? e.radius ?? 0.28;
        const geo = new THREE.CylinderGeometry(r * 0.88, r, h, 24);
        geo.translate(0, h / 2, 0);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'roof') {
        const oh = p.overhang ?? 0.35;
        const w = (p.width ?? e.width ?? 6) + oh * 2, d = (p.depth ?? e.depth ?? 8) + oh * 2, h = p.height ?? e.height ?? 2;
        const s = new THREE.Shape();
        s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
        const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
        geo.translate(0, 0, -d / 2);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'pipe') {
        const rawPts = Array.isArray(p.points) && p.points.length >= 2 ? p.points : [[0, 0, 0], [2, 0, 0]];
        const pts = rawPts.map((v) => new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0));
        const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 10), p.radius ?? e.radius ?? 0.05, 10, false);
        obj = new THREE.Mesh(geo, mat);
      } else {
        const sz = Array.isArray(p.size) ? p.size : Array.isArray(e.size) ? e.size : null;
        let geo;
        if (e.kind === 'sphere') geo = new THREE.SphereGeometry(p.radius ?? e.radius ?? 0.6, 24, 18);
        else if (e.kind === 'cylinder') geo = new THREE.CylinderGeometry(p.radiusTop ?? p.radius ?? e.radius ?? 0.5, p.radiusBottom ?? p.radius ?? e.radius ?? 0.5, p.height ?? e.height ?? 1.5, 24);
        else if (e.kind === 'plane') { geo = new THREE.PlaneGeometry(sz?.[0] ?? p.width ?? e.width ?? 20, sz?.[2] ?? sz?.[1] ?? p.depth ?? e.depth ?? 20); geo.rotateX(-Math.PI / 2); }
        else geo = new THREE.BoxGeometry(sz?.[0] ?? p.width ?? e.width ?? 1, sz?.[1] ?? p.height ?? e.height ?? 1, sz?.[2] ?? p.depth ?? e.depth ?? 1);
        obj = new THREE.Mesh(geo, mat);
      }
      applyTransform(obj, e);
      if (Array.isArray(e.children)) {
        for (const ch of e.children) obj.add(buildEntityObj(ch, matMap));
      }
      return obj;
    }

    const matMap = new Map();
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
      if (typeof spec.stage?.exposure === 'number') renderer.toneMappingExposure = spec.stage.exposure;
      if (spec.stage?.background) scene.background = new THREE.Color(spec.stage.background);
      if (spec.camera) {
        if (Array.isArray(spec.camera.position)) camera.position.set(...spec.camera.position);
        if (typeof spec.camera.fov === 'number') { camera.fov = spec.camera.fov; camera.updateProjectionMatrix(); }
        if (Array.isArray(spec.camera.target)) { controls.target.set(...spec.camera.target); controls.update(); }
      }
      for (const [k, m] of Object.entries(spec.materials || {})) {
        matMap.set(k, makeMat(m, matMap));
      }
      for (const e of (spec.entities || [])) {
        root.add(buildEntityObj(e, matMap));
      }
    }

    // Live zero-reload SSE hot-patch subscription
    if (typeof EventSource === 'function') {
      const es = new EventSource('/__stageblock/events');
      es.addEventListener('patch', (ev) => {
        try {
          const delta = JSON.parse(ev.data);
          if (typeof delta.stage?.exposure === 'number') renderer.toneMappingExposure = delta.stage.exposure;
          if (delta.stage?.background !== undefined) {
            scene.background = delta.stage.background ? new THREE.Color(delta.stage.background) : new THREE.Color('#0c1018');
          }
          if (delta.camera) {
            if (Array.isArray(delta.camera.position)) camera.position.set(...delta.camera.position);
            if (typeof delta.camera.fov === 'number') { camera.fov = delta.camera.fov; camera.updateProjectionMatrix(); }
            if (Array.isArray(delta.camera.target)) { controls.target.set(...delta.camera.target); controls.update(); }
          }
          for (const [mk, md] of Object.entries(delta.materials || {})) {
            const m = matMap.get(mk);
            if (!m) continue;
            if (md.color !== undefined) m.color.set(md.color);
            if (typeof md.roughness === 'number') m.roughness = md.roughness;
            if (typeof md.metalness === 'number') m.metalness = md.metalness;
            if (md.emissive !== undefined) m.emissive.set(md.emissive);
            if (typeof md.emissiveIntensity === 'number') m.emissiveIntensity = md.emissiveIntensity;
            if (typeof md.opacity === 'number') { m.opacity = md.opacity; m.transparent = md.opacity < 0.999 || Boolean(md.transparent); }
            m.needsUpdate = true;
          }
          for (const [name, ed] of Object.entries(delta.entities || {})) {
            const obj = scene.getObjectByName(name);
            if (!obj) continue;
            if (Array.isArray(ed.position)) obj.position.set(...ed.position);
            if (Array.isArray(ed.rotation)) {
              if (ed.rotation.length === 4) obj.quaternion.set(...ed.rotation);
              else obj.rotation.set(...ed.rotation);
            }
            if (typeof ed.scale === 'number') obj.scale.setScalar(ed.scale);
            else if (Array.isArray(ed.scale)) obj.scale.set(...ed.scale);
            if (typeof ed.visible === 'boolean') obj.visible = ed.visible;
          }
        } catch {}
      });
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

const MAX_PATCH_BODY_BYTES = 2 * 1024 * 1024;

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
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
  const sseClients = new Set<http.ServerResponse>();
  const rootResolved = path.resolve(serveRoot);
  let eventSeq = 0;

  const broadcastSse = (eventName: string, payload: unknown): number => {
    const id = ++eventSeq;
    const frame = `id: ${id}\nevent: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
    return sseClients.size;
  };

  const server = http.createServer(async (req, res) => {
    if (isLoopbackHostname(host)) {
      const rawHostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
      if (rawHostHeader) {
        let reqHostname = rawHostHeader;
        if (reqHostname.startsWith('[')) {
          const closeIdx = reqHostname.indexOf(']');
          reqHostname = closeIdx !== -1 ? reqHostname.slice(0, closeIdx + 1) : reqHostname;
        } else {
          const colonIdx = reqHostname.indexOf(':');
          if (colonIdx !== -1) reqHostname = reqHostname.slice(0, colonIdx);
        }
        if (!isLoopbackHostname(reqHostname)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden: Host header must be a loopback address.');
          return;
        }
      }
    }

    let pathname: string;
    try {
      const urlObj = new URL(req.url ?? '/', `http://${host}`);
      pathname = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const isPatchEndpoint = pathname === '/__stageblock/patch';
    const isEventsEndpoint = pathname === '/__stageblock/events';

    if (isPatchEndpoint || isEventsEndpoint) {
      if (origin && !isLoopbackOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ERROR',
            error: 'Cross-origin requests are restricted to loopback origins.',
          }),
        );
        return;
      }
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    } else if (origin && isLoopbackOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Zero-reload SSE hot-patch stream for human + AI agent real-time co-editing
    if (req.method === 'GET' && isEventsEndpoint) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ status: 'OK', kind })}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    // Bi-directional Director Studio / Agent live patch persistence + SSE broadcast endpoint
    if (req.method === 'POST' && isPatchEndpoint) {
      try {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        for await (const chunk of req) {
          const buf = Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > MAX_PATCH_BODY_BYTES) {
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'ERROR', error: `Patch body exceeds ${MAX_PATCH_BODY_BYTES} bytes limit.` }));
            req.resume();
            return;
          }
          chunks.push(buf);
        }
        const body = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(body) as unknown;
        const outFile = path.join(patchBaseDir, '.stageblock', 'studio.patch.json');
        await fs.mkdir(path.dirname(outFile), { recursive: true });
        await fs.writeFile(outFile, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
        const listeners = broadcastSse('patch', parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK', writtenPath: outFile, broadcastCount: listeners }));
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ERROR', error: String(err) }));
        }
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
    const resolved = path.resolve(rootResolved, relPath);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let safeResolved: string;
    try {
      safeResolved = await assertContainedPath(rootResolved, resolved, {
        allowEqual: false,
        label: 'Preview asset',
      });
    } catch {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const st = await fs.stat(safeResolved);
      if (!st.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const data = await fs.readFile(safeResolved);
      const ext = path.extname(safeResolved).toLowerCase();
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
        for (const client of sseClients) {
          try {
            client.end();
          } catch {
            // ignore closed socket
          }
        }
        sseClients.clear();
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}
