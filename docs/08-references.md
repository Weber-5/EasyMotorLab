# 教材校核与图像审阅

## 36 高校教材与实验资料定位

下表页码按 PDF 阅读器从 1 起计数。中文讲义的章节、插图、手册扫描页和印刷页码可能不同。打开在线链接后以表中图号和章节名复核。资料下载件仅用于本地研读。

| 本地编号与来源 | 对照页与图号 | 本次具体采用的内容 |
| --- | --- | --- |
| [SIE 电机学讲义](https://lib.sie.edu.cn/lib-file/wendang/zijian/xkzyk/dianli/dianji/djxajd.pdf#page=6) | 6–11，16–19，36–39 | 主极、刷架、换向器、励磁方式、反电势及损耗 |
| [SIE 变压器](https://lib.sie.edu.cn/lib-file/wendang/zijian/xkzyk/dianli/dianji/djxajd.pdf#page=43) | 43–44，50–52，57–62 | 芯式与壳式、绕组折算、T 形电路、联结组 |
| [SIE 异步机](https://lib.sie.edu.cn/lib-file/wendang/zijian/xkzyk/dianli/dianji/djxajd.pdf#page=100) | 80–87，100–108，114 | 槽与节距、转子型式、转差、等效电路与功率 |
| [SIE 同步机](https://lib.sie.edu.cn/lib-file/wendang/zijian/xkzyk/dianli/dianji/djxajd.pdf#page=132) | 131–135，143–145，160–162 | 图 15.2，凸极与隐极、发电机作图步骤、电动机惯例及图 18-4 |
| [TUP 清华大学出版社《电工电子技术》样章](https://www.tup.tsinghua.edu.cn/upload/books/yz/035237-01.pdf#page=2) | PDF 2–3，印刷 44–45，图 3-2 至 3-4 | 单相结构、三相绕组位置、器身附件及电动势 |
| [ECJTU 华东交通大学实验大纲](https://dqxy.ecjtu.edu.cn/dianjixueshiyan.pdf#page=2) | 第 2 页，第 2 至 8 项 | 工作特性测取与虚拟实验项目分层 |
| [MIT4 Elementary Synchronous Machine Models](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/a10eb941769a0f5fa6a7460a8a7bb201_MIT6_685F13_chapter4.pdf#page=6) | 6–9，12–15，图 2–5、7–10 | 运行象限、峰值与 RMS 换算、V 形曲线、d–q 投影 |
| [MIT5 Winding Inductances](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/dfdada3721c1a7a26637d0df45ebb08c_MIT6_685F13_chapter5.pdf#page=1) | 1–4，6–8 | 槽、整距与短距、分布线圈和磁动势 |
| [MIT6 DC and PM Machines](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/2aec052d0c82b73a7b6c72d78f3a796d_MIT6_685F13_chapter6.pdf#page=1) | 1，4–7，14 | 直流机绕组、换向、永磁有刷机 |
| [MIT8 Induction Machines](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/0de9b020130c619030b631311d920070_MIT6_685F13_chapter8.pdf#page=7) | 2，7–10，17–19 | 图 2、式 44–49，能量流和漏磁 |
| [MIT9 Synchronous Machine Simulation Models](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/e180bd05abb5ace9ede74973375eee37_MIT6_685F13_chapter9.pdf#page=9) | 9，图 1 | d 轴动态网络与稳态模型的差异 |
| [MIT10 Induction Machine Control and Simulation](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/d834469bd6c3f56c6bec451d76176156_MIT6_685F13_chapter10.pdf#page=2) | 2，6–8 | 转矩转速特性、参考系和动态状态 |

SIE 为沈阳工程学院图书馆公开的章节汇编，编号仅用于定位。MIT 自学资料来自 [James L. Kirtley 的 6.685 课程目录](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/pages/course-notes/)。课程边界另对照[东南大学教学要求](https://ee.seu.edu.cn/2015/1211/c13622a136631/pagem.htm)。原图用于阅读与核对，文档内的规范图按本项目约定绘制。

## 37 证据来源和本地资料库

**教学资料**　项目根目录 `.local/references/` 中为 9 份教学 PDF、一份 NIST 报告和一份 FEMM 手册。`.local/resources.json` 记录文件名、来源网址、页数、字节数及完整 SHA-256。FEMM 手册来自本机 4.2 安装目录，在线链接供查阅，不主张两个版本的二进制相同。

| 主题 | 证据与使用限制 |
| --- | --- |
| 结构与装配 | [glTF 场景图](https://github.khronos.org/glTF-Tutorials/gltfTutorial/gltfTutorial_004_ScenesNodes.html)、[glTF 2.0 规范](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)、[Inventor 表达视图](https://help.autodesk.com/cloudhelp/2025/ENU/Inventor-Help/files/GUID-2A480981-2E53-4408-BFA9-290C14F03C95.htm)。采用节点层级、零位和轨迹线的概念 |
| 物理网络 | [Modelica 电气 Pin](https://doc.modelica.org/Modelica%204.0.0/Resources/helpWSM/Modelica/Modelica.Electrical.Analog.Interfaces.Pin.html)、[KiCad 原理图手册](https://docs.kicad.org/9.0/en/eeschema/eeschema.html)。用于端子方向、网表与图形分离，不假定直接运行其仿真器 |
| 旋转坐标 | [Simscape 凸极同步机](https://www.mathworks.com/help/simscape-electrical/ref/synchronousmachinesalientpole.html)及[MIT 讲义 4 第 13–14 页](https://ocw.mit.edu/courses/6-685-electric-machines-fall-2013/a10eb941769a0f5fa6a7460a8a7bb201_MIT6_685F13_chapter4.pdf#page=13)。核对参考轴、变换与功率基准 |
| 有限元 | [Gmsh 物理组](https://gmsh.info/doc/texinfo/)、[FEMM 手册](https://www.femm.info/Archives/doc/manual42.pdf#page=8)第 8、26、83–96 页。用于区域编号、磁矢势、边界和读数定义 |
| 校核 | [MOOSE 制造解法](https://mooseframework.inl.gov/releases/moose/2022-06-10/getting_started/examples_and_tutorials/tutorial03_verification/)、[NASA 需求与测试追踪](https://swehb.nasa.gov/spaces/7150/pages/16449898/SWE-072%2B-%2BBidirectional%2BTraceability%2BBetween%2BSoftware%2BTest%2BProcedures%2Band%2BSoftware%2BRequirements)。采用可复算算例、追踪关系和验收记录 |
| 视图与数据 | [Vue 共享状态](https://vuejs.org/guide/scaling-up/state-management.html)、[Vega-Lite 交互选择](https://vega.github.io/vega-lite/examples/interactive_overview_detail.html)、[W3C PROV-DM](https://www.w3.org/TR/prov-dm/)。用来解释同源状态、联动及记录追溯 |
| 实体同步 | [NIST AMS 100-68，第 8 页](https://nvlpubs.nist.gov/nistpubs/ams/NIST.AMS.100-68.pdf#page=8)。报告讨论多种定义，本文采用需解释实体同步的保守用词 |

**证据冲突的处理顺序**　先固定工况和物理定义，再核对教材的电流参考方向、相量幅值和电压极性。实际结构以选定样机的装配图、剖面与实物为准。缺实物证据时用“教学模型”并禁用绝对量的外推。

**许可边界**　资料可公开阅读不等于允许复制进开源发行包。公开版本以自绘图解、可复核数据、出处和链接为主。网页或教材中的图、生产厂家资产和第三方字体要逐项核实权利。项目许可证待定。

**图像分层**　下一章五张原图保持不变。图中尺寸和仪表数值为概念示例，规范判断以正文方向约定和数据来源为准。图 07A、09A、18A 来源为已留存的本地探索资料。
