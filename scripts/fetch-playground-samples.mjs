#!/usr/bin/env node
/**
 * Download 3 open-source robot models + ONNX policies referenced in
 * ImChong/Robotics_Notebooks into /tmp/playground-test-assets/ for E2E verification.
 *
 * 1) Berkeley Humanoid Lite (Biped URDF + STLs + 50Hz/25Hz ONNX policies)
 * 2) Unitree G1 29-DoF (URDF + STLs + Isaac Lab Velocity ONNX)
 * 3) Unitree Go2 Backflip (MJCF + OBJs + URDF + Backflip Actor ONNX)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_ROOT = process.env.PLAYGROUND_SAMPLE_DIR || '/tmp/playground-test-assets';

async function downloadFile(url, destPath) {
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  try {
    const stat = await fs.stat(destPath);
    if (stat.size > 0) return;
  } catch {
    // not cached yet
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Robot_Learning_Sim2Sim_Online-SampleFetcher/1.0' }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(destPath, buf);
}

async function fetchBerkeleyBiped() {
  const baseDir = path.join(OUT_ROOT, 'berkeley_humanoid_lite_biped');
  const rawModelBase = 'https://raw.githubusercontent.com/HybridRobotics/Berkeley-Humanoid-Lite-Assets/main/data/robots/berkeley_humanoid/berkeley_humanoid_lite';
  const rawPolicyBase = 'https://raw.githubusercontent.com/HybridRobotics/Berkeley-Humanoid-Lite/main';

  const urdfRes = await fetch(`${rawModelBase}/urdf/berkeley_humanoid_lite_biped.urdf`);
  if (!urdfRes.ok) throw new Error(`Failed Berkeley URDF: ${urdfRes.status}`);
  const urdfText = await urdfRes.text();
  await fs.mkdir(path.join(baseDir, 'urdf'), { recursive: true });
  await fs.writeFile(path.join(baseDir, 'urdf', 'berkeley_humanoid_lite_biped.urdf'), urdfText);

  const meshMatches = Array.from(urdfText.matchAll(/filename="([^"]+\.stl)"/gi)).map((m) => m[1]);
  const meshNames = Array.from(new Set(meshMatches.map((m) => path.basename(m))));

  await Promise.all([
    ...meshNames.map((name) =>
      downloadFile(`${rawModelBase}/meshes/${name}`, path.join(baseDir, 'meshes', name))
    ),
    downloadFile(`${rawPolicyBase}/checkpoints/policy_biped_50hz.onnx`, path.join(baseDir, 'policy_biped_50hz.onnx')),
    downloadFile(`${rawPolicyBase}/checkpoints/policy_biped_25hz_a.onnx`, path.join(baseDir, 'policy_biped_25hz_a.onnx')),
    downloadFile(`${rawPolicyBase}/configs/policy_biped_50hz.yaml`, path.join(baseDir, 'policy_biped_50hz.yaml')),
    downloadFile(`${rawPolicyBase}/configs/policy_biped_25hz_a.yaml`, path.join(baseDir, 'policy_biped_25hz_a.yaml'))
  ]);
  console.log(`[ok] Berkeley Humanoid Lite Biped (${meshNames.length} STLs, 2 ONNX) -> ${baseDir}`);
}

async function fetchUnitreeG1() {
  const baseDir = path.join(OUT_ROOT, 'unitree_g1_isaaclab');
  const urdfUrl = 'https://raw.githubusercontent.com/unitreerobotics/unitree_rl_gym/main/resources/robots/g1_description/g1_29dof_rev_1_0.urdf';
  const urdfRes = await fetch(urdfUrl);
  if (!urdfRes.ok) throw new Error(`Failed G1 URDF: ${urdfRes.status}`);
  const urdfText = await urdfRes.text();
  await fs.mkdir(baseDir, { recursive: true });
  await fs.writeFile(path.join(baseDir, 'g1_29dof_rev_1_0.urdf'), urdfText);

  const meshMatches = Array.from(urdfText.matchAll(/filename="([^"]+\.STL)"/gi)).map((m) => m[1]);
  const meshNames = Array.from(new Set(meshMatches.map((m) => path.basename(m))));
  const meshBase = 'https://raw.githubusercontent.com/unitreerobotics/unitree_rl_gym/main/resources/robots/g1_description/meshes';
  const labBase = 'https://raw.githubusercontent.com/unitreerobotics/unitree_rl_lab/main/deploy/robots/g1_29dof/config/policy/velocity/v0';

  await Promise.all([
    ...meshNames.map((name) => downloadFile(`${meshBase}/${name}`, path.join(baseDir, 'meshes', name))),
    downloadFile(`${labBase}/exported/policy.onnx`, path.join(baseDir, 'policy.onnx')),
    downloadFile(`${labBase}/params/deploy.yaml`, path.join(baseDir, 'deploy.yaml'))
  ]);
  console.log(`[ok] Unitree G1 Isaac Lab (${meshNames.length} STLs, policy.onnx) -> ${baseDir}`);
}

async function fetchUnitreeGo2Backflip() {
  const baseDir = path.join(OUT_ROOT, 'unitree_go2_backflip');
  const rawBase = 'https://raw.githubusercontent.com/Robot-Nav/GO2_backflip/PPO-backflip';
  const xmlRes = await fetch(`${rawBase}/PPO-backflip_gym/mujoco/go2/go2_isaac.xml`);
  if (!xmlRes.ok) throw new Error(`Failed Go2 MJCF: ${xmlRes.status}`);
  const xmlText = await xmlRes.text();
  await fs.mkdir(baseDir, { recursive: true });
  await fs.writeFile(path.join(baseDir, 'go2_isaac.xml'), xmlText);

  const assetMatches = Array.from(xmlText.matchAll(/<mesh[^>]*\bfile="([^"]+)"/gi)).map((m) => path.basename(m[1]));
  const assetNames = Array.from(new Set(assetMatches));

  await Promise.all([
    downloadFile(`${rawBase}/PPO-backflip_gym/go2_rl_gym_test/resources/robots/go2/urdf/go2.urdf`, path.join(baseDir, 'go2.urdf')),
    downloadFile(`${rawBase}/PPO-backflip_gym/outputs/go2_backflip_original_safe_v1/model_6000_actor.onnx`, path.join(baseDir, 'model_6000_actor.onnx')),
    ...assetNames.map((name) =>
      downloadFile(`${rawBase}/PPO-backflip_gym/mujoco/go2/assets/${name}`, path.join(baseDir, 'assets', name))
    )
  ]);
  console.log(`[ok] Unitree Go2 Backflip (${assetNames.length} OBJs, MJCF+URDF+ONNX) -> ${baseDir}`);
}

async function main() {
  await fs.mkdir(OUT_ROOT, { recursive: true });
  await Promise.all([
    fetchBerkeleyBiped(),
    fetchUnitreeG1(),
    fetchUnitreeGo2Backflip()
  ]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
