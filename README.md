# AutoDirector

轻量化、零运行时依赖的 SillyTavern 原生第三方叙事导演扩展。**v2.1.0 / 热快照 v8**：除首次必须填写**插件自己的独立 API** 外，其余全部零配置，打开即用；收起时只保留角落一枚极小浮标，展开后是 5 个标签页——`路线图 / 导演对话 / 偏好学习 / 设置 / 运行日志`。输入框上方默认**不挂任何选项条**。**AutoDirector 不会默认使用酒馆主 API。**

## v8 核心变化

- **真正的 DAG 路线图（含可视化树）**：路线图不是默认生成的，也不是从旧版内部时间线推导的。全新聊天在**尚未精读**时路线图为空；只有先喂入角色卡全字段、完整叙事世界书以及当前聊天已有的游玩记录（若存在），由导演提取 `roadmap` 后才会出现。主线 + 每个核心角色各占一条线；节点通过 `order` + `lineIds[]` + `fromNodeIds[]` 表达分支与多线交汇（交汇站可多亲，不会断线）；每个核心角色路线至少有一个节点，兜底节点标为 `origin: "placeholder"` 且在 UI 显示“待展开”。`status` 区分 `past / current / forecast`，未来节点滚动延伸；已发生与锁定站点不可篡改。路线图页顶部用 Git Graph 多轨 SVG 绘制节点与连线，点击节点只替换当前选中详情卡；支持单站/整段**轻量 LLM 重骰**（携带 `branchSeed`、`rejectedDrafts` 与保护约束）、回滚；被否节点进入 `rejectedDrafts`。精读 spine 现在强制至少 6000 输出 token、精简 storyBible/cast 输出；`castFocus=solo` 时只让模型输出原卡核心角色，避免把整张关系网写进 cast 导致 JSON 被截断；`finish_reason=length` 会明确报错而不是静默回退。
- **跨线关系与联动重骰**：`roadmap.crossLinks[]` 采用 `{id, fromId, toId, kind, label}`（最多 16 条），两端必须存在、无自环、按拓扑顺序只指向后方；`normalizeRoadmap` 校验、`lastRoadmapUndo` 与 `applyRoadmapForecastPlan` 会保留/过滤有效边。单站重骰使用 `fromNodeIds + crossLinks` 正向 BFS，只把真正受影响的未锁 forecast 标为 `stale` 并写入 `rippleReason`；`联动重骰下游` 仅重算这些节点。SVG 树叠加跨线 Bézier 曲线、箭头和悬停说明，点击节点高亮整条上下游因果链；线路筛选高亮该线与交汇节点；节点详情提供上游/下游跳转胶囊。
- **人物特色随机事件**：复用现有 `eventDeck`，事件牌新增可选 `ownerChars`、`traitAxis`（`coreDrive|flaw|contrast|tabooEdge|rel|memo|crossLine`）、`intensity`（`low|mid|high`）、`linkTarget`；`queue`/cue 带 `eventId`。选牌与 `tastePolicy` 联动：真正独核（`castFocusMode=solo` 或可用核心角色 ≤1）拦截 `cross` 与无关角色；纯爱模式允许非感情向跨线事件，仅过滤情敌/第三者暧昧/出轨/NTR 等感情向语义；主动截胡 + 禁止苦主视角会锁掉被动受害者方向；排除项过滤；近 3 次同角色同 `traitAxis` 的 `recentEvents` 冷却。牌堆无可用牌时直接从真实 `cast` 字段生成结构化兜底种子，不新增 LLM 请求。事件 cue 使用 `sanitizeActorCue` 清洗，`finalizeMessage` 真正演完后才把冷牌堆对应牌标 `used = true` 并写入 `recentEvents`；`mid/high`、`linkTarget` 为 `main/cross` 或手动触发时自动挂入 `origin: "random_event"` 节点并写入 `crossLinks`。路线图顶栏有手动“随机事件”按钮（绕过冷却，按选中角色线优先）。
- **关键节点双骰命运扳道器**：每条 `char:*` 个人线在 `isPivot` 关键节点用纯 JS 掷 `1d4` 跨度（按 `storyTone` 加权，锁定站顺延到下一个未锁 forecast，地平线不足标记待延伸）+ `d6` 交汇方向（左邻/主线/独线/右邻回绕/最久未交汇盲抽；连续 2 次交汇提高独线权重，连续 2 次独线提高交汇权重）+ 跨线时的 `conflict|merge|expose|ripple` 碰撞骰，并追加轻量 `1d6` 走向骰 `vibe`（温和日常/试探拉扯/压迫碰撞/大胆升级；连续 2 次 5–6 抬高下一次温和日常权重；未 crack 的亲密向 6 降档为试探拉扯）。每线同时最多 1 个待兑现下游 pivot；初始建档预掷一次。`relRole` 按 cast 区分同辈/长辈上位/已有伴侣/外部对手，缺省 `peer_ally`。结果存于节点可选字段 `isPivot` / `fateRoll`（`span,d6,mode,targetLineId,kind,vibe`），随热快照/删楼/swipe 回滚。跨线结果在下游节点挂 `lineIds`、`origin:"fate_dice"` 与 `crossLinks` 占位约束，下一次合体编剧/重推填入具体剧情；用户可在节点详情“重骰命运骰”或单独“重骰走向”，后者只换 `vibe`、不换跨度/方向/碰撞，并 BFS 标下游 stale。UI 用分段进度条可视化跨度/方向/走向/碰撞和下一关键站；`solo` 事件/命运骰仅真正单核（`castFocusMode=solo` 或可用核心角色 ≤1）时降级，不再按“纯爱”一刀切禁交汇。
- **四槽舞台指令（纯后台临时注入）**：`buildActorPrompt` 统一输出【当前局势】+【剧情许可与视角锁】+【本轮止步】+【边界】。局势读取当前角色线节点、`relRole`、`fateRoll.vibe/kind`；许可与视角锁按纯爱/主动截胡/开放多线/长辈/已有伴侣给出直白方向，明确“主动方+信息盲区”或“纯爱边界·允许跨线交锋但仅限非感情向”；止步结合当前节点 `doneWhen/doneWhenMet`（未满足只铺垫/试探，满足才放开到节点可达成处并保留玩家出手权）；边界只驱动 NPC 与环境，不替玩家代打主角。`sanitizeActorCue` 只过滤内部字段名、未来节点/秘密/节奏提示与命中的 exclusions，保留经 tastePolicy 允许的正向许可描述（如信息盲区、私密越界张力）。
- **Git Graph 多轨 SVG 路线树与全角色提取**：角色来源不止母亲/四姐妹。精读与动态同步会同时读取世界书人物条目、角色卡和柏宝书公开快照 `snapshot.npcs`（可用时还复用其历史/状态），把父亲、姐姐、姐夫/男友、追求者、下一代等所有真实具名角色各自建 cast 与 `char:*` 个人线；旧聊天重读时也会补齐缺失 cast，不会只保留原来的五人。单卡世界书出现 `母亲/大姐/二姐/三姐/四姐` 等独立人物条目时自动进入 ensemble；spine/合体 prompt 要求独立主线节点、独立个人线节点、少而精的 1→N / N→1 汇合，禁止把所有节点绑成 `["main","char:同一角色"]`。后续正文/柏宝书出现新的具名 NPC 时，`finalize`、`runCombined` 与聊天载入会自动补 cast、个人线和个人线占位节点（`solo` 显式模式除外）。树图改为左侧固定轨道列（主线 3px、角色 2px、颜色图例）+ 真实 Cubic Bézier 分叉/汇合 + 虚线 forecast/crossLink 箭头 + 右侧紧凑卡片区；普通 `main + 单角色` 节点不再误标交汇，只有 ≥2 条角色线汇合或显式 crossLinks 才标交汇。路线图头部新增“重新生成路线图”按钮，重新跑完整 spine 提取并保留现有关系状态；顶部筛选、轨道图例、右侧节点卡、SVG 圆点与详情摘要的点击已修复（兼容读取渲染的 `data-value` / `data-id`），点击轨道会切换线路，点击节点会更新唯一详情卡并高亮上下游，详情显示完整摘要、触发提示、节点条件与命运骰；路线图顶部实时显示“当前剧情进度”（当前节点、柏宝书时间/地点/在场/情境/计划/最近压缩记忆），并订阅 BaiBaiBook 公共变更通知自动刷新。生成路线图失败时会在路线图顶部显示错误横幅、状态、运行日志开始记录与失败原因；spine 超时提高到至少 120 秒、分批 90 秒，CORS/网络快速失败自动重试一次；运行日志保留错误条目优先于普通成功日志，并支持“只看失败”筛选。新增“随机小剧情”按钮：通读世界书后随机抽取几个世界书角色，用其世界书线索 + 分支种子生成可能的小事件，挂到当前节点并 crossLink 回主线；spine API 失败时自动用这套世界书随机小剧情兜底。修复节点详情标签占满网格列导致标题/摘要竖排的排版错误。路线图区只保留**一个**当前选中节点详情卡（默认当前节点，点击其他节点替换），删除“来自：”重复行，摘要缺失时如实显示“待补充摘要”，主题区直接读取冷 `storyBible` 的完整主题/基调/钩子与真实生效偏好，不再展示截断残句和万能 customFit 模板。
- **模拟压测护栏**：每轮后台四槽最多承接 1 个主爆点 + 1 个低强度暗流，优先级为临时导演纸条/手动随机事件 > d100 大失败或大成功 > 节点到达/命运交汇 > 自动随机事件；被压住的自动事件回队延后，不丢不叠。`vibeRoll × d100` 合成护栏让 `warm_daily + 大失败` 走温和场内尴尬露馅、`bold_escalate + 失败` 走擦边被打断/留把柄；在场校验阻止不在场角色被随机事件/交汇瞬移；hot 快照新增 `blindspots` 秘密知情表并在四槽【边界】注明不知情角色；新增 `narrativePace`（慢炖/标准/混沌）与 `pauseRoadmap`，慢炖/暂停态关闭 `flatStreak>=2` 自动推路线；亲密/1v1 专注场景默认压制无关自动事件；路线图页支持 1~3 轮临时导演纸条；`char:*` 支持 active/dormant/exited，`exited` 不进 d6=6 与自动随机事件池；`runCombined` 可更新 `relRole`；节点 `stay>2` 时自动切换【本轮止步】角度；被跳过的关键节点会把未兑现 `fateRoll` 标为挂起待重绑。事件消耗改用热快照 `usedEventIds` 并随删楼/swipe 回滚同步还原冷牌堆 `used`，不再白废特色卡。
- **旧聊天快照修复**：读取旧聊天时，如果 hot 快照中的标题/摘要/主题被旧版 `fitSnapshot` 截断，而冷存储仍保留 spine 运行日志，会从日志只读恢复完整标题、摘要、触发提示、doneWhen 与 `storyBible` 主题；不会用残句覆盖更长的冷文本，也不会虚构 cast/泳道。
- **纯爱语义边界而非禁交汇**：`compileTastePolicy` 拆分 `pureLoveMode` 与旧 `oneOnOne` 兼容字段；纯爱模式下 `cross` 事件、跨线 `crossLinks`、命运骰 1/5/6 均正常生成，并在交汇/约束中携带 `boundary:"pure_love"` / `romanceBoundary:"pure_love"`。`spine`、合体、重骰、补牌等后台 prompt 透传“纯爱边界：仅主线 CP 推进感情，其他角色可参与冲突/结盟/助攻/乌龙/旧账/利益博弈，严禁第三方暧昧、情敌撬墙角、移情、背德、拖沓三角误会”；台前演员只收到正向互动锚点，不泄露排除词。`forbiddenThirdParty` 仅过滤情敌/第三者暧昧/出轨/NTR 等感情向语义，不再拦截非感情向多角色交互；真正 `solo` 才把 1/5/6 降级为主线牵连/自身旧账/性格反差等非跨角色结果。
- **四栏偏好学习**：`tropes`（题材与关系）/ `kinks`（情趣与玩法）/ `style`（叙事风格）/ `exclusions`（排除项）。每条包含 `perspective`（`protagonist_active / protagonist_passive / mutual / neutral`）、`polarity`（`prefer / avoid`）、`status`（`inferred / confirmed`）、`evidenceCount`、`evidence`、`pinned`、`isNew`。**主动截胡/给别人戴绿帽（主角主动方）与主角被绿/苦主（主角承受方）是不同身份的独立词条，代码层不会合并或互相覆盖。**
- **自主低频学习**：每轮实质输入只写一条极短行为观察（纯“继续”/空输入不写，普通 Swipe 不记负面，删楼/重摇同步回滚）；`turnsSinceLearn >= 8` 或 `feedbackQueue >= 4` 时，优先并入当次合体编剧调用，否则阅读间隙做一次轻量复盘。自动推测必须得到 **≥2 个同向实质证据轮次**；`dismissedGuesses` 拦截已删推测；`confirmed` 与 `pinned` 不会被自动改写或淘汰。
- **口味 × 原卡本土化**：`arc.customFit` 改为 `tropeBlend / pacingStyle / castAngle / surpriseSlot / locked`；按“原卡主题/作者意图 > 排除项 > 已确认偏好 > 自动推测偏好”翻译，不跨卡照搬专名，不因偏好强改题材底色，保留 20%~30% 意外留白。
- **柏宝书联动（可选）**：检测到 `globalThis.STBaiBaiBook`（公共 API v1）且 `useBaiBaiBook` 开启时，只读复用柏宝书的 `getSnapshot()` / `getHistory()` / `getFloor()`：spine 精读用其压缩历史+状态替代重读整段聊天，`coverage` 缺口用同一 API 的楼层正文补齐；合体编剧/重算/路线重骰会加入其当前状态、NPC 好感、计划、场景、物品与变量。柏宝书未安装/未就绪/缺口无法补齐时自动回退原始聊天读取。只使用公开 DTO，不读取其内部响应式对象或 chatMetadata。
- **GitHub 自动更新**：仓库已公开；`manifest.json` 设 `"auto_update": true`，并通过 GitHub 仓库 URL 安装（保留 `.git`）。启动后 2.5s 调用宿主 `/api/extensions/version` 检查；发现新提交时调用 `/api/extensions/update` 更新并在空闲时自动刷新；**抽屉标题栏中有独立的“更新”按钮**，设置页也提供“检查 GitHub 更新”。本地手动复制的目录不会自动更新，会提示重新用 Git 安装。详见下文“自动更新”。
- **可拖动挂件**：角落浮标支持鼠标/触摸拖动，位置保存在本地 `localStorage`；抽屉在浮标位置变化后自动贴近浮标显示，窗口 resize 会自动夹回可视区域。
- **轻量设置**：独立 API 表单（Base URL / API Key / Model / 最大字数 / 关思考 / 超时 / 流式 / 测试连通性）始终可见，**提供“保存 API 设置”按钮；点击“测试连通性”前也会先保存当前表单**；`AutoDirector` 不会默认复用酒馆主模型。默认不显示骰点条；只有 `diceNotify === "pop"` 时 450ms 滚骰提示条才出现。
- **当前角色卡 / 群聊显示**：路线图页和设置页显示当前角色卡；群聊显示成员列表，随聊天切换刷新。
- **自定义头/尾提示词**：可在设置页填写“头部提示词”“尾部提示词”，并选择应用到演员临时提示词、导演后台 LLM（精读/合编/重骰/补牌/私聊/偏好学习）或两者；提供独立保存按钮。
- **运行日志**：新增“运行日志”标签，记录每一步演员提示词、精读/合编/重骰/补牌/私聊/连通性测试的输入与输出（含系统提示词）；每聊天保留最近 20 条，**单条输入/输出完整显示，不再在 8000 字处截断**；总容量超过约 800k 字符时丢弃最旧条目；可清空。日志会包含世界书/隐藏剧情，注意剧透。
- **零污染**：不改酒馆本体源码，不往 `mes` 写任何系统文本或骰点；`secrets / truth / exclusions / dislikes / behaviorDigest / playProfile / future queue` 不进台前演员提示词与可见选项。仅安全的正向 `style` 短句（最多 2 条）可进临时槽位。

## 数据与上限

- **热快照**：写在消息隐藏扩展字段 `message.extra.autoDirector`；当存在 `swipe_info` 时完整快照只写当前 swipe 槽，共享 `message.extra` 仅保留最小 `{v:8}` 占位，避免双倍膨胀。目标 ≤ **16KB**（`SNAPSHOT_BUDGET_BYTES = 16384`）；节点完整标题、完整 cast、原卡主题/基调/钩子不再被 `fitSnapshot` 截断；`spoiler`、`triggerHint`、`doneWhen`、`storyBible` 以冷存储为唯一真相源，`roadmapTexts` 按 `nodeId` 映射保留完整文本。`fitSnapshot` 只压缩选项、队列、暗线等非关键长文本；即使仍超出预算也绝不裁 cast、泳道、节点标题或原卡主题。
- **cold 聊天元数据**：`storyBible`、`roadmapTexts`（节点长文本冷备份）、`pastArchive`、`rejectedDrafts`（近 5）、`lastRoadmapUndo`、`eventDeck`、`coldMemo`、`coldAspects`、`directorChat`（近 20）、`behaviorDigest`（近 12）、`turnsSinceLearn`、`dismissedGuesses`、`feedbackQueue`（≤12）、`cardTaste`、`cardProfile`、`runLog`。**单卡时 `cardTaste/cardProfile` 唯一主存是角色卡扩展字段（600ms 防抖写入）；群聊或无卡归属才回退聊天元数据。** 超出 6 个的 `past` 节点先进入 `pastArchive`，再裁剪热快照。
- **偏好上限**：`tropes ≤8`、`kinks ≤10`、`style ≤6`、`exclusions ≤10`；`tag ≤16 字`、`note ≤40 字`。`pinned` 优先保留。
- **路线图上限**：主线 + 每个角色各一条 line，线路 ≤13、cast ≤12；past 热保留最近 6 站，更早进 `pastArchive`；forecast 2~14 站（新增分支按角色优先保留）；past/current/locked 受保护。未精读时 lines/nodes 为空。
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
    baibai.js        # 柏宝书 STBaiBaiBook 公共 API v1 只读桥接与上下文格式化
    bagu.js          # 5 类八股/近邻复读体检（显式 style 偏好优先，不硬压用户风格）
    taste.js         # 四栏偏好、perspective/polarity/evidence、行为摘要、口味×原卡、tastePolicy 编译
    engine.js        # 演员提示词、泄露守卫（含 offscreen/triggerHint）、关系锁、commit 转型、场景/亲密去重、事件抽牌
    fate.js          # 关键节点命运双骰（纯 JS 确定性 RNG、跨线约束、重骰与 BFS stale）
    director.js      # 开局建档、合体编剧、重算、补牌、导演私聊确认卡、路线重骰、三元组锁
    adapter.js       # 唯一宿主适配层：事件、独立 API（非酒馆主 API）、读卡/世界书、微标签、TauriTavern 兼容装饰
    ui.js            # 浮标 + 5 标签抽屉（路线图/导演对话/偏好学习/设置/运行日志）+ SVG 路线树
    index.js         # 入口、控制器、路线 DAG、路线重骰、tastePolicy 联动、低频学习、自动连播
  tests/core.test.js       # 87 个纯 JS 核心不变量
  tests/controller.test.js # 25 个控制器级 mock 集成测试
  scripts/build.js         # 零依赖 ESM 单文件打包
  dist/index.js            # 最终产物（890,062 bytes，gzip 218,218 bytes）
```

## 极简 5 标签页

1. **路线图**：线路筛选胶囊、隐藏未来剧透、**随机事件**、关键节点命运双骰（分段进度条可视化跨度/方向/碰撞与下一关键站）、重骰命运骰、联动重骰下游与回滚；顶部 **SVG 分层树状图**，按 `order` 分层、用曲线连接 `fromNodeIds` 与 `crossLinks`，节点显示线路色点/状态/交汇/锁定/关键，点击节点高亮跨线上下游因果链；线路筛选高亮该线及交汇节点。下面是节点详情列表（上游/下游跳转胶囊、编辑/重骰节点/重骰命运骰/锁定/讨论调整/联动重骰下游）；未精读时不自动烧 API，只显示“开始精读并生成路线图”按钮与进度；底部折叠栏可查看/编辑/锁定原卡主题与当前适配，并重新精读世界书。
2. **导演对话**：独立私聊窗口；3 个快捷指令（快进过渡/增强拉扯与张力/安排角色交汇）；回复附变更确认卡，`应用更改 / 取消`，应用后可单步撤回。
3. **偏好学习**：自动学习开关；当前角色卡/全局通用切换；四栏标签墙；`[推测]` 可确认/移至全局/删除并屏蔽；已有词条可直接编辑 `tag / note`；手动输入回车新增；可锁定；底部折叠区 `立即分析更新 / 导出备份 / 导入备份`。
4. **设置**：启用、**插件 API（OpenAI 兼容）**（始终展开：Base URL·API Key·Model·最大字数·关思考·超时·流式·测试连通性；未填写时后台编排静默停用，不回退酒馆主 API）、自动学习、自动延伸路线图、判定骰子（静默/关键提示/关闭）；折叠的高级设置包含剧情基调、感情推进节奏、角色焦点、自动连播、输入框短动作提示条、世界书精读上限、重算楼数、清空本卡学习数据、恢复默认。

## 安装

### ① 手工放入扩展目录

把整个 `auto-director/`（保留 `dist/` 目录）放到：

- `SillyTavern/data/<user>/extensions/auto-director`
- 或 `SillyTavern/public/scripts/extensions/third-party/auto-director`

刷新酒馆 → **Extensions / 扩展 → Manage Extensions** 启用。**不要把 `dist/index.js` 平铺**；`src/adapter.js` 的宿主导入按五级 `../` 编写。

### ② Git 仓库 URL 安装（推荐）

仓库已公开：`https://github.com/RenwickQiu/auto-director`。酒馆 → **Extensions → Install Extension** 填入该 URL（可选 `main` 分支）安装。TauriTavern 安装后目录必须带 `.git`；这样 Update all / 自动更新才能工作。仅复制目录不含 `.git`，只能运行，不能更新。

### ③ TauriTavern

TauriTavern 2.5.0 的用户扩展目录：

```text
%APPDATA%\com.tauritavern.client\data\default-user\extensions\auto-director
```

如果扩展管理器中该扩展被禁用，请在酒馆扩展面板重新启用；TauriTavern 会以 `http://tauri.localhost/scripts/extensions/third-party/auto-director/dist/index.js` 提供脚本，适配层的五级宿主导入无需修改。TauriTavern 的已打开聊天消息 DOM 有时晚于 `CHAT_CHANGED` 绘制，1.1.1 起在聊天 hydrate 后额外做 700ms/1800ms 的只读楼层重装饰。

## 独立 API / CORS

- **必填**：AutoDirector 只使用在 `设置 → 插件 API` 里填写的独立 OpenAI 兼容接口（`baseUrl / apiKey / model / maxTokens / disableThinking / timeoutMs / streaming`）。表单默认展开、可编辑、可测试。
- **不会回退酒馆主 API**：`callLLM` 在后端永远走插件自己的 API；未填 Base URL 或 Model 时直接按配置错误静默降级，不调用 `generateRaw` / `generateQuietPrompt`。
- Base URL 可填根域名、`/v1` 或完整 `/chat/completions`。该 API 由浏览器 `fetch` 直连，需要允许 CORS。
- 连通性测试区分：**未配置独立 API** / **CORS 或网络失败**（没有拿到任何 HTTP 响应，含超时/429/5xx 降级）/ **Key、URL 或模型错误**（400/401/403/404/422）/ **模型拒答或空 JSON**（空响应、无法解析）。超时、CORS、坏 JSON 只静默降级，不弹窗、不阻塞主聊天；路线图页和设置页都会显示当前错误状态。
- **打开旧聊天不会自动烧 token**：取消 hydrate 自动多批精读；路线图空状态提供显式按钮 `开始精读并生成路线图`，并显示精读/建档进度。只有消息数 ≤2 的全新聊天才保留首轮自动建档；存量旧聊天即使继续发消息也只提示按钮，不自动调用 API。

## 自动更新（GitHub）

- `manifest.json` 设 `"auto_update": true`，TauriTavern 的 Update all / 应用版本变更时会把它当作可自动更新扩展。
- 扩展自身在启动后约 2.5 秒调用 `/api/extensions/version`；若当前提交落后于 GitHub `main`，调用 `/api/extensions/update` 拉取，并在未生成、未输入草稿时自动刷新页面。
- 设置页的“检查 GitHub 更新”可手动触发同一流程；安装目录没有 `.git` 时只会显示提示，不会破坏文件。
- 更新由宿主 Git 接口完成；仓库必须公开，且安装目录必须来自 GitHub URL/Git 克隆。

## 柏宝书联动

- 仅在 `globalThis.STBaiBaiBook` 存在且 `apiVersion === 1` 时启用；设置默认开启，可关闭。
- 只读调用公共 API：`getSnapshot()`、`getHistory()`、必要时 `getFloor()`；不访问柏宝书内部 `memory` 对象或 `chatMetadata`。
- 精读：若压缩历史可用，直接用其历史/当前状态替代重读整段原始聊天；`coverage.missingAiFloors` 通过同一公共 API 的 `getFloor()` 补齐（最多 20 楼，单楼限制 4000 字）。缺口无法补齐时回退原始聊天。
- 合体编剧/重算/路线重骰：附加柏宝书当前状态、NPC 内外好感、计划、场景、物品、变量与 coverage 说明，减少重复总结。
- 兼容：未安装、尚未 ready、coverage 不完整且无法补齐、或设置关闭时走原有路径；不会因为柏宝书未完成初始化而阻塞 AutoDirector。

## 宿主 API 适配（已探测版本）

探测目标：SillyTavern `release` 提交 `591f1eb`（2026-12-20）；另实机验证 TauriTavern 2.5.0。

| 能力 | 实际接口 | 版本敏感点 |
| --- | --- | --- |
| 生成前拦截 | manifest `generate_interceptor: "AutoDirectorGenerateInterceptor"`；宿主调用 `(coreChat, contextSize, abort, type)` | 仅走这一条原生路径，不再注册 `GENERATION_AFTER_COMMANDS`，避免重复准备；拦截器完全同步，只接受 normal/swipe/regenerate/continue，跳过 quiet/impersonate/first_message |
| 临时提示词 | `setExtensionPrompt(key, value, IN_CHAT=1, depth=1, scan=false, SYSTEM=0)` | 生成结束、中断、切聊天清空；不写 `mes` |
| 后台 LLM 通道 | **仅**前端 `fetch` 到用户填写的 OpenAI 兼容 API（`/chat/completions`）；带 `AbortController` 与超时 | 与酒馆主 API 完全解耦；未配置就静默停用，不回退主 API。不同转发服务的 CORS/参数兼容需自查 |
| 前台自动连播 | `Generate('normal', { automatic_trigger: true })` | 签名与 `automatic_trigger` 行为版本相关，升级需回归 |
| 事件 | `eventSource.on(event_types.*)`：`GENERATION_STARTED/STOPPED`、`MESSAGE_SENT/RECEIVED/EDITED/UPDATED/DELETED/SWIPED`、`CHAT_CHANGED/LOADED`、`CHARACTER_MESSAGE_RENDERED` | 事件名可能增减，缺失事件不硬依赖 |
| 隐藏状态 | `message.extra`；`message.swipe_info[swipe_id].extra` | 有 `swipe_info` 时必须读取当前 swipe 自己的副本；副本被淘汰时跳过该楼并向前一找，不回退共享 `extra`；每楼保留当前 + 最近 4 个 swipe 副本 |
| 聊天冷存储 | `chat_metadata` + `getContext().saveChat()` | 按聊天隔离 |
| 全局设置 | `extension_settings.autoDirector` + `saveSettings()` / `saveSettingsDebounced()` | 每次显式保存 |
| 角色卡全字段 | `characters[characterId]`；`data.creator_notes / first_mes / alternate_greetings`、顶层 `creatorcomment / first_mes`、`tags` 等 | V2/V3 卡字段位置不同，做兼容回退 |
| 卡级偏好/画像 | `data.extensions.autoDirectorTaste` / `autoDirectorProfile`；写入 `getContext().writeExtensionField(characterId, key, value)` | 群聊无单卡归属时回退聊天元数据；写入失败不影响聊天 |
| 世界书 | `scripts/world-info.js` 的 `getSortedEntries()`；回退 `loadWorldInfo + selected_world_info` | 纯排版/正则/状态栏词条被过滤，叙事词条保留全文 |
| 输入框 | `#send_textarea`、`#send_form`、`#nonQRFormItems` | DOM 选择器随主题/版本变化；点击选项只填草稿并触发 `input`，绝不点 `#send_but` |
| 楼层只读微标签 | `#chat .mes[mesid] .mes_block`，插在 `.mes_text` 之前 | 只读派生 DOM；微标签与反馈按钮会重建 |

已知限制：

1. 独立 API 由浏览器直接请求，必须允许 CORS；超时/网络失败会静默降级（不弹窗、不阻塞聊天）。请求由 `AbortController` 中止。
2. 自动连播依赖 `Generate('normal', { automatic_trigger: true })`，升级酒馆后先小号测试。
3. 自动偏好学习受证据门槛限制，新偏好可能滞后 2~8 个实质轮次，不会单轮贴标签。
4. 热快照目标 16KB；超长世界书/路线图/角色记忆会被压缩，路线节点长文本和完整事件牌/路线历史在冷存储；6 角色 13 节点压测保留 7 线路、6 cast、13 节点、queue3、recentEvents6 与 6 条 crossLinks；完整标题/cast/原卡主题不再截断（10,618 B 原样保留）。
5. 路线图只由精读提取产生（角色卡 + 世界书 + 已有聊天记录 → spine 输出 route DAG）；未精读前为空。`arc.l1/l2` 作为旧版兼容字段保留读取/阶段文案，但不再作为路线图的未来来源；路线未来由 `roadmap`/`roadmapForecast` 驱动。`autoExtendRoadmap` 打开时，合体编剧/重算仅在 `forecast < 2`、`flatStreak >= 2`、判定 `fail`/`crit`、LLM 返回 `driftDetected: true` 或偏好复盘到期时回写未锁定 forecast；普通 `success` 不触发路线重写。单站/整段重骰改走轻量 LLM 规划，不再只本地换标题。
6. 持久化：单卡 `cardTaste/cardProfile` 写角色卡扩展字段（防抖），群聊回退 `chat_metadata`；旧聊天打开只展示按钮，不自动调用多批 API。仓库已推送到 GitHub 并设为公开；TauriTavern 已通过 GitHub 安装 2.1.0，实测扩展加载、拦截器注册、四标签 UI、柏宝书公共 API 可用、自动更新检查（当前 f6a4372 最新）。未配置独立 API，未发送真实 LLM 对话测试。

## 开发与验收

```bash
cd auto-director
npm test                 # node --test tests/core.test.js tests/controller.test.js
npm run build            # 零依赖打包 -> dist/index.js
node --check dist/index.js
```

本环境若 `node --test` 子进程受限，使用：

```bash
node --test --experimental-test-isolation=none tests/core.test.js
```

当前验证：

- **112 个测试全部通过**（87 个纯 JS 核心 + 25 个控制器级 mock）：关键节点命运双骰的跨度/锁定顺延/左右邻与主线/最右回绕/最久未交汇盲抽/连续交汇与独线软保底、走向骰 1d6 映射、pure love vs open_harem 在 6 点的指令差异、未 crack 降档、长辈默认不误出越界语义、连续 5–6 后的日常权重回调、真单核 vs 纯爱跨线、命中跨线 `boundary:"pure_love"`、纯爱随机事件允许非感情向 cross 并过滤情敌/第三方暧昧、后台 prompt 透传纯爱边界而演员 prompt 正向且不泄露排除词、四槽舞台指令、主动方/盲区锁定、`doneWhen` 未满足与满足时的止步差异、`sanitizeActorCue` 保留允许正向前提且过滤内部字段、fateRoll 随热快照拟合与回滚、控制器自动预掷/重骰命运骰/重骰走向并标下游 stale、6 角色 13 节点 16KB 压测、四爆点同轮只出 1 主爆点、临时导演纸条最高优先级并延后自动事件、`warm_daily + 大失败` 温和露馅、`bold_escalate + 失败` 擦边打断、`blindTo` 边界注入、`exited` 不进 d6=6/自动池、删楼恢复 `usedEventIds` 与冷牌堆可用、在场校验/焦点锁、慢炖/暂停关闭 flat 自动推路线、五角色世界书回归（17 字主题/10+ 字标题完整保留、6 条泳道、5 cast、跨度4落点、非 solo 命运骰）、世界观+柏宝书建 cast（父亲/三位姐夫男友/追求者/下一代至少 10 人各自 cast+char 线）、旧单线聊天重读补 cast、动态柏宝书 NPC 自动补个人线、Git Graph 多轨 SVG 断言（≥3 不同节点 x、非垂直 Bézier、普通节点不误标交汇、默认只显示 1 个详情卡）、世界书随机小剧情预测与主线回链、点击预测节点显示完整摘要、API 失败自动本地小剧情兜底、节点详情排版修复、旧快照从冷 runLog 恢复完整标题/摘要/主题、长输入/输出日志、自定义头/尾提示词、API 设置持久化、推理模型重试、柏宝书联动、GitHub 更新、拦截器顺序、swipe 淘汰、卡级防抖、DAG 多亲、重骰、tastePolicy、泄露守卫、卡级唯一主存。
- 独立 API：设置 `api.useSecondary` 固定为 true（不回退主 API），UI 表单默认可见；`callLLM` 在未填 Base URL/Model 时直接按配置错误静默降级。
- `dist/index.js` **890,062 bytes**，gzip **218,218 bytes**；`node --check` 通过。清理前 683,945 / gzip 163,842；后续新增关闭性逻辑、GitHub 自动更新、柏宝书桥接、可拖动挂件、自定义提示词、运行日志、SVG 路线树、随机事件闭环、跨线联动、命运双骰、走向骰可视化、四槽舞台指令、模拟压测护栏、Git Graph 多轨树与测试支撑使原始体积增加约 201.3KB。
- CSS：非 `ad-` 类名 0，纯白颜色 0。
- 用 Node ESM 宿主桩与 TauriTavern 实机验证了 5 标签页模板、路线树、自定义提示词、运行日志、API 保存、角色卡读取与 GitHub 更新；当前聊天实机数据用于确认角色卡与路线图显示。运行时无任何 npm 依赖。


