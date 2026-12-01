# Microduck 官方 Sandbox 差异审计与对标清单

本文档对照 Pollen Robotics 一手源码与模型资产，梳理 **Microduck Official Sandbox** 与本仓库内置 Microduck Sim2Sim 的功能、策略接口、物理仿真与交互对齐情况（对应 Issue [#176](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/issues/176)）。

## 一手参考基线

- **官方在线仿真与源码**：[`pollen-robotics/microduck-simulator`](https://huggingface.co/spaces/pollen-robotics/microduck-simulator/tree/main)（`app/src/game/game.js`、`constants.js`、`controls/keyboard.js`、`controls/gamepad.js`）
- **官方训练与推理脚本**：[`pollen-robotics/microduck_rl`](https://github.com/pollen-robotics/microduck_rl)（`scripts/infer_policy.py`、`src/mjlab_microduck/robot/microduck/scene_ball.xml`）
- **官方机器人运行时**：[`pollen-robotics/microduck`](https://github.com/pollen-robotics/microduck)
- **资产溯源与许可证说明**：[ATTRIBUTION.md](../public/examples/checkpoints/microduck/ATTRIBUTION.md)

---

## 一、P0 / P1 / P2 功能对标审计表

| 优先级 | 能力项 | 官方实现（一手源码） | 本仓库现状 | 差异与处理结论 | 本地源码位置 |
| --- | --- | --- | --- | --- | --- |
| **P0** | **61D Observation 合同对齐** | `[base_ang_vel(3), projected_gravity(3), joint_pos_rel(14), joint_vel(14), last_action(14), command(13)]` | 已完整对齐；`RootAngVelB` 优先读取 `imu_ang_vel` 陀螺仪传感器并支持全 13D `Command13` 透传 | **已对齐** | [observationHelpers.js](../src/simulation/observationHelpers.js), [main.js](../src/simulation/main.js), [walk_policy.json](../public/examples/checkpoints/microduck/walk_policy.json) |
| **P0** | **14D Action / Default Pose / PD 参数** | `ctrl = DEFAULT_POSE + act * 1.0`，`kp=0.55`、`kv=0`、`forcerange=±0.96`（`robot_allcollisions.xml` `chosen_actuator`） | `mujoco_position` 直写 14 路位置执行器，`action_scale = 1.0`，`action_clip = 10` | **已对齐** | [robot_allcollisions.xml](../public/examples/scenes/microduck/robot_allcollisions.xml), [policyRunner.js](../src/simulation/policyRunner.js) |
| **P0** | **仿真步长与 50 Hz 控制循环** | `<option timestep="0.005"/>`、`decimation=4`、`CTRL_DT=0.02s`（50 Hz） | 已在 `scene.xml` 与策略 JSON 统一 `timestep=0.005`、`decimation=4`，并在 `reloadPolicy` 支持按配置校验步长 | **已修复对齐** | [scene.xml](../public/examples/scenes/microduck/scene.xml), [mujocoUtils.js](../src/simulation/mujocoUtils.js) |
| **P0** | **ONNX IO 与非有限输出保护** | 校验 `session.inputNames`/`outputNames`；遇到 `NaN`/`Inf` 拒绝写入 `ctrl` | `ONNXModule.init` 校验输入输出数量；`PolicyRunner.step` 遇到非有限输出安全丢弃并保持上一次安全目标 | **已补齐** | [onnxHelper.js](../src/simulation/onnxHelper.js), [policyRunner.js](../src/simulation/policyRunner.js) |
| **P0** | **状态机切换连续性与防瞬移** | `game.js` 切换模式时仅切换推理会话并保持 `qpos`/`qvel`/球体连续；离开坐姿先站起 2 s；`roulade`/`kick` 保留 `lastAction` | 支持 `preserveSimulationState: true` 与 `preserveLastActions` 选项；离开坐姿自动执行 2.0 s（100 步）站起过渡 | **已补齐** | [microduckStateMachine.js](../src/utils/microduckStateMachine.js), [Demo.vue](../src/views/Demo.vue) |
| **P0** | **键盘/焦点/摇杆防卡键** | `blur` 时清空按住键；切出 `walk` 不残留速度指令 | `keyup` 始终清理按键、`blur` + `visibilitychange` 清空输入；`AmpMobileJoystick` 禁用时自动释放指针捕获 | **已修复补齐** | [Demo.vue](../src/views/Demo.vue), [AmpMobileJoystick.vue](../src/components/AmpMobileJoystick.vue) |
| **P0** | **重置、错误提示与运行遥测** | 重置机器人与球体、加载异常明示；HUD 展示模式与 50 Hz 频率 | 状态卡显示当前模式、ONNX 文件名、实时命令、`Hz / 推理耗时 ms / 步长`；切换失败弹出内联报错并回退 | **已补齐** | [Demo.vue](../src/views/Demo.vue), [main.js](../src/simulation/main.js) |
| **P1** | **官方腿式技能扩展** | `ball_kick_left.onnx`（0.5 s + 0.4 s 冷却）、`ball_kick_right.onnx`、`alpha_ground_pick.onnx`（`[cos(2πφ), sin(2πφ), 0]`，4.0 s 周期在 φ=0.7 返回） | 已完整接入 3 个官方 Apache-2.0 模型与步同步状态机，全部完成后自动回到 `walk` | **已实现** | [kick_left_policy.json](../public/examples/checkpoints/microduck/kick_left_policy.json), [kick_right_policy.json](../public/examples/checkpoints/microduck/kick_right_policy.json), [ground_pick_policy.json](../public/examples/checkpoints/microduck/ground_pick_policy.json) |
| **P1** | **真实物理球体与 3 m × 3 m 围栏** | `ball` freejoint 球体（r=0.05 m, m=0.03 kg, condim=6）+ 4 面 3 m × 3 m 静态围栏 | 直接写入 `microduck/scene.xml` 参与 MuJoCo WASM 碰撞，所有 keyframe 同步扩充至 28D；支持 `B` / 按钮放置球体及出界兜底回收 | **已实现** | [scene.xml](../public/examples/scenes/microduck/scene.xml), [main.js](../src/simulation/main.js) |
| **P1** | **键盘与 Gamepad API 控制** | WASD + 方向键、`Q/E` 左右踢、`F` 交替踢、`G` 拾取、`R` 坐/站、`C` 追逐视角、`Space` 重置 + 标准手柄映射 | 已实现统一键盘映射（含 `X` 前滚翻、`B` 放球）与 `Gamepad` 轮询器（左摇杆平滑、右摇杆绕轨、按键边沿触发），与键盘/触控共存不冲突 | **已实现** | [microduckKeyboardCommand.js](../src/utils/microduckKeyboardCommand.js), [microduckGamepad.js](../src/utils/microduckGamepad.js), [Demo.vue](../src/views/Demo.vue) |
| **P1** | **追逐相机与自由视角脱离** | 默认跟随；`Chase Cam` 含偏航滞回滤波（抗步态摆动）与 Roll/Kick 期间偏航锁定；鼠标拖拽脱离、`C` 切换、视角重置 | `MuJoCoDemo` 内置平滑跟随、带 Schmitt 滞回的 `Chase Camera`、画布点击脱离与 `Reset view` 按钮；完全兼容 G1 已有相机逻辑 | **已实现** | [main.js](../src/simulation/main.js), [Demo.vue](../src/views/Demo.vue) |
| **P1** | **按需加载与会话缓存** | 核心模型启动预加载，可选策略按需加载并复用 | 核心 4 态进入 Microduck 时预热；P1 踢球与拾取标记 `preload: 'ondemand'`，悬停/点击时加载并进入 `onnxHelper.js` 64 MB LRU 缓存 | **已实现** | [microduckStateMachine.js](../src/utils/microduckStateMachine.js), [onnxHelper.js](../src/simulation/onnxHelper.js), [Demo.vue](../src/views/Demo.vue) |
| **P2** | **滚轮式（Rollers）模型切换** | `robot_allcollisions_rollers.xml`（含 4 个被动轮关节）+ `BEST_roller.onnx` / `BEST_roller_crouch.onnx` | **暂缓（P2）**：需引入双 MJCF 热替换与额外 5 个滚轮网格资产，待独立评估资源体积后拆单推进 | 暂缓 | — |
| **P2** | **配色、音效与贴纸 HUD** | 4 种配色贴图、鸭叫/脚步合成音效、漫画贴纸弹窗 | **暂缓（P2）**：非核心仿真功能，避免增加首屏音频/贴纸资源包袱 | 暂缓 | — |
| **P2** | **WebRTC 多人 Ghost 分身** | 基于 Trystero / Nostr 信令渲染最多 3 个半透明访客分身 | **暂缓（P2）**：本仓库定位纯离线/静态无信令依赖演示，不引入外部 P2P 网络连接 | 暂缓 | — |

---

## 二、策略合同与资产校验汇总

所有 7 个已集成的 Microduck ONNX 策略均经本地 Protobuf 解析校验，接口完全一致：

- **输入张量**：name = `obs`，dtype = `float32`，shape = `[1, 61]`
  - `[0..2]`：`RootAngVelB`（优先取 `imu_ang_vel` 陀螺仪传感器）
  - `[3..5]`：`ProjectedGravityB`（`$g_b = R^\top [0,0,-1]^\top$`）
  - `[6..19]`：`JointPos`（14 关节相对 `default_joint_pos` 的角度差）
  - `[20..33]`：`JointVel`（14 关节角速度）
  - `[34..47]`：`PrevActions`（上一控制步裁剪后的 14 维动作）
  - `[48..60]`：`Command13`（`[vx, vy, wz, head(4), body(6)]`）
- **输出张量**：name = `actions`，dtype = `float32`，shape = `[1, 14]`
- **物理步长**：`timestep = 0.005s`、`decimation = 4`、`control_dt = 0.02s`（50 Hz）
- **演示入口**：直接在演示页面策略下拉框选择 `Microduck` 即可体验（仍兼容 URL 参数 `?unlock=microduck` / `#unlock=microduck`）。
