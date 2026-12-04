# Campfire Pot adapted mechanic

**Original:** Cobblemon `cobblemon:campfire_pot_*`, `cobblemon:cooking_pot_shapeless`, `data/cobblemon/recipe/campfire_pot/**/*.json`, seasonings, open/broth variants, heat requirement.

**Block:** `cobblemon:campfire_pot_*` (NOT `minecraft:campfire_pot_*`). `minecraft:block`, `minecraft:material_instances`, `minecraft:geometry`, valid `minecraft:collision_box`/`minecraft:selection_box`, sanitized `minecraft:placement_filter`, no invalid `minecraft:block_permutation`, custom `minecraft:block_placer` item `format_version >= 1.21.50`.

**Bedrock adapted menu (loom-like "telar"):** click `cobblemon:campfire_pot_*` opens `@minecraft/server-ui` `ActionFormData`. Bedrock Script API **cannot open the native loom UI**; this is an adapted 3-slot menu:

1. **3 espacios** (slot 1/2/3) — pick items from `minecraft:inventory`.
2. **Sazón opcional** (seasoning slot) — `seasoningTag`, `seasoningProcessors` preserved; full seasoning pipeline NOT implemented.
3. Result preview (`matchLoom`); `Cocinar` button. Matching recipe consumes ingredients (`hasIngredients`/`consumeIngredients`), `giveResult`, **`applyRecipeEffects`**.
4. Recipes with >3 core ingredients (51) require **`Recetas (lista)`** mode. Original `CAMPFIRE_RECIPES` list also available.
5. `nearHeatSource(block)` requires nearby heat (`HEAT_BLOCKS`, `CAMPFIRE_BLOCKS`, radius 2). `heatRequired`.
6. `!campfire` / `!campfirepot`.
7. Optional `cojin` seat: `cobblemon:cojin` / `cobbleverse:cojin` / `minecraft:cojin`, fallback `minecraft:armor_stand`. `cobblemon:cojin` not in Cobblemon 1.7.3; spawned once, not per click.

**Effects:** `applyRecipeEffects(player, recipe)` reads `minecraft:food.effects`, `minecraft:suspicious_stew_effects`, `effects`, `mob_effects`, `seasoningEffects`, `result.*`, applies `player.addEffect` + `effect @s` fallback. `chance`, `duration`, `amplifier`. Cobblemon `seasoningProcessors` (e.g. `ride_boosts`) no-op adapted. Custom effect recipes in `custom_recipes/campfire_pot.json`.

**Heat:** `minecraft:fire`, `soul_fire`, `campfire`, `soul_campfire`, `lava`, `magma_block`, `furnace`, `lit_furnace`, `blast_furnace`, `smoker`, `lit_blast_furnace`, `lit_smoker`, `cobblemon:campfire`, `cobblemon:campfire_pot_*`, `CAMPFIRE_BLOCKS`.

**Recipes:** `build_campfire_recipes.py` scans `data/cobblemon/recipe/campfire_pot` + `custom_recipes/campfire_pot.json`; `scripts/campfire_recipes.js` + `.json`. Cobblemon 1.7.3 **116 + custom = 127** (`CAMPFIRE_RECIPES=127`). See `docs/cooking_recipes.md`.

**Not full:** `seasoningProcessors`, open/broth blockstates, Pokémon cooking, block-entity state, recipe output conditions, full Cobblemon parity. Content Log verification pending.

**Blocks used:** `minecraft:block`, `minecraft:block_placer`, `minecraft:material_instances`, `minecraft:geometry`, `minecraft:collision_box`, `minecraft:selection_box`, `minecraft:placement_filter`, `minecraft:block_permutation` (removed), `minecraft:campfire`, `CAMPFIRE_BLOCKS`.
