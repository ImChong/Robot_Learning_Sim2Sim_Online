# G1 双手搬箱 / G1 Loco-Manipulation

在 **内置演示 → 策略 → G1 Loco-Manipulation** 中选择任务，或在站点地址后添加 `?policy=g1-box-carry`。例如 [本地开发页](http://127.0.0.1:3000/?policy=g1-box-carry)。普通入口仍默认启动 G1 AMP。浏览器直接加载仓库内的模型、动作和场景，无需上传文件或启动 Python 服务。

Select **G1 Loco-Manipulation** in Built-in Demos. G1 picks up a 0.6 kg box, carries it about 1.5 m to the green circle, releases it and returns to standing. The policy follows one fixed reference. Tap **0.5×** to toggle slow motion. Drag with one finger to orbit, pinch to zoom and use **Reset view** to restore the camera. Click the simulation view before using **Space** to pause or resume and **Backspace** to restart.

## 如何观察

加载完成后自动运行一轮，共 14.64 秒仿真时间。面板显示阶段、进度和头部深度图。双手接触后可以看到抬升高度和持箱位移。最终箱子直立放入绿圈、双手松开且机器人站稳后，面板显示「搬运完成」和箱心距圆心的距离。画面停留在这一轮的结果，失败时面板给出原因。

| 操作 | 用法 |
| --- | --- |
| 观察抓取 | 点「暂停」或「继续」。在桌面先点击仿真区，也可按空格切换。 |
| 半速 | 点亮 **0.5×** 进入慢放，再点一次恢复。重新搬运保留倍率。慢放只拉长每步之间的等待时间，物理步长、策略输入和深度采样间隔保持不变。 |
| 调整视角 | 在手机上单指旋转、双指缩放。点四角图标恢复当前屏幕方向的默认视角，进度不变。 |
| 重新搬运 | 点回转箭头，或在仿真区按 Backspace。结束后主按钮变为「重新搬运」。 |
| 切换策略 | 打开「设置」即可选择其他演示，也可调节相机跟随、渲染倍率和地面反射。 |

手机竖屏时控制面板停靠在底部，横屏时移到右侧。转屏和展开面板会调整观察相机，策略使用的 D435 深度相机独立工作。收起设置仍可暂停、重跑、慢放和恢复视角。该演示用任务面板展示双模型状态和深度，未接入通用单模型流程图。

本策略只有一条参考路线。移动和抱持目标由参考动作给出，当前不支持任意落点、速度指令或自由抓取。用鼠标拖动物体会施加外力，可能导致任务失败。触摸手势只控制视角。

## 资源与实现

固定使用 [LearnSysLab 上游版本 9c0213d](https://github.com/learnsyslab/g1-mocap-free-box-locomanipulation/tree/9c0213de26f92fa924fbf69497fc701f750b394c)，作者为 Jim Yun-Jin Li 和慕尼黑工业大学 Learning Systems and Robotics Lab。资源与改编代码保留 [Apache-2.0 许可](../public/examples/checkpoints/g1/box/LICENSE)、[NOTICE](../public/examples/checkpoints/g1/box/NOTICE) 和 [第三方声明](../public/examples/checkpoints/g1/box/THIRD_PARTY_NOTICES.md)，其中包含 Unitree G1 的 BSD-3-Clause 和参考动作的 MIT 声明。

| 文件 | 内容 |
| --- | --- |
| [场景](../public/examples/scenes/g1_box/scene_box.xml) | 上游 29 自由度 G1、双手碰撞网格、D435 和自由箱体。调整网格路径，复用 31 个与 AMP 相同的网格。 |
| [策略配置](../public/examples/checkpoints/g1/box/config.json) | Isaac 关节顺序、初始位姿、动作缩放和两组 PD 增益。默认箱位沿世界 X 轴相对上游平移 −8 cm，以减少放下后侧倒。质量、摩擦、碰撞及增益保持上游设置。 |
| [模型与参考帧](../public/examples/checkpoints/g1/box/) | 由 `deploy/policy/locomotion.pt` 和 `policy.pt` 导出的 ONNX，以及从 `motion.npz` 提取的 495 帧浮点数据。每帧为 29 个关节位置、29 个速度、躯干四元数 wxyz、29 个 PD 目标。 |
| [控制器](../src/simulation/g1Box/runner.js) | 按关节、传感器与执行器名称建立映射。物理和传感器 PD 为 1 kHz，策略为 50 Hz。开始和结束用零速度行走策略站立，两次切换时平滑过渡目标及增益。 |
| [深度相机](../src/simulation/g1Box/depth.js) | 每 33 个物理步采集 64 × 48 轴向深度，视场角取 MJCF 的 58°，截断至 0.168–2.5 m 后除以 2.5。深度场景排除灯光效果、胶带和目标圈。 |

行走网络按观测项堆叠 5 帧，共 480 维。搬箱网络的 154 维向量依次为参考关节位置和速度 58 维、相对躯干旋转 6 维、角速度 3 维、相对默认关节位置 29 维、关节速度 29 维和上一步动作 29 维，另输入实时深度张量 `[1,1,48,64]`。29 维输出经逐关节缩放后叠加至参考 PD 目标。仅重置时设置初始位姿，运行中箱子由物理接触驱动。箱子坐标和接触统计只用于评估。

## 验证

2026-12-20 在 Linux 桌面 Chrome 159、Intel UHD、MuJoCo WASM 3.3.8 和 ONNX Runtime Web 1.25.1 上实测。开发和 GitHub Pages 子路径生产预览均通过菜单切入与直接加载测试，均测得抬升 0.59 m、双手持箱位移 1.49 m。也验证了运行中重置、暂停继续、结束重置、切换 Tracking / Microduck / AMP 和再次进入搬箱。

移动端检查使用同一台机器的 Chrome 触控模拟，覆盖 320 × 568、390 × 844、568 × 320、844 × 390 和 768 × 1024 的视口，设备像素比为 2。检查内容包括暂停持箱后转屏、触控旋转、恢复视角、半速继续、浅色主题、英文窄屏布局和切回 AMP。尚未在 iOS Safari 或 Android 真机上测量运行速度和成功率。

使用同一控制器的独立验证页记录了以下结果。默认箱位和附近九点用于选位，同一输入下的重跑检验可重复性，不能据此推断任意位置或设备上的成功率。

| 条件 | 结果 |
| --- | --- |
| 默认箱位重置 10 次 | 10/10。箱体最高抬升 0.593 m，持箱水平移动 1.489 m，同期骨盆移动 1.530 m，双手有效接触 3.48 s，结束时稳定 4 s，箱心距落区中心约 1.4 cm。 |
| 初始偏移 X 取 −10、−8、−6 cm，Y 取 −2、0、2 cm | 9/9 通过。 |
| 上游原始箱位 | 搬起并移动，放下后箱体侧倒。 |
| 将深度图替换为最远值 | 抬升仅 0.013 m，没有有效持箱移动，机器人跌倒。 |

[通过条件](../src/simulation/g1Box/metrics.js)包含完整的 199 次行走推理、495 次搬箱推理与 443 帧深度。抬升超过 0.3 m，双手接触且箱心抬高超过 0.1 m 的离地时间累计至少 1 秒，在同一离地段内机器人和箱子都移动超过 1 m。最终箱子水平位移超过 1 m，箱心进入以世界坐标 (−1, −0.8) m 为中心、半径 0.25 m 的目标区，松手直立着地，水平漂移不超过 1 cm，机器人站立，末尾连续保持至少 1 秒。

在仓库根目录执行 `npm ci`、`npm run dev`，另开终端运行以下检查。可用 `CHROME_PATH` 指定浏览器，用 `VITE_URL` 指定平台地址。箱位扫描需使用开发服务器。

```sh
npm test
npm run verify:e2e-g1-box
npm run verify:e2e-g1-box-mobile
RUNS=10 node scripts/g1-box-p0/verify.mjs --sweep
```

桌面和移动端截图默认分别写入 `artifacts/g1-p1/` 和 `artifacts/g1-p2/`，逐次指标写入 `artifacts/g1-p0/sweep.json`。离线模型导出、归档校验和隔离验证详见 [P0 复现说明](../scripts/g1-box-p0/README.md)。
