# mai journal

个人 maimai AP 图鉴、完成统计、封面生成与曲库维护工具。

前端使用 React、TypeScript 和 Vite；后端使用 FastAPI 和 SQLite。曲库以 `(id, difficulty)` 为主键，字段冲突由用户裁决，版本解析不调用 LLM。详见 [曲库结构与来源](docs/catalog-schema-and-sources.txt) 和 [更新流程](docs/catalog-update.txt)。

主导航分为「AP 图鉴」「我的机厅」「投稿整理」「设置」。完成统计与待核记录在 AP 图鉴内切换；单独生成、下载封面的入口放在投稿整理中，不要求连接 B 站。原有页面链接仍然有效。

## 开发检查

需要 Python 3.12 或 3.14、Node.js 24。CI 在 Linux 上执行同样的检查。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip==26.2.1
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m ruff check backend scripts tests deploy
.venv/bin/python -m ruff format --check backend scripts tests deploy
.venv/bin/python scripts/test_python.py

cd frontend
npm ci
npx playwright install --with-deps chromium
npm run lint
npm run format:check
npm run test:ci
```

Python 测试使用临时曲库、合成 TSV 和 Remy 页面，禁止外网；浏览器测试使用本地 mock API 与生成的图片。测试不需要个人成绩、查分 token、真实游戏素材或任何服务器凭据。

格式修改使用 `ruff format backend scripts tests deploy` 和前端的 `npm run format`。页面样式统一放在 `frontend/styles.css`，遵循 [前端约定](frontend/AGENTS.md)。

`frontend/dist/`、`release/` 和浏览器测试生成的 `output/*-audit/` 可重新构建。`output/` 同时保存最终封面，不能整目录清空；`data/` 和 `backend/runtime/personal.sqlite3` 是持久数据。完成表临时导出由后端按过期时间清理。

## 运行现有应用

测试和前端构建可从干净 checkout 执行；完整应用还需要单独准备曲库、素材和个人数据。这些不随源码发布：

- `data/catalog/`：曲库快照、曲绘、原始来源、人工裁决及 Remy 证据。
- `data/assets/`：版本底图、logo、字体及游戏 UI 素材。
- `backend/runtime/`：个人成绩、偏好、凭据及临时导出。
- 初次导入需要四份 AP TSV；已经完成导入的个人数据库应连同导入元信息迁移。

已有数据的本机环境使用 `./start-app.sh`，打开 `http://127.0.0.1:8766/`。数据相关接口见 [API 说明](backend/API.txt)。

应用使用 factory 启动，保持单用户、单 Uvicorn worker：

```sh
.venv/bin/python -m uvicorn backend.app:create_app --factory --host 127.0.0.1 --port 8766 --workers 1
```

服务器安装、数据迁移、systemd 单元和恢复步骤见 [部署文档](deploy/README.md)。公网入口使用 HTTPS 和应用内的 Master Key 登录页，无需用户名或用户系统；后端只监听本机。登录有效期为 30 天，可主动退出，刷新和服务重启不会丢失登录状态。生产模式会检查认证配置、已导入的个人数据库、曲库和素材；`/api/ready` 用于确认当前发布版本及数据库可读状态。

网页包含在线 PWA 清单和主屏幕图标，可在 iPhone 的 Safari 中添加到主屏幕。手机导出生成整张 PNG 后提供保存或分享操作；没有离线缓存和离线写入功能。

## 个人成绩同步

落雪查分器（LXNS）是唯一的成绩来源。打完歌后用第三方工具把成绩传到落雪，再在「设置」的数据与同步页面点「从落雪同步」。本站读取落雪完整成绩，并核准待确认的机厅记录；任务完成后，界面自动刷新成绩和待核记录。同步只能手动发起，没有定时拉取。需要先保存落雪个人 API 密钥（`X-User-Token`）。

完整成绩中的 AP/AP+ 标志用于核准，不能仅凭达成率推断 AP。落雪显示 AP 的谱面直接计为 AP，无需事先登记；需要机厅的谱面会显示「机厅待补」，可以之后再补。新增或修改于同步开始后的机厅记录留待下一次同步；同步失败不删除旧成绩或已确认的机厅。出现过的 AP 证据不会被之后缺失或降低的成绩撤销。

## Bilibili 投稿整理

录像继续在 B 站剪辑并首次投稿。在本站「投稿整理」扫码连接 B 站后，选择自己的稿件，指定谱面、录像达成率、录像定数和目标合集，预览后一次提交封面、标题及合集修改。不会重新编码或上传视频，也不会在后台批量修改历史稿件。

标题采用 `【maimai】曲名 Expert13.0 AP` 的格式；同曲同时有 STD 和 DX 谱面时加 `[STD]`/`[DX]` 后缀，保留镜像特例。成绩使用本次填写的录像成绩，不自动替换为当前个人最佳。封面继续使用同一个渲染器：16:9 使用 v8、4:3 使用原版布局，分别上传原始 PNG 并更新 `cover`、`cover43`。

载入稿件时，从原标题末尾识别 AP/AP+；未识别到标记时默认 AP，可手动选择。手动选择在重新载入同一稿件时保留，切换稿件时按新标题重新识别。标题与两种比例封面使用同一完成标记，已知镜像稿件对应开头的 PA/+PA；不从个人最佳或达成率推断本次录像的标记。

合集小节内按谱面的日服追加版本从旧到新、再按曲名升序排列，PLUS 单独排序，Re:MASTER 使用自身追加版本。同名同版本保留原相对顺序。预览显示目标位置和前后稿件，确认整理后维护该小节顺序并读回核对；已有合集也可以单独点击「检查合集顺序」，检查本身不修改 B 站。谱面身份或版本无法确定时会列出问题并阻止自动排序，不进行模糊匹配或调用 LLM。预览后合集被其他操作改动时，需要重新生成预览。

曲库更新完成后，「设置」的曲库面板列出「B 站稿件待更新」：已绑定谱面的稿件因定数变化或新增 STD/DX 谱面需要改标题时，显示新旧标题和原因。勾选后「预览」逐条重新生成封面（保留原 AP/AP+ 与录像达成率），「确认更新」按顺序提交，遇到第一条失败即停止。

任务与回执存入个人 SQLite，B 站登录凭据仅保存在运行目录的私有文件中。登录过期时重新扫码；没有登录的开发环境可以用 mock API 验证页面，测试不需要真实 Cookie。真实稿件修改只由页面的确认按钮触发。

## 持续集成

推送、Pull Request 或手动触发 [CI](../../actions/workflows/ci.yml) 时执行：

- Python 3.12/3.14：Ruff lint、格式、隔离回归测试。
- Node.js 24：ESLint、Prettier、样式规则、TypeScript、构建及 Chromium UI/导出测试。
- Python/npm 已知依赖漏洞检查。
- 仓库内容检查：禁止提交个人数据库、凭据、生成媒体和大文件。

Actions 固定提交 SHA，默认只有读取权限；成功构建的前端作为短期 artifact 保存。`main` 的 push 通过所有检查后，单独的发布任务以仓库写权限创建 `app-<完整 commit SHA>` release，包含代码、构建后的前端和校验和，不包含运行数据。同一提交重跑时会核对 tag 和资产的实际内容；只有完全一致才通过，不会覆盖已有资产。Dependabot 每周检查 Actions、npm 和 Python 依赖。

推送到主分支后，CI 全部检查通过并发布 release，最后一步通过 SSH 把安装包传给服务器并触发部署（服务器已缓存的依赖不重复上传）；服务器不轮询、也不访问 GitHub。部署器校验安装包、准备依赖、停止旧进程，然后切换代码；就绪检查失败时恢复旧代码，个人数据库不回滚。GitHub 只保存一把受限部署密钥，它在服务器上只能启动部署；个人数据固定存放在服务器的 `shared` 目录。

公开仓库不包含下载素材或字体的再分发授权。添加新资源时应单独确认其来源和使用条件。
