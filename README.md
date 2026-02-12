# FramePilot 工作台

飞书素材导入、AI 生图、Liblib 工作流处理、OpenAI 质检、回写飞书的一体化工作台。

## 快速启动

1. 克隆仓库并进入目录

```bash
git clone https://github.com/xiongzhihao/asset-qc-workbench.git
cd asset-qc-workbench
```

2. 安装依赖

```bash
npm install
```

3. 启动服务

```bash
npm run dev
```

4. 打开浏览器访问

```text
http://localhost:4377
```

## 常见启动问题

- 端口被占用（4377）：

```bash
lsof -nP -iTCP:4377 -sTCP:LISTEN
kill 进程ID
```

注意：`kill` 后面直接写数字 PID，不要写 `kill <PID>`。

## 当前支持

- 飞书多维表导入（真实接口）
- AI 生图通道
  - 即梦 / Seedream（Volcengine LAS）
  - Flux（Black Forest Labs API）
- Liblib 工作流同步与执行（自动拉取）
- OpenAI 质检（使用官方模型列表）
- 批量回写飞书

## 页面结构

- `导入中心`：同步飞书并选择记录导入批次
- `AI 生图`：直接生成素材并自动进入批次
- `批次工作台`：处理、质检、复跑、回写
- `系统配置`：连接入口卡片，点击后弹窗配置

## API

- `GET /api/bootstrap`
- `GET /api/feishu/records`
- `POST /api/feishu/sync`
- `POST /api/import/start`
- `POST /api/generate/start`
- `POST /api/process/start`
- `POST /api/qc/start`
- `POST /api/writeback/start`
- `POST /api/admin/config`
- `POST /api/admin/test/:kind`
- `POST /api/admin/generation/models`
- `POST /api/admin/liblib/workflows/sync`

## 目录

```text
asset-qc-workbench/
  public/
  src/
  data/
  server.js
```
