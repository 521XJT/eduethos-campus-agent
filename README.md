# 知芯 · EduEthos 高校课程智能体

面向高校课程的课程专属问答与教学辅助应用。本仓库是可独立运行的公开源码演示版：使用 Node.js 内置 HTTP 服务与内置 SQLite 存储，自带一门完全虚构的合成课程《开源软件协作实践》，用来展示资料检索、引用依据、学生/教师课程权限、成绩记录和离线教学演示。

> **合成演示声明**：仓库中的课程名称、6 条讲义、课程目标、考核点、班级、合成学生甲/乙/丙、成绩、问答样例和统计样本均为本项目专门编写的虚构演示内容，不来自任何真实高校、教师、学生或真实教学材料。演示密码仅为本地样例，不是任何线上凭据。项目不包含原始交付包、真实学校材料、生产数据库、上传文件、日志、旧部署脚本或密钥。  
> 本项目不宣称已通过任何教学效果评估、安全认证或生产级合规审查，请按下方“验证范围与限制”理解实际验证程度。

## 功能范围

### 保留并接入主程序的功能

- **课程问答**：`POST /api/chat`。未配置模型密钥时进入“文档检索 · 模型未配置”模式，返回授课资料原文摘录、来源编号与可核对片段；内置合成课程共 6 条资料。
- **课程专属提示词与检索**：根据课程画像（名称、范围、目标、价值方向）生成系统提示词；中文 bigram 与英文词元检索，不依赖外部数据库或向量服务（`worker/retrieval.mjs`、`worker/api.mjs`）。
- **账号与会话**：内置 SQLite（`node:sqlite`）保存账号、scrypt 哈希口令、会话、课程、资料、目标、考核矩阵、成绩、作业、通知与学习记录；登录使用 HttpOnly、SameSite=Strict Cookie，HTTPS 来源下附加 Secure（`server/accounts-api.mjs`、`server/store.mjs`）。
- **课程管理**：教师/管理员可读取课程详情、生成无模型规则回退草案、新建与维护合成演示课程、维护考核点和成绩，学生仅能访问有权限的课程；写操作校验同源来源（`server/course-api.mjs`）。
- **教学辅助接口**：保留教学问答、作业与提交、通知、教师简报、模型配置、学习记录状态等后端模块及对应页面脚本（`server/teaching-agent.mjs`、`server/assignment-api.mjs`、`server/briefing.mjs`、`server/model-api.mjs` 等）；其中本次测试**未逐项覆盖**的接口见“验证范围与限制”。
- **纯静态前端**：`dist/` 内页面和脚本由主服务按白名单直接托管，无需前端构建。离线预置问答位于 `dist/data.js`（明确标注“预置合成讲义回答”，不是 AI 模型输出）；统计页样本由 `dist/analytics.js` 生成，含 36 条合成问答并标记 `synthetic: true`。
- **可复用的问答处理模块**：`worker/api.mjs`、`worker/model-client.mjs` 与 `worker/demo-auth.mjs` 以 Fetch Request/Response 形式提供问答、模型客户端和可选演示认证辅助函数；Node 主服务直接导入 `worker/api.mjs`，无需构建或 Worker 部署。

### 合成演示数据

| 项目 | 内容 |
| --- | --- |
| 内置课程 | `course-open-source-practice`《开源软件协作实践》，“计算机类实践课程（合成演示）” |
| 合成讲义 | `worker/documents.json` 与 `dist/data.js`：6 条，编号 `demo-doc-01` 至 `demo-doc-06`，来源标记 `synthetic:demo-doc-0x` |
| 课程画像 | 3 个目标（权重 0.40 / 0.35 / 0.25），2 个考核点“协作实践记录”(homework)、“开源项目实践”(lab) |
| 合成班级 | “开源协作演示班”，教师 + 4 名学生：演示学生与合成学生甲/乙/丙 |
| 合成成绩 | 7 条：演示学生 86/92，甲 78/84，乙 93/90，丙 74 与 1 条待录入 |
| 统计样本 | 36 条合成学生提问，仅用于展示统计构建逻辑 |

所有合成数据均为原创示例；如自行接入真实课程，请自行确认对资料和数据的发布授权，不要提交真实个人数据、未授权教材或密钥。

## 环境要求

- **Node.js >= 22.5.0**（需要内置 `node:sqlite`；`node --test` 与 Fetch API）。本次实际在 **Node.js v24.22.3 / Windows PowerShell** 验证，未对更早的 Node 22 小版本实测。
- **无需安装 npm 依赖**：运行时第三方代码仅已内置于 `dist/vendor/alpine.min.js` 的 Alpine.js 3.17.4 及其内嵌 Vue 响应式模块，无 `package-lock.json`、无构建步骤。
- 浏览器可访问本机 HTTP 服务即可；模型密钥为可选项。

## 快速开始（仅本机演示）

在仓库根目录打开 PowerShell：

```powershell
$env:PUBLIC_ORIGIN = 'http://127.0.0.1:8767'
$env:DEMO_LOGIN_ENABLED = '1'
$env:DEMO_DATA_ENABLED = '1'
node server/index.mjs
```

或使用指定 Node 可执行文件（把路径替换为你机器上的 Node 22.5+ 路径）：

```powershell
& 'C:\path\to\node.exe' server/index.mjs
```

终端出现类似以下内容后，在浏览器打开 <http://127.0.0.1:8767>：

```text
Demo accounts ready: demo_admin, demo_teacher, demo_student
Builtin course ready: course-open-source-practice
Synthetic demo data ready: 1 class, 4 students, 7 scores added
EduEthos accounts listening on 127.0.0.1:8767
```

默认监听 `127.0.0.1:8767`；运行时自动创建 `runtime/eduethos.sqlite`（及同目录 `model.json`），这些路径已被 `.gitignore` 忽略，请勿提交。

### 演示账号（自动合成，仅限本地）

| 用户名 | 角色 | 说明 |
| --- | --- | --- |
| `demo_admin` | admin | 演示管理员 |
| `demo_teacher` | teacher | 演示教师、合成课程负责人 |
| `demo_student` | student | 演示学生，合成成绩 86 / 92 |

统一演示密码：`Demo12345678`。也可用环境变量 `DEMO_LOGIN_PASSWORD` 覆盖，但不要在任何公开部署中依赖公开默认密码。合成学生 `demo_peer_1`、`demo_peer_2`、`demo_peer_3` 同样使用演示密码创建，用于展示教师成绩册。

**该开关不是生产认证方案**：必须在可被公网访问的部署中关闭 `DEMO_LOGIN_ENABLED` 与 `DEMO_DATA_ENABLED`。关闭后本快照不会自动创建可登录账号。仓库保留 `server/manage.mjs` 作为账号/班级管理 CLI 源码（`bootstrap-admin`、`create-user` 等在交互式终端中隐藏输入口令），部署者可研究并按需使用；本次仅做语法检查，**未做 CLI 端到端验证**，使用前请先在临时数据库自行核验。

### 从 `.env` 启动

主入口只在显式设置 `ENV_FILE` 时载入文件（调用 `process.loadEnvFile`）：

```powershell
Copy-Item .env.example .env
# 按需编辑本地 .env；不要提交
$env:ENV_FILE = './.env'
node server/index.mjs
```

`.env` 仅作本机配置示例。环境说明：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:8767` | 服务对外同源地址，用于 Cookie/Origin 校验；`NODE_ENV=production` 时必须显式设置 |
| `HOST` / `PORT` | `127.0.0.1` / `8767` | 本机监听地址与端口 |
| `DATABASE_PATH` | `runtime/eduethos.sqlite` | SQLite 数据文件，测试使用临时目录 |
| `MODEL_CONFIG_PATH` | 数据库同目录 `model.json` | 运行时模型配置存储；勿提交 |
| `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`LLM_MODEL`、`LLM_PROVIDER` | 空、官方地址、`deepseek-flash`、`deepseek` | 可选 OpenAI 兼容模型接入；**未配置密钥时使用检索摘录模式**。本次未验证真实模型调用 |
| `DEMO_LOGIN_ENABLED` | 关闭 | `1/true/yes/on` 开启演示账号；默认跟随合成种子开关 |
| `DEMO_DATA_ENABLED` | 跟随 `DEMO_LOGIN_ENABLED` | 是否补充合成学生与成绩；显式 `0/false` 可关闭 |
| `DEMO_LOGIN_PASSWORD` | `Demo12345678` | 仅本机演示账号密码 |
| `ENV_FILE` | 未设置 | 启动时从指定文件载入环境变量 |
| `TRUST_PROXY` | 未设置 | 仅经确认的回环代理后设置 `loopback`，用于信任最后一级 `x-forwarded-for` |

## 验证与测试

以下命令均在仓库根目录执行，不写入原项目目录，不安装任何依赖：

```powershell
# 语法与文件边界静态检查
node scripts/check.mjs

# 测试（自动使用系统临时目录中的临时 SQLite，测试结束清理）
node --test tests/app.test.mjs
```

本次在 Windows PowerShell + Node.js v24.22.3 的实测摘要：

- `node scripts/check.mjs`：通过（23 个第一方 JavaScript 文件语法与相对导入解析有效、仓库共 32 个文件，并检查 README/LICENSE/NOTICE/禁止运行文件）。
- `node --test tests/app.test.mjs`：`tests 11 / pass 11 / fail 0`（服务端 1 个父测试 + 6 个子测试，另有 4 个离线模块测试）。
- 实际覆盖：
  1. 静态首页、前端注入、白名单外路径 404、`/api/health`；
  2. 登录 Origin 校验、错误密码、Cookie 属性、会话读取、合成课程与学生只读详情；
  3. 未登录/身份不匹配聊天被拒、无模型模式返回 6 条资料中的许可证证据；
  4. 教师详情含 4 名合成学生和 7 条合成成绩，学生无权写成绩；
  5. 无模型课程草案规则回退、教师新建合成课程；
  6. 关闭并重启同一临时数据库后不重复播种（第二次添加 0 条成绩），教师修改后的成绩仍保留；
  7. 检索模块主题排序、`worker/api.mjs` 直接零模型检索合同；
  8. `dist/data.js` 离线合成回答的命中、引用、越界、资料不可用和追问；
  9. `dist/analytics.js` 对 36 条合成样本的分类统计与近 7 天筛选。
- 实测中未出现 npm 安装、外网模型请求或对原目录的写入。

## 验证范围与限制

- **已实测**：上述 Node 服务端端到端 API/静态托管、临时 SQLite 持久化与幂等、未配置模型检索路径、离线前端数据/统计脚本的 Node 沙箱执行、全部第一方 JavaScript 语法与相对导入检查。
- **未验证**：
  - 真实 DeepSeek/其他模型的网络调用、结构化输出稳定性、超时与错误重试；测试不包含真实密钥。
  - 浏览器中的完整交互与视觉回归（未运行浏览器端自动化）；页面脚本仅做语法检查，`data.js` 与 `analytics.js` 做了 VM 逻辑测试，其他 UI 脚本未执行。
  - 作业提交、通知、教师简报、教学辅助、管理员模型配置等其余接口的端到端行为。
  - `server/manage.mjs` 账号管理 CLI 的实际执行（仅通过语法检查）；其主要流程需要交互式终端。
  - Cloudflare Workers 入口及其在线部署/构建：旧 Worker 入口引用了未随快照提供的生成模块，已从源码中移除；当前保留 `worker/api.mjs` 及其依赖的检索、模型客户端与 `demo-auth.mjs` 辅助模块。
  - 生产反向代理、TLS、备份恢复、并发压力、多实例共享限流与安全审计；登录限流为进程内内存计数，不是分布式配额。
  - 更早版本的 Node.js（要求 >=22.5.0）、Linux/macOS 运行。
- **残余风险**：`node:sqlite` 随 Node 版本可能有实验性提示或行为差异；演示账号密码为公开值，绝不能用于公网；若运营者自行导入真实课程资料，需要自行承担合规与数据保护责任。模型提示词中“课程思政”仅为通用可配置教育功能，本仓库没有真实课程思政材料。

## 目录结构

```text
.
├── .env.example               # 不含密钥的环境变量示例
├── .gitignore                 # 排除运行时数据库、模型配置、密钥和日志
├── LICENSE                    # MIT（Copyright 2026 Xiaoxie）
├── README.md
├── THIRD_PARTY_NOTICES.md     # Alpine.js / Vue 内嵌模块 MIT 声明与全文
├── package.json               # 无 dependencies；start/test/check 脚本
├── dist/                      # 静态前端、合成预置问答、统计与 Alpine.js
├── server/                    # Node 入口、账号/课程/成绩 API、管理 CLI 与 SQLite store
├── worker/                    # 检索、模型客户端、Fetch 处理函数、认证辅助与合成 documents.json
├── scripts/check.mjs          # 语法与仓库边界检查
└── tests/app.test.mjs         # Node 内置测试运行器测试
```

## 许可与第三方声明

- 本项目原创代码与合成演示内容采用 **MIT License**，见 `LICENSE`（Copyright 2026 Xiaoxie）。
- `dist/vendor/alpine.min.js` 为第三方构建产物，保留原始许可头及内嵌的 `@vue/shared`、`@vue/reactivity` 声明；完整许可见 `THIRD_PARTY_NOTICES.md`。除该文件外未发现其他第三方代码/素材。
- 请在再分发时保留 `LICENSE`、`THIRD_PARTY_NOTICES.md`、前端第三方许可头和 `dist/vendor/alpine.min.js` 内的原始声明。
- 本仓库不包含任何真实高校标识、教材原文、学生名单或生产凭据；如发现遗漏，请停止公开并先核查。
