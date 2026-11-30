# Robot_Learning_Sim2Sim_Online

在线机器人策略 Sim2Sim 仿真 / Browser-based robot policy Sim2Sim demo.

[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live-brightgreen?logo=github)](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)
[![Deploy to GitHub Pages](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml/badge.svg)](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[**在线体验 / Live Demo**](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)

在浏览器中通过 **MuJoCo WebAssembly + ONNX Runtime** 加载机器人场景与策略，实时运行、控制并可视化人形机器人动作。支持 G1 示例策略与动作数据，以及自定义 MJCF、ONNX Policy 和 Motion。

Run and visualize robot policies directly in your browser with **MuJoCo WASM + ONNX Runtime** — no backend required.

- **Custom Playground（自定义 Sim2Sim 策略试验场）：** 切换到顶栏 **Custom Playground**（或访问 `?mode=playground`），内置 **5 组一键加载的开源验证案例**（Berkeley Humanoid Lite Biped、Unitree G1 Isaac Lab + AMP、Go2 Backflip、G1 AMP URDF、MicroDuck）与**首次分步引导 / Step-by-Step Guide**（首次打开自动展示、可跳过或随时从左上角 HUD 按钮重开），支持纯浏览器内上传 **URDF / MJCF** 与 **ONNX**、逐 Index 下拉框筛选输入/输出信号与配置堆叠（含 Frame/Channel-major 与 Action Chunking）、实时编辑 3D 障碍物，以及热切换多策略。详见 [Custom Playground 使用指南](docs/custom-playground.md)。
- **Custom Playground (Bring your own robot & ONNX policy):** Switch to **Custom Playground** in the header (or visit `?mode=playground`) to 1-click launch **5 verified open-source cases** (Berkeley Biped, Unitree G1 Isaac Lab + AMP, Go2 Backflip, G1 AMP URDF, MicroDuck) with a **first-visit Step-by-Step Guide** (skippable & reopenable anytime from the HUD), upload custom **URDF / MJCF** + **ONNX** models, filter & map per-index ONNX inputs/outputs with searchable dropdowns and stacking (frame/channel-major & action chunking), edit 3D obstacles live, and hot-switch policies in-browser. See [Custom Playground Guide](docs/custom-playground.md).
- **导入 G1 动作：** 从 [Robot Retarget Online](https://github.com/ImChong/Robot_Retarget_Online) 导出 JSON，在 G1 Tracking 的「自定义动作」上传。浏览器按关节名对齐，按当前策略步长重采样。原有 Motion JSON 同样支持。
- **Import G1 motion:** Export JSON from Robot Retarget Online and upload it under **Customized motions** in G1 Tracking. Import matches joint names and resamples at the active policy step. Existing motion JSON files still work.
- **Microduck 演示（`?unlock=microduck`）：** 附带 `?unlock=microduck` 解锁隐藏 Microduck 策略，包含 50 Hz 物理球体与 3 m × 3 m 围栏、行走/站立/坐站/前滚翻/左右踢球/低头拾取 7 个腿式策略状态、键盘（`WASD`/方向键、`Q/E/F`、`G`、`R/Y`、`X`、`B`、`C`、`Space`）及标准手柄/移动端摇杆控制。详见 [Microduck 差异审计表](docs/microduck-sandbox-audit.md)。
- **Microduck demo (`?unlock=microduck`):** Open with `?unlock=microduck` to unlock the hidden Microduck sandbox featuring a 50 Hz physics ball & 3 m × 3 m arena, 7 legged behaviors (Walk, Stand, Sit/Stand, Roulade, Kick L/R, Ground Pick), keyboard/gamepad/mobile controls. See [Microduck sandbox audit](docs/microduck-sandbox-audit.md).

```bash
npm install
npm run dev
```

基于 [humanoid-policy-viewer](https://github.com/Axellwppr/humanoid-policy-viewer) 改造 · [开发计划 / TODO](TODO.md) · [MIT License](LICENSE)
