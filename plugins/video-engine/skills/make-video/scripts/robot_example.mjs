// Example of a rigid character. Keep geometry and joint anchors in the
// approved cast module. Change the action in the individual shot script.
export const geometry = `units("mm")
body = box(136,98,142) | bevel("all",22) | subsurf(levels=2) | smooth(angle=60) | mat("sea", color=(0.04,0.58,0.54))
badge = sphere(14) | move(0,-63.5,6) | mat("signal", color=(1,0.67,0.15))
neck = sphere(9.5) | move(0,0,81) | mat("ink", color=(0.04,0.12,0.2))
head = box(196,124,108) | bevel("all",25) | subsurf(levels=2) | smooth(angle=60) | move(0,0,145) | mat("sun", color=(1,0.64,0.12))
visor = box(152,24,73) | bevel("all",10) | subsurf(levels=2) | smooth(angle=60) | move(0,-74.5,143) | mat("ink", color=(0.04,0.12,0.2))
eye_l = sphere(12) | move(-36,-99,144) | mat("ice", color=(0.65,1,1))
eye_r = sphere(12) | move(36,-99,144) | mat("ice", color=(0.65,1,1))
rest = box(40,60,130) | bevel("all",14) | subsurf(levels=2) | smooth(angle=60) | move(-89,0,0) | mat("sun", color=(1,0.64,0.12))
arm = box(40,60,130) | bevel("all",14) | subsurf(levels=2) | smooth(angle=60) | move(90,0,0) | mat("sun", color=(1,0.64,0.12))
foot_l = box(55,97,39) | bevel("all",14) | subsurf(levels=2) | smooth(angle=60) | move(-36,-10,-91) | mat("ink", color=(0.04,0.12,0.2))
foot_r = box(55,97,39) | bevel("all",14) | subsurf(levels=2) | smooth(angle=60) | move(36,-10,-91) | mat("ink", color=(0.04,0.12,0.2))`;

export const joints = `asm = load("model.glb")
rig = asm | rig_from_parts(root="body", name="actor", density=800)
  | joint("shoulder", parent="body", child="arm", type="hinge",
          anchor=(0.09,0,0.045), axis=(0,1,0), range=(-150,10))`;

export const reach = `${joints}
clip = rig | animate(name="reach", duration=1.0, fps=24, loop=false)
  | actuate("shoulder", from=0, to=-124, ease="smoothstep")`;
