# AutoDirector

轻量化、零运行时依赖的 SillyTavern 原生第三方叙事导演扩展。**v2.0.0 / 热快照 v8**：默认零配置，打开即用；收起时只保留角落一枚极小浮标，展开后是 4 个标签页——`路线图 / 导演对话 / 偏好学习 / 设置`。输入框上方默认**不挂任何选项条**。

## v8 核心变化

- **活体地铁式路线图**：主线最粗，角色线与支线并行；多线站点自动渲染为多色换乘站。未来 2~4 站滚动预测，随合体编剧/重算更新；已发生与锁定站点不可篡改。支持单站重骰、整段重骰、`branchSeeds` 换路种子与一键回滚；被否节点进入 `rejectedDrafts`。
- **四栏偏好学习**：`tropes`（题材与关系）/ `kinks`（情趣与玩法）/ `style`（叙事风格）/ `exclusions`（排除项）。每条包含 `perspective`（`protagonist_active / protagonist_passive / mutual / neutral`）、`polarity`（`prefer / avoid`）、`status`（`inferred / confirmed`）、`evidenceCount`、`evidence`、`pinned`、`isNew`。**主动截胡/给别人戴绿帽（主角主动方）与主角被绿/苦主（主角承受方）是不同身份的独立词条，代码层不会合并或互相覆盖。**
- **自主低频学习**：每轮实质输入只写一条极短行为观察（纯“继续”/空输入不写，普通 Swipe 不记负面，删楼/重摇同步回滚）；`turnsSinceLearn >= 8` 或 `feedbackQueue >= 4` 时，优先并入当次合体编剧调用，否则阅读间隙做一次轻量复盘。自动推测必须得到 **≥2 个同向实质证据轮次**；`dismissedGuesses` 拦截已删推测；`confirmed` 与 `pinned` 不会被自动改写或淘汰。
- **口味 × 原卡本土化**：`arc.customFit` 改为 `tropeBlend / pacingStyle / castAngle / surpriseSlot / locked`；按“原卡主题/作者意图 > 排除项 > 已确认偏好 > 自动推测偏好”翻译，不跨卡照搬专名，不因偏好强改题材底色，保留 20%~30% 意外留白。
- **轻量设置**：默认 `diceNotify: "silent"`、`showQuickReplies: false`、主 API 复用酒馆当前模型；备用 API 表单仅在选中“使用备用 API”时出现。默认不显示骰点条；只有 `diceNotify === "pop"` 时 450ms 滚骰提示条才出现。
- **零污染**：不改酒馆本体源码，不往 `mes` 写任何系统文本或骰点；`secrets / truth / exclusions / dislikes / behaviorDigest / playProfile / future queue` 不进台前演员提示词与可见选项。仅安全的正向 `style` 短句（最多 2 条）可进临时槽位。

## 数据与上限

- **热快照**：写在消息隐藏扩展字段 `message.extra.autoDirector`，并镜像到 `swipe_info[swipe_id].extra.autoDirector`，随删楼/编辑/重摇天然回滚。目标 ≤ **4KB**（`SNAPSHOT_BUDGET_BYTES = 4096`），超出时按优先级压缩。
- **cold 聊天元数据**：`storyBible`、`pastArchive`、`rejectedDrafts`（近 5）、`lastRoadmapUndo`、`eventDeck`、`coldMemo`、`coldAspects`、`directorChat`（近 20）、`behaviorDigest`（近 12）、`turnsSinceLearn`、`dismissedGuesses`、`feedbackQueue`（≤12）、`cardTaste`、`cardProfile`。
- **偏好上限**：`tropes ≤8`、`kinks ≤10`、`style ≤6`、`exclusions ≤10`；`tag ≤16 字`、`note ≤40 字`。`pinned` 优先保留。
- **路线图上限**：顶层线路 ≤4；past 热保留最近 6 站，更早进 `pastArchive`；forecast 2~4 站；past/current/locked 受保护。
- **旧口味本兼容字段**：`likes / dislikes / stylePref` 仍保留在数据与导出中；新 UI 只展示 v8 四栏，自动学习写入四栏，旧的 `dislikes/stylePref` 继续用于演员隔离与旧数据兼容。

## 文件结构

```text
auto-director/
  manifest.json      # 原生扩展清单；generate_interceptor 指向全局拦截器
  style.css          # 全 ad- 前缀；深色磨砂玻璃；无纯白边
  src/
    schema.js        # v8 热快照、路线图规范化/重骰/回滚、冷存储、设置、JSON 容错
    templates.js     # 9 类零 Token 模具、5 维亲密轮换、branchSeeds 换路种子
    dice.js          # 纯 JS d100：成功/大成功/向前失败/100% 稳过/封顶 70%
    lore.js          # 精心读全字段角色卡 + 完整叙事世界书（2~3 批，不砍尾部）
    bagu.js          # 5 类八股/近邻复读体检
    taste.js         # 四栏偏好、perspective/polarity/evidence、行为摘要、口味×原卡
    engine.js        # 演员提示词、泄露守卫、关系锁、commit 转型、场景/亲密去重、事件抽牌
    director.js      # 开局建档、合体编剧、重算、补牌、导演私聊确认卡、三元组锁
    adapter.js       # 唯一宿主适配层：事件、双 API、读卡/世界书、微标签、TauriTavern 兼容装饰
    ui.js            # 浮标 + 4 标签抽屉（路线图/导演对话/偏好学习/设置）
    index.js         # 入口、控制器、路线图同步与重骰、低频学习、自动连播
  tests/core.test.js # node --test 57 个核心不变量
  scripts/build.js   # 零依赖 ESM 单文件打包
  dist/index.js      # 最终产物（663,212 bytes，gzip 159,739 bytes）
```

## 极简 4 标签页

1. **路线图**：线路筛选胶囊、隐藏未来剧透、重骰后续与回滚；竖向换乘地铁图；点击非已发生站点展开 `编辑 / 重骰节点 / 锁定 / 讨论调整`；底部折叠栏可查看/编辑/锁定原卡主题与当前适配，并重新精读世界书。
2. **导演对话**：独立私聊窗口；3 个快捷指令（快进过渡/增强拉扯与张力/安排角色交汇）；回复附变更确认卡，`应用更改 / 取消`，应用后可单步撤回。
3. **偏好学习**：自动学习开关；当前角色卡/全局通用切换；四栏标签墙；`[推测]` 可确认/移至全局/删除并屏蔽；手动输入回车新增；可锁定；底部折叠区 `立即分析更新 / 导出备份 / 导入备份`。
4. **设置**：启用、API 来源（当前模型默认选中并隐藏表单 / 备用 API 才展开 URL·Key·Model·最大字数·关思考·超时·流式·测试连通性）、自动学习、自动延伸路线图、判定骰子（静默/关键提示/关闭）；折叠的高级设置包含剧情基调、感情推进节奏、角色焦点、自动连播、输入框短动作提示条、世界书精读上限、重算楼数、清空本卡学习数据、恢复默认。

## 安装

### ① 手工放入扩展目录

把整个 `auto-director/`（保留 `dist/` 目录）放到：

- `SillyTavern/data/<user>/extensions/auto-director`
- 或 `SillyTavern/public/scripts/extensions/third-party/auto-director`

刷新酒馆 → **Extensions / 扩展 → Manage Extensions** 启用。**不要把 `dist/index.js` 平铺**；`src/adapter.js` 的宿主导入按五级 `../` 编写。

### ② Git 仓库 URL 安装

目录作为仓库根推送后，酒馆 → **Extensions → Install Extension → 填仓库 URL**。私有仓库需要酒馆宿主机带 Git 凭据；更新走扩展面板或重新安装。

### ③ TauriTavern

TauriTavern 2.5.0 的用户扩展目录：

```text
%APPDATA%\com.tauritavern.client\data\default-user\extensions\auto-director
```

如果扩展管理器中该扩展被禁用，请在酒馆扩展面板重新启用；TauriTavern 会以 `http://tauri.localhost/scripts/extensions/third-party/auto-director/dist/index.js` 提供脚本，适配层的五级宿主导入无需修改。TauriTavern 的已打开聊天消息 DOM 有时晚于 `CHAT_CHANGED` 绘制，1.1.1 起在聊天 hydrate 后额外做 700ms/1800ms 的只读楼层重装饰。

## 主 API / 可选副 API / CORS

- 默认 `api.useSecondary=false`：全部后台调用复用当前酒馆主 API 的 `generateRaw`（回退 `generateQuietPrompt`），零额外 Key。
- 备用 API 仅在前端 `fetch`，需允许 CORS。可填根域名、`/v1` 或完整 `/chat/completions`；`Base URL / apiKey / model / maxTokens / disableThinking / timeoutMs / streaming` 在选中后展开。
- 连通性测试区分：**CORS/网络失败**（没有拿到任何 HTTP 响应）vs **401/403 Key 权限**、**404 路径/模型**、**429 限流**、**5xx 上游**、**400 参数/中转不支持**。超时、429、503、CORS、坏 JSON 只静默降级，不弹窗、不阻塞主聊天。
- `disableThinking` 仅对识别得到的服务发送；未知中转不乱塞字段。慢速中转可开 `streaming`。

## 宿主 API 适配（已探测版本）

探测目标：SillyTavern `release` 提交 `591f1eb`（2026-12-20）；另实机验证 TauriTavern 2.5.0。

| 能力 | 实际接口 | 版本敏感点 |
| --- | --- | --- |
| 生成前拦截 | manifest `generate_interceptor: "AutoDirectorGenerateInterceptor"`；宿主调用 `(coreChat, contextSize, abort, type)` | 旧版无 `generateRaw` 时回退 `GENERATION_AFTER_COMMANDS` |
| 临时提示词 | `setExtensionPrompt(key, value, IN_CHAT=1, depth=1, scan=false, SYSTEM=0)` | 生成结束、中断、切聊天清空；不写 `mes` |
| 主后台生成 | `generateRaw({prompt, systemPrompt, responseLength, trimNames:false})`，回退 `generateQuietPrompt({quietPrompt, skipWIAN:true})` | `generateRaw` 无 AbortSignal，超时靠调用方放弃 + 三元组锁丢弃晚到结果 |
| 前台自动连播 | `Generate('normal', { automatic_trigger: true })` | 签名与 `automatic_trigger` 行为版本相关，升级需回归 |
| 事件 | `eventSource.on(event_types.*)`：`GENERATION_STARTED/STOPPED`、`MESSAGE_SENT/RECEIVED/EDITED/UPDATED/DELETED/SWIPED`、`CHAT_CHANGED/LOADED`、`CHARACTER_MESSAGE_RENDERED` | 事件名可能增减，缺失事件不硬依赖 |
| 隐藏状态 | `message.extra`；`message.swipe_info[swipe_id].extra` | 热快照双写，删楼/重摇自然回滚 |
| 聊天冷存储 | `chat_metadata` + `getContext().saveChat()` | 按聊天隔离 |
| 全局设置 | `extension_settings.autoDirector` + `saveSettings()` / `saveSettingsDebounced()` | 每次显式保存 |
| 角色卡全字段 | `characters[characterId]`；`data.creator_notes / first_mes / alternate_greetings`、顶层 `creatorcomment / first_mes`、`tags` 等 | V2/V3 卡字段位置不同，做兼容回退 |
| 卡级偏好/画像 | `data.extensions.autoDirectorTaste` / `autoDirectorProfile`；写入 `getContext().writeExtensionField(characterId, key, value)` | 群聊无单卡归属时回退聊天元数据；写入失败不影响聊天 |
| 世界书 | `scripts/world-info.js` 的 `getSortedEntries()`；回退 `loadWorldInfo + selected_world_info` | 纯排版/正则/状态栏词条被过滤，叙事词条保留全文 |
| 输入框 | `#send_textarea`、`#send_form`、`#nonQRFormItems` | DOM 选择器随主题/版本变化；点击选项只填草稿并触发 `input`，绝不点 `#send_but` |
| 楼层只读微标签 | `#chat .mes[mesid] .mes_block`，插在 `.mes_text` 之前 | 只读派生 DOM；微标签与反馈按钮会重建 |

已知限制：

1. 主 API 无法真正中止已发出的 HTTP 请求，只能放弃等待并丢弃晚到结果；副 API 使用 `AbortController`。
2. 自动连播依赖 `Generate('normal', { automatic_trigger: true })`，升级酒馆后先小号测试。
3. 自动偏好学习受证据门槛限制，新偏好可能滞后 2~8 个实质轮次，不会单轮贴标签。
4. 热快照目标 4KB；超长世界书/路线图/角色记忆会被压缩，冷存储不受此限。
5. 本版本在内部保留旧版阶段时间线（L1/L2）作为合体编剧的驱动源，再由它同步/生成可见路线图；界面不暴露这些字段。路线图的单站/整段重骰使用本地 `branchSeeds`，不额外消耗 LLM 请求。
6. 当前环境未运行真实 LLM 生成测试（避免消耗 API 和改动剧情）；加载、四标签 UI、路线图渲染、偏好页、TauriTavern 实机已验证。

## 开发与验收

```bash
cd auto-director
npm test                 # node --test tests/core.test.js
npm run build            # 零依赖打包 -> dist/index.js
node --check dist/index.js
```

本环境若 `node --test` 子进程受限，使用：

```bash
node --test --experimental-test-isolation=none tests/core.test.js
```

当前验证：

- **57 个核心测试全部通过**：v8 设置默认值、路线图生成/多线换乘/上限、单站与整段重骰/避免同种子/后续站点 stale/回滚、两轮证据门槛、主动与承受视角隔离、dismissed/pinned/cap、四栏偏好、taste JSON 往返、旧口味本兼容、演员泄露守卫、d100 全部边界、关系锁与 commit、三元组锁等。
- `dist/index.js` **663,212 bytes**，gzip **159,739 bytes**；`node --check` 通过。
- CSS：非 `ad-` 类名 0，纯白颜色 0。
- 用 Node ESM 宿主桩渲染了 4 标签页模板；TauriTavern 2.5.0 实机加载 `2.0.0` 后验证 `__autoDirectorApp`、拦截器、四标签、路线图/偏好/设置页面与默认 `showChoicesBar=false`；控制台无扩展错误。
- 测试脚手架（临时 Node 脚本、宿主桩）不在交付中，运行时无任何 npm 依赖。

