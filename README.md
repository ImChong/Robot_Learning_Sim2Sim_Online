# Robot_Learning_Sim2Sim_Online

在线机器人策略 Sim2Sim 仿真 / Browser-based robot policy Sim2Sim demo.

[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live-brightgreen?logo=github)](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)
[![Deploy to GitHub Pages](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml/badge.svg)](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[**在线体验 / Live Demo**](https://imchong.github.io/Robot_Learning_Sim2Sim_Online/)

在浏览器中通过 **MuJoCo WebAssembly + ONNX Runtime** 加载机器人场景与策略，实时运行、控制并可视化人形机器人动作。支持 G1 示例策略与动作数据，以及自定义 MJCF、ONNX Policy 和 Motion。

Run and visualize robot policies directly in your browser with **MuJoCo WASM + ONNX Runtime** — no backend required.

- **导入 G1 动作：** 从 [Robot Retarget Online](https://github.com/ImChong/Robot_Retarget_Online) 导出 JSON，在 G1 Tracking 的「自定义动作」上传。浏览器按关节名对齐，按当前策略步长重采样。原有 Motion JSON 同样支持。
- **Import G1 motion:** Export JSON from Robot Retarget Online and upload it under **Customized motions** in G1 Tracking. Import matches joint names and resamples at the active policy step. Existing motion JSON files still work.
- **Microduck 演示（`?unlock=microduck`）：** 附带 `?unlock=microduck` 解锁隐藏 Microduck 策略，包含 50 Hz 物理球体与 3 m × 3 m 围栏、行走/站立/坐站/前滚翻/左右踢球/低头拾取 7 个腿式策略状态、键盘（`WASD`/方向键、`Q/E/F`、`G`、`R/Y`、`X`、`B`、`C`、`Space`）及标准手柄/移动端摇杆控制。详见 [Microduck 差异审计表](docs/microduck-sandbox-audit.md)。
- **Microduck demo (`?unlock=microduck`):** Open with `?unlock=microduck` to unlock the hidden Microduck sandbox featuring a 50 Hz physics ball & 3 m × 3 m arena, 7 legged behaviors (Walk, Stand, Sit/Stand, Roulade, Kick L/R, Ground Pick), keyboard/gamepad/mobile controls. See [Microduck sandbox audit](docs/microduck-sandbox-audit.md).

```bash
npm install
npm run dev
```

基于 [humanoid-policy-viewer](https://github.com/Axellwppr/humanoid-policy-viewer) 改造 · [开发计划 / TODO](TODO.md) · [MIT License](LICENSE)
