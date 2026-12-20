# G1 双手搬箱 · P0 验证

对应 [#188](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/issues/188)。该独立 Vite 开发页用于箱位扫描和深度对照。P1 接入后，它与[内置演示](../../docs/g1-box-carry.md)共用场景、控制器和深度渲染。这里保留 P0 原始实测数据，当前集成结果见内置演示文档。

## 查看与复现

安装项目依赖后运行 `npm run dev -- --host 127.0.0.1`，打开 [默认箱位](http://127.0.0.1:3000/scripts/g1-box-p0/) 或 [上游原始箱位](http://127.0.0.1:3000/scripts/g1-box-p0/?source)。加载后自动运行一轮。拖动可旋转视角，点击「重置运行」从初始状态重新推理。

仅需从上游重新制作资源时，在仓库根目录执行以下命令。以下环境为 Linux x86-64、Node 22、Python 3.11 和 CPU 版 PyTorch。`install.py` 会更新 `public/examples` 下的打包文件与场景索引，普通运行可跳过此步骤。

```sh
npm ci
uv venv --python 3.11 artifacts/g1-p0/.venv
uv pip install --python artifacts/g1-p0/.venv/bin/python \
  --index https://download.pytorch.org/whl/cpu --index-strategy unsafe-best-match \
  'torch==2.8.0+cpu' onnx==1.18.0 onnxruntime==1.23.2 numpy==2.2.6
artifacts/g1-p0/.venv/bin/python scripts/g1-box-p0/prepare.py
artifacts/g1-p0/.venv/bin/python scripts/g1-box-p0/install.py
```

准备脚本校验上游归档的 SHA-256，导出两个 ONNX，并分别用 32 组输入与原始模型对照。31 个相同的网格复用仓库内文件。临时导出与视频位于 Git 忽略的 `/artifacts/`，正式资源和许可随项目分发。

另开终端进行自动化验证。可用 `CHROME_PATH` 和 `VITE_URL` 指定 Chrome 路径和开发服务器地址。录屏需要 FFmpeg 和 libx264。

```sh
RUNS=10 node scripts/g1-box-p0/verify.mjs --sweep
node scripts/g1-box-p0/verify.mjs --video
```

`artifacts/g1-p0/sweep.json` 保存重置、箱位扫描和屏蔽深度的逐次结果。`artifacts/g1-p0/g1-box.mp4` 每两个控制周期截取一帧，按仿真时间以 25 fps 编码。录屏时长 14.64 秒，不能用来推断任意设备的实际帧率。

## 控制闭环

- 行走网络输入为五帧按观测项排列的 480 维历史。P0 速度指令为零，用于任务前后的站立。运行 3 秒后平滑切换关节目标和 PD 增益。
- 搬箱网络输入为 154 维观测和 64 × 48 头部相机深度，输出 29 个关节的残差。参考帧只包含关节位置、速度、躯干姿态和 PD 目标。箱子只在重置时设置初始位姿。箱子坐标和接触统计不进入策略。
- 物理与 PD 每 1 ms 更新，策略每 20 ms 更新，深度每 33 ms 采样。深度渲染使用 MJCF 相机变换和 58° 垂直视场。轴向深度截断到 0.168–2.5 m 后除以 2.5。地面网格、箱体胶带与头部传感器外壳只对观察者可见。
- 共执行 495 次搬箱推理和 199 次行走推理。结束后切回行走策略并观察 1.5 秒。当前动作只有一条搬运路线，尚未接入自由行走、任意目标或移动端控制。

## 实测

2026-12-20，Chrome 159.0.8154.58，Intel UHD，MuJoCo WASM 3.3.8，onnxruntime-web 1.25.1。默认位置沿世界坐标 X 轴相对上游平移 −8 cm。重量 0.6 kg，手部碰撞、控制增益和摩擦参数均沿用上游。

| 条件 | 通过 | 结果 |
| --- | ---: | --- |
| 固定默认位置重置 | 10/10 | 抬升 0.593 m，双手持箱水平移动 1.488 m，同期骨盆移动 1.530 m，直立放稳后恢复站立 |
| 默认位置附近的九点测试 | 9/9 | X 取 −10、−8、−6 cm，Y 取 −2、0、2 cm |
| 初选位置附近的九点测试 | 5/9 | X、Y 均取 −6、−4、−2 cm，四次落地后侧倒 |
| 上游位置 | 0/1 | 抬升 0.560 m，持箱移动 1.476 m，箱子侧倒 |
| 默认位置，深度全部替换为最远值 | 0/1 | 最大抬升 0.013 m，无有效持箱位移，机器人跌倒 |

每个网格点为相对上游初始位置的偏移。选位时使用过这些点，且固定条件下仿真可重复，结果只描述这些场景。

另取一次默认运行中浏览器实际送入 ONNX 的观测，在 CPU 上用原始 TorchScript 批量计算。495 次搬箱动作的最大绝对误差为 2.38 × 10⁻⁶，199 次行走动作为 7.15 × 10⁻⁷。此项为单独的模型对照实验，未包含在 `--sweep` 中。

验收时按 50 Hz 读取实际接触和位姿。要求完成全部搬箱推理，最大抬升超过 0.3 m。箱心比初始位置高 0.1 m 以上、箱子离地且双手均接触时累计至少 1 秒，在同一离地段的有效采样点间箱子和机器人水平位移都超过 1 m。最终箱子水平位移超过 1 m，双手松开，箱体直立触地，水平漂移不超过 1 cm，机器人站稳，末尾连续保持至少 1 秒。详见 [metrics.js](../../src/simulation/g1Box/metrics.js)。

## 来源

固定使用 [LearnSysLab 上游版本 9c0213d](https://github.com/learnsyslab/g1-mocap-free-box-locomanipulation/tree/9c0213de26f92fa924fbf69497fc701f750b394c)。[控制器](../../src/simulation/g1Box/runner.js) 将上游 Python 部署逻辑移植到浏览器，以仿真时钟替代 DDS 消息。模型来自 `deploy/policy/`，场景来自 `assets/mujoco/`。[随附许可及第三方声明](../../public/examples/checkpoints/g1/box/)
