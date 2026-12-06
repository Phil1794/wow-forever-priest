# 现有技术检索：魔兽世界：无限 牧师天赋模拟器

检索日期：2026-12-06
检索人：Claude（按 `prior-art-search` skill 执行）

## 结论

- **决策：C 独立开发。**
- 数据来源使用 **wago.tools 的当前客户端数据（1.60.1.71309，产品 `wowf`）**，不复制任何现成计算器的代码。
- 现成网站（wowforever.gg / realmfirst.net / wow-forever.gg）只作为结构校验与规则交叉验证，不作为数据源，也不 vendor 其前端代码。
- 本项目的差异点：**中文界面 + 每日自动核对客户端 build + 手机可用 + 数据由可复现脚本生成**。

## 检索词

- 英文：`wow talent calculator`、`wow talent tree`、`wotlk talent calculator`、`wow classic talent`、`priest talent calculator`
- 中文：`魔兽世界 天赋模拟器`
- 站点：GitHub、wago.tools、wowforever.gg、realmfirst.net、wow-forever.gg

## 候选与判断

| 候选 | 星/状态 | 许可 | 匹配度 | 结论 |
|---|---|---|---|---|
| CraftedRO/Offline-talent-calculator-for-WotLK-3.3.5a | 13★，2025-06 停更 | GPL-3.0 | 版本不符（3.3.5a） | 不采用；只读架构 |
| hseager/Classic-WoW-Talent-Planner | 16★，2023 停更 | 无 LICENSE | 版本不符（Classic Era） | 不复制 |
| melv-n/wow-talent-calculator | 11★，2023 停更 | 无 LICENSE | 版本不符 | 不复制 |
| TobiasM95/WoW-Talent-Tree-Manager | 32★，活跃 | GPL-3.0 | 非 Forever 数据 | 不采用 |
| N3rdmade/TBCPL | 232★，活跃 | MIT | 私服索引站，不是天赋模拟器 | 无关 |
| wowforever.gg | 在线站 | 数据部分 CC BY 4.0 | 结构/规则高度匹配 | **仅做交叉校验** |
| realmfirst.net | 在线站 | 未声明 | 结构匹配 | **仅做结构校验** |
| wago.tools | 数据站 | 客户端数据 | 当前 build 全量数据 | **采用为数据源** |

## 吸收的经验

1. Forever 的天赋不是旧 `Talent.dbc` 那 47 条，而是客户端 `TraitNode` 树（牧师 `TraitTreeID=1114`），共 52 个节点；旧 `Talent` 表在 1.60.1 中仍在但不应使用。
2. 层级门槛按 `row * 5` 计算（第一层 0 点即可点），不是直接读 `TraitCond.SpentAmountRequired` 的 5/10/15…（后者与行号错一位）。
3. 节点前置关系用 `TraitEdge`（`Type=2`，Left 为前置、Right 为后继），前置要求是“前置天赋满级”。
4. 每级数值在 `TraitDefinitionEffectPoints` → `CurvePoint` 曲线里，而不是 `SpellEffect.EffectBasePointsF`（后者是满级值）。
5. 描述里的 `$s1` / `$m1` / `$d` / `$o1` / `$a1` / `$<spellId>s1` 需要自己解析；`$pl` 按 60 级代入。
6. 手机端需要长按减点，不能只依赖右键。

## 上游关系

- 无代码上游可追。
- 数据接口：`https://wago.tools/db2/<Table>/csv?build=1.60.1.71309`（部分表加 `&locale=zhCN`）。
- 版本接口：`https://wago.tools/api/builds`（CORS `*`，可前端直接请求）。
- 图标：`https://render.worldofwarcraft.com/eu/icons/56/<name>.jpg`（本地打包，避免线上热链）。

## 风险

- wago.tools 在国内可能需代理；前端版本核对失败时显示“无法核对”，不影响本地使用。
- 游戏内天赋数值可能随 hotfix 变化；每天会对比 `wowf` 最新 build，但按用户要求**不自动改数据**，只提示“待更新”。

## 追加检索：技能可学等级（2026-12-06）

- 关键词：`wow trainer spells by level`、`wow classic priest trainer`、`wow skill line ability`。
- GitHub 检索 0 命中；现有天赋计算器（wowforever.gg / realmfirst）只做天赋树，不提供「技能 → 可学等级」的完整列表。
- 结论：继续独立开发，数据来自客户端 `SkillLineAbility` + `SpellLevels`：
  - `SkillLineAbility` 给出技能所属系别（613/56/78）、`AcquireMethod`、`RaceMasks`；
  - `SpellLevels.SpellLevel` 给出可学等级；
  - `SpellMisc.Attributes_0 & 0x40` 过滤被动天赋；
  - `RaceMasks != 0` 过滤种族技能。
- 天赋技能（如苦修、能量灌注、心灵专注、沉默、暗影形态）从 `TraitDefinition` 反向合并，并标注“天赋可点等级 = 10 + 层级门槛”。
- 相关天赋按技能名在天赋描述中做最长匹配，标注“描述提及 / 提供”，仅作参考。
