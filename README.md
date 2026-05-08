# Multi-Model Bridge

[English](#english) | [中文](#中文)

---

## English

### What is this?

A lightweight local proxy that converts **OpenAI Responses API** requests into **Chat Completions** requests for any OpenAI-compatible backend (DeepSeek, MiMo, etc.).

Use it to point tools like **Claude Code**, **Codex**, or any OpenAI SDK client at non-OpenAI models without changing their API format.

### Features

- **Multi-backend routing** — route requests to DeepSeek, MiMo, or any OpenAI-compatible API based on model name
- **Responses API → Chat Completions** — full protocol translation including streaming, tool calls, and context continuation
- **Admin dashboard** — visual management page at `http://127.0.0.1:8788/`
- **Hot-reload config** — add/remove backends from the dashboard without restarting
- **Auto model discovery** — fetch available models from upstream providers
- **Local API key auth** — protect your bridge with a local key
- **Mock mode** — test the full flow without real API keys
- **Zero dependencies** — pure Node.js, no npm install needed

### Quick Start

#### Prerequisites

- Node.js 18+ (or place `node.exe` in a `runtime/` folder next to the scripts)

#### Run self-test (no API key needed)

```bash
npm test
```

#### Start the bridge

```bash
# Windows: double-click 启动.cmd
# Or manually:
node server.mjs
```

The admin dashboard opens automatically at `http://127.0.0.1:8788/`.

#### Configure your client

Point your OpenAI-compatible client at the bridge:

```
base_url = http://127.0.0.1:8788/v1
model    = deepseek-v4-pro
api_key  = my-bridge-key
```

### Configuration

#### backends.json

```json
{
  "backends": [
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "baseUrl": "https://api.deepseek.com",
      "apiKeyFile": "api-key.txt",
      "models": ["deepseek-v4-pro", "deepseek-chat"],
      "defaultModel": "deepseek-v4-pro"
    },
    {
      "id": "mimo",
      "name": "MiMo",
      "baseUrl": "https://token-plan-cn.xiaomimimo.com/v1",
      "apiKeyFile": "mimo-api-key.txt",
      "models": ["mimo-v2.5-pro", "mimo-v2.5"],
      "defaultModel": "mimo-v2.5-pro"
    }
  ],
  "defaultBackend": "deepseek"
}
```

API keys are stored in plain text files (`api-key.txt`, `mimo-api-key.txt`). These are excluded from git via `.gitignore`.

#### Routing Logic

1. **Exact match** — model name found in a backend's `models` list → route to that backend
2. **Fallback** — no match → route to `defaultBackend`

#### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 8788 | Listen port |
| `HOST` | 127.0.0.1 | Listen address |
| `LOCAL_API_KEY` | my-bridge-key | Local auth key for clients |
| `MOCK_MODE` | 0 | Enable mock mode (no real API calls) |
| `REQUEST_TIMEOUT_MS` | 300000 | Upstream request timeout (ms) |
| `MAX_HISTORY` | 200 | Max conversation history entries |

### API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /v1/models` | List available models |
| `POST /v1/responses` | Create response (JSON + SSE streaming) |
| `GET /v1/responses/:id` | Get response by ID |
| `DELETE /v1/responses/:id` | Delete response |

### Supported Capabilities

- Streaming (SSE) and non-streaming responses
- Tool/function calling with `tools` and `tool_choice`
- `previous_response_id` for context continuation
- DeepSeek `reasoning_content` (thinking mode)
- `instructions` field translation
- String and array `input` formats

### Project Structure

```
├── server.mjs          # Core bridge server
├── backends.json       # Backend routing config
├── smoke-test.mjs      # API test suite
├── test-bridge.mjs     # Auto-start mock + run tests
├── start-bridge.ps1    # PowerShell launcher
├── verify-real.ps1     # Real API verification
├── 启动.cmd            # One-click start (Windows)
├── 打开管理页面.cmd     # Open admin dashboard
└── 验证链路.cmd        # Verify real API link
```

---

## 中文

### 这是什么？

一个轻量级本地代理，将 **OpenAI Responses API** 请求转换为任意 OpenAI 兼容后端（DeepSeek、MiMo 等）的 **Chat Completions** 请求。

适用于 **Claude Code**、**Codex** 或任何 OpenAI SDK 客户端，无需修改客户端代码即可使用非 OpenAI 模型。

### 功能特性

- **多后端路由** — 根据模型名自动路由到 DeepSeek、MiMo 或任意 OpenAI 兼容 API
- **Responses API → Chat Completions** — 完整协议转换，支持流式输出、工具调用、上下文续接
- **可视化管理页面** — `http://127.0.0.1:8788/` 图形化管理所有后端
- **热重载配置** — 在管理页面添加/删除后端，无需重启服务
- **自动获取模型** — 从上游自动拉取可用模型列表
- **本地 API Key 鉴权** — 用本地 key 保护你的中转服务
- **Mock 模式** — 无需真实 API Key 即可完整测试
- **零依赖** — 纯 Node.js，不需要 npm install

### 快速开始

#### 前置条件

- Node.js 18+（或将 `node.exe` 放在脚本同目录的 `runtime/` 文件夹中）

#### 自测（不需要 API Key）

```bash
npm test
```

#### 启动服务

```bash
# Windows: 双击 启动.cmd
# 或手动启动：
node server.mjs
```

管理页面会自动打开：`http://127.0.0.1:8788/`

#### 配置客户端

将 OpenAI 兼容客户端指向中转服务：

```
base_url = http://127.0.0.1:8788/v1
model    = deepseek-v4-pro
api_key  = my-bridge-key
```

### 配置说明

#### backends.json

```json
{
  "backends": [
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "baseUrl": "https://api.deepseek.com",
      "apiKeyFile": "api-key.txt",
      "models": ["deepseek-v4-pro", "deepseek-chat"],
      "defaultModel": "deepseek-v4-pro"
    },
    {
      "id": "mimo",
      "name": "MiMo",
      "baseUrl": "https://token-plan-cn.xiaomimimo.com/v1",
      "apiKeyFile": "mimo-api-key.txt",
      "models": ["mimo-v2.5-pro", "mimo-v2.5"],
      "defaultModel": "mimo-v2.5-pro"
    }
  ],
  "defaultBackend": "deepseek"
}
```

API Key 以明文存储在文件中（`api-key.txt`、`mimo-api-key.txt`），已通过 `.gitignore` 排除。

#### 路由逻辑

1. **精确匹配** — 模型名在某个后端的 `models` 列表中 → 路由到该后端
2. **默认回退** — 无匹配 → 路由到 `defaultBackend`

#### 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | 8788 | 监听端口 |
| `HOST` | 127.0.0.1 | 监听地址 |
| `LOCAL_API_KEY` | my-bridge-key | 本地鉴权 key |
| `MOCK_MODE` | 0 | 启用 mock 模式 |
| `REQUEST_TIMEOUT_MS` | 300000 | 上游请求超时（毫秒） |
| `MAX_HISTORY` | 200 | 最大会话历史条数 |

### API 端点

| 端点 | 说明 |
|------|------|
| `GET /v1/models` | 获取模型列表 |
| `POST /v1/responses` | 创建响应（JSON + SSE 流式） |
| `GET /v1/responses/:id` | 获取指定响应 |
| `DELETE /v1/responses/:id` | 删除指定响应 |

### 支持的能力

- 流式（SSE）和非流式响应
- 工具/函数调用（`tools` 和 `tool_choice`）
- `previous_response_id` 上下文续接
- DeepSeek `reasoning_content`（思考模式）
- `instructions` 字段转换
- 字符串和数组 `input` 格式

### 项目结构

```
├── server.mjs          # 核心桥接服务
├── backends.json       # 后端路由配置
├── smoke-test.mjs      # 接口自测套件
├── test-bridge.mjs     # 自动启动 mock 并跑测试
├── start-bridge.ps1    # PowerShell 启动脚本
├── verify-real.ps1     # 真实链路验证
├── 启动.cmd            # 一键启动（Windows）
├── 打开管理页面.cmd     # 打开管理页面
└── 验证链路.cmd        # 验证真实链路
```

---

## License

MIT
