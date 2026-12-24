// Copied with the two trusted helpers to an empty temporary workspace.
import { readFile, writeFile } from 'node:fs/promises';
import { geometry, reach } from './robot_example.mjs';
import { createModels } from './scene_models.mjs';

const { forma, boneDry } = await createModels();
await writeFile('cast.glb', forma(geometry));
await writeFile('reach.glb', await boneDry(reach, await readFile('cast.glb')));

const blink = `rig = biped_rig("actor", res=16, stiffness=0.55, cor=true, mode="cor")
clip = rig | animate(name="idle", duration=1.0, fps=24, loop=true)
  | idle_breathe(amp=1.0)
  | blink_cycle(interval=1.0, duration=0.18, phase=0.2)`;
await writeFile('blink.glb', await boneDry(blink));
