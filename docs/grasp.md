# 两指都碰到了，方块为什么还会滑下来？

打开 **教学模式 → 双指抓取**，或访问[本地实验页](http://127.0.0.1:3000/?mode=learn&lesson=grasp)。两组夹爪执行相同的动作，方块的边长都是 44 毫米，质量都是 150 克。唯一的区别是指尖与方块之间的摩擦系数 **μ**。A 固定为 0.30，B 默认是 0.60。

[观看操作视频](videos/two-finger-grasp.mp4) · [手机布局](screenshots/two-finger-grasp-mobile.png)

## 先猜，再看

点「播放」看完整的 4 秒实验，再用面板上的三个步骤跳到关键时刻。

1. **0.80 秒**　两组的手指都碰到了方块。此时桌面还托着方块，你能判断哪一组能抓稳吗？
2. **1.60 秒**　夹爪已经抬起。回到上一步，用 0.25× 慢放，观察 A 的方块刚离开桌面时，手指和方块谁上升得更快。
3. **4.00 秒**　A 的方块已经落回桌面，B 的还在空中。怎样才算抓稳？双指都要接触方块，方块要离开桌面，最低点还要高出桌面至少 5 厘米。三个条件要连续满足 2 秒，中途任何一项不满足就重新计时。

![相同的抬升动作下，A 的方块滑落，B 的方块仍被夹住](screenshots/two-finger-grasp-desktop.png)

## 为什么改一个数就有用？

两指从左右向内挤压方块。方块要往下滑时，指尖的摩擦力向上托住它。挤压力相同时，μ 越大，指尖能提供的最大摩擦力就越大。

**试着让两组结果一样。** 把 B 的 μ 调到 0.30，画面会回到起点并暂停。再点「播放」，两条高度曲线应该重合。接着逐次调高 B 的 μ，找出这组动作下能抓稳的最小滑块值。

这节课用独立的 MuJoCo 平行夹爪做实验。程序只给夹爪下达合拢和抬升指令，方块可以自由移动。想看每一步如何判断接触和高度，可以读[仿真代码](../src/simulation/graspPhysics.js)。

## Try it in English

Open **Learn Mode → Two-finger grasp** and press Play. At 0.80 s both grippers touch their cubes. Replay at 0.25× to see when A starts to slip. To pass, both fingers must stay in contact and the entire cube must remain at least 5 cm above the table for two continuous seconds.

Set B’s friction coefficient to 0.30 to match A. Press Play again. Do the two height curves overlap? Raise B’s friction one step at a time and find the first setting that passes.
