#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build priest talent data for World of Warcraft: Forever (wowf).

Data source: wago.tools DB2 CSV exports for the current live build.
No third-party calculator code is used.

Usage:
  python tools/sync_data.py --proxy http://127.0.0.1:7890
  python tools/sync_data.py --build 1.60.1.71309 --refresh
  python tools/sync_data.py --no-icons          # data only, keep existing icons

The script writes:
  data/priest.json
  data/version.json
  assets/icons/*.jpg
"""

from __future__ import annotations

import argparse
import ast
import csv
import gzip
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone

BASE = "https://wago.tools"
PRODUCT = "wowf"
TREE_ID = "1114"  # Priest
LOCALE = "zhCN"
MAX_POINTS = 51
MIN_LEVEL = 10
MAX_LEVEL = 60
TIER_STEP = 5

TABLES = [
    "TraitNode",
    "TraitNodeGroup",
    "TraitNodeGroupXTraitNode",
    "TraitNodeGroupDisplayInfo",
    "TraitNodeXTraitNodeEntry",
    "TraitNodeEntry",
    "TraitDefinition",
    "TraitDefinitionEffectPoints",
    "TraitEdge",
    "Curve",
    "CurvePoint",
    "Spell",
    "SpellName",
    "SpellMisc",
    "SpellEffect",
    "SpellDuration",
    "SpellRadius",
    "SpellAuraOptions",
    "SkillLine",
    "SkillLineAbility",
    "SpellLevels",
    "SpellCastTimes",
]

TREE_NAMES = {"613": "戒律", "56": "神圣", "78": "暗影"}
TREE_KEYS = {"613": "discipline", "56": "holy", "78": "shadow"}
TREE_COLORS = {"613": "#C9A227", "56": "#E4D6B0", "78": "#9B7EDE"}

# Curated category scopes: a talent listed here affects every skill whose tags
# contain all required tags. Labels are shown in the skill table.
TALENT_SCOPES = {
    # School-wide talents are only attached to damage/healing spells, not to
    # pure utility spells (buffs, dispels, resurrect, fear ward, etc.).
    "神圣专精": [("全部神圣法术", ["holy", "damage"]), ("全部神圣法术", ["holy", "heal"])],
    "神圣精准": [("全部神圣法术", ["holy", "damage"])],
    "灼热之光": [("神圣伤害", ["holy", "damage"])],
    "双生戒律": [("瞬发法术", ["instant", "damage"]), ("瞬发法术", ["instant", "heal"])],
    "精神敏锐": [("瞬发法术", ["instant"])],
    "暗影集中": [("全部暗影法术", ["shadow", "damage"])],
    "暗影形态": [("全部暗影法术", ["shadow", "damage"])],
    "昏阙": [("暗影伤害", ["shadow", "damage"])],
    "暗影延伸": [("暗影伤害", ["shadow", "damage"])],
    "暗影之波": [("暗影伤害", ["shadow", "damage"])],
    "黑暗": [("暗影伤害", ["shadow", "damage"])],
    "精神治疗": [("治疗法术", ["heal"])],
    "精神指引": [("治疗法术", ["heal"]), ("伤害法术", ["damage"])],
    "神圣庇护": [("直接治疗", ["direct_heal"])],
    "灵感": [("直接治疗", ["direct_heal"])],
    "圣光连祷": [("治疗法术", ["heal"])],
    "救赎之魂": [("治疗法术", ["heal"])],
}

# Talents that affect all spells or the character globally; shown once in the
# skill view instead of being repeated on every skill.
GLOBAL_TALENTS = {
    "法术屏障": "受到法术伤害",
    "神恩回复": "受击自愈",
    "暮光专注": "防打断",
    "无声消退": "威胁/控制时长",
    "心灵之力": "智力",
    "冥想": "法力回复",
    "殉难": "防打断",
    "心灵专注": "下一个法术",
    "能量灌注": "目标法术增益",
    "精神分流": "精神",
    "魔杖专精": "魔杖",
}

# Spells whose heal is a direct (non-periodic) heal; used by 神圣庇护 / 灵感.
DIRECT_HEAL_NAMES = {
    "次级治疗术", "治疗术", "快速治疗", "强效治疗术", "治疗祷言",
    "神圣新星", "苦修", "愈合祷言",
}

ICON_INFO_CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon_names.json")


def log(msg: str) -> None:
    print(msg, flush=True)


class Http:
    def __init__(self, proxy: str | None, timeout: int = 60):
        handlers = []
        if proxy:
            handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
        self.opener = urllib.request.build_opener(*handlers)
        self.timeout = timeout

    def get(self, url: str, retries: int = 3) -> bytes:
        last = None
        for attempt in range(retries):
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) wow-forever-priest-data/1.0",
                    "Accept": "*/*",
                },
            )
            try:
                with self.opener.open(req, timeout=self.timeout) as resp:
                    data = resp.read()
                    if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
                        data = gzip.decompress(data)
                    return data
            except urllib.error.HTTPError as exc:
                last = exc
                if exc.code in (429, 500, 502, 503, 504) and attempt + 1 < retries:
                    time.sleep(2.0 * (attempt + 1))
                    continue
                raise
            except Exception as exc:  # noqa: BLE001
                last = exc
                if attempt + 1 < retries:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise
        raise RuntimeError(f"GET failed: {url}: {last}")


class CsvSource:
    def __init__(self, http: Http, cache_dir: str | None, refresh: bool):
        self.http = http
        self.cache_dir = cache_dir
        self.refresh = refresh
        self.memory: dict[tuple[str, str, str], list[dict]] = {}
        if cache_dir:
            os.makedirs(cache_dir, exist_ok=True)

    def _cache_path(self, build: str, table: str, locale: str | None) -> str | None:
        if not self.cache_dir:
            return None
        return os.path.join(self.cache_dir, f"{build}__{table}__{locale or 'en'}.csv")

    def fetch(self, build: str, table: str, locale: str | None = None) -> list[dict]:
        key = (build, table, locale or "")
        if key in self.memory and not self.refresh:
            return self.memory[key]

        path = self._cache_path(build, table, locale)
        raw: bytes | None = None
        if path and os.path.exists(path) and not self.refresh:
            with open(path, "rb") as fh:
                raw = fh.read()
            log(f"  cache {table}{'/' + locale if locale else ''}")
        else:
            url = f"{BASE}/db2/{table}/csv?build={urllib.parse.quote(build)}"
            if locale:
                url += f"&locale={urllib.parse.quote(locale)}"
            log(f"  GET  {table}{'/' + locale if locale else ''}")
            raw = self.http.get(url)
            if path:
                with open(path, "wb") as fh:
                    fh.write(raw)

        text = raw.decode("utf-8-sig")
        rows = list(csv.DictReader(io.StringIO(text)))
        self.memory[key] = rows
        return rows


def get_latest_build(http: Http) -> str:
    raw = http.get(f"{BASE}/api/builds")
    data = json.loads(raw.decode("utf-8"))
    builds = [b for b in data.get(PRODUCT, []) if not b.get("is_bgdl")]
    if not builds:
        raise RuntimeError(f"No live builds for product {PRODUCT}")
    builds.sort(key=lambda b: b.get("created_at", ""), reverse=True)
    return builds[0]["version"]


def as_int(value, default=0) -> int:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def as_float(value, default=0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def fmt_num(value: float, decimals: int | None = None) -> str:
    if value is None:
        return ""
    if decimals is not None:
        return f"{value:.{decimals}f}"
    if abs(value - round(value)) < 1e-6:
        return str(int(round(value)))
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text or "0"


def fmt_duration(ms: float) -> str:
    if ms is None or ms <= 0:
        return "0秒"
    seconds = ms / 1000.0
    if abs(seconds - round(seconds)) < 1e-6:
        return f"{int(round(seconds))}秒"
    return f"{seconds:.1f}秒"


def safe_eval(expr: str) -> float | None:
    """Evaluate a simple arithmetic expression. Returns None if unsafe/unresolvable."""
    try:
        node = ast.parse(expr, mode="eval")
    except SyntaxError:
        return None

    allowed_bin = (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow)
    allowed_unary = (ast.UAdd, ast.USub)

    def walk(n) -> float:
        if isinstance(n, ast.Expression):
            return walk(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return float(n.value)
        if isinstance(n, ast.BinOp) and isinstance(n.op, allowed_bin):
            left, right = walk(n.left), walk(n.right)
            if isinstance(n.op, ast.Add):
                return left + right
            if isinstance(n.op, ast.Sub):
                return left - right
            if isinstance(n.op, ast.Mult):
                return left * right
            if isinstance(n.op, ast.Div):
                return left / right
            if isinstance(n.op, ast.Pow):
                return left ** right
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, allowed_unary):
            value = walk(n.operand)
            return value if isinstance(n.op, ast.UAdd) else -value
        raise ValueError("unsupported expression")

    try:
        return walk(node)
    except Exception:  # noqa: BLE001
        return None


class SpellData:
    def __init__(self, rows: dict[str, list[dict]]):
        self.misc = {r["SpellID"]: r for r in rows["SpellMisc"] if r.get("SpellID")}
        self.effects: dict[str, list[dict]] = defaultdict(list)
        for row in rows["SpellEffect"]:
            if row.get("SpellID"):
                self.effects[row["SpellID"]].append(row)
        for lst in self.effects.values():
            lst.sort(key=lambda r: as_int(r.get("EffectIndex")))

        self.durations = {r["ID"]: as_int(r.get("Duration")) for r in rows["SpellDuration"]}
        self.radii = {r["ID"]: as_float(r.get("Radius")) for r in rows["SpellRadius"]}
        self.stacks = {}
        for r in rows["SpellAuraOptions"]:
            sid = r.get("SpellID")
            if sid:
                self.stacks[sid] = as_int(r.get("CumulativeAura"))

        self.def_points: dict[tuple[str, int], str] = {}
        for r in rows["TraitDefinitionEffectPoints"]:
            self.def_points[(r["TraitDefinitionID"], as_int(r["EffectIndex"]))] = r["CurveID"]

        self.curves: dict[str, list[tuple[int, float]]] = defaultdict(list)
        for r in rows["CurvePoint"]:
            self.curves[r["CurveID"]].append((as_int(r["Pos_0"]), as_float(r["Pos_1"])))
        for lst in self.curves.values():
            lst.sort()

    def effect(self, spell_id: str, index: int) -> dict | None:
        for row in self.effects.get(str(spell_id), []):
            if as_int(row.get("EffectIndex")) == index:
                return row
        return None

    def duration_ms(self, spell_id: str) -> float:
        misc = self.misc.get(str(spell_id))
        if not misc:
            return 0.0
        return float(self.durations.get(misc.get("DurationIndex", "0"), 0))

    def radius(self, spell_id: str, index: int) -> float | None:
        row = self.effect(spell_id, index)
        if not row:
            return None
        radius_index = row.get(f"EffectRadiusIndex_{index}") or row.get("EffectRadiusIndex_0")
        if radius_index and radius_index != "0":
            return self.radii.get(radius_index)
        base = as_float(row.get("EffectBasePointsF"))
        return base if base > 0 else None

    def tick_ms(self, spell_id: str, index: int) -> float:
        row = self.effect(spell_id, index)
        if not row:
            return 0.0
        period = as_float(row.get("EffectAuraPeriod"))
        if period > 0:
            return period
        return as_float(row.get("EffectAmplitude"))

    def curve_value(self, def_id: str | None, index: int, rank: int) -> float | None:
        if not def_id:
            return None
        curve_id = self.def_points.get((str(def_id), index))
        if not curve_id:
            return None
        points = self.curves.get(curve_id) or []
        if not points:
            return None
        exact = [v for r, v in points if r == rank]
        if exact:
            return exact[0]
        lower = [v for r, v in points if r <= rank]
        if lower:
            return lower[-1]
        return points[0][1]

    def value(self, spell_id: str, index: int, rank: int, def_id: str | None = None) -> float | None:
        curve = self.curve_value(def_id, index, rank)
        if curve is not None:
            return curve
        row = self.effect(spell_id, index)
        if row is not None:
            return as_float(row.get("EffectBasePointsF"))
        return None

    def stack_count(self, spell_id: str) -> int | None:
        return self.stacks.get(str(spell_id))


class DescriptionResolver:
    CROSS_RE = re.compile(r"\$(\d+)([sSmMoOdDaAtTuUhH])(\d*)")
    SIMPLE_RE = re.compile(r"\$([sSmMoOdDaAtTuUhH])(\d*)")
    DIV_RE = re.compile(r"\$/(\d+);([sSmM])(\d+)")
    EXPR_RE = re.compile(r"\$\{([^{}]*)\}(?:\.(\d))?")

    def __init__(self, spells: SpellData):
        self.spells = spells
        self.warnings: list[str] = []

    def _token_value(self, spell_id: str, letter: str, number: str, rank: int,
                     def_id: str | None, absolute: bool = True) -> str | None:
        letter_l = letter.lower()
        index = as_int(number, 1) - 1
        if letter_l in ("s", "m", "h"):
            value = self.spells.value(spell_id, max(index, 0), rank, def_id)
            if value is None:
                return None
            # Client data stores reductions as negative effect points; tooltips
            # render the magnitude ("降低10%", not "降低-10%").
            return fmt_num(abs(value) if absolute else value)
        if letter_l == "d":
            return fmt_duration(self.spells.duration_ms(spell_id))
        if letter_l == "t":
            tick = self.spells.tick_ms(spell_id, max(index, 0))
            return fmt_num(tick / 1000.0) if tick > 0 else None
        if letter_l == "o":
            value = self.spells.value(spell_id, max(index, 0), rank, def_id)
            if value is None:
                return None
            period = self.spells.tick_ms(spell_id, max(index, 0))
            duration = self.spells.duration_ms(spell_id)
            ticks = (duration / period) if period > 0 and duration > 0 else 1
            return fmt_num(abs(value) * ticks)
        if letter_l == "a":
            radius = self.spells.radius(spell_id, max(index, 0))
            return None if radius is None else fmt_num(radius)
        if letter_l == "u":
            stacks = self.spells.stack_count(spell_id)
            return None if stacks is None else fmt_num(stacks)
        return None

    def _expr(self, body: str, rank: int, spell_id: str, def_id: str | None) -> float | None:
        if "$<" in body or "$bh" in body or "$bc" in body:
            # Global-string coefficients; fall back to the first canonical effect value.
            fallback = self.spells.value(spell_id, 0, rank, def_id)
            return fallback
        body = body.replace("$pl", "60")
        body = self.CROSS_RE.sub(lambda m: self._token_value(m.group(1), m.group(2), m.group(3), rank, None, absolute=False) or "", body)
        body = self.SIMPLE_RE.sub(lambda m: self._token_value(spell_id, m.group(1), m.group(2), rank, def_id, absolute=False) or "", body)
        body = body.replace("$", "")
        if not re.search(r"\d", body):
            return None
        return safe_eval(body)

    def resolve(self, text: str, rank: int, spell_id: str, def_id: str | None,
                talent_name: str, warn: bool = True) -> str:
        if not text:
            return ""

        def div_repl(m: re.Match) -> str:
            value = self._token_value(spell_id, m.group(2), m.group(3), rank, def_id)
            if value is None:
                return ""
            return fmt_num(as_float(value) / as_float(m.group(1), 1))

        text = self.DIV_RE.sub(div_repl, text)

        def expr_repl(m: re.Match) -> str:
            body, decimals = m.group(1), m.group(2)
            value = self._expr(body, rank, spell_id, def_id)
            if value is None:
                return "一定"
            return fmt_num(value, as_int(decimals) if decimals is not None else None)

        text = self.EXPR_RE.sub(expr_repl, text)

        def cross_repl(m: re.Match) -> str:
            return self._token_value(m.group(1), m.group(2), m.group(3), rank, None) or ""

        text = self.CROSS_RE.sub(cross_repl, text)

        def simple_repl(m: re.Match) -> str:
            return self._token_value(spell_id, m.group(1), m.group(2), rank, def_id) or ""

        text = self.SIMPLE_RE.sub(simple_repl, text)
        text = text.replace("$pl", "60")
        text = re.sub(r"\$<[^>]*>", "", text)
        text = text.replace("$bh", "").replace("$bc", "")

        if "$" in text:
            if warn:
                self.warnings.append(f"{talent_name} rank {rank}: unresolved -> {text[:120]}")
            text = re.sub(r"\$[^\s，。；、）)]*", "", text)

        text = text.replace("\r\n", "\n").replace("\r", "\n")
        text = re.sub(r"[ \t]+", " ", text)
        text = re.sub(r"\n+", " ", text)
        return text.strip()


def build_icon_name_map(http: Http, fdid: str) -> str | None:
    """Resolve a FileDataID to a Blizzard icon base name, with a local cache."""
    cache: dict[str, str] = {}
    if os.path.exists(ICON_INFO_CACHE):
        try:
            with open(ICON_INFO_CACHE, encoding="utf-8") as fh:
                cache = json.load(fh)
        except Exception:  # noqa: BLE001
            cache = {}
    if fdid in cache:
        return cache[fdid]
    try:
        raw = http.get(f"{BASE}/api/info/{fdid}")
        info = json.loads(raw.decode("utf-8"))
        filename = info.get("filename") or ""
        name = os.path.basename(filename).lower()
        if name.endswith(".blp"):
            name = name[:-4]
        if name:
            cache[fdid] = name
            with open(ICON_INFO_CACHE, "w", encoding="utf-8") as fh:
                json.dump(cache, fh, ensure_ascii=False, indent=1)
            return name
    except Exception as exc:  # noqa: BLE001
        log(f"    ! icon name lookup failed for {fdid}: {exc}")
    return None


def download_icon(http: Http, name: str, icon_dir: str) -> bool:
    if not name:
        return False
    path = os.path.join(icon_dir, f"{name}.jpg")
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return True
    urls = [
        f"https://render.worldofwarcraft.com/eu/icons/56/{name}.jpg",
        f"https://render.worldofwarcraft.com/us/icons/56/{name}.jpg",
        f"https://wow.zamimg.com/images/wow/icons/large/{name}.jpg",
        f"https://wow.zamimg.com/images/wow/icons/medium/{name}.jpg",
    ]
    for url in urls:
        try:
            data = http.get(url, retries=1)
            if len(data) > 200 and data[:2] in (b"\xff\xd8", b"\x89P"):
                with open(path, "wb") as fh:
                    fh.write(data)
                return True
        except Exception:  # noqa: BLE001
            continue
    log(f"    ! icon download failed: {name}")
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Build WoW Forever priest talent data from wago.tools")
    parser.add_argument("--build", help="Client build, e.g. 1.60.1.71309 (default: latest live wowf build)")
    parser.add_argument("--proxy", help="HTTP proxy, e.g. http://127.0.0.1:7890")
    parser.add_argument("--cache-dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache"),
                        help="CSV cache directory (default: tools/cache)")
    parser.add_argument("--refresh", action="store_true", help="Ignore CSV cache")
    parser.add_argument("--no-icons", action="store_true", help="Do not download icons")
    parser.add_argument("--out", default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"))
    args = parser.parse_args()

    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icon_dir = os.path.join(project_root, "assets", "icons")
    os.makedirs(icon_dir, exist_ok=True)
    os.makedirs(args.out, exist_ok=True)
    os.makedirs(args.cache_dir, exist_ok=True)

    http = Http(args.proxy)
    build = args.build or get_latest_build(http)
    log(f"Build: {build}")

    src = CsvSource(http, args.cache_dir, args.refresh)
    rows: dict[str, list[dict]] = {}
    for table in TABLES:
        locale = LOCALE if table in ("Spell", "SpellName", "SkillLine") else None
        rows[table] = src.fetch(build, table, locale)

    spells = SpellData(rows)
    resolver = DescriptionResolver(spells)

    # ---------- tree metadata ----------
    group_info = {
        r["TraitNodeGroupID"]: r
        for r in rows["TraitNodeGroupDisplayInfo"]
        if r.get("TraitTreeID") == TREE_ID
    }
    trees = []
    for gid, info in group_info.items():
        skill_id = info.get("SkillLineID", "")
        if skill_id not in TREE_NAMES:
            continue
        trees.append({
            "id": int(skill_id),
            "key": TREE_KEYS[skill_id],
            "name": TREE_NAMES[skill_id],
            "iconFdid": "",
            "order": as_int(info.get("OrderIndex")),
        })
    trees.sort(key=lambda t: t["order"])
    for index, tree in enumerate(trees):
        tree["index"] = index
    order_to_index = {t["order"]: t["index"] for t in trees}

    skill_rows = {r["ID"]: r for r in rows["SkillLine"]}
    for tree in trees:
        skill = skill_rows.get(str(tree["id"]), {})
        tree["iconFdid"] = skill.get("SpellIconFileID", "")

    # ---------- nodes ----------
    node_rows = [
        r for r in rows["TraitNode"]
        if r.get("TraitTreeID") == TREE_ID and 1000 <= as_int(r.get("PosY")) <= 10000
    ]
    node_groups: dict[str, list[str]] = defaultdict(list)
    for r in rows["TraitNodeGroupXTraitNode"]:
        node_groups[r["TraitNodeID"]].append(r["TraitNodeGroupID"])

    node_entry = {r["TraitNodeID"]: r["TraitNodeEntryID"] for r in rows["TraitNodeXTraitNodeEntry"]}
    entries = {r["ID"]: r for r in rows["TraitNodeEntry"]}
    definitions = {r["ID"]: r for r in rows["TraitDefinition"]}
    spell_names = {r["ID"]: r.get("Name_lang", "") for r in rows["SpellName"]}
    spell_texts = {r["ID"]: r for r in rows["Spell"]}

    raw_talents = []
    for node in node_rows:
        nid = node["ID"]
        root_groups = [g for g in node_groups.get(nid, []) if g in group_info]
        if not root_groups:
            x = as_int(node.get("PosX"))
            tree_index = 0 if x < 4000 else (1 if x < 8000 else 2)
        else:
            root = min(root_groups, key=lambda g: as_int(group_info[g].get("OrderIndex")))
            tree_index = order_to_index[as_int(group_info[root].get("OrderIndex"))]

        entry_id = node_entry.get(nid)
        entry = entries.get(entry_id or "")
        if not entry:
            continue
        definition = definitions.get(entry["TraitDefinitionID"])
        if not definition:
            continue
        spell_id = definition.get("SpellID", "0")
        if spell_id in ("", "0"):
            continue
        raw_talents.append({
            "node": node,
            "tree": tree_index,
            "entry": entry,
            "definition": definition,
            "spellId": spell_id,
        })

    # Normalize row/col per tree from the client grid coordinates.
    for tree_index in range(len(trees)):
        group = [t for t in raw_talents if t["tree"] == tree_index]
        if not group:
            continue
        min_x = min(as_int(t["node"].get("PosX")) for t in group)
        min_y = min(as_int(t["node"].get("PosY")) for t in group)
        for t in group:
            t["row"] = round((as_int(t["node"].get("PosY")) - min_y) / 600)
            t["col"] = round((as_int(t["node"].get("PosX")) - min_x) / 600)

    # ---------- prerequisites from TraitEdge Type 2 ----------
    node_by_id = {t["node"]["ID"]: t for t in raw_talents}
    prereqs: dict[str, list[dict]] = defaultdict(list)
    for edge in rows["TraitEdge"]:
        if as_int(edge.get("Type")) != 2:
            continue
        left, right = edge.get("LeftTraitNodeID"), edge.get("RightTraitNodeID")
        if left in node_by_id and right in node_by_id:
            prereqs[right].append({
                "id": int(left),
                "rank": as_int(node_by_id[left]["entry"].get("MaxRanks"), 1),
            })

    # ---------- build talents ----------
    talents = []
    for t in raw_talents:
        entry = t["entry"]
        definition = t["definition"]
        spell_id = t["spellId"]
        max_rank = max(1, as_int(entry.get("MaxRanks"), 1))
        name = spell_names.get(spell_id) or definition.get("OverrideName_lang") or f"天赋 {t['node']['ID']}"
        raw_desc = spell_texts.get(spell_id, {}).get("Description_lang", "")
        descriptions = [
            resolver.resolve(raw_desc, rank, spell_id, definition.get("ID"), name)
            for rank in range(1, max_rank + 1)
        ]
        misc = spells.misc.get(spell_id, {})
        fdid = misc.get("SpellIconFileDataID", "")
        icon = build_icon_name_map(http, fdid) if fdid else None

        talents.append({
            "id": int(t["node"]["ID"]),
            "tree": t["tree"],
            "treeId": trees[t["tree"]]["id"],
            "row": t["row"],
            "col": t["col"],
            "tierReq": t["row"] * TIER_STEP,
            "maxRank": max_rank,
            "name": name,
            "icon": icon,
            "iconFdid": fdid,
            "spellId": int(spell_id),
            "requires": sorted(prereqs.get(t["node"]["ID"], []), key=lambda r: r["id"]),
            "descriptions": descriptions,
        })

    talents.sort(key=lambda t: (t["tree"], t["row"], t["col"]))

    # ---------- class skills: learnable levels per tree ----------
    # The live client stores class abilities in SkillLineAbility / SpellLevels.
    # Racial abilities are excluded (RaceMasks non-zero); passive talent spells
    # are excluded via SPELL_ATTR0_PASSIVE (0x40). Active talent spells that are
    # missing from SkillLineAbility are merged in from the trait tree.
    SKILL_BLACKLIST = {"光明之泉回复"}
    talent_spells = {str(t["spellId"]): t for t in talents}
    spell_levels = {r["SpellID"]: r for r in rows["SpellLevels"]}
    cast_times = {r["ID"]: r for r in rows["SpellCastTimes"]}
    raw_skills: list[dict] = []
    seen_skill_spells: set[str] = set()

    def skill_level(spell_id: str) -> int:
        lv = spell_levels.get(spell_id, {})
        return as_int(lv.get("SpellLevel")) or as_int(lv.get("BaseLevel"))

    for row in rows["SkillLineAbility"]:
        line = row.get("SkillLine", "")
        if line not in TREE_NAMES:
            continue
        class_mask = as_int(row.get("ClassMask"))
        # ClassMask 0 is used by some class-wide spells (e.g. Shadow Word: Death
        # ranks, Inner Focus) in this client build.
        if class_mask and not (class_mask & 16):
            continue
        race_0 = as_int(row.get("RaceMasks_0"))
        race_1 = as_int(row.get("RaceMasks_1"))
        # -1 means all races; specific non-zero masks are racial spells.
        if race_0 not in (0, -1) or race_1 not in (0, -1):
            continue
        spell_id = row.get("Spell", "")
        if not spell_id or spell_id in seen_skill_spells:
            continue
        name = spell_names.get(spell_id)
        if not name or name in SKILL_BLACKLIST:
            continue
        level = skill_level(spell_id)
        talent = talent_spells.get(spell_id)
        if not (1 <= level <= 60) and not talent:
            continue
        misc = spells.misc.get(spell_id, {})
        if as_int(misc.get("Attributes_0")) & 0x40:  # passive
            continue
        acq = row.get("AcquireMethod", "0")
        if acq == "3" and not talent:
            continue
        if acq not in ("0", "2", "3"):
            continue
        raw_skills.append({
            "spell": spell_id,
            "line": line,
            "name": name,
            "level": level,
            "acq": acq,
            "desc": spell_texts.get(spell_id, {}).get("Description_lang", ""),
            "icon": misc.get("SpellIconFileDataID", ""),
            "talent": talent,
        })
        seen_skill_spells.add(spell_id)

    # Active talent spells that are absent from SkillLineAbility (e.g. Inner Focus).
    for spell_id, talent in talent_spells.items():
        if spell_id in seen_skill_spells:
            continue
        misc = spells.misc.get(spell_id, {})
        if as_int(misc.get("Attributes_0")) & 0x40:
            continue
        name = spell_names.get(spell_id)
        if not name:
            continue
        line = str(trees[talent["tree"]]["id"])
        raw_skills.append({
            "spell": spell_id,
            "line": line,
            "name": name,
            "level": 0,
            "acq": "3",
            "desc": spell_texts.get(spell_id, {}).get("Description_lang", ""),
            "icon": misc.get("SpellIconFileDataID", ""),
            "talent": talent,
        })
        seen_skill_spells.add(spell_id)

    cond_re = re.compile(r"\$\?[^\[]*\[[^\]]*\](?:\[[^\]]*\])?")

    def clean_skill_desc(text: str) -> str:
        text = cond_re.sub("", text)
        # Cosmetic client tokens that are not exposed through DB2 exports.
        text = re.sub(r"\$g[^;]*;", "目标", text)
        text = re.sub(r"\$v", "60", text)
        text = re.sub(r"\$q\d+", "少量", text)
        text = re.sub(r"\$i\d*", "多个", text)
        text = re.sub(r"\$n\d*", "若干", text)
        text = text.replace("多个个", "多个")
        return text

    def skill_tags(name: str, candidates: list[dict]) -> tuple[str, list[str]]:
        tags: set[str] = set()
        descriptions: list[str] = []
        for item in candidates:
            spell_id = item["spell"]
            misc = spells.misc.get(spell_id, {})
            school = as_int(misc.get("SchoolMask"))
            if school & 2:
                tags.add("holy")
            if school & 32:
                tags.add("shadow")
            if school & 4:
                tags.add("fire")
            if school & 8:
                tags.add("nature")
            if school & 16:
                tags.add("frost")
            if school & 64:
                tags.add("arcane")

            cast_index = str(misc.get("CastingTimeIndex", "0"))
            cast_base = as_int((cast_times.get(cast_index) or {}).get("Base"))
            channeled = bool(as_int(misc.get("Attributes_1")) & 0x4)
            if cast_base == 0 and not channeled:
                tags.add("instant")

            for effect in spells.effects.get(spell_id, []):
                effect_type = as_int(effect.get("Effect"))
                aura = as_int(effect.get("EffectAura"))
                if effect_type == 10 or aura == 8:
                    tags.add("heal")
                if effect_type == 2 or aura == 3 or effect_type == 62:
                    tags.add("damage")
                if aura == 69:
                    tags.add("absorb")
            descriptions.append(item.get("desc", ""))

        desc = " ".join(descriptions)
        if "恢复" in desc and "生命值" in desc:
            tags.add("heal")
        # Real damage expressions have a numeric point value; this avoids
        # matching "造成任何伤害" (Shackle) or "造成的暗影法术伤害" (Vampiric Embrace).
        if re.search(r"造成[^。；]{0,20}(?:\d+|\$[a-zA-Z]*\d+)点[^。；]*伤害", desc):
            tags.add("damage")
        if "神圣" in desc and "伤害" in desc:
            tags.add("holy")
        if "暗影" in desc and "伤害" in desc:
            tags.add("shadow")
        if name in DIRECT_HEAL_NAMES or any(
            as_int(effect.get("Effect")) == 10
            for item in candidates
            for effect in spells.effects.get(item["spell"], [])
        ):
            if name != "光明之泉":
                tags.add("direct_heal")
                tags.add("heal")

        # Devouring Plague's self-heal is a leech from shadow damage, not a
        # healing spell; don't attach "治疗法术" talents to it.
        if name == "噬灵瘟疫":
            tags.discard("heal")
            tags.discard("direct_heal")

        school_name = "holy" if "holy" in tags else ("shadow" if "shadow" in tags else "physical")
        return school_name, sorted(tags)

    by_skill_name: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for item in raw_skills:
        by_skill_name[(item["line"], item["name"])].append(item)

    skill_groups: list[dict] = []
    for (line, name), candidates in by_skill_name.items():
        granting_talent = next((x["talent"] for x in candidates if x["talent"]), None)
        talent_level = (MIN_LEVEL + granting_talent["tierReq"]) if granting_talent else None
        ordered = sorted(
            candidates,
            key=lambda x: (x["level"] or talent_level or 99, as_int(x["spell"])),
        )
        by_level: dict[int, dict] = {}
        for item in ordered:
            lvl = item["level"] or talent_level
            if lvl:
                by_level.setdefault(lvl, item)
        levels = sorted(by_level)
        ranks = []
        for index, lvl in enumerate(levels, 1):
            item = by_level[lvl]
            desc = resolver.resolve(
                clean_skill_desc(item["desc"]),
                1,
                item["spell"],
                None,
                f"{name}技能",
                warn=False,
            )
            ranks.append({
                "level": lvl,
                "rank": index,
                "spellId": int(item["spell"]),
                "acq": item["acq"],
                "description": desc,
                "talentName": item["talent"]["name"] if item["talent"] else None,
            })
        kind = "talent" if granting_talent else (
            "auto" if all(x["acq"] == "2" for x in candidates) else "trainer"
        )
        icon_fdid = next((x["icon"] for x in ordered if x["icon"]), "")
        icon_name = build_icon_name_map(http, icon_fdid) if icon_fdid else None
        talent_info = None
        if granting_talent:
            talent_info = {
                "id": granting_talent["id"],
                "name": granting_talent["name"],
                "tree": granting_talent["tree"],
                "row": granting_talent["row"],
                "tierReq": granting_talent["tierReq"],
            }
        school_name, tags = skill_tags(name, candidates)
        skill_groups.append({
            "id": f"{line}-{ranks[0]['spellId']}",
            "line": int(line),
            "name": name,
            "icon": icon_name,
            "kind": kind,
            "school": school_name,
            "tags": tags,
            "learnLevel": levels[0] if levels else talent_level,
            "talentLevel": talent_level,
            "sortLevel": talent_level if kind == "talent" and talent_level else (levels[0] if levels else 99),
            "levels": levels,
            "talent": talent_info,
            "relatedTalents": [],
            "ranks": ranks,
        })

    # Related talents: match the skill name in each talent's resolved description.
    # Longest match wins, so "强效治疗术" does not also count as "治疗术".
    skill_names = sorted({g["name"] for g in skill_groups}, key=len, reverse=True)

    def name_positions(desc: str, name: str) -> list[int]:
        if name == "恢复":
            return [m.start() for m in re.finditer(r"恢复(?=法术|效果|的|持续|治疗|技能)", desc)]
        if name == "沉默":
            # "沉默效果" in other tooltips refers to the mechanic, not the skill.
            return []
        positions = []
        start = 0
        while True:
            idx = desc.find(name, start)
            if idx < 0:
                break
            positions.append(idx)
            start = idx + 1
        return positions

    talent_by_name = {t["name"]: t for t in talents}

    for group in skill_groups:
        related: dict[int, dict] = {}

        def add_related(talent: dict, label: str | None = None, granted: bool = False) -> None:
            item = related.setdefault(talent["id"], {
                "id": talent["id"],
                "name": talent["name"],
                "tree": talent["tree"],
                "row": talent["row"],
                "tierReq": talent["tierReq"],
                "granted": False,
                "labels": set(),
            })
            if label:
                item["labels"].add(label)
            if granted:
                item["granted"] = True

        if group["talent"]:
            add_related(group["talent"], "提供", granted=True)

        # Named-skill matches in the talent description.
        for talent in talents:
            desc = talent["descriptions"][0] if talent["descriptions"] else ""
            found: list[tuple[int, int, str]] = []
            for skill_name in skill_names:
                for pos in name_positions(desc, skill_name):
                    found.append((pos, pos + len(skill_name), skill_name))
            found.sort(key=lambda span: span[1] - span[0], reverse=True)
            kept: list[tuple[int, int, str]] = []
            for start, end, skill_name in found:
                if any(start >= c and end <= d for c, d, _ in kept):
                    continue
                kept.append((start, end, skill_name))
            if any(skill_name == group["name"] for _, _, skill_name in kept):
                add_related(talent, "描述提及")

        # Curated category scopes (holy/shadow school, healing, instant, damage).
        for talent_name, scopes in TALENT_SCOPES.items():
            talent = talent_by_name.get(talent_name)
            if not talent:
                continue
            if group["talent"] and group["talent"]["id"] == talent["id"]:
                continue  # already marked as the granting talent
            tags = set(group.get("tags") or [])
            for label, required in scopes:
                if all(tag in tags for tag in required):
                    add_related(talent, label)

        deduped = []
        for item in related.values():
            item["labels"] = sorted(item["labels"], key=lambda value: (
                {"提供": 0, "描述提及": 2}.get(value, 1), value
            ))
            deduped.append(item)
        deduped.sort(key=lambda item: (item["tree"], item["row"], item["name"]))
        group["relatedTalents"] = deduped[:30]

    skill_groups.sort(key=lambda g: (g["line"], g["sortLevel"], g["name"]))
    for group in skill_groups:
        group.pop("sortLevel", None)

    global_talents = []
    for talent_name, label in GLOBAL_TALENTS.items():
        talent = talent_by_name.get(talent_name)
        if not talent:
            continue
        global_talents.append({
            "id": talent["id"],
            "name": talent["name"],
            "tree": talent["tree"],
            "row": talent["row"],
            "tierReq": talent["tierReq"],
            "label": label,
        })
    global_talents.sort(key=lambda item: (item["tree"], item["row"], item["name"]))

    # Tree icons
    for tree in trees:
        tree["icon"] = build_icon_name_map(http, tree["iconFdid"]) if tree.get("iconFdid") else None
        tree.pop("iconFdid", None)

    # ---------- icons ----------
    if not args.no_icons:
        icon_names = sorted(
            {t["icon"] for t in talents if t.get("icon")}
            | {t["icon"] for t in trees if t.get("icon")}
            | {g["icon"] for g in skill_groups if g.get("icon")}
        )
        log(f"Downloading {len(icon_names)} icons -> {icon_dir}")
        for name in icon_names:
            download_icon(http, name, icon_dir)
    else:
        log("Skipping icon downloads (--no-icons)")

    # Strip internal-only fields
    for t in talents:
        t.pop("iconFdid", None)

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    counts = {trees[i]["key"]: sum(1 for x in talents if x["tree"] == i) for i in range(len(trees))}
    data = {
        "schema": 1,
        "game": "wow-forever",
        "clientProduct": PRODUCT,
        "build": build,
        "locale": LOCALE,
        "generatedAt": generated_at,
        "source": {
            "name": "wago.tools",
            "url": BASE,
            "tables": TABLES,
            "traitTreeId": int(TREE_ID),
        },
        "class": {"id": 5, "name": "牧师", "color": "#FFFFFF"},
        "rules": {
            "maxPoints": MAX_POINTS,
            "minLevel": MIN_LEVEL,
            "maxLevel": MAX_LEVEL,
            "pointsPerLevel": 1,
            "tierStep": TIER_STEP,
            "prerequisiteRule": "requires the prerequisite talent at max rank",
        },
        "trees": trees,
        "talents": talents,
        "skills": {
            "note": "未列入种族专属技能；系别天赋只计入伤害/治疗技能（不挂纯功能技能），其余为分类/描述匹配，仅供参考。",
            "lines": [
                {
                    "id": tree["id"],
                    "key": tree["key"],
                    "name": tree["name"],
                    "order": tree["order"],
                    "icon": tree["icon"],
                }
                for tree in trees
            ],
            "globalTalents": global_talents,
            "groups": skill_groups,
        },
        "stats": {
            "talentCount": len(talents),
            "treeCounts": counts,
            "maxRankSum": sum(t["maxRank"] for t in talents),
            "skillCount": len(skill_groups),
            "skillCounts": {
                trees[i]["key"]: sum(1 for g in skill_groups if g["line"] == trees[i]["id"])
                for i in range(len(trees))
            },
        },
    }

    out_path = os.path.join(args.out, "priest.json")
    payload = json.dumps(data, ensure_ascii=False, indent=1).encode("utf-8")
    with open(out_path, "wb") as fh:
        fh.write(payload)

    digest = hashlib.sha256(payload).hexdigest()
    version = {
        "build": build,
        "generatedAt": generated_at,
        "dataSha256": digest,
        "dataBytes": len(payload),
        "locale": LOCALE,
        "talentCount": len(talents),
        "treeCounts": counts,
        "skillCount": len(skill_groups),
        "skillCounts": {
            trees[i]["key"]: sum(1 for g in skill_groups if g["line"] == trees[i]["id"])
            for i in range(len(trees))
        },
        "source": "wago.tools",
        "traitTreeId": int(TREE_ID),
    }
    with open(os.path.join(args.out, "version.json"), "w", encoding="utf-8") as fh:
        json.dump(version, fh, ensure_ascii=False, indent=1)
        fh.write("\n")

    log("")
    log(f"Wrote {out_path} ({len(payload):,} bytes, sha256 {digest[:12]}…)")
    log(f"Talents: {len(talents)}  trees: {counts}")
    log(f"Skills: {len(skill_groups)}  lines: {data['stats']['skillCounts']}")
    if resolver.warnings:
        log(f"WARNINGS: {len(resolver.warnings)} unresolved description(s)")
        for warning in resolver.warnings[:20]:
            log("  " + warning)
    else:
        log("All descriptions resolved.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
