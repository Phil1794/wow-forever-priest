# 牧师天赋模拟器 · 魔兽世界：无限

一个为零依赖静态部署设计的牧师天赋配点器。中文界面、手机可用、每日自动核对当前客户端 build。

- 线上地址：<https://philcum.com/wow-forever/>
- GitHub Pages：<https://phil1794.github.io/wow-forever-priest/>
- 当前数据：`1.60.1.71309`（`wowf`，2026-12-05）
- 天赋：戒律 18 / 神圣 17 / 暗影 17，共 52 个节点，60 级 51 点
- 技能：戒律 13 / 神圣 15 / 暗影 16，共 44 个技能组（未含种族专属技能）

## 预览

<img src="docs/screenshot-desktop.png" alt="桌面端技能表" width="100%">

<img src="docs/screenshot-mobile.png" alt="手机端技能时间线" width="280">

## 功能

- 三系天赋树：层级门槛、前置天赋满级、满级/可用/锁定状态。
- 左键加点，右键减点；手机点击加点，长按减点。
- 51 点上限；减点会破坏层级或前置时阻止并提示。
- **技能表**：三个系别标签，按等级时间线或按技能卡片列出 44 个技能的可学等级；天赋技能带「天赋」标记，并显示天赋可点等级。
- **天赋 ↔ 技能关联**：技能卡展示相关天赋（提供 / 描述提及），点击可直接跳回天赋树并高亮节点。
- 配点码：自动写入地址栏、保存在本机，可复制完整链接分享。
- 每天最多自动向 `wago.tools` 核对一次最新 `wowf` build；同一天再次打开使用本地缓存，点「重新核对」可强制查询。
- 数据完整性校验：比对 `data/priest.json` 的 SHA-256 与 `data/version.json`。
- 版本不一致时只提示，不自动改动天赋数据（按需求暂不开放自动更新）。

## 本地预览

不要直接双击 `index.html`（浏览器会拦截本地 JSON 请求）。在项目根目录运行：

```bash
python -m http.server 8099
```

然后打开 <http://127.0.0.1:8099/>。

## 更新天赋数据

数据由 `tools/sync_data.py` 从 wago.tools 的客户端 DB2 导出生成。需要联网，国内可能需要代理：

```bash
python tools/sync_data.py --proxy http://127.0.0.1:7890
# 或指定 build：
python tools/sync_data.py --build 1.60.1.71309 --proxy http://127.0.0.1:7890
```

脚本会：

1. 读取 `wowf` 最新 build（或 `--build`）。
2. 拉取 `TraitNode` / `TraitDefinition` / `CurvePoint` / `Spell`（zhCN）等表。
3. 解析 52 个牧师节点、每级数值、前置关系、层级门槛。
4. 下载图标到 `assets/icons/`。
5. 写出 `data/priest.json` 与 `data/version.json`（含 SHA-256）。

缓存位于 `tools/cache/`，`--refresh` 可强制重下。`--no-icons` 只更新数据。

> 游戏内天赋变更后，由维护者手动运行脚本并重新部署；页面本身不会自动覆盖数据。

## 数据来源与规则

- 数据源：`https://wago.tools`，产品 `wowf`，牧师 `TraitTreeId=1114`。
- 名称/描述：客户端 `zhCN` 本地化。
- 每级数值：`TraitDefinitionEffectPoints` → `CurvePoint` 曲线，不使用 `SpellEffect` 的满级值。
- 层级门槛：`row * 5`（第一层 0 点）。
- 前置：`TraitEdge` 中 `Type=2`，Left 为前置、Right 为后继，要求前置天赋满级。
- 技能等级：`SkillLineAbility` + `SpellLevels.SpellLevel`；`RaceMasks` 只排除具体种族掩码（`-1` 视为全种族），`Attributes_0 & 0x40` 排除被动天赋。
- 技能标签：`SchoolMask`（神圣/暗影）、`SpellEffect`（治疗/伤害/吸收）、`SpellCastTimes`（瞬发）；系别天赋只计入伤害/治疗技能，不挂纯功能技能。
- 全局/防御天赋（法术屏障、暮光专注、心灵之力、冥想等）在技能表顶部单独列出，不逐技能重复。
- 图标：Blizzard render CDN，本地打包到 `assets/icons/`。

更细的字段说明见 `docs/data-source.md`，现有技术检索结论见 `docs/prior-art.md`。

## 部署

静态文件：`index.html`、`assets/`、`data/`、`share.jpg`。

任意静态服务器都可以。nginx 示例：

```bash
sudo bash deploy/install.sh /var/www/html/wow-forever
```

脚本会备份旧版本（默认 `/var/backups/wow-forever`），复制站点文件，并在存在 `www-data` 时设置权限；可用 `WEB_USER` / `WEB_GROUP` 覆盖。

GitHub Pages：仓库根目录已放 `.nojekyll`，`main` 分支更新后会自动发布到 <https://phil1794.github.io/wow-forever-priest/>。

部署后验证：

```bash
curl -sI https://philcum.com/wow-forever/
curl -sI https://phil1794.github.io/wow-forever-priest/
```

## 目录

```
index.html              页面与 og 标签
assets/styles.css       样式
assets/app.js           配点逻辑、版本核对、分享码
assets/icons/           78 个天赋/技能/系别图标（本地）
data/priest.json        生成的天赋与技能数据
data/version.json       build、生成时间、SHA-256
tools/sync_data.py      数据生成脚本
tools/ui_check.js       CDP 冒烟测试（需本地 Chrome remote debugging）
docs/prior-art.md       现有技术检索
docs/data-source.md     数据字段与规则说明
docs/screenshot-*.png   桌面/手机预览
deploy/install.sh       通用静态站点安装脚本
share.jpg               478×478 微信分享封面
.nojekyll               GitHub Pages 跳过 Jekyll（空文件）
```

## 许可

- 代码：MIT（见 `LICENSE`）。
- 暴雪游戏图标、法术名称/描述与天赋数值：© Blizzard Entertainment，仅用于非商业粉丝工具；**不包含在 MIT 许可内**（见 `NOTICE.md`）。

## 免责声明

非官方粉丝工具，不使用暴雪官方接口。游戏图标与天赋数据版权归 Blizzard Entertainment 所有；最终数值以游戏内为准。
