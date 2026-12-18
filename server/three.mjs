import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const kit = fileURLToPath(new URL('./three/', import.meta.url));
const marker = join(kit, 'node_modules', '.verified');

// Copy only the software renderer and its runtime dependencies. No shared
// inodes, links back to the server or extra filesystem grants in the sandbox.
const files = [
  'render.mjs', 'README.md', 'package.json', 'package-lock.json',
  'node_modules/@xmldom/xmldom', 'node_modules/@resvg',
  'node_modules/three/LICENSE', 'node_modules/three/package.json',
  'node_modules/three/build/three.core.js', 'node_modules/three/build/three.module.js',
  'node_modules/three/examples/jsm/renderers/SVGRenderer.js',
  'node_modules/three/examples/jsm/renderers/Projector.js',
];

async function copyKit(target) {
  await cp(kit, target, {
    recursive: true, mode: constants.COPYFILE_FICLONE,
    async filter(src) {
      const path = relative(kit, src).split(sep).join('/');
      if (path && !files.some(f => f === path || f.startsWith(path + '/') || path.startsWith(f + '/'))) return false;
      const stat = await lstat(src);
      if (!stat.isDirectory() && !stat.isFile()) throw new Error('Unexpected entry in Three.js install');
      return true;
    },
  });
  const digest = createHash('sha256').update(process.platform + '-' + process.arch);
  for (const name of (await readdir(target, { recursive: true })).sort()) {
    const path = join(target, name);
    if (!(await lstat(path)).isFile()) continue;
    digest.update(JSON.stringify(name)).update(createHash('sha256').update(await readFile(path)).digest());
  }
  return digest.digest('hex');
}

// Call exactly once, before the first agent starts in this private job.
export async function stageThree(jobDir) {
  let stamp;
  try {
    stamp = await readFile(marker, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  const dest = join(jobDir, 'three');
  await mkdir(dest, { mode: 0o700 });
  try {
    if (stamp === await copyKit(dest)) return true;
    console.warn('Bản Three.js đã thay đổi. Chạy lại npm run setup:three.');
  } catch (error) {
    await rm(dest, { recursive: true, force: true });
    throw error;
  }
  await rm(dest, { recursive: true, force: true });
  return false;
}

// Only the explicit installation command executes a trusted, fixed probe.
// Bot jobs never import project code in the server process.
if (import.meta.main) {
  await rm(marker, { force: true });
  const probe = await mkdtemp(join(kit, '..', '.three-probe-'));
  try {
    const stamp = await copyKit(probe);
    const { THREE, createRenderer } = await import(pathToFileURL(join(probe, 'render.mjs')));
    const png = createRenderer(96, 96);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.z = 4;
    const scene = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: 0xff5533 }));
    scene.add(box);
    const first = png(scene, camera);
    box.rotation.y = 0.6;
    const second = png(scene, camera);
    if (first.toString('ascii', 1, 4) !== 'PNG' || first.equals(second)) throw new Error('Three.js probe failed');
    await writeFile(marker, stamp, { mode: 0o600, flag: 'wx' });
    console.log('Three.js r' + THREE.REVISION + ' đã vẽ được hai khung PNG khác nhau bằng CPU.');
  } finally {
    await rm(probe, { recursive: true, force: true });
  }
}
