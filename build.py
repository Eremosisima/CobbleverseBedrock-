#!/usr/bin/env python3
"""CobbleverseBedrock independent project builder.

Does NOT modify BabelCraft. Uses existing generated BP/RP + overlays scripts.
Converter Java->Bedrock can stay in background. 
"""
from __future__ import annotations
import json
import shutil
import zipfile
from pathlib import Path

def _load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))

def _write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

def _clamp(v, lo, hi):
    try: v = float(v)
    except Exception: v = lo
    return max(lo, min(hi, v))

def _norm_box(value):
    """Bedrock block selection/collision boxes use pixels, not width/height.
    Current converter emits `width`/`height`; Bedrock expects `origin`/`size` (or boolean)."""
    if value in (True, False): return value
    if not isinstance(value, dict): return value
    if ("origin" in value and "size" in value) or ("min" in value and "max" in value):
        return value
    width = float(value.get("width", value.get("size_x", 1.0)))
    height = float(value.get("height", value.get("size_y", 1.0)))
    depth = float(value.get("depth", value.get("size_z", width)))
    size_x = int(max(1, min(16, round(width * 16))))
    size_y = int(max(1, min(16, round(height * 16))))
    size_z = int(max(1, min(16, round(depth * 16))))
    origin = value.get("origin")
    if not (isinstance(origin, list) and len(origin) == 3):
        origin = [-size_x / 2, 0, -size_z / 2]
    # Keep box inside block volume; full-width blocks use centered [-8,0,-8].
    origin_x = -8 if size_x >= 16 else _clamp(origin[0], -8, 8)
    origin_y = _clamp(origin[1], 0, 16)
    origin_z = -8 if size_z >= 16 else _clamp(origin[2], -8, 8)
    origin_x = _clamp(origin_x, -8, 8 - size_x)
    origin_z = _clamp(origin_z, -8, 8 - size_z)
    origin_y = _clamp(origin_y, 0, 16 - size_y)
    return {"origin": [origin_x, origin_y, origin_z], "size": [size_x, size_y, size_z]}

GEOMETRY_CACHE = {}

def _find_geometry_file(rp_out: Path, geo_id: str):
    models = rp_out / "models"
    if not models.exists() or not geo_id or geo_id.startswith("minecraft:"):
        return None
    if geo_id in GEOMETRY_CACHE: return GEOMETRY_CACHE[geo_id]
    # Fast path: converted block geometry is `<geo_name>.geo.json`.
    name = geo_id[len("geometry."):] if geo_id.startswith("geometry.") else geo_id.split(".")[-1]
    for p in (models / "entity" / f"{name}.geo.json", models / "blocks" / f"{name}.geo.json", models / f"{name}.geo.json"):
        if p.exists():
            try:
                data = _load_json(p); geoms = data.get("minecraft:geometry", [])
                if isinstance(geoms, dict): geoms = [geoms]
                if any((g.get("identifier") or g.get("description", {}).get("identifier")) == geo_id for g in geoms if isinstance(g, dict)):
                    GEOMETRY_CACHE[geo_id] = p
                    return p
            except Exception:
                pass
    # Fallback scan entity + blocks + root.
    for root in (models / "entity", models / "blocks", models):
        if not root.exists(): continue
        for p in root.rglob("*.json"):
            try:
                data = _load_json(p)
            except Exception:
                continue
            geoms = data.get("minecraft:geometry", [])
            if isinstance(geoms, dict): geoms = [geoms]
            if not isinstance(geoms, list): geoms = []
            for g in geoms:
                if not isinstance(g, dict): continue
                ident = g.get("identifier") or g.get("description", {}).get("identifier")
                if ident == geo_id:
                    GEOMETRY_CACHE[geo_id] = p
                    return p
    GEOMETRY_CACHE[geo_id] = None
    return None

def _norm_placement_filter(value):
    """Bedrock `minecraft:placement_filter` = {"conditions":[{"allowed_faces":[...],"block_filter":[...]}]}.
    Drop invalid entries; return valid object."""
    if value in (True, False):
        return value
    if not isinstance(value, dict):
        return {"conditions": []}
    conds = value.get("conditions")
    if not isinstance(conds, list):
        return {"conditions": []}
    faces = {"up", "down", "north", "south", "east", "west", "side"}
    out = []
    for c in conds:
        if not isinstance(c, dict):
            continue
        cond = {}
        af = c.get("allowed_faces")
        if isinstance(af, list):
            cond["allowed_faces"] = [f for f in af if isinstance(f, str) and f in faces]
        bf = c.get("block_filter")
        if isinstance(bf, list):
            cond["block_filter"] = [b for b in bf if isinstance(b, (str, dict))]
        elif isinstance(bf, str):
            cond["block_filter"] = [bf]
        out.append(cond)
    return {"conditions": out}

def sanitize_bedrock_packs(bp_out: Path, rp_out: Path) -> None:
    """Make converted blocks/items loadable in Bedrock and remove snowball pokeballs."""
    # Blocks: valid collision/selection, material instances, geometry copy.
    blocks = bp_out / "blocks"
    if blocks.exists():
        for block_file in blocks.glob("*.json"):
            try: data = _load_json(block_file)
            except Exception: continue
            block = data.get("minecraft:block")
            if not isinstance(block, dict): continue
            components = block.setdefault("components", {})
            # Current converter emits invalid width/height. Use valid origin/size or omit on error.
            if "minecraft:collision_box" in components:
                components["minecraft:collision_box"] = _norm_box(components["minecraft:collision_box"])
            if "minecraft:selection_box" in components:
                components["minecraft:selection_box"] = _norm_box(components["minecraft:selection_box"])
            # Material instances: keep `*`, preserve named materials; ensure texture render_method.
            mats = components.get("minecraft:material_instances")
            if isinstance(mats, dict):
                for key, mat in list(mats.items()):
                    if isinstance(mat, dict):
                        if "render_method" not in mat: mat["render_method"] = "alpha_test"
                        if not mat.get("texture") and key != "*" and key not in ("north","south","east","west","up","down"):
                            # named material can still rely on `*`; leave empty? remove invalid named texture-less instance
                            if key not in ("*",): pass
                # ensure `*` exists
                if "*" not in mats and mats:
                    first = next((v for v in mats.values() if isinstance(v, dict)), None)
                    if first: mats["*"] = dict(first)
                # MaterialInstances can't mix opaque + transparent: uniform render_method per block.
                render_methods = [m.get("render_method") for m in mats.values() if isinstance(m, dict) and m.get("render_method")]
                uniform = "alpha_test" if any(rm != "opaque" for rm in render_methods) else "opaque"
                for mat in mats.values():
                    if isinstance(mat, dict):
                        mat["render_method"] = uniform
            # Geometry: copy model next to `models/blocks`.
            geo = components.get("minecraft:geometry")
            geo_id = geo.get("identifier") if isinstance(geo, dict) else (geo if isinstance(geo, str) else None)
            if geo_id:
                src = _find_geometry_file(rp_out, geo_id)
                if src:
                    dst_dir = rp_out / "models" / "blocks"
                    dst_dir.mkdir(parents=True, exist_ok=True)
                    dst = dst_dir / src.name
                    try:
                        if src.resolve() != dst.resolve(): shutil.copy2(src, dst)
                    except Exception: pass
            _write_json(block_file, data)

            # minecraft:placement_filter: keep valid Bedrock conditions only; drop invalid converter output.
            pf = components.get("minecraft:placement_filter")
            if pf is not None:
                norm = _norm_placement_filter(pf)
                if norm is True or norm is False or norm.get("conditions"):
                    components["minecraft:placement_filter"] = norm
                else:
                    components.pop("minecraft:placement_filter", None)
            # minecraft:block_permutation is NOT a Bedrock block component; permutations live in `minecraft:permutations`.
            components.pop("minecraft:block_permutation", None)
            # Custom block placer item with same identifier as block.
            ident = block.get("description", {}).get("identifier")
            if ident:
                item_path = bp_out / "items" / (block_file.stem + ".json")
                # Generated block item uses same stem/id. Avoid scanning thousands of items per block.
                try:
                    if item_path.exists(): item = _load_json(item_path)
                    else: item = {"format_version":"1.21.60","minecraft:item":{"description":{"identifier":ident,"menu_category":{"category":"construction"}},"components":{}}}
                except Exception:
                    item = {"format_version":"1.21.60","minecraft:item":{"description":{"identifier":ident,"menu_category":{"category":"construction"}},"components":{}}}
                item["format_version"] = "1.21.60"
                mcitem = item.setdefault("minecraft:item", {})
                mcitem.setdefault("description", {}).setdefault("identifier", ident)
                comps = mcitem.setdefault("components", {})
                comps["minecraft:block_placer"] = {"block": ident, "use_on": []}
                _write_json(item_path, item)

    # Poké Balls: replace `minecraft:snowball` projectile_entity with custom `cobblemon:pokeball_projectile`.
    items = bp_out / "items"
    if items.exists():
        for item_file in items.glob("*.json"):
            try: data = _load_json(item_file)
            except Exception: continue
            mcitem = data.get("minecraft:item")
            if not isinstance(mcitem, dict): continue
            comps = mcitem.setdefault("components", {})
            proj = comps.get("minecraft:projectile")
            if isinstance(proj, dict) and proj.get("projectile_entity") == "minecraft:snowball":
                proj["projectile_entity"] = "cobblemon:pokeball_projectile"
                # ensure throwable + cooldown exist for Poké Ball-like items
                if "minecraft:throwable" not in comps:
                    comps["minecraft:throwable"] = {"do_swing_animation": True, "launch_power_scale": 1.0, "max_draw_duration": 0.0, "max_launch_power": 1.0, "min_draw_duration": 0.0, "scale_power_by_draw_duration": False}
                if "minecraft:use_animation" not in comps: comps["minecraft:use_animation"] = "bow"
                data["format_version"] = max(str(data.get("format_version","1.20.50")), "1.21.50")
                _write_json(item_file, data)

    # Custom projectile entity. NOT `minecraft:snowball`.
    bp_entities = bp_out / "entities"; bp_entities.mkdir(parents=True, exist_ok=True)
    projectile = {
        "format_version":"1.21.60",
        "minecraft:entity":{
            "description":{"identifier":"cobblemon:pokeball_projectile","is_experimental":False,"is_summonable":True,"is_spawnable":False,"spawn_category":"misc"},
            "components":{
                "minecraft:type_family":{"family":["cobblemon_pokeball_projectile"]},
                "minecraft:collision_box":{"width":0.25,"height":0.25},
                "minecraft:physics":{},
                "minecraft:pushable":{"is_pushable":False,"is_pushable_by_piston":False},
                "minecraft:projectile":{
                    "angle_offset":0.0,
                    "catch_fire":False,
                    "gravity":0.03,
                    "power":1.5,
                    "on_hit":{"particle_on_hit":{"num_particles":6,"on_other_hit":True,"on_entity_hit":True,"particle_type":"snowballpoof"}}
                },
                "minecraft:damage_sensor":{"triggers":{"cause":"all","deals_damage":"no"}}
            }
        }
    }
    _write_json(bp_entities / "cobblemon_pokeball_projectile.entity.json", projectile)
    rp_entity = rp_out / "entity"; rp_entity.mkdir(parents=True, exist_ok=True)
    _write_json(rp_entity / "cobblemon_pokeball_projectile.entity.json", {
        "format_version":"1.10.0",
        "minecraft:client_entity":{
            "description":{
                "identifier":"cobblemon:pokeball_projectile",
                "materials":{"default":"entity"},
                "textures":{"default":"textures/entity/cobblemon/poke_ball"},
                "geometry":{"default":"geometry.cobblemon_poke_ball"},
                "render_controllers":["controller.render.cobblemon.default"],
                "scripts":{}
            }
        }
    })

def main() -> None:
    repo = Path(__file__).resolve().parent
    babel = repo.parent
    generated = babel / "out" / "cobbleverse_converted"
    out = repo / "build"
    bp_out = out / "BP_cobbleverse"
    rp_out = out / "RP_cobbleverse"
    out.mkdir(exist_ok=True)

    # clean
    for p in (bp_out, rp_out):
        if p.exists(): shutil.rmtree(p)
    # copy generated
    if (generated / "BP_cobbleverse").exists(): shutil.copytree(generated / "BP_cobbleverse", bp_out)
    else: bp_out.mkdir(parents=True, exist_ok=True)
    if (generated / "RP_cobbleverse").exists(): shutil.copytree(generated / "RP_cobbleverse", rp_out)
    else: rp_out.mkdir(parents=True, exist_ok=True)

    # overlay independent scripts
    scripts_out = bp_out / "scripts"
    scripts_out.mkdir(parents=True, exist_ok=True)
    for f in (repo / "scripts").glob("*"):
        if f.is_file(): shutil.copy2(f, scripts_out / f.name)

    # sanitize generated Bedrock packs (block placement + custom pokeball projectile)
    sanitize_bedrock_packs(bp_out, rp_out)

    # Poke Ball: generate pokemon_catch_rates.js fallback (catchRate) from scripts/pokemon_data.json
    # (Bedrock Script API no siempre soporta import JSON; fuente = scripts/pokemon_data.json).
    pdata = repo / "scripts" / "pokemon_data.json"
    if pdata.exists():
        try:
            pdata_json = _load_json(pdata)
            plist = pdata_json.get("pokemon") if isinstance(pdata_json, dict) else pdata_json
            rates = {}
            for p in (plist or []):
                if not isinstance(p, dict):
                    continue
                pid = str(p.get("id") or "").lower()
                short = pid.split(":", 1)[-1] if ":" in pid else pid
                name = str(p.get("name") or "").lower()
                rate = p.get("catchRate", 45)
                for key in {pid, short, name}:
                    if key:
                        rates[key] = rate
            (scripts_out / "pokemon_catch_rates.js").write_text(
                "// Generated from scripts/pokemon_data.json. catchRate fallback.\n"
                "export const CATCH_RATES = " + json.dumps(rates, ensure_ascii=False) + ";\n",
                encoding="utf-8",
            )
        except Exception:
            (scripts_out / "pokemon_catch_rates.js").write_text("export const CATCH_RATES = {};\n", encoding="utf-8")

    # ensure Script API module
    manifest_path = bp_out / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        manifest = {"format_version":2, "header":{"name":"CobbleverseBedrock","description":"","uuid":"00000000-0000-0000-0000-000000000001","version":[1,0,0],"min_engine_version":[1,21,60]}, "modules":[], "dependencies":[]}
    modules = manifest.setdefault("modules", [])
    if not any(m.get("type")=="script" for m in modules):
        modules.append({"type":"script","language":"javascript","uuid":"00000000-0000-0000-0000-000000000002","version":[1,0,0],"entry":"scripts/main.js"})
    deps = manifest.setdefault("dependencies", [])
    dep_names = {d.get("module_name") for d in deps}
    if "@minecraft/server" not in dep_names: deps.append({"module_name":"@minecraft/server","version":"1.17.0"})
    if "@minecraft/server-ui" not in dep_names: deps.append({"module_name":"@minecraft/server-ui","version":"1.0.0"})
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    addon = out / "cobbleverse_bedrock.mcaddon"
    if addon.exists(): addon.unlink()
    with zipfile.ZipFile(addon, "w", zipfile.ZIP_DEFLATED) as z:
        for base in (bp_out, rp_out):
            for f in base.rglob("*"):
                if f.is_file(): z.write(f, f.relative_to(out).as_posix())
    print(f"wrote {addon}")

if __name__ == "__main__":
    main()
