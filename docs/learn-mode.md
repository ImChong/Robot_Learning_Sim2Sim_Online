# 按下 W，G1 怎么迈步？

打开顶栏的 **教学模式**，或访问 [本地开发页](http://127.0.0.1:3000/?mode=learn)。第一课使用内置的 G1 AMP 策略。加载后已完成第一次决策，画面暂停在 0.02 秒。蓝色圆圈跟着左膝移动。

[观看操作视频](videos/learn-mode.mp4) · [手机布局](screenshots/learn-mode-mobile.png)

第二课 [双指抓取实验](grasp.md) 里，试试用两根手指把方块提起来。

## 试一试

1. **指令**　点「播放」。选 W 前进、X 站立或 S 后退，观察左膝。选中的指令一直有效，松开按键后仍会保持。试试 0.25× 慢放。
2. **观察**　点「重新开始仿真」，切到「观察」，选 X 站立。模型上次看到的指令是多少？点一次「单步」，四帧前进指令会从全是 0.8 变为 0.8、0.8、0.8、0.0。再点三次，旧指令才全部移出。刚启动时只有一帧，程序会用这一帧填满四个位置。
3. **决策**　打开「决策」，读出左膝动作值。假如它是 0，左膝的目标角会是多少？代入公式可知，目标会回到默认角度，约 38.3°。
4. **反馈**　记住实际角曲线最右边的数，再点「单步」。上一步的终点就是下一步的起点。试着找一次实际角和目标角差距较大的时刻，看看电机在这一步内怎样改变力矩。

![两次单步后，最新两帧为站立指令，前两帧仍是前进指令](screenshots/learn-mode-desktop.png)

## 两个「四」有什么区别？

**四帧观测**记录决策前的情况。每帧有 96 个数，包含身体角速度、重力方向、速度指令、关节角偏差、关节速度和上次动作。模型读入 384 个数，输出 29 个关节动作。可展开「96 × 4 帧」查看每一项的数量。

**四次物理更新**发生在决策后。目标角保持 20 毫秒，每 5 毫秒电机根据角度差和转速重新计算力矩。图中虚线是目标角，实线连接起点和四次更新后的实际角。暂停时会放大纵轴，比较不同周期请看角度读数。慢放只改变播放速度。

从代码看这一轮控制，可以依次读[按键与速度](../src/utils/ampKeyboardCommand.js)、[观测与推理](../src/simulation/policyRunner.js)、[电机与仿真循环](../src/simulation/main.js)以及 [AMP 配置](../public/examples/checkpoints/g1/amp_policy_walk_run_getup.json)。

## Try it in English

Select **Learn Mode**. Press Play to walk, then pause and select Stand. Open Observe and press Step four times. Each press replaces one old command in the model's four-frame history. In Decide, compare the knee action with the target angle. In Feedback, check that the angle at 20 ms becomes the next starting angle.

Click the scene before using **W** (forward), **X** (stand), **S** (backward), **Space** (play or pause) or **→** (one step while paused). The selected command stays active until changed. On a phone, use the same on-screen buttons and scroll the lesson panel to see the graph.
