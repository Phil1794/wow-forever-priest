# 数据来源与生成规则

日期：2026-12-06
当前 build：`1.60.1.71309`（产品 `wowf`）

## 1. 为什么不用 `Talent.dbc`

`1.60.1` 客户端里仍保留旧 `Talent` 表（牧师 47 行），但那是旧版/遗留数据：
- 旧表里「魔杖专精」最大 5 级、spell 14524–14528；
- 实际游戏里「魔杖专精」最大 2 级、spell 14524/14525，描述 13%/25%。

正式数据在 `Trait*` 系列表，牧师对应：

```
TraitTree.ID = 1114
```

三系通过 `TraitNodeGroupDisplayInfo` 的 `SkillLineID` 区分：

| SkillLineID | 系 | 颜色 |
|---|---|---|
| 613 | 戒律 | `#C9A227` |
| 56 | 神圣 | `#E4D6B0` |
| 78 | 暗影 | `#9B7EDE` |

## 2. 节点位置

`TraitNode.PosX / PosY` 是客户端布局坐标：

- 牧师树 `PosY` 从 2130 开始，每 600 一层，共 7 层（row 0–6）。
- 每系 `PosX` 起点不同：戒律 1020、神圣 5020、暗影 9080，每 600 一列（col 0–3）。
- 生成脚本按每系的最小 X/Y 归一化为 `row = (y-minY)/600`、`col = (x-minX)/600`。
- `PosY=21300` 的节点（神圣专精的重复节点）不是树内节点，已排除。

## 3. 最大等级与每级数值

节点 → `TraitNodeEntry.MaxRanks` 得到最大等级。

每级数值不在 `SpellEffect.EffectBasePointsF`（那通常是满级值），而在：

```
TraitNodeEntry.TraitDefinitionID
  → TraitDefinitionEffectPoints (EffectIndex, CurveID)
  → CurvePoint (Pos_0 = 等级, Pos_1 = 数值)
```

例：`魔杖专精` 的曲线 83144：

```
1 → 13
2 → 25
```

中文描述来自 `Spell`（`locale=zhCN`）的 `Description_lang`，其中 `$s1` / `$m1` 等按上面曲线逐级替换。

## 4. 描述 token 解析

`tools/sync_data.py` 里的 `DescriptionResolver` 处理：

| token | 含义 | 数据来源 |
|---|---|---|
| `$sN` / `$mN` | 第 N 个效果的数值 | 等级曲线；无曲线时 `SpellEffect.EffectBasePointsF` |
| `$d` | 持续时间 | `SpellMisc.DurationIndex` → `SpellDuration.Duration` |
| `$tN` | 周期 | `SpellEffect.EffectAuraPeriod` 或 `EffectAmplitude` |
| `$oN` | 周期总伤害/治疗 | 每跳数值 × 跳数 |
| `$aN` | 半径（码） | `SpellEffect.EffectRadiusIndex_N` → `SpellRadius.Radius` |
| `$u` | 最大叠加层数 | `SpellAuraOptions.CumulativeAura` |
| `$<spellId>sN/d/aN/u` | 引用其他法术 | 同上，按 spellId 查 |
| `$pl` | 玩家等级 | 固定 60 |
| `${...}` | 简单四则运算 | 安全 AST 求值；`.` 后缀表示小数位 |
| `$/1000;S1` | 数值除以 1000 | 直接计算 |

客户端把减益/降低类效果存成**负数**（如 `降低10%` 存 `-10`），生成时对直接 `$s`/`$m` 取绝对值；表达式内保留符号（如 `${$m1/-1000}`）。

`${($m1+($bh*$bc))*$<mult>}`（愈合祷言）包含全局字符串系数，无法从 DB2 完整还原，回退为第一个效果的基础值（172）。这类文本如有变化，以游戏内为准。

## 5. 层级与前置

- 层级门槛：`tierReq = row * 5`。第一层 0 点，第二层 5 点，以此类推。
  - `TraitCond` 里的 `SpentAmountRequired` 与行号有一级偏移，不能直接用；社区数据（wowforever.gg）的规则函数也确认是 `row * 5`。
- 前置：`TraitEdge.Type == 2`，`LeftTraitNodeID` 是前置，`RightTraitNodeID` 是后继；要求前置天赋**满级**。
  - 共 8 条：强化真言术：盾→灵魂守护、灵魂守护→新生希望、苦修→能量灌注、神圣之怒→灼热之光、救赎之魂→愈合祷言、昏阙→强化心灵尖啸、精神鞭笞→强化精神鞭笞、吸血鬼的拥抱→暗影形态。

## 6. 图标

- `SpellMisc.SpellIconFileDataID` → `https://wago.tools/api/info/{fdid}` 得到 `interface/icons/<name>.blp`。
- 下载 `https://render.worldofwarcraft.com/eu/icons/56/<name>.jpg`（失败再用 zamimg）。
- 本地保存到 `assets/icons/<name>.jpg`，页面不热链。

## 7. 版本核对

前端每天最多自动核对一次：

```js
fetch('https://wago.tools/api/builds')
  → payload.wowf
  → 过滤 is_bgdl
  → 按 created_at 倒序取最新
  → 与 data/priest.json 的 build 比较
```

- 当天首次打开/跨天打开：请求 `https://wago.tools/api/builds`，结果写入 `localStorage`（key `wf-priest-version-cache-v1`）。
- 同一天再次打开：直接使用缓存，不再发请求。
- 手动点「重新核对」：强制请求，不受每日次数限制。
- 一致：绿色「已同步」。
- 不一致：黄色「待更新」，横幅提示客户端 build；不自动改数据。
- 网络不可达：红色「无法核对版本」，配点功能不受影响；同一天自动核对失败后不反复重试。

`data/version.json` 里的 `dataSha256` 由页面用 `crypto.subtle` 校验（HTTPS 下生效）。

## 8. 维护流程

游戏公告天赋变更后：

```bash
python tools/sync_data.py --proxy http://127.0.0.1:7890 --refresh
```

1. 检查输出末尾是否 `All descriptions resolved.`。
2. 抽查 3–5 个改动天赋的等级/描述。
3. 重新部署 `data/`、`assets/icons/`（如有新图标）。
4. 线上打开页面，确认 build 与 `wago.tools` 最新 `wowf` 一致。

## 9. 技能可学等级（2026-12-06 新增）

技能表的数据来自：

```
SkillLineAbility   -- 所属系别（613 戒律 / 56 神圣 / 78 暗影）、AcquireMethod、RaceMasks、ClassMask
SpellLevels        -- SpellID → SpellLevel（可学等级）
SpellMisc          -- Attributes_0（0x40 = passive）、图标
SpellName / Spell  -- zhCN 名称与描述
```

过滤规则：

1. `ClassMask` 为 0 或包含 16（牧师）。本 build 里部分职业技能（如暗言术：灭的 rank）ClassMask 为 0。
2. `SkillLine ∈ {613, 56, 78}`。
3. `RaceMasks_0/1 ∈ {0, -1}` 才保留。`-1` 表示全种族（本 build 的噬灵瘟疫、防护恐惧结界就是 -1）；具体种族掩码（1/4/8/16/64/128 等）才视为种族专属技能并排除。
4. `SpellMisc.Attributes_0 & 0x40`：排除被动天赋。
5. `SpellLevel` 在 1–60；`AcquireMethod` ∈ {0,2,3}；`AcquireMethod=3` 仅保留能在天赋树里找到对应 `TraitDefinition.SpellID` 的主动技能。
6. 黑名单：`光明之泉回复`（圣光之泉的治疗子法术）。
7. 同一 `(line, name)` 的多个 rank 合并为一个技能组；等级取 `SpellLevels.SpellLevel`。

修正后新增：暗言术：灭（ClassMask 0，Lv32/40/48/56）、噬灵瘟疫（RaceMasks -1，Lv20–60）、防护恐惧结界（RaceMasks -1，Lv20）。

天赋技能：

- 苦修、能量灌注、心灵专注、神圣新星、愈合祷言、精神鞭笞、吸血鬼的拥抱、沉默、暗影形态等，若在 `TraitDefinition` 中能找到，标记 `kind=talent`。
- 部分天赋技能没有 `SpellLevels`（如心灵专注、沉默、暗影形态），用 `talentLevel = 10 + row * 5` 兜底。
- `talentLevel` 是“只点这一系时最早可点天赋的等级”，可能早于技能 rank 等级（例：吸血鬼的拥抱天赋 25 级可点，技能 rank 30 级）。

技能标签（用于系别/分类匹配）：

- `SpellMisc.SchoolMask`：2 = 神圣，32 = 暗影。
- `SpellEffect`：Effect 10 / Aura 8 → 治疗；Effect 2 / Aura 3 / Effect 62 → 伤害；Aura 69 → 吸收。
- `SpellCastTimes.Base == 0` 且 `Attributes_1 & 0x4 == 0` → 瞬发（排除精神鞭笞/苦修这类引导）。
- 直接治疗：技能名在 `DIRECT_HEAL_NAMES` 或存在 Effect 10；光明之泉/恢复/噬灵瘟疫不算直接治疗。
- 噬灵瘟疫的自愈是吸血，不挂“治疗法术”分类。

分类型天赋（`TALENT_SCOPES`）：

- 神圣专精 → 神圣伤害 + 神圣治疗（不挂纯功能技能）
- 神圣精准 → 神圣伤害（命中不影响治疗/增益）
- 灼热之光 → 神圣伤害
- 暗影集中/暗影形态 → 暗影伤害（不挂渐隐/精神控制/防护暗影等纯功能）
- 昏阙/暗影延伸/暗影之波/黑暗 → 暗影伤害
- 双生戒律 → 瞬发伤害/治疗
- 精神敏锐 → 瞬发法术（包括瞬发功能技能，因为实际降低其法力消耗；另外按描述匹配惩击、神圣之火）
- 精神治疗/圣光连祷/救赎之魂 → 治疗法术
- 神圣庇护/灵感 → 直接治疗
- 精神指引 → 治疗法术 + 伤害法术

纯功能技能（增益、驱散、复活、漂浮、恐惧结界、心灵视界、精神控制等）不显示系别天赋；只保留具名天赋（如强化真言术：盾）和 `精神敏锐` 这类明确影响法力消耗的分类天赋。

全局/防御型天赋（`GLOBAL_TALENTS`）：

- 法术屏障、神恩回复、暮光专注、无声消退、心灵之力、冥想、殉难、心灵专注、能量灌注、精神分流、魔杖专精。
- 这些影响所有法术/资源/防御，不逐条挂到每个技能，显示在技能表顶部的“全局天赋”栏。

相关天赋：

- 先做分类匹配（按技能标签），再做技能名在 52 个天赋中文描述里的最长匹配（“强效治疗术”不会同时算作“治疗术”）。
- `恢复` 只在后面跟“法术/效果/的/持续/治疗/技能”时匹配，避免把“恢复$s1点生命值”误判。
- `伤害` 文本匹配要求“造成 + 数字/`$s` + 点 + 伤害”，避免“造成任何伤害”“造成的暗影法术伤害”这类误判。
- `沉默` 不做文本匹配（“沉默效果”是机制描述，不是技能）。
- 结果标签：`提供`（天赋直接给这个技能）、`全部神圣法术`/`暗影伤害`/`治疗法术`/`瞬发法术` 等（分类匹配）、`描述提及`（文本匹配）。

UI：

- 天赋树 / 技能表两个视图切换。
- 技能表按 3 系标签分栏；支持“按等级”时间线和“按技能”卡片两种视图，支持搜索全部系别。
- 顶部“全局天赋”栏显示不逐技能挂载的全局/防御天赋。
- 技能卡显示法术标签（神圣/暗影、伤害/治疗、瞬发、直接治疗）和相关天赋标签；详情弹窗列出全部相关天赋与每级效果。
- 点击相关天赋会切回天赋树、滚动到对应节点并高亮/打开详情。
