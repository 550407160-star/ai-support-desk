# AI 智能客服全栈平台

面向智能客服场景的全栈 Demo：用户聊天端、坐席工作台、监控看板，打通「前端界面 → 后端服务 → 关系型存储 → 缓存 → AI 回复与会话质检」完整链路。

## 功能

- **实时会话**：基于 WebSocket 双向推送消息、在线坐席、工单变更；含限流、心跳保活与消息落库。
- **AI 智能回复**：RAG 知识库检索，采用「先检索后回答」策略并标注来源引用；配置 `LLM_API_KEY` 后可接入大模型做回答改写。
- **会话质检**：情绪识别、敏感词与低置信度实时打分；负面会话自动建单，按在线坐席最小负载分配，附带质检告警。
- **多端视图**：用户聊天端、坐席工作台、监控看板（实时统计与工单列表）。
- **存储可切换**：关系型存储 MySQL / SQLite 双驱动，缓存 Redis / 内存双实现；无外部依赖也能一键运行。

## 技术栈

React 19 + Vite · Node.js 22 + Express 5 · WebSocket (ws) · MySQL (mysql2) / SQLite (node:sqlite) · Redis (ioredis) / 内存 · RAG 检索

## 快速启动

需要 Node.js 22.5+（使用内置 `node:sqlite`）。

```bash
# 1. 构建前端
cd web
npm install
npm run build

# 2. 启动单端口全栈服务（默认 http://localhost:3001）
cd ../server
npm install
SERVE_WEB=1 node index.js
```

打开 `http://localhost:3001`，可在页面中切换「用户端 / 坐席工作台 / 监控看板」。

## 切换 MySQL / Redis

默认无需外部服务，使用 SQLite 落盘到 `data/support.db` + 进程内缓存。配置环境变量即可无缝切换：

```bash
DB_DRIVER=mysql \
MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 \
MYSQL_USER=root MYSQL_PASSWORD=xxx MYSQL_DATABASE=ai_support_desk \
REDIS_URL=redis://127.0.0.1:6379 \
SERVE_WEB=1 node index.js
```

可选 LLM 改写：`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`；不配置时走本地知识库检索与模板回复。

## 测试与压测

```bash
cd server
node smoke.js                       # 端到端闭环：AI 回复 → 自动建单 → 分配 → 质检 → 人工回复 → 结单
CLIENTS=30 MESSAGES=5 npm run loadtest   # WebSocket 并发压测
```

实测结果（30 并发 × 5 条）：150/150 成功，吞吐 110.2 msg/s，P95 253ms。

## 目录结构

```
ai-support-desk/
├── web/        React + Vite 前端（聊天端 / 坐席工作台 / 监控看板）
└── server/     Express + WebSocket 后端
    ├── index.js     HTTP API 与 WebSocket 服务
    ├── db.js        MySQL / SQLite 双驱动
    ├── cache.js     Redis / 内存双实现
    ├── rag.js       知识库检索、情绪识别与质检
    ├── smoke.js     端到端闭环自测
    └── loadtest.js  并发压测脚本
```
