# 2026 深圳龙华网格员刷题系统（longhua-quiz-app）

一款面向 **2026 深圳龙华区网格员考试** 的轻量级全栈刷题与复习系统。基于 **FastAPI + SQLite + 响应式原生前端**，单容器内存占用仅约 60MB，支持手机与电脑多端访问并自动同步刷题进度与错题本。

---

## 核心功能

- **分类刷题**：支持单选、多选、判断等客观题练习，实时判题并记录作答进度。
- **错题本与收藏**：自动归集错题，支持手动标记/取消收藏、错题统计汇总及错题导出。
- **模拟考试**：按规则随机组卷计时测试，交卷后自动评分与复盘。
- **历年真题**：支持按套卷作答、进度记录与一键重置重刷。
- **主观题背诵**：支持标记掌握状态（未看 / 学习中 / 已掌握）并记录个人复习笔记。
- **考前速查表**：内置高频考点速查资料（`cheatsheet.json`），随时翻阅。
- **账号与安全**：支持账号登录鉴权（Token）、登录失败次数限流防爆破，数据按账号隔离存储。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 后端框架 | Python 3.12 + FastAPI + Uvicorn |
| 数据存储 | SQLite（持久化于 `storage/quiz.db`）+ JSON 题库 |
| 前端页面 | 原生 HTML / CSS / JavaScript（响应式布局，适配手机端） |
| 部署方式 | Docker / Docker Compose |

---

## 目录结构

```text
longhua-quiz-app/
├── app/
│   ├── main.py            # FastAPI 路由与核心业务逻辑
│   └── db.py              # SQLite 数据库初始化与读写封装
├── data/
│   ├── questions.json     # 客观题题库
│   ├── past_exams.json    # 历年真题套卷
│   ├── subjectives.json   # 主观题与参考要点
│   └── cheatsheet.json    # 高频考点速查表
├── static/
│   ├── index.html         # 前端主页面
│   ├── app.css            # 样式表
│   └── app.js             # 前端交互逻辑
├── storage/               # 运行时 SQLite 数据库存放目录（自动生成，不入库）
├── Dockerfile             # Docker 镜像构建文件
├── docker-compose.yml     # Docker Compose 编排配置
├── requirements.txt       # Python 依赖清单
└── DEPLOY_BT.md           # Linux + Docker + 宝塔面板详细部署指南
```

---

## 快速开始

### 方式一：Docker Compose 一键运行（推荐）

```bash
git clone git@github.com:wyyy-web/longhua-quiz-app.git
cd longhua-quiz-app
docker compose up -d --build
```

启动后浏览器访问：`http://localhost:8088`（健康检查接口：`http://localhost:8088/api/health`）。

> 如需部署到云服务器（含宝塔面板配置、端口放行与 HTTPS 反向代理），请参考 [DEPLOY_BT.md](./DEPLOY_BT.md)。

### 方式二：本地 Python 运行

```bash
# 1. 创建并激活虚拟环境（Windows PowerShell）
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. 安装依赖
pip install -r requirements.txt

# 3. 启动开发服务
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

启动后浏览器访问：`http://127.0.0.1:8000`。

---

## 数据持久化与备份

- 所有刷题记录、错题本、收藏和主观题笔记均保存在 `./storage/quiz.db` 中。
- Docker 部署已通过卷挂载（`./storage:/app/storage`）持久化数据，重建容器不会丢失进度。
- 备份数据时只需定期复制 `./storage/quiz.db` 文件即可。
