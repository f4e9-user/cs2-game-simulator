# CS2 电竞选手人生模拟器

一款以 CS2 职业生涯为主题的文字冒险与数值模拟游戏。玩家从路人新人起步，每周安排计划，按天推进日历。可以组业余队打公开赛，从青训争取一队席位，或单靠高分天梯获得带薪试训。

[五人组队、队友去留、赞助和差旅](./README-game.md#业余队) · [公开赛球探与试训复评](./README-game.md#公开赛球探) · [青训归属、个人天梯、比赛日历和实测记录](./docs/2026-12-14-calendar.md)

本仓库按前后端分离结构组织：

- 前端：Next.js 15、React 18、Zustand、TypeScript
- 后端：Cloudflare Workers、Hono、D1、KV、Vitest
- 本地 Qwen 可以参与俱乐部规划、青训试训和生涯叙事。断开后由游戏规则继续模拟。

职业合同、五人评估、个人目标和本地 AI 的规则见[改版与实测记录](./docs/2026-12-14-career-management.md)。

玩法细节见 [README-game.md](./README-game.md)。设计与实现说明集中在 [docs](./docs) 目录。

---

## 核心玩法

- 开局随机 3 个特质，可重抽 1 次。
- 在 4 个可分配竞技属性上分配 10 点初始点数，`experience` 不参与开局分配。
- 每周安排一次行动点，逐日推进或快进至事件和比赛。
- 通过训练、天梯、休息、赚钱、商店、战队和赛事形成长期策略。
- 用压力、疲劳、手感、名气、团队信任和经济压力共同塑造生涯走势。
- 通过青训、赛事和天梯进入半职业或职业阶段。

---

## 当前系统

- 日常行动：天梯、系统训练、休息、度假、健身、冥想、心理训练、代练、陪玩指导、网吧打工。
- 行动 Combo：同回合顺序行动可触发一次性连锁收益。
- 事件系统：训练、天梯、战队、试训、赛事、媒体、生活、救助、博彩、作弊、休养、对手、直播、经纪人和赛事上下文事件。
- 长事件流程：战队面试、家人危机、队内冲突、Bo3 / Bo5 系列赛等同回合事件链。
- 战队系统：申请、等待回应、面试、Offer、接受 / 拒绝、离队、合同、薪资和跳槽代价。
- 阵容系统：队友角色、个性、属性、默契、队伍信任、协同和离队压力。
- 队伍管理：队友加练、战术会议、安抚更衣室、挽留核心队友、队伍训练重点。
- 赛事系统：报名窗口、资格门票、战队门槛、VRS 积分门槛、多阶段 bracket、弃赛和资格返还。
- 财务页可查每周收支、薪资和奖金分成，管理训练装备、备赛服务、住房出租、借款、典当、商务活动和模拟投资。
- AI 叙事：开场故事、事件润色、流式叙事、自由行动判定、商店叙事、生涯总结、社交动态和临时事件生成。
- 调试页：查看 session、LLM 日志、AI 状态、AI 事件缓存和事件流程状态。
- 生涯收束：压力崩溃、普通退役、传奇、赛事荣誉等结局和总结面板。

---

## 仓库结构

```text
cs2-game-simulator/
├── README.md
├── README-game.md
├── docs/
├── backend/
└── frontend/
```

更多系统级设计请直接看 `docs/implementation-roadmap.md` 和相关设计文档。

---

## 本地开发

### 1. 安装依赖

```bash
cd backend
npm install

cd ../frontend
npm install
```

### 2. 准备 Worker 配置

复制本地模板：

```bash
cd backend
cp wrangler.toml.local wrangler.toml
```

按需填写：

- D1 `database_id`
- KV namespace id
- `[vars]` 中的 AI 配置

本地模板使用 `AI_PROVIDER = "qwen-local"`。在能访问局域网部署的机器上，将 `LOCAL_QWEN_KEY` 放进 `backend/.dev.vars`，重启 Worker。密钥只供后端访问指定的 Qwen 服务，不能写入前端、仓库或 `wrangler.toml`。缺少密钥或选择 `AI_PROVIDER = "none"` 时使用离线文案，训练、交易和比赛均能照常进行。

游戏里的货币单位和旧存档相同，1 点显示为 ¥1,000。财务页提供收支、商店与住房、商务与生活、模拟投资。详见[经济改版与实测](docs/2026-12-13-economic-playtest.md)。

### 3. 初始化本地 D1

```bash
cd backend
npm run db:init:local
```

### 4. 启动后端

```bash
cd backend
npm run dev
```

默认地址：`http://127.0.0.1:8787`

健康检查：`http://127.0.0.1:8787/api/health`

### 5. 启动前端

创建 `frontend/.env.local`：

```bash
NEXT_PUBLIC_API_BASE=http://127.0.0.1:8787
```

启动：

```bash
cd frontend
npm run dev
```

默认访问：`http://localhost:3000`

调试页：`http://localhost:3000/debug`

---

## 常用脚本

后端：

- `npm run dev`：启动 Cloudflare Worker 本地开发服务
- `npm run deploy`：部署 Worker
- `npm run db:init:local`：初始化本地 D1
- `npm run db:init:remote`：初始化远端 D1
- `npm run typecheck`：运行 TypeScript 检查
- `npm run test`：运行 Vitest

前端：

- `npm run dev`：启动 Next.js 开发服务
- `npm run build`：构建前端
- `npm run start`：启动生产构建
- `npm run lint`：运行 Next lint
- `npm run typecheck`：运行 TypeScript 检查

---

## 推荐阅读

- [README-game.md](./README-game.md)：完整游戏规则说明
- [docs/implementation-roadmap.md](./docs/implementation-roadmap.md)：系统落地顺序
- [docs/game-design-improvement-notes.md](./docs/game-design-improvement-notes.md)：设计打磨方向
