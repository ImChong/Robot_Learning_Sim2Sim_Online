# Custom Playground Sample Cases Attribution

The ready-to-load sample cases inside `public/examples/playground/` reuse assets from the following upstream open-source robotics projects (curated via [ImChong/Robotics_Notebooks](https://github.com/ImChong/Robotics_Notebooks)):

- **Berkeley Humanoid Lite Biped (`berkeley_humanoid_lite_biped.zip`, `berkeley_humanoid_lite_biped.playground.json`)**
  - Policies & deployment config: [HybridRobotics/Berkeley-Humanoid-Lite](https://github.com/HybridRobotics/Berkeley-Humanoid-Lite) (`checkpoints/policy_biped_50hz.onnx`, `policy_biped_25hz_a.onnx`)
  - URDF & STL meshes: [HybridRobotics/Berkeley-Humanoid-Lite-Assets](https://github.com/HybridRobotics/Berkeley-Humanoid-Lite-Assets)
- **Unitree G1 29-DoF Isaac Lab Velocity (`unitree_g1_isaaclab_policy.onnx`, `g1_29dof_rev_1_0.urdf`, `unitree_g1_isaaclab_velocity.playground.json`)**
  - Policy & observation/joint mapping config: [unitreerobotics/unitree_rl_lab](https://github.com/unitreerobotics/unitree_rl_lab) (`deploy/robots/g1_29dof/config/policy/velocity/v0/`)
  - URDF & STL meshes: [unitreerobotics/unitree_rl_gym](https://github.com/unitreerobotics/unitree_rl_gym) (`resources/robots/g1_description/`, reusing meshes in `public/examples/scenes/g1_amp/assets/`)
- **Unitree Go2 Quadruped Backflip (`unitree_go2_backflip.zip`, `unitree_go2_backflip.playground.json`)**
  - MJCF (`go2_isaac.xml`), OBJ meshes & actor ONNX (`model_6000_actor.onnx`): [Robot-Nav/GO2_backflip](https://github.com/Robot-Nav/GO2_backflip) (`PPO-backflip` branch)
- **MicroDuck Multi-Policy (`microduck_multipolicy.playground.json`)**
  - See [public/examples/checkpoints/microduck/ATTRIBUTION.md](../checkpoints/microduck/ATTRIBUTION.md).
