# FramePilot 项目介绍

## 一句话介绍
FramePilot 是一个把“飞书素材导入、AI 生图、工作流处理、AI 质检、结果回写”打通的一体化工作台。

## GitHub 地址
- https://github.com/xiongzhihao/asset-qc-workbench

## 短介绍（可放卡片）
FramePilot 面向零代码团队，连接飞书、Liblib 与 OpenAI。你可以从飞书批量导入素材，或在工作台直接调用即梦/Flux 生图，再执行工作流处理与质检，最后一键回写飞书，形成完整闭环。

## 项目亮点
- 零代码上手：核心流程可视化，按步骤操作即可完成全链路
- 双入口：支持“飞书导入素材”与“工作台直接生图”
- 真工作流：Liblib 工作流可拉取、可调用，不是占位
- 真质检：OpenAI 模型官方列表选择，输出通过/打回+建议
- 结果闭环：处理结果、质检结论与建议可回写飞书

## 核心流程
1. 从飞书同步并导入素材（自动创建批次与版本）
2. 直接用即梦/Flux 生成新素材（自动入批次）
3. 批量执行 Liblib 工作流处理
4. 按质检规则调用 OpenAI 质检
5. 一键回写飞书，团队继续在飞书协作

## 功能清单
- 飞书连接与素材同步
- 导入中心批量选取与导入
- AI 生图中心（即梦 / Flux）
- 模型列表拉取与模型切换
- 批次工作台（处理 / 质检 / 复跑 / 回写）
- 质检规则模板管理
- 连接测试与配置状态可视化

## 如何启动（可直接复制）
1. 安装依赖

```bash
git clone https://github.com/xiongzhihao/asset-qc-workbench.git
cd asset-qc-workbench
npm install
```

2. 启动项目

```bash
npm run dev
```

3. 浏览器访问

```text
http://localhost:4377
```

4. 如果 4377 端口被占用

```bash
lsof -nP -iTCP:4377 -sTCP:LISTEN
kill 进程ID
```

注意：`kill` 命令里 PID 直接写数字，不要带尖括号。

## 如何启动（网页展示版）
- 第一步：打开终端进入项目目录

```bash
git clone https://github.com/xiongzhihao/asset-qc-workbench.git
cd asset-qc-workbench
```

- 第二步：安装依赖并启动

```bash
npm install
npm run dev
```

- 第三步：在浏览器打开

```text
http://localhost:4377
```

## 截图素材（可直接用于网站）
- 导入中心：`marketing/screenshots/01-import-center.png`
- AI 生图中心：`marketing/screenshots/02-ai-generate.png`
- 批次工作台：`marketing/screenshots/03-batch-workbench.png`
- 系统配置页：`marketing/screenshots/04-system-config.png`
- 生图连接弹窗：`marketing/screenshots/05-config-generation-modal.png`
- 质检连接弹窗：`marketing/screenshots/06-config-qc-modal.png`

## 截图说明文案（可作图注）
- 导入中心：从飞书同步素材并批量导入，快速进入处理链路。
- AI 生图中心：在工作台直接调用模型生成素材，自动进入版本管理。
- 批次工作台：统一完成处理、质检、复跑与回写。
- 系统配置：连接飞书、工作流服务与质检服务的统一入口。
- 生图连接弹窗：拉取模型列表并完成可视化配置。
- 质检连接弹窗：选择官方模型并接入质检能力。

## 技术说明（简版）
- 前端：原生 JS + 响应式 UI
- 后端：Node.js API
- 集成：飞书多维表格、Liblib 工作流、OpenAI 质检、即梦/Flux 生图

## 适合展示的标题备选
- FramePilot：飞书素材处理与质检工作台
- FramePilot：从素材到回写的 AI 生产闭环
- FramePilot：零代码团队可用的素材自动化工作台
