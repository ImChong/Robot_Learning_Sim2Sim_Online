# Custom Sim2Sim / Policy Playground 使用指南

**Custom Playground**（对应 GitHub Issue [#181](https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/issues/181)）为仓库新增了通用、纯浏览器的机器人策略试验场：无需后端上传或重新构建代码，既可在 **Model / 模型** 页一键加载已通过验证的 5 组开源策略与模型案例，也可以直接在本地浏览器内上传自己的机器人模型（**URDF** 或 **MJCF**）、**ONNX** 策略与自定义场景障碍物，可视化编排 Observation、配置 PD 关节映射、热切换多策略并在实时仿真中编辑 3D 场景。

- 入口方式：点击顶部导航栏 **Custom Playground / 自定义 Playground**，或直接访问 `?mode=playground`（或 `#/playground`）。
- 隐私与算力：全部文件解析、MuJoCo WASM 物理仿真、Three.js 渲染及 ONNX Runtime Web 推理均完全在本地浏览器内运行，不会上传至任何服务器。
- 编号分步工作流（`1 → 2 → 3 → 4 → 5` 实时状态检查清单）：
  - **数字步骤条与进度徽章**：右侧控制抽屉顶部按 **1 模型（必填）→ 2 策略（必填）→ 3 场景（可选）→ 4 运行（必填）→ 5 配置（可选）** 标号排列，实时显示 `准备 0/2` → `准备 1/2` → `已就绪 2/2` → `运行中` 进度及每一步的 `✓ 已完成 / ! 需修复` 状态；空画布还会给出 4 步总览卡片与一键直达入口，左上角 HUD 同步提示当前下一步应去哪一步。
  - **每步置顶待办清单（Step Checklist Banner）**：每个标签页顶部都有随配置实时更新的清单——清晰列出当前这一步**已做好什么**（`✓`）、**还缺什么或哪一项报错**（`○` / `!`，附带可点击直达修复页的跳转按钮），以及**完成本步后下一步该去哪里**（如「下一步：2. 配置策略 →」「下一步：4. 运行仿真 →」）。
- 首次分步引导（Step-by-Step Guide）：第一次访问 Custom Playground 时，页面左下角会自动弹出 5 步交互式使用引导，并与右侧 Playground Inspector 面板实时联动；用户可选择 **下一步（Next）/ 上一步（Previous）** 逐项上手或点击 **跳过（Skip）**。首次关闭后再次打开界面将不再自动弹出，之后可随时点击左上角 HUD 的 **使用引导 / Step-by-Step Guide** 按钮重新打开。

![Custom Playground 首次打开分步引导与 5 组一键案例预览](screenshots/custom-playground-guide-and-cases.png)
![Custom Playground 空画布 4 步总览与第 1 步模型上传清单](screenshots/custom-playground-workflow-step1.png)
![Custom Playground 第 2 步 ONNX 上传与维度不匹配待办提示](screenshots/custom-playground-workflow-step2-todo.png)
![Custom Playground 全步就绪并启动运行态预览](screenshots/custom-playground-workflow-running.png)

---

## 核心特性与页面预览

### 1. 一键加载开源验证案例 & 双格式模型解析（URDF / MJCF + 诊断）

在 **Model / 模型** 页提供 **Quick Verified Examples (1-Click) / 内置快速示例（一键加载）**，已内置打包 5 组经过端到端物理与渲染验证的开源机器人模型与 ONNX 策略，点击卡片即可在浏览器本地下载并自动解包启动仿真（开源署名与来源见 [`public/examples/playground/ATTRIBUTION.md`](../public/examples/playground/ATTRIBUTION.md)）：

- **Berkeley Humanoid Lite Biped**：[`berkeley_humanoid_lite_biped.zip`](../public/examples/playground/berkeley_humanoid_lite_biped.zip)（URDF 12 DoF + 14 STL + 50Hz / 25Hz 双策略 ONNX）
- **Unitree G1 29-DoF (Isaac Lab + AMP)**：复用仓库 G1 URDF & STL + [`unitree_g1_isaaclab_policy.onnx`](../public/examples/playground/unitree_g1_isaaclab_policy.onnx) + `model_60000.onnx`（480D Isaac Lab Velocity 与 384D AMP 策略实时热切换）
- **Unitree Go2 Quadruped Backflip**：[`unitree_go2_backflip.zip`](../public/examples/playground/unitree_go2_backflip.zip)（`go2_isaac.xml` + 16 OBJ + `model_6000_actor.onnx`，按 `Space` 或 HUD 按钮单次触发后空翻）
- **Unitree G1 29-DoF (AMP URDF)**：仓库内置 G1 29-DoF URDF + 384D AMP 策略
- **Microduck Biped Multi-Policy**：仓库内置 MicroDuck MJCF + Walk / Stand 双策略切换

除一键案例外，页面同样支持多文件选择、目录选择（`webkitdirectory`）或直接上传 `.zip` 压缩包，同时兼容相对路径、`package://` 与按文件名回退匹配网格资源；对 URDF 零惯量连杆自动做最小正定归一化与惯量旋转对齐（`balanceinertia="true"`），对 MJCF 内联 `<include>` 及多个 `<default>/<sensor>` 区块；遇到 `.dae`/`.glb` 等 MuJoCo WASM 不支持格式时给出明确诊断与转换提示，并可勾选降级仅渲染碰撞体。

![Berkeley Humanoid Lite Biped URDF 模型上传与解析预览](screenshots/custom-playground-berkeley-urdf.png)

### 2. 通用 ONNX 检查器与逐 Index 下拉筛选 / 堆叠配置

- **按观测块编排（Obs Blocks）**：自动解析 ONNX protobuf 图结构（输入/输出张量名、维度与 dtype）与网络层概览，提供可视化拖拽/上下移序的 Observation 积木块（`base_ang_vel`、`base_lin_vel`、`projected_gravity`、`base_quat`、`base_euler_rpy`、`velocity_command`、`command_13`、`joint_pos_rel`、`joint_pos_abs`、`joint_vel`、`last_action`、`phase_clock`、`constant`），支持按 Term 或全局帧配置历史长度（`oldest_first` / `newest_first`）、Scale / Offset / Clip。
- **ONNX 输入逐 Index 筛选与堆叠（Per-Index Filter & Stack）**：在 `Policies & I/O` 页可一键切换至 **逐 Index 筛选与堆叠** 模式（并可随时与观测块同步或按 ONNX 维度自动对齐）。每一个 ONNX 输入索引均提供基于 top-layer `popover="auto"` 的可搜索筛选下拉框（支持关键词模糊过滤机体运动学、控制指令、逐关节相对/绝对位置与速度、上一动作索引、相位 `sin/cos` 与常量值），同时支持配置**单 Index 局部堆叠帧数**以及全局 **Frame-major（整帧堆叠） / Channel-major（按通道堆叠）** 历史堆栈。

![ONNX 输入逐 Index 筛选下拉与堆叠配置](screenshots/custom-playground-onnx-index-input.png)

- **ONNX 输出逐 Index 关节筛选与动作堆叠（Action Stacking / Chunking）**：每个 ONNX 输出索引同样支持关键词搜索下拉框来筛选绑定任意 URDF/MJCF 关节或标记为 **Unused / Ignore（未绑定 / 忽略）**，支持增删输出索引并按 ONNX 输出维度自动对齐；支持配置 **Output Stack（输出堆叠步数）**、**Frame-major / Channel-major 布局**以及 **Use 1st step（滚动预测） / Use last step / Execute chunk step-by-step（按序逐步执行整段 Chunk）** 三种执行模式。

> **v1 动作控制范围**：当前版本仅支持 **Target Joint Position + PD Control**（`q_target = q0 + clip(action) * actionScale + actionOffset`，力矩输出至 MuJoCo `<motor>`；对 MicroDuck 等自带位置执行器的 MJCF 可开启 `Use native MuJoCo position actuators`）。

![ONNX 输出逐 Index 关节筛选下拉与堆叠配置](screenshots/custom-playground-onnx-index-output.png)
![Unitree G1 29-DoF Isaac Lab 480D ONNX I/O 与 Observation 编排](screenshots/custom-playground-policy-io.png)

### 3. 运行时实时 3D 场景编辑与物理同步

仿真运行或暂停期间，可在 **Scene / 场景** 页添加方块、球体、圆柱、胶囊、斜坡、阶梯、栏杆以及自定义 `.stl`/`.obj` 网格障碍物，并通过右侧数值输入或画布 **3D Gizmo（Move / Rotate / Scale）** 实时调整位姿。支持区分 **Collidable vs Visual-only** 及 **Static vs Dynamic** 刚体（动态障碍自动挂载 `<freejoint>` 并保留其他关节状态重建），顶部 HUD 实时统计总接触数与 `Robot↔Obj` 碰撞数。

![Berkeley 双足与实时添加的静态方块及可踢动动态球体交互](screenshots/custom-playground-scene-obstacles.png)

### 4. 多策略实时热切换、配置导入导出与本地持久化

- **多策略堆栈**：支持在一个机器人场景下加载多份独立 ONNX 与独立 Observation / 关节映射 / PD 参数配置，在仿真进行中点击顶栏 HUD 或 **Run / 运行** 页切换按钮即时热切换，按策略设置的 `reset_all` 或 `keep_last_action` 规则平滑交接。
- **便携配置与缓存**：支持导出/导入轻量可读的 `sim2sim-playground-config-v1` JSON（同时兼容导入现有仓库 Policy JSON、Isaac Lab `deploy.yaml` 与 Berkeley YAML）；配置自动写入 `localStorage`，模型/ONNX 二进制文件尽最大努力缓存于 `IndexedDB`（上限 **50 MB**，超限文件清晰提示需刷新后重传）。

![Unitree Go2 后空翻策略 MJCF 运行时单次相位触发与姿态控制](screenshots/custom-playground-g1-go2.png)

---

## 基于开源策略的一键体验与复现验证流程

仓库内置了 5 组可直接在 **Model** 页一键加载的精选开源案例（模型与策略已打包在 [`public/examples/playground/`](../public/examples/playground/)，开源出处见 [`ATTRIBUTION.md`](../public/examples/playground/ATTRIBUTION.md)），同时保留了完整源码与原始测试资源下载脚本供手动复现：

| 测试套件 / 一键案例 | 来源仓库 | 模型格式与打包资源 | 策略亮点 | 预设配置 |
| --- | --- | --- | --- | --- |
| **G1 AMP URDF (内置示例)** | 本仓库内置 | URDF (29 DoF + 35 STL) | 全局 4 帧历史（384D） | [`g1_amp_urdf.playground.json`](../public/examples/playground/g1_amp_urdf.playground.json) |
| **MicroDuck Multi-Policy (内置示例)** | `pollen-robotics/microduck_rl` | MJCF (`scene.xml` + `include`) | Walk / Stand 双策略切换，`command_13` | [`microduck_multipolicy.playground.json`](../public/examples/playground/microduck_multipolicy.playground.json) |
| **Berkeley Humanoid Lite Biped** | `HybridRobotics/Berkeley-Humanoid-Lite` | [`berkeley_humanoid_lite_biped.zip`](../public/examples/playground/berkeley_humanoid_lite_biped.zip) (URDF 12 DoF + 14 STL) | 50Hz / 25Hz 双 ONNX 热切换 + 动态球体碰撞 | [`berkeley_humanoid_lite_biped.playground.json`](../public/examples/playground/berkeley_humanoid_lite_biped.playground.json) |
| **Unitree G1 29-DoF Isaac Lab + AMP** | `unitreerobotics/unitree_rl_lab` | G1 URDF (29 DoF + 35 STL) + [`unitree_g1_isaaclab_policy.onnx`](../public/examples/playground/unitree_g1_isaaclab_policy.onnx) | 480D Term-major `history=5` + `joint_ids_map` 映射 + 热切换 384D AMP | [`unitree_g1_isaaclab_velocity.playground.json`](../public/examples/playground/unitree_g1_isaaclab_velocity.playground.json) |
| **Unitree Go2 Backflip** | `Robot-Nav/GO2_backflip` (`PPO-backflip`) | [`unitree_go2_backflip.zip`](../public/examples/playground/unitree_go2_backflip.zip) (`go2_isaac.xml` + 16 OBJ) | `oneshot_trigger` 相位时钟（`period=2.0`）+ `newest_first` 2 步历史动作（60D） | [`unitree_go2_backflip.playground.json`](../public/examples/playground/unitree_go2_backflip.playground.json) |

### 方式 A：直接一键加载（推荐）

打开 `?mode=playground`，在首次弹出的 **使用引导 / Step-by-Step Guide**（或之后点击左上角 HUD **使用引导** 按钮）跟随指引，直接在右侧 **Model** 页点击 **Quick Verified Examples (1-Click)** 下的任意 5 组案例卡片即可自动加载模型、配置与策略并立即开始仿真；如切换其他模式或后续想重看指引，可点击左上角 **使用引导 / Step-by-Step Guide**。

### 方式 B：下载原始开源测试集手动复现

1. 运行下载脚本将 Berkeley、G1 Isaac Lab 与 Go2 Backflip 原始素材拉取到本地目录 `/tmp/playground-test-assets/`（含可用于测试 `.dae` 报错诊断的 `go2.urdf`）：

```bash
node scripts/fetch-playground-samples.mjs
```

2. 启动开发或预览服务并打开 `?mode=playground`：

```bash
npm run dev
# 访问 http://127.0.0.1:3000/?mode=playground
```

3. 在 **Model** 页点击 **Upload Files** 或 **Upload ZIP** 上传对应目录的 `.urdf`（或 `.xml`）和所有 `.stl`/`.obj` 文件。
4. 在 **Config** 页点击 **Import Config JSON / YAML** 导入对应的 `.playground.json`（或原仓的 `deploy.yaml` / `policy_biped_50hz.yaml`）。
5. 在 **Policies & I/O** 页为策略上传对应的 `.onnx` 模型，确认维度显示 `Matched`。
6. 在 **Run** 页点击 **Start Simulation**，通过 **WASD / QE**（或滑块）控制行走，按 **Space**（或点击 HUD `Trigger Phase / Action`）触发 Go2 后空翻，并在 **Scene** 页实时增删、拖拽交互障碍物。

---

## 自动化测试与视频录制脚本

```bash
# 运行全部单元测试（含 Guide 引导状态持久化、5 组案例 ZIP 解包与 ONNX 校验、URDF/MJCF 解析与 Schema 校验）
npm test

# 构建生产包并执行真实浏览器端到端验收（覆盖首次引导弹窗/跳过/重开、5 组一键案例与 3 组手动开源套件）
npm run build
node scripts/verify-custom-playground.mjs

# 按固定仿真步长确定性录制演示视频与 4 张功能截图
node scripts/record-custom-playground-video.mjs
```
