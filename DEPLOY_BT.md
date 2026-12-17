# 2026 深圳龙华网格员刷题库 · Linux + Docker + 宝塔部署指南

整个系统是单容器轻量全栈（FastAPI + SQLite + 响应式前端），占用内存仅 ~60MB，3 分钟即可在你的服务器上跑起来，**手机和电脑打开同一个地址自动同步进度与错题本**。

---

## 一、上传项目到服务器

1. 登录你的**宝塔面板** → 左侧点击 **文件** → 进入 `/www/wwwroot/`（或你习惯的目录，例如 `/opt/`）。
2. 将整个 `longhua-quiz-app` 文件夹打包成 `longhua-quiz-app.zip` 上传并解压（确保目录里能直接看到 `Dockerfile` 和 `docker-compose.yml`）。

---

## 二、启动 Docker 容器（二选一，任选一种即可）

### 方式 A：宝塔终端 / SSH 一行命令（最快，推荐）

```bash
cd /www/wwwroot/longhua-quiz-app
docker compose up -d --build
```

> 如果你的旧版 Docker 使用的是 `docker-compose`（带横杠），执行：
> ```bash
> docker-compose up -d --build
> ```
>
> *提示：如果国内服务器拉取 `python:3.12-slim` 基础镜像慢，先在宝塔 → Docker → 设置里配置好国内镜像加速源即可。*

### 方式 B：宝塔面板可视化部署

1. 打开宝塔左侧 **Docker** → **Compose 项目** → **添加 Compose 项目**。
2. 路径选择 `/www/wwwroot/longhua-quiz-app/docker-compose.yml`，名称填 `longhua-quiz`，点击 **确定** 即可自动构建并启动。

---

## 三、放行端口或配置域名访问

### 1. 直接用 IP + 端口访问（最快）
- 在宝塔左侧 **安全** → **放行端口**：放行 `8088`（如果用的是阿里云/腾讯云，也记得在云厂商安全组放行 `8088`）。
- 手机/电脑浏览器直接打开：`http://你的服务器IP:8088` 即可开始刷题！

### 2. 绑定域名 + HTTPS（更优雅，可选）
1. 宝塔左侧 **网站** → **反向代理**（或新建 PHP/纯静态站点 → 反向代理）。
2. 目标 URL 填：`http://127.0.0.1:8088`，发送域名填 `$host`。
3. 如需 HTTPS，在网站设置里一键申请 Let's Encrypt 免费证书，手机端体验更佳。

---

## 四、强烈建议：公网部署开启简易口令（10 秒搞定）

因为是单人自用刷题库，为避免被公网扫描器或陌生人误点乱改你的错题本，建议给它加一个简单口令：

1. 编辑 `docker-compose.yml`，把 `ACCESS_CODE=` 改成你自己的口令，例如：
   ```yaml
   - ACCESS_CODE=lh2026
   ```
2. 重启生效：
   ```bash
   docker compose up -d
   ```
3. 手机和电脑首次打开输入一次 `lh2026`，浏览器会自动记住，之后无需再输。

---

## 五、常用维护命令

- **查看运行状态**：`docker ps | grep longhua-quiz`
- **查看实时日志**：`docker logs -f longhua-quiz-2026`
- **备份你的刷题与错题数据**：直接备份 `./storage/quiz.db` 这一个文件即可。
- **停止服务**：`docker compose down`
