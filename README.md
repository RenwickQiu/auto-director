# AutoDirector

轻量化、零运行时依赖的 SillyTavern 原生第三方叙事导演扩展。装好即默认全自动运行：角落一枚极小的张力/暧昧温度浮标（绝不自动弹窗），输入框上方一条可折叠的 Galgame 选项胶囊条；后台只管在阅读间隙做**最多一次**合体编剧请求。

## 解决什么

1. **角色被动不推进**：短输入/自动连播时由本地授权演员接管主角并完成起承转合，结尾必须留钩子而不是把球踢回玩家。
2. **剧情无反转**：预置 `plant → press → reveal` 三段式反转模具与 `eventDeck` 牌堆，禁止空降大雷。
3. **缺整体性与人物弧光**：一次精读原卡（`creator_notes` / `first_mes` 全文与叙事类世界书全文，不截尾）→ `storyBible` + `arc` 四幕 + `cast.voice` 声线锚点。
4. **忽略作者本意**：`authorIntent`（premise / tone / hookSeeds）可手改、可锁定，重算大纲与私聊 Patch 都不得覆盖锁定的作者意图。
5. **角色扁平同质化**：每个角色有 `voice.speech / coreDrive / taboo / contrast`，每轮只注入**当前在场角色**的声线锚点与 `actorMask`。
6. **文风八股、“淫商”低**：本地正则体检 5 类问题（微表情模板、段尾升华、旁白阅读理解、朗诵腔、近邻动作复读），命中才给一条一次性摄像机纠偏；没有任何额外 LLM 调用。
7. **女角色光速白给**：代码硬锁 5 阶段关系；未 `gateMet` 拦截 `crack/commit` 并替换成 `anti_rush` 纸条；`direct` 模式才放宽门槛。
8. **满好感后无获得感 + 单角色防腻**：`commit` 后以 `vibe` 起伏、`coldMemo` 永久收集墙与旧梗回响维持新鲜感；`solo` 单核模式压制第三者，用 `solo_spark` 补位并记录 `antiRepeat.recentScenes` / `recentIntimate` 指纹做轮换，亲密后自动留 `1~2` 轮呼吸拍（可被 `direct` 或许愿跳过）。
9. **输入门槛高**：输入框上方 3~4 枚 Galgame 选项胶囊（短标题 + 本地实时成功率），点击填入草稿、**绝不自动发送**；追加补字仍保留所选项的判定，完全换写则取消。
10. **缺乏量化悬念**：全部 `d100` 由本地 JS 真随机投骰。高好感/`commit` 可达 100% 稳过，仍照常掷骰保留大成功；未过 gate 的越界判定封顶 70%；失败是“向前失败”，强制带出新阻力或线索。

## 口味本、游玩画像与「口味 × 原卡」定制

扩展不再只“猜玩家喜欢什么”，而是把**显式反馈 + 行为语义复盘**分开处理，全部可见可改、纯本地：

- **两层口味本**：`globalTaste`（扩展全局设置，跨卡生效）与 `cardTaste`（当前角色卡扩展字段，单卡隔离；群聊/旧宿主回退聊天元数据）。结构 `{likes, dislikes, stylePref}`，硬上限 likes≤10 / dislikes≤10 / stylePref≤6，每条 rule≤28 字；`pinned` 规则在蒸馏合并中绝不被覆盖或删除。每条规则还有 `origin`（`explicit` 显式 / `inferred` 复盘推测），UI 分别显示普通 / `[推测]`。
- **显式反馈队列 `feedbackQueue`**（聊天冷存储，≤12 条）：AI 楼层微标签旁的极小 👍/👎（悬停或触屏显示，可补半句理由）；手改 L0/L1/L2/终局/作者意图/声线；填写“换个走向”的原因；导演私聊里表达的长期偏好；以及复盘产生的 0~2 条高置信候选。**普通 Swipe 不采集**，且重摇/删楼会回滚对应的行为记录。
- **低频沉淀**：队列≥5 时在阅读间隙至多跑一次轻量蒸馏；也可在档案页手动点“沉淀习惯”。输出严格 JSON 规则补丁，合并去重、超上限只裁未钉死规则、新/改规则标 `isNew`；失败/超时/坏 JSON 保留队列并静默降级。`dislikes` 与 redlines 同级，只进后台编剧/导演/蒸馏提示词，绝不进入台前演员提示词或可见选项；`stylePref` 仅正向、具体、非禁词短句可进演员临时槽位（最多 2 条）。
- **记忆式观察缓存 `behaviorDigest`**（冷存储，滚动最近 10 条实质轮次，每条≤80 字）：`turn / choiceTone / userDelta / outcome`。纯“继续”/空输入不计数；点选项后补写会精准提取补字为 `userDelta`；`turnsSinceProfile` 只累计实质轮次。普通 Swipe 不记负面偏好，删楼/重摇会按楼层签名回滚。
- **游玩画像 `playProfile`**：`cardProfile`（角色卡扩展字段）与 `globalProfile`（全局设置）均≤160 字，四维 `agency / conflictPref / romancePref / rewardHook`，附 `evidenceCount`、`source`、每维依据 `evidence`。代码层硬门槛：一项推测必须有≥2 个不同 `behaviorDigest` 轮次的 `evidenceTurns` 才允许写入/覆盖；`dismissedGuesses` 中的结论永不再写。支持 UI 手改、划掉拉黑、升格/合并进全局。
- **本卡定制 `arc.customFit`**（热快照 `arc` 内，≤180 字，可改可锁）：`coreTwist / pacingStyle / castAngle / surpriseSlot / locked`。由原卡 `authorIntent` × `cardProfile/globalProfile` × 口味本融合翻译而来；`surpriseSlot` 始终保留约 20%~30% 意外留白。优先级固定为：**原卡底盘 / authorIntent > redlines / dislikes > 显式 likes / wish / 已锁 customFit > 自动推测画像**。自动复盘/重算不会覆盖 `locked:true` 的 customFit；不跨卡照搬上一张卡的人名、地名、桥段专名，不因偏好强改题材底色。
- **低频走势复盘**：`turnsSinceProfile≥8` 且恰好要跑合体编剧时，**合并进同一次后台调用**（不额外多发）；否则阅读间隙独立跑 1 次轻复盘。开局精读、重算、新幕 L2 为空时自动读取已有画像/口味生成或更新 customFit。档案 → 个人口味本里的 **“自动分析游玩喜好”** 总开关默认开启； **“立即分析并调优后续剧情”** 会单独复盘并更新未锁定的 customFit / L2 / eventDeck 偏好。
- **UI**：档案 → 个人口味本：当前卡/全局切换、待沉淀计数与按钮、规则 `[新]`/`[推测]` 标签、改字/钉死/删除/升格、导出/导入 JSON；当前卡画像四维输入（带依据悬停）、划掉、升格全局；customFit 四项可编辑、锁定与手动分析按钮。大纲页顶部也展示 customFit。JSON 导出同时包含 card/global 口味本、card/global 画像与 dismissedGuesses，**纯本地下载/上传，不经过第三方服务器**。

## 文件结构

```text
auto-director/
  manifest.json                 # SillyTavern 扩展清单，generate_interceptor 指向全局拦截器
  style.css                     # 全部类名/变量 ad- 前缀，深色磨砂玻璃
  src/
    taste.js                    # 口味本/反馈队列/蒸馏/行为摘要/画像/customFit（纯 JS，无宿主依赖）
    schema.js                   # 热快照 v6（<=3.5KB）、冷存储、硬上限、repairJson、Patch/撤销
    templates.js                # 9 类零 Token 模具 + 5 维亲密矩阵 + 兜底 Galgame 选项 + likes 轻度倾向
    dice.js                     # d100 判定引擎、风险识别、100% 稳过、向前失败
    lore.js                     # 双模式世界书：完整精读分批 + 作者意图输入 + 削骨索引
    bagu.js                     # 5 类八股/复读体检
    engine.js                   # 防跳关、commit 转型、options/draft、选项合成、泄露守卫、事件抽牌
    director.js                 # 合体编剧、开局脊柱、重算、补牌、单节点重抽、私聊 Patch、三元组锁
    adapter.js                  # 唯一宿主适配层（事件、输入框、双 API、世界书、只读骰点微标签 + 楼层轻反馈）
    ui.js                       # 浮标 + 抽屉 + 选项胶囊条 + 滚骰条 + 口味本/画像/customFit
    index.js                    # 入口、事件绑定、安全自动连播、后台编排、反馈/蒸馏/复盘控制器
  tests/core.test.js            # node --test 纯 JS 核心测试（50 个 test）
  scripts/build.js              # 零依赖打包器（ESM → 单文件 dist/index.js）
  dist/index.js                 # 最终单文件产物（577,924 bytes，gzip 142,458 bytes）
```

## 安装方式

### ① 手工放入扩展目录

把整个 `auto-director/` 文件夹（必须带根目录的 `manifest.json`、`style.css` 与 `dist/index.js`）放到：

- 当前版本单用户安装：`SillyTavern/data/<user>/extensions/auto-director`
- 所有用户 / 传统“第三方扩展目录”：`SillyTavern/public/scripts/extensions/third-party/auto-director`

刷新酒馆页面，在 **Extensions / 扩展 → Manage Extensions** 中启用 AutoDirector。模块入口的宿主导入按 `dist/index.js` 的相对层级编写（`../../../../../script.js`），所以请保留 `dist/` 目录，不要把 `dist/index.js` 抽出来平铺到根目录，除非同步修改 `src/adapter.js` 的导入层级并重新 `npm run build`。

### ② 推送 Git 仓库后 URL 一键安装

1. 将本目录作为仓库根目录推到你的 Git 服务（GitHub 等）。
2. 酒馆 → **Extensions → Install Extension → 填仓库 URL**。
3. 若需要指定分支/标签，在安装弹窗的 “Branch or tag name” 填分支名；未填则用默认分支。
4. 更新：Extensions 面板对已安装的扩展点更新（本质是 `git pull`），或重新安装。仓库根就是扩展根，`manifest.json` 必须位于根目录。

> URL 安装需要酒馆宿主能访问你的 Git 远程；GitHub 私有仓库需要在宿主机侧配好凭据。扩展本身不提交任何 API Key。

### ③ TauriTavern（本机实测路径）

TauriTavern 的用户扩展目录是：

```text
%APPDATA%\com.tauritavern.client\data\default-user\extensions\auto-director
```

把整个 `auto-director/` 放进去后重启/刷新 TauriTavern 即可。TauriTavern 2.5.0 会把它按宿主同源路径 `http://tauri.localhost/scripts/extensions/third-party/auto-director/dist/index.js` 提供，因此 `src/adapter.js` 里按 `dist/` 层级写的五个 `../` 宿主导入无需特殊修改。实测时 TauriTavern 打开已有聊天后消息 DOM 可能晚于 `CHAT_CHANGED` 才绘制，所以 1.1.1 在聊天 hydrate 后增加了 700ms / 1800ms 的只读楼层重装饰，确保 👍/👎 与骰点微标签最终出现。

## 主 API（零成本）与副 API

- 默认 `api.useSecondary=false`：所有后台请求都走**当前主 API** 的 `generateRaw`（当前版本等价于静默 raw/quiet 生成），复用你已配置好的 DeepSeek/中转站，不额外买第二份高智商 API。主 API 不需要填任何额外 Key。
- 可选副 API：在 **档案 → 独立副 API** 启用并填写 `baseUrl / apiKey / model / maxTokens / disableThinking / timeoutMs / streaming`，先点**一键测试连通性**。
- Base URL 可填：
  - `https://api.deepseek.com` → 自动补 `/v1/chat/completions`
  - `https://xxx/v1` → 自动补 `/chat/completions`
  - 完整 `.../chat/completions` → 原样使用
- 额外参数：`disableThinking` 只对能识别的服务发对应字段（DeepSeek/Doubao → `thinking:{type:"disabled"}`；DashScope/SiliconFlow/Qwen → `enable_thinking:false`；OpenRouter → `reasoning:{exclude:true}`）。未知中转站不乱塞字段，避免 400，请在模型/中转侧关闭思考或换模型名。
- 慢速中转可打开 `streaming`（前端解析 SSE 并拼接）；`timeoutMs` 默认 30000。超时、429、503、CORS、坏 JSON 一律被当作“后台降级”：**不弹窗、不阻塞主聊天**，本地兜底照常运行。

### 连通性测试如何区分 CORS 与 Key/URL/模型错误

- **CORS/网络**：浏览器 `fetch` 根本没拿到任何 HTTP 响应（TypeError）。这通常不是 Key 错，Key 错会有 HTTP 响应。排查：Base URL 是否 https；服务是否允许浏览器域名跨域；换允许 CORS 的官方端点或自建反代 / 允许 CORS 的中转。
- **401/403**：Key 无效、过期或模型权限不足。
- **404**：接口路径或模型名不存在（检查 `/v1`、模型拼写）。
- **400**：模型名/参数不匹配（包括某些中转不支持 `disableThinking` 或 `max_tokens` 字段）。
- **429 / 5xx**：限流或上游服务故障，不是本地扩展问题。
- 连通测试只发一句 `只回复两个字母：OK`，最多 16 tokens，不读剧情上下文。

## 使用速览

- **收起态**：右下角小圆环（青=张力，粉=暧昧温度），只显示状态；点它才打开抽屉，绝不自动打开。
- **选项胶囊条**：输入框上方。点选只把文本填入 `#send_textarea` 并触发 `input` 事件；你可以继续补字再手动发送。`跳过本轮判定` 只对下一轮生效，`折叠选项` 把条收成小胶囊；`待骰` 标签上的 `×` 取消 pendingCheck。
- **滚骰条**：投骰瞬间从选项条上方滑出，真实点数是本地 `rollD100` 的结果；`prefers-reduced-motion` 或关闭动画时直接显示终值。AI 楼层只读微标签从消息隐藏字段 `extra.autoDirector.lastRoll` 读取，不动 `mes`。
- **抽屉 · 大纲**：作者意图（可手改/锁定/重读原卡）→ L0/终局 → L1 四幕竖向时间轴（编辑、锁定、单换、`ad-is-stale` 黄点对齐）→ 当前幕 L2 → 事件牌堆（可手动补牌）→ 重算大纲。
- **抽屉 · 导演**：独立私聊；模型返回 `{reply, patches}`，卡片高亮 `before → after`，点“应用这些 Patch”才生效；可单步撤回；锁定节点与锁定作者意图会被拒绝。
- **抽屉 · 档案**：角色阶段/情绪词/`voice`/`flaw`/`crack`/无限 memo 与 aspects 收集墙；选项栏与骰子设置；红线、硬禁词、记忆源、副 API。

## 宿主 API 探测记录（实际适配说明）

探测对象：SillyTavern `release` 分支（提交 `591f1eb`，2026-12-20），并对照了 `/public/script.js`、`/public/scripts/extensions.js`、`/public/scripts/world-info.js`、`/public/index.html` 与 `/public/scripts/events.js`。以下是在**该版本**验证过的真实接口：

| 能力 | 实际接口 | 备注/需要核对的钩子 |
| --- | --- | --- |
| 生成前原生拦截 | manifest `generate_interceptor: "AutoDirectorGenerateInterceptor"`；宿主以 `globalThis[key](coreChat, contextSize, abort, type)` 调用 | 在 `src/index.js` 中注册全局函数；更老版本若不支持该 manifest 字段，可核对 `GENERATION_AFTER_COMMANDS` 路径（代码中在无 `generateRaw` 时自动启用） |
| 临时提示词 | `setExtensionPrompt(key, value, position, depth, scan, role)`，`position=IN_CHAT(1)`，`depth=1`，`role=SYSTEM(0)`，`scan=false`；`extension_prompts` 为全局对象 | 生成结束、中断、聊天切换时清空；不写入 `chat`/`mes` |
| 事件名 | `event_types` 中 `MESSAGE_SENT`、`MESSAGE_RECEIVED`、`MESSAGE_EDITED`、`MESSAGE_UPDATED`、`MESSAGE_DELETED`、`MESSAGE_SWIPED`、`CHAT_CHANGED`、`GENERATION_STARTED`、`GENERATION_STOPPED`、`CHARACTER_MESSAGE_RENDERED` 等；事件源 `eventSource.on` | 不同大版本事件名可能增减，需核对 `scripts/events.js`；本扩展只用上表且对缺失事件不做硬依赖 |
| 静默主 API | `generateRaw({ prompt, systemPrompt, responseLength, trimNames:false })`；回退 `generateQuietPrompt({quietPrompt, skipWIAN:true, ...})` | 当前 `generateRaw` 内部走 `sendOpenAIRequest('quiet', ...)`，不会触发前台 `GENERATION_STARTED`，不会跑本扩展拦截器。旧版若没有 `generateRaw` 会自动回退；再没有则只保留本地兜底 |
| 前台生成 | `Generate('normal', { automatic_trigger: true })`（`isGenerating()` 做忙碌闸门） | 当前源码在 `automatic_trigger` 下不追加用户消息，并在最后一条为 AI 时追加新 AI 楼；不再走 `Send`/不模拟点击。**这一条与宿主版本强相关，请在升级后回归验证** |
| 消息隐藏字段 | `message.extra`；swipe 元数据在 `message.swipe_info[swipe_id].extra` | 热快照同时写入两处，正文 `mes` 始终不变；不改宿主源码 |
| 聊天级冷存储 | `chat_metadata`；通过 `getContext().saveChat()`（`saveChatConditional`）持久化 | `saveChat` 会连同 `chat_metadata` 保存；切换聊天时重新加载，天然按聊天隔离 |
| 全局设置 | `extension_settings.autoDirector` + `saveSettings()` / `saveSettingsDebounced()` | 每次设置修改显式调用保存 |
| 角色卡全字段 | `getContext().characters[characterId]` / 群聊 active members；字段兼容 `char.creatorcomment`、`char.data.creator_notes`、`char.data.first_mes`、`char.data.alternate_greetings`、`char.tags` 等 | 不同卡格式（V2 chara / V3 ccv3）字段位置可能不同，代码按 data 优先、顶层回退读取 |
| 世界书 | `scripts/world-info.js` 的 `getSortedEntries()` 返回当前所有启用世界书条目（含 `disable` 元数据）；回退 `loadWorldInfo()` + `selected_world_info` / 角色世界 / chat 世界 | 纯技术格式/正则/状态栏词条由 `lore.js` 过滤；叙事条目全文保留并 2~3 批完整读取 |
| 输入框 | `#send_textarea`；挂载容器 `#send_form`，插在 `#nonQRFormItems` 之前；`input` 事件用原生 `Event('input',{bubbles:true})` 触发 | DOM 结构是版本/主题相关项；如宿主改版，核对这三个选择器。**绝不点击 `#send_but`** |
| 楼层微标签 | `#chat .mes[mesid] .mes_block`，只读骰点标签与极小的 👍/👎 反馈按钮插在 `.mes_text` 之前 | 只读派生 DOM，不写回消息；反馈只是显式点击的 short note，不监听普通 Swipe；切聊天/重绘时重建 |
| 角色卡级口味/画像 | `getContext().characters[characterId].data.extensions.autoDirectorTaste` / `autoDirectorProfile`；写入用 `getContext().writeExtensionField(characterId, key, value)` | 该接口在当前 release 的 `scripts/st-context.js` 中暴露并在 `extensions.js` 实现。群聊无单卡归属时自动回退到聊天冷存储；写入失败只保留回退，不阻塞聊天 |
| 世界书 / 事件 | `world-info.js` 导入用 `import * as wi` 命名空间访问，避免某个导出改名导致整个扩展加载失败 | 若未来版本移除 `scripts/world-info.js`，世界书读取自动返回空并安全降级 |

已知限制（请务必知道）：

1. **主 API 不能真正中止已发出的 HTTP 请求**：`generateRaw` 没有暴露 `AbortSignal`。计时器/取消只让调用方立刻放弃等待并静默丢弃结果（三元组锁保证不会串楼/串回合），后端请求可能仍在宿主内完成；副 API 使用真正的 `AbortController`。
2. 自动连播依赖 `Generate('normal', { automatic_trigger: true })` 的宿主行为；若你所在版本的 `Generate` 签名改变，连播会安全失败并停在当前轮（主聊天不受影响）。
3. 本扩展围绕 1v1 / 常规角色卡与主流聊天补全 API 设计；群聊走通“读取活跃成员 + 单核/群像焦点”，但没有对群聊多角色轮流发言做专门适配。
4. 选择胶囊的“成功率”是实时预览；真正投骰只在发送前拦截时发生。若你在点击选项后把草稿完全改成不相关内容，所带 check 会自动取消。
5. 热快照目标上限 3.5KB；极长设定若超出会按优先级压缩（先压装饰字段/记忆热槽，再压长文本），冷柜 `storyBible`、收集墙和事件牌不受该上限影响。
6. “重新精读原卡与世界书”会刷新 `storyBible`、未锁定的 `authorIntent` 和卡面 `voice`，但**不重置**关系/好感/暗线/大纲进度；要让新设定进入后续走向，接着点“重算大纲”或“换个走向”。
7. 首轮若后台精读超时/失败，会用本地兜底建档并标记“建议重新精读”；它不会伪造 `secrets`，不会阻塞聊天。点击“重读原卡”或“重算大纲”可补回。

## 开发与验收

```bash
cd auto-director
npm test                 # node --test tests/core.test.js
npm run build            # 零依赖打包 -> dist/index.js
node --check dist/index.js
```

- 当前环境（Node 22.17）若受沙箱限制导致 `node --test` 启动子进程 `spawn EPERM`，可用同进程模式：`node --test --experimental-test-isolation=none tests/core.test.js`。
- 本次交付的验证结果：**50 个核心测试全部通过**（含口味队列与 Swipe 隔离、蒸馏合并/上限/pinned/isNew/origin、双层作用域与升格、导入导出、behaviorDigest 计数与删楼/重摇回滚、两轮证据门槛、dismissedGuesses、画像/行为防泄露、customFit 锁定与融合、失败静默降级）；单文件 `dist/index.js` 为 **577,924 bytes**（约 564 KB；gzip **142,458 bytes**），`node --check dist/index.js` 通过。此前（口味/画像升级前）的 linkedom + 宿主桩完整 DOM 冒烟测试已通过（boot/mount、精读、18 张牌、选项填草稿不自动发送、滚骰条、演员提示词防泄露、合体编剧、私聊 Patch 应用/撤回、快进模具、最终 mount 不自动开抽屉等）；**TauriTavern 2.5.0 实机**通过 WebView 远程调试验证了：扩展脚本加载、`__autoDirectorApp` 启动、`AutoDirectorGenerateInterceptor` 注册、浮标/输入区挂载、抽屉三标签、档案页口味本/画像/customFit、3 个 AI 楼层的反馈控件、点击 👍→填写理由→写入 `feedbackQueue`，并清理了测试反馈；控制台无扩展错误。另用 Node ESM 宿主桩对抽屉/档案/口味本/画像/customFit 模板做了渲染冒烟（通过）。未在本环境重跑完整 linkedom DOM 冒烟。
- 测试工具（linkedom、DOM/宿主桩）仅是本地开发脚手架，不在交付产物与运行时依赖中。
