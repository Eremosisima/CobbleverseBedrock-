# Poké Balls adapted mechanic

**Not `minecraft:snowball`.** Custom projectile `cobblemon:pokeball_projectile` (`minecraft:projectile`, `minecraft:throwable`, `minecraft:cooldown`, `minecraft:damage_sensor`, `minecraft:physics`, `minecraft:pushable`; **no `remove_on_hit`**; `on_hit` only `particle_on_hit`). `minecraft:snowball` replaced `minecraft:projectile.projectile_entity`.

**Poké Ball items:** `cobblemon:poke_ball`, `cobblemon:master_ball`, `cobblemon:*_ball` (throwable, cooldown, `minecraft:projectile`). Summary `!pokeballs`. `cobblemon:master_ball` = `cobblemon:master_ball` (not `minecraft:master_ball`).

## Flow (requested, adapted; no full Cobblemon PC)

1. **Hit Pokémon** — `world.afterEvents.projectileHitEntity`, `projectileHit`, `entityHitEntity`, `entityDie` (+ compat). `isPokemon` checks `minecraft:type_family` `cobblemon`/`pokemon` + `cobblemon:*`. Projectile `cobblemon:pokeball_projectile` can't hit itself.
2. **Memory** — on hit, store info in pokeball memory:
   - `BALL_MEMORY` JS map keyed by projectile/ball id;
   - `minecraft:dynamic_properties`-style `ItemStack.setDynamicProperty` (`cobbleverse:ball_memory`, `cobbleverse:pokemon`, `cobbleverse:ball_id`);
   - world dynamic property `cobbleverse:ball_memory:<id>`;
   - projectile `setDynamicProperty`.
   Captured Pokémon snapshot: `id`, `typeId`, `name`, `nameTag`, `location`, `dimensionId`, `health`, `maxHealth`. Which pokeball was thrown tracked via `cobbleverse:last_pokeball_item`. Player records `cobbleverse:party` + `cobbleverse:pokeball_catches`.
3. **Remove entity** — `target.remove()` (kill fallback).
4. **3 seconds** — `system.runTimeout(..., 60)` (60 ticks).
5. **Capture calculation** — `catchRate` from `scripts/pokemon_data.json` (Cobblemon 1.7.3, `count=1025`; `catchRate`, `baseStats`, `primaryType`, `secondaryType`, `evolutions`, `teraType`, `gmaxFactor`, `gmaxMove`); generated `pokemon_catch_rates.js` fallback + `minecraft:type_family`. Ball multiplier (Master Ball `Infinity`, Ultra 2x, Great 1.5x, ...). `p = clamp(catchRate*mult,1,255)/255`; `Math.random() < p`. Master Ball `p=1`. Adapted simplified; **no Gen shake tables, no full Cobblemon capture, no PC**. Default `catchRate=45`.
   - **Favorable** — `dimension.spawnItem` `minecraft:item` with `ItemStack` pokeball + `setDynamicProperty` pokemon data (`cobbleverse:pokemon`, `cobbleverse:ball_memory`); animation `animation.poke_ball.capture`/`animation.poke_ball.shut`/`animation.poke_ball.throw`/`animation.poke_ball.break`. Pokeball item contains captured data.
   - **Unfavorable** — `dimension.spawnEntity(typeId, location)` respawn + restore `nameTag`; pokeball **broken** (not returned). 

**`pokemon_data.json`** `count=1025`. No `minecraft:snowball`. 

**Commands:** `!pokeballs`, `!pokeball`, `!capture`, `!party`, `!captures`, `!memoria`, `!ballmemory`, `!campfire`, `!campfirepot`, `!battle`, `!battle2v2`, `!2v2`, `!battle3v3`, `!3v3`, `!evolve`, `!gmax`, `!tera`, `!growberry`, `!growberries`, `!berryreview`.

**Not full Cobblemon:** no PC box, no owned-Pokémon spawn from captured item, no battle integration from caught pokeball data, no exact Gen capture. 
