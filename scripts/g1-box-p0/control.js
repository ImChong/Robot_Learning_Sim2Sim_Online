import { loadG1BoxRunner } from '../../src/simulation/g1Box/runner.js';
import { prepareMujocoWorkingDirectory } from '../../src/simulation/hostDemoLifecycle.js';
import { ensureSceneAssetsForPath } from '../../src/simulation/mujocoUtils.js';
import { fetchTextCached } from '../../src/simulation/fetchWithProgress.js';

// Run the standalone test against exactly the assets shipped with Built-in Demos.
export async function loadExperiment(mj) {
  const entry = 'g1_box/scene_box.xml';
  prepareMujocoWorkingDirectory(mj);
  const [json] = await Promise.all([
    fetchTextCached('./examples/checkpoints/g1/box/config.json'),
    ensureSceneAssetsForPath(mj, entry)
  ]);
  const model = mj.MjModel.loadFromXML('/working/' + entry);
  return loadG1BoxRunner({ mujoco: mj, model, data: new mj.MjData(model) }, JSON.parse(json));
}

export async function advance(sim, capture) {
  await sim.step();
  for (let sub = 0; sub < 20; ++sub) {
    sim.applyControl();
    sim.mj.mj_step(sim.model, sim.data);
    sim.afterSubstep(sub, capture);
  }
  sim.afterStep();
}
