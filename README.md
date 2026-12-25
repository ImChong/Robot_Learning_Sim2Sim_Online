# Robot_Learning_Sim2Sim_Online

在线机器人策略 Sim2Sim 仿真 / Browser-based robot policy Sim2Sim demo.

[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live-brightgreen?logo=github)](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)
[![Deploy to GitHub Pages](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml/badge.svg)](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[**在线体验 / Live Demo**](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)

在浏览器中通过 **MuJoCo WebAssembly + ONNX Runtime** 加载机器人场景与策略，实时运行、控制并可视化人形机器人动作。支持 G1 示例策略与动作数据，以及自定义 MJCF、ONNX Policy 和 Motion。

Run and visualize robot policies directly in your browser with **MuJoCo WASM + ONNX Runtime** — no backend required.

- **[教学模式](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/?mode=learn)** 从「按下 W，机器人怎么迈步？」开始，跟着 G1 左膝看懂指令、观察、决策和反馈。暂停后点「单步」，对照目标角和 20 毫秒内的实际角度。[动手练习](docs/learn-mode.md) · [演示视频](docs/videos/learn-mode.mp4)
- **[Learn Mode](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/?mode=learn)** Follow a walking command from four observation frames to the left knee of G1. Pause and step through one 20 ms decision to compare the target with the actual motion. [Try the lesson](docs/learn-mode.md)
- **[双指抓取实验](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/?mode=learn&lesson=grasp)** 两组夹爪同时合拢、抬升，为什么只有一个方块留在空中？只改 B 组的摩擦系数，再试一次。[动手练习](docs/grasp.md) · [演示视频](docs/videos/two-finger-grasp.mp4)
- **[Two-finger grasp](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/?mode=learn&lesson=grasp)** Watch two grippers lift identical cubes. Vary the friction on B and see which cube stays up for two seconds. [Try the lesson](docs/grasp.md#try-it-in-english)
- **G1 双手搬箱 / G1 Loco-Manipulation** 在「内置演示」的策略菜单中选择 **G1 Loco-Manipulation**，或在站点 URL 后加 `?policy=g1-box-carry`。G1 会双手搬箱约 1.5 米并放入绿色圆圈。可以暂停、半速观察抓取、恢复视角或重新搬运。手机竖屏在底部操作，横屏在右侧操作。[使用说明与验证结果](docs/g1-box-carry.md)
- **G1 Box Carry** Select **G1 Loco-Manipulation** in Built-in Demos to run a fixed two-handed carry with live head-camera depth, grasp and displacement readings. Pause, watch at half speed, reset the view or restart. On touchscreens, drag to orbit and pinch to zoom. [Source and verification](docs/g1-box-carry.md)
- **Custom Playground（自定义 Sim2Sim 策略试验场）：** 切换到顶栏 **Custom Playground**（或访问 `?mode=playground`），内置 **5 组一键加载的开源验证案例**（Berkeley Humanoid Lite Biped、Unitree G1 Isaac Lab + AMP、Go2 Backflip、G1 AMP URDF、MicroDuck）与**首次分步引导 / Step-by-Step Guide**（首次打开自动展示、可跳过或随时从左上角 HUD 按钮重开），支持纯浏览器内上传 **URDF / MJCF** 与 **ONNX**、逐 Index 下拉框筛选输入/输出信号与配置堆叠（含 Frame/Channel-major 与 Action Chunking）、实时编辑 3D 障碍物，以及热切换多策略。详见 [Custom Playground 使用指南](docs/custom-playground.md)。
- **Custom Playground (Bring your own robot & ONNX policy):** Switch to **Custom Playground** in the header (or visit `?mode=playground`) to 1-click launch **5 verified open-source cases** (Berkeley Biped, Unitree G1 Isaac Lab + AMP, Go2 Backflip, G1 AMP URDF, MicroDuck) with a **first-visit Step-by-Step Guide** (skippable & reopenable anytime from the HUD), upload custom **URDF / MJCF** + **ONNX** models, filter & map per-index ONNX inputs/outputs with searchable dropdowns and stacking (frame/channel-major & action chunking), edit 3D obstacles live, and hot-switch policies in-browser. See [Custom Playground Guide](docs/custom-playground.md).
- **导入 G1 动作：** 从 [Robot Retarget Online](https://github.com/ImChong/Robot_Retarget_Online) 导出 JSON，在 G1 Tracking 的「自定义动作」上传。浏览器按关节名对齐，按当前策略步长重采样。原有 Motion JSON 同样支持。
- **Import G1 motion:** Export JSON from Robot Retarget Online and upload it under **Customized motions** in G1 Tracking. Import matches joint names and resamples at the active policy step. Existing motion JSON files still work.
- **Microduck 演示：** 可直接在演示下拉框选择 Microduck 策略，包含 50 Hz 物理球体与 3 m × 3 m 围栏、行走/站立/坐站/前滚翻/左右踢球/低头拾取 7 个腿式策略状态、键盘（`WASD`/方向键、`Q/E/F`、`G`、`R/Y`、`X`、`B`、`C`、`Space`）及标准手柄/移动端摇杆控制。详见 [Microduck 差异审计表](docs/microduck-sandbox-audit.md)。
- **Microduck demo:** Select **Microduck** directly from the Demo policy dropdown to explore a 50 Hz physics ball & 3 m × 3 m arena, 7 legged behaviors (Walk, Stand, Sit/Stand, Roulade, Kick L/R, Ground Pick), and keyboard/gamepad/mobile controls. See [Microduck sandbox audit](docs/microduck-sandbox-audit.md).

```bash
npm install
npm run dev
```

基于 [humanoid-policy-viewer](https://github.com/Axellwppr/humanoid-policy-viewer) 改造 · [开发计划 / TODO](TODO.md) · [MIT License](LICENSE)
