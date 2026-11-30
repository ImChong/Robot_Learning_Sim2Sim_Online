# Microduck sim2sim assets

ONNX policies are copied from [pollen-robotics/microduck](https://github.com/pollen-robotics/microduck) and [pollen-robotics/microduck-simulator](https://huggingface.co/spaces/pollen-robotics/microduck-simulator) (Apache-2.0):

| Local checkpoint | Upstream source | SHA-256 |
| --- | --- | --- |
| `alpha_walking.onnx` | `pollen-robotics/microduck` `policies/alpha_walking.onnx` (`BEST_alpha_walking.onnx` in simulator) | `e36332d383997d51401897734cd3e79cf5038406feddb18b4d57ecfb141daa6c` |
| `alpha_stand.onnx` | `pollen-robotics/microduck` `policies/alpha_stand.onnx` (`BEST_alpha_stand.onnx` in simulator) | `1569268713e40deea795dd2922dba50d3621e15a872855408b6b1b125b1c094b` |
| `alpha_sitstand.onnx` | `pollen-robotics/microduck` `policies/alpha_sitstand.onnx` (`BEST_alpha_sitstand.onnx` in simulator) | `c6c40e35e726eabd803d633e090d112994f469921152448367953fbaf9799bc8` |
| `roulade.onnx` | `pollen-robotics/microduck` `policies/roulade.onnx` (`roulade.onnx` in simulator) | `3d60da08fc13f29c1b57f41977aa898132c0d60042100149d8e775affcbca32b` |
| `ball_kick_left.onnx` | `pollen-robotics/microduck-simulator` `app/public/policies/ball_kick_left.onnx` | `d6928284dccd3dd61e08bf2f760effa74309fbefd97b2b31afb2a60f526d196a` |
| `ball_kick_right.onnx` | `pollen-robotics/microduck-simulator` `app/public/policies/ball_kick_right.onnx` | `147a32c388c6b19111b3ac3b550a9a6dc8b8bf267118af4d8c3712522eedb5af` |
| `alpha_ground_pick.onnx` | `pollen-robotics/microduck-simulator` `app/public/policies/alpha_ground_pick.onnx` | `ffbf5109982ff999b0ba53afe86b9ae731bbec679d67fb7f8ab4c52152c88872` |

MJCF and STL meshes are copied from [pollen-robotics/microduck_rl](https://github.com/pollen-robotics/microduck_rl) (`src/mjlab_microduck/robot/microduck/`). Code is Apache-2.0; 3D model files are licensed under Creative Commons BY-SA-NC by the upstream project.
