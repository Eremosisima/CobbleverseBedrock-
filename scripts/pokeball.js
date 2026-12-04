// CobbleverseBedrock — Poké Balls adapted (NOT `snowball vanilla`).
// custom projectile `cobblemon:pokeball_projectile`; `minecraft:throwable` + `minecraft:projectile` + `minecraft:cooldown`.
//
// Flujo pedido (adapted, no PC Cobblemon completo):
//   1) Al tocar un Pokémon con la pokeball, se guarda la información en la "memoria" de la pokeball
//      (mapa JS `BALL_MEMORY` + `ItemStack.setDynamicProperty`/`minecraft:dynamic_properties`-style + registro world).
//   2) Se remueve la entidad Pokémon.
//   3) Tras 3 segundos (`system.runTimeout(..., 60)`, 60 ticks) se calcula la captura con `catchRate`
//      de `scripts/pokemon_data.json` (Cobblemon 1.7.3, count=1025) + multiplicador de ball (Master Ball...).
//      Favorable -> se libera un item pokeball (`minecraft:item`, `ItemStack`) con los datos del Pokémon.
//      Desfavorable -> se respawnea la entidad (`dimension.spawnEntity`) y se rompe la pokeball (no se devuelve).
import { world, system, ItemStack } from "@minecraft/server";
import { CATCH_RATES } from "./pokemon_catch_rates.js"; // fallback generado desde scripts/pokemon_data.json

const PROJECTILE="cobblemon:pokeball_projectile";
const LAST="cobbleverse:last_pokeball_item";
const PARTY="cobbleverse:party";
const CATCHES="cobbleverse:pokeball_catches";
const BALL_MEMORY_PROP="cobbleverse:ball_memory";      // memoria en la pokeball (ItemStack dynamic property)
const POKEMON_PROP="cobbleverse:pokemon";              // pokemon capturado en la pokeball
const BALL_ID_PROP="cobbleverse:ball_id";              // id único de la pokeball
const WORLD_MEMORY="cobbleverse:ball_memory:";         // registro en world dynamic properties
const CAPTURE_DELAY=60;                                // 3 segundos = 60 ticks
const DEFAULT_CATCH_RATE=45;

const handled=new Set();
const BALL_MEMORY=new Map();                           // memoria JS por id de pokeball/proyectil
let POKEMON_LIST=[]; const POKEMON_BY_ID=new Map();
let pokemonDataLoaded=false;

function say(p,m){try{p?.sendMessage(m);}catch(e){}}
function lower(s){return String(s||"").toLowerCase();}
function clamp(v,lo,hi){v=Number(v); if(!Number.isFinite(v)) v=lo; return Math.max(lo,Math.min(hi,v));}
function isPlayer(e){return lower(e?.typeId)==="minecraft:player";}
function isBallItem(id){const s=lower(id);return s.startsWith("cobblemon:")&&(s==="cobblemon:poke_ball"||s==="cobblemon:master_ball"||s.endsWith("_ball"))&&!s.endsWith("_model");}
function isPokemon(e){
  if(!e)return false; const id=lower(e.typeId||""); if(!id||id===PROJECTILE||id==="minecraft:item"||id==="minecraft:player")return false; if(id.endsWith("_ball")||id.includes("pokeball"))return false;
  try{const c=e.getComponent("minecraft:type_family");const f=c?.families||c?.family||[];const arr=Array.isArray(f)?f.map(lower):[lower(f)];if(arr.includes("cobblemon")||arr.includes("pokemon"))return true;}catch(err){}
  return id.startsWith("cobblemon:")&&!id.includes("campfire_pot")&&!id.includes("berry")&&!id.includes("root")&&!id.includes("_ball");
}

// ---- scripts/pokemon_data.json (Cobblemon 1.7.3, count=1025, catchRate) ----
async function loadPokemonData(){
  if(pokemonDataLoaded) return;
  const tryImport=async(opts)=>{ try{ return await import("./pokemon_data.json",opts); }catch(e){ return null; } };
  let mod=await tryImport({with:{type:"json"}});
  if(!mod) mod=await tryImport({assert:{type:"json"}});
  if(!mod) mod=await tryImport(undefined);
  const d=mod?.default??mod;
  POKEMON_LIST=Array.isArray(d?.pokemon)?d.pokemon:(Array.isArray(d)?d:[]);
  for(const p of POKEMON_LIST){
    const id=lower(p?.id||""); const short=id.includes(":")?id.split(":").pop():id; const name=lower(p?.name||"");
    if(id) POKEMON_BY_ID.set(id,p); if(short) POKEMON_BY_ID.set(short,p); if(name) POKEMON_BY_ID.set(name,p);
  }
  pokemonDataLoaded=true;
}
function catchRateOf(typeId){
  const s=lower(typeId); const short=s.includes(":")?s.split(":").pop():s;
  const p=POKEMON_BY_ID.get(s)||POKEMON_BY_ID.get(short);
  let r=Number(p?.catchRate);
  if(!Number.isFinite(r)) r=Number(CATCH_RATES?.[s]??CATCH_RATES?.[short]);
  return Number.isFinite(r)?clamp(r,1,255):DEFAULT_CATCH_RATE;
}

// ---- captura adapted (no tablas Gen exactas; no full Cobblemon) ----
function ballMultiplier(ball){
  const s=lower(ball||"");
  if(s.includes("master")) return Infinity;
  if(s.includes("ultra")) return 2;
  if(s.includes("great")) return 1.5;
  if(s.includes("safari")) return 1.5;
  if(s.includes("net")) return 3;
  if(s.includes("dive")) return 3.5;
  if(s.includes("nest")) return 1;
  if(s.includes("repeat")) return 1.5;
  return 1;
}
function captureChance(catchRate,ball){
  const mult=ballMultiplier(ball); if(mult===Infinity) return 1;
  const rate=clamp(catchRate,1,255);
  const a=clamp(rate*mult,1,255);
  return clamp(a/255,0,1); // adapted simplified; no shake tables
}

// ---- memoria de la pokeball ----
function anim(e,name){try{if(typeof e?.playAnimation==="function")e.playAnimation(name,{blendOutTime:0.1});}catch(err){}}
function readJson(p,k,fallback){try{const v=p.getDynamicProperty(k);return v?JSON.parse(String(v)):fallback;}catch(e){return fallback;}}
function readArr(p,k){const a=readJson(p,k,[]);return Array.isArray(a)?a:[];}
function writeArr(p,k,a){try{p.setDynamicProperty(k,JSON.stringify(a));}catch(e){}}

function setProjectileMemory(projectile,mem){
  const key=projectile?.id||("proj_"+Date.now()); mem.id=mem.id||key;
  BALL_MEMORY.set(key,mem);
  try{ projectile?.setDynamicProperty?.(BALL_MEMORY_PROP,JSON.stringify(mem)); }catch(e){}
  try{ world.setDynamicProperty(WORLD_MEMORY+key,JSON.stringify(mem)); }catch(e){}
  return key;
}
function setItemMemory(item,payload,ballId){
  // "memoria" del pokeball conteniendo datos del pokemon (ItemStack dynamic properties / minecraft:dynamic_properties-style)
  try{ item.setDynamicProperty(POKEMON_PROP,JSON.stringify(payload)); }catch(e){}
  try{ item.setDynamicProperty(BALL_MEMORY_PROP,JSON.stringify(payload)); }catch(e){}
  try{ item.setDynamicProperty(BALL_ID_PROP,ballId); }catch(e){}
  try{ world.setDynamicProperty(WORLD_MEMORY+ballId,JSON.stringify(payload)); }catch(e){}
}
function readItemMemory(item){
  for(const k of [POKEMON_PROP,BALL_MEMORY_PROP]){ try{ const v=item?.getDynamicProperty?.(k); if(v) return JSON.parse(String(v)); }catch(e){} }
  return null;
}

function findPlayerById(id){ if(!id) return null; try{ for(const p of world.getAllPlayers()) if(p.id===id||p.name===id) return p; }catch(e){} return null; }
function thrownBall(source,projectile){
  let ball=null;
  try{ ball=projectile?.getDynamicProperty?.(BALL_ID_PROP)||null; }catch(e){}
  if(!ball){ try{ ball=source?.getDynamicProperty?.(LAST)||null; }catch(e){} }
  return lower(ball||"cobblemon:poke_ball")||"cobblemon:poke_ball";
}

// ---- captura ----
function snapshotTarget(target,dim){
  let health=null,maxHealth=null;
  try{ const h=target.getComponent?.("minecraft:health"); health=h?.currentValue??h?.value??null; maxHealth=h?.effectiveMax??h?.maxValue??null; }catch(e){}
  return {
    id:target.id||`${target.typeId}@${Date.now()}`,
    typeId:target.typeId, name:target.nameTag||String(target.typeId||"unknown").split(":").pop().replace(/_/g," "),
    nameTag:target.nameTag||"", location:{x:target.location?.x??0,y:target.location?.y??0,z:target.location?.z??0},
    dimensionId:dim?.id||target.dimension?.id||"minecraft:overworld",
    health, maxHealth, capturedAt:Date.now()
  };
}

function handlePokemonHit(projectile,target,source,loc){
  const dim=target?.dimension||projectile?.dimension; if(!dim||!isPokemon(target)){ try{projectile?.remove();}catch(e){} return; }
  const ball=thrownBall(source,projectile);
  const snap=snapshotTarget(target,dim);
  const mem={ pokemon:snap, ball, ballItem:ball, sourceId:source?.id||source?.name||null, thrownAt:Date.now() };
  setProjectileMemory(projectile,mem);
  // animación pokeball captura + shut; se mantiene pokeball animation `animation.poke_ball.capture`/`break` references
  anim(projectile,"animation.poke_ball.capture"); anim(projectile,"animation.poke_ball.shut");
  // remover entidad Pokémon
  try{ target.remove(); }catch(e){ try{ target.kill(); }catch(e2){} }
  try{ projectile.remove(); }catch(e){}
  say(source,`[Cobbleverse] ${snap.name} atrapado en la pokeball... calculando captura en 3s.`);
  // 3 segundos = 60 ticks
  system.runTimeout(()=>{ void finishCapture(mem); },CAPTURE_DELAY);
}

async function finishCapture(mem){
  await loadPokemonData();
  const snap=mem.pokemon||{}; const dimId=snap.dimensionId||"minecraft:overworld";
  let dim=null; try{ dim=world.getDimension(dimId); }catch(e){ try{ dim=world.getDimension("minecraft:overworld"); }catch(e2){} }
  const source=findPlayerById(mem.sourceId);
  const ballId=lower(mem.ball||"cobblemon:poke_ball")||"cobblemon:poke_ball";
  const rate=catchRateOf(snap.typeId);
  const chance=captureChance(rate,ballId);
  const favorable=Math.random()<chance; // Master Ball -> chance=1
  if(!dim){ say(source,"[Cobbleverse] No se pudo resolver dimensión."); return; }
  if(favorable){
    let item=null;
    try{ item=new ItemStack(ballId,1); }catch(e){ try{ item=new ItemStack("cobblemon:poke_ball",1); }catch(e2){ item=null; } }
    const payload={
      id:snap.id, typeId:snap.typeId, name:snap.name, nameTag:snap.nameTag||"",
      location:snap.location, dimensionId, health:snap.health, maxHealth:snap.maxHealth,
      catchRate:rate, catchChance:chance, caughtWith:ballId, ballItem:ballId, caughtAt:Date.now(),
      species:String(snap.typeId||"unknown").split(":").pop().replace(/_/g," "), level:1,
      adapted:true, fullCobblemonCapture:false, memory:mem
    };
    const outBallId=`ball_${Date.now()}_${Math.floor(Math.random()*1e6)}`;
    if(item){
      setItemMemory(item,payload,outBallId);
      try{ item.nameTag=`${payload.name} (${payload.species})`; }catch(e){}
      const loc={x:snap.location.x,y:snap.location.y+0.3,z:snap.location.z};
      try{ dim.spawnItem(item,loc); }catch(e){ try{ dim.spawnItem(item,{x:snap.location.x,y:snap.location.y+1,z:snap.location.z}); }catch(e2){} }
    }
    // `minecraft:item` spawn + `ItemStack` memory + player records
    if(source){
      writeArr(source,CATCHES,readArr(source,CATCHES).concat(payload).slice(-64));
      writeArr(source,PARTY,readArr(source,PARTY).concat({id:snap.typeId,typeId:snap.typeId,name:payload.species,level:1,caughtWith:ballId,caughtAt:payload.caughtAt,adapted:true}).slice(0,6));
    }
    try{ world.setDynamicProperty(WORLD_MEMORY+outBallId,JSON.stringify(payload)); }catch(e){}
    say(source,`[Cobbleverse] ¡Captura favorable! (catchRate=${rate}, p=${chance.toFixed(2)}) ${payload.name} en pokeball. No PC Cobblemon completo.`);
  } else {
    // desfavorable: respawnear entidad + romper pokeball
    let spawned=null;
    try{ spawned=dim.spawnEntity(snap.typeId,{x:snap.location.x,y:snap.location.y,z:snap.location.z}); if(spawned&&snap.nameTag) spawned.nameTag=snap.nameTag; }catch(e){ try{ spawned=dim.spawnEntity(snap.typeId,{x:snap.location.x,y:snap.location.y+1,z:snap.location.z}); }catch(e2){} }
    say(source,`[Cobbleverse] Captura fallida (catchRate=${rate}, p=${chance.toFixed(2)}). ${snap.name} respawneado. Pokeball rota.`);
  }
}

function mark(p){const id=p?.id||`${p?.typeId}:${Date.now()}`;if(handled.has(id))return false;handled.add(id);system.runTimeout?.(()=>handled.delete(id),20);return true;}
function hit(projectile,target,source,loc){
  if(lower(projectile?.typeId)!==PROJECTILE||!mark(projectile))return;
  system.run(()=>{ try{ handlePokemonHit(projectile,target,source,loc); }catch(e){ try{projectile?.remove();}catch(e2){}} });
}

// recordar qué pokeball se usó (memoria)
world.beforeEvents.itemUse?.subscribe(ev=>{const s=ev.source;if(isPlayer(s)&&isBallItem(ev.itemStack?.typeId))try{s.setDynamicProperty(LAST,ev.itemStack.typeId);}catch(e){}});
world.afterEvents.itemUse?.subscribe(ev=>{const s=ev.source;if(isPlayer(s)&&isBallItem(ev.itemStack?.typeId))try{s.setDynamicProperty(LAST,ev.itemStack.typeId);}catch(e){}});

world.afterEvents.projectileHitEntity?.subscribe(ev=>{const h=typeof ev.getEntityHit==="function"?ev.getEntityHit():{};hit(ev.projectile,h?.entity||ev.hitEntity,ev.source,ev.location);});
world.afterEvents.projectileHit?.subscribe(ev=>{const h=typeof ev.getEntityHit==="function"?ev.getEntityHit():{};hit(ev.projectile,h?.entity||ev.hitEntity,ev.source,ev.location);});
world.afterEvents.entityHitEntity?.subscribe(ev=>{if(lower(ev.damagingEntity?.typeId)===PROJECTILE)hit(ev.damagingEntity,ev.hitEntity,ev.damagingEntity?.getComponent?.("minecraft:projectile")?.owner,ev.location);});
world.afterEvents.projectileHitBlock?.subscribe(ev=>{if(lower(ev.projectile?.typeId)===PROJECTILE)system.run(()=>{try{ev.projectile.remove();}catch(e){}});});
world.afterEvents.entityDie?.subscribe(()=>{}); // adapted; pokeball no mata pokemon (minecraft:damage_sensor)

world.afterEvents.chatSend?.subscribe(ev=>{
  const p=ev.sender;if(!p)return;const m=(ev.message||"").trim();
  if(m==="!pokeballs"||m==="!pokeball"||m==="!capture")say(p,`[Cobbleverse] ${PROJECTILE}, no snowball vanilla. Hit->memoria pokeball->remover->3s(60t)->catchRate pokemon_data.json->favorable pokeball item / rompe. !campfire no.`);
  if(m==="!party"||m==="!captures")say(p,`[Cobbleverse] party=${readArr(p,PARTY).length} captures=${readArr(p,CATCHES).length}`);
  if(m==="!memoria"||m==="!ballmemory")say(p,`[Cobbleverse] ball_memory entries=${BALL_MEMORY.size}; prop=${BALL_MEMORY_PROP}/${POKEMON_PROP}; adapted.`);
});

// expone readItemMemory para adaptaciones
export { readItemMemory, loadPokemonData, captureChance, catchRateOf };
