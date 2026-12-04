// CobbleverseBedrock — campfire pot (Cobblemon `cobblemon:campfire_pot_*`).
// Loom-like menu ("telar") adaptado a Bedrock Script API: 3 espacios + sazón opcional,
// o lista de recetas. Bedrock NO expone la UI nativa del telar por Script API; esto es adapted.
// `minecraft:block_placer` coloca el bloque; click abre menú; calor cercano requerido.
// No es paridad 1:1 con Cobblemon. No `minecraft:campfire_pot_*`.
import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { CAMPFIRE_RECIPES } from "./campfire_recipes.js";

const CAMPFIRE_BLOCKS = [
  "cobblemon:campfire_pot_black","cobblemon:campfire_pot_blue","cobblemon:campfire_pot_green",
  "cobblemon:campfire_pot_pink","cobblemon:campfire_pot_red","cobblemon:campfire_pot_white","cobblemon:campfire_pot_yellow"
];
// Calor cercano (CAMPFIRE_BLOCKS).
const HEAT_BLOCKS = new Set([
  "minecraft:fire","minecraft:soul_fire","minecraft:campfire","minecraft:soul_campfire","minecraft:lava","minecraft:magma_block",
  "minecraft:furnace","minecraft:lit_furnace","minecraft:blast_furnace","minecraft:smoker","minecraft:lit_blast_furnace","minecraft:lit_smoker",
  "cobblemon:campfire","cobblemon:soul_campfire",...CAMPFIRE_BLOCKS
]);
const CAMPFIRE_BLOCKS_SET = new Set(CAMPFIRE_BLOCKS);
const HEAT_RADIUS = 2;
const RECIPES = Array.isArray(CAMPFIRE_RECIPES) ? CAMPFIRE_RECIPES : [];

function send(p,m){ try{p.sendMessage(m);}catch(e){} }
function id(b){ return String(b?.typeId||"").toLowerCase(); }
function isPot(b){
  const s=id(b);
  return CAMPFIRE_BLOCKS_SET.has(s)||s.startsWith("cobblemon:campfire_pot"); // NOT `minecraft:campfire_pot_*`
}
function isHeat(s){
  const x=String(s||"").toLowerCase();
  return HEAT_BLOCKS.has(x)||(x.includes("campfire")&&!x.includes("pot"))||x.endsWith("_fire")||x==="minecraft:lava"||x==="minecraft:magma_block";
}
function nearHeatSource(block){
  const d=block?.dimension,l=block?.location; if(!d||!l) return false; if(isHeat(id(block))) return true;
  for(let dx=-HEAT_RADIUS;dx<=HEAT_RADIUS;dx++) for(let dy=-HEAT_RADIUS;dy<=HEAT_RADIUS;dy++) for(let dz=-HEAT_RADIUS;dz<=HEAT_RADIUS;dz++){
    try{ const b=d.getBlock({x:Math.floor(l.x)+dx,y:Math.floor(l.y)+dy,z:Math.floor(l.z)+dz}); if(b&&isHeat(id(b))) return true; }catch(e){}
  }
  return false;
}

// ---- ingredientes ----
function ingKey(i){ return String(i?.item||i?.tag||i?.id||"").toLowerCase(); }
function ingCount(i){ const n=i?.count??i?.amount??1; return Number.isFinite(n)&&n>0?Math.floor(n):1; }
function ingTag(i){ return String(i?.tag||"").toLowerCase(); }
function itemMatches(s,key,tag){
  if(!s) return false;
  const k=String(key||"").toLowerCase();
  if(!k) return false;
  if(String(s.typeId||"").toLowerCase()===k) return true;
  if(tag){
    const t=String(tag).toLowerCase().replace(/^#/,"");
    try{ if(typeof s.hasTag==="function"&&s.hasTag(t)) return true; }catch(e){}
  }
  return false;
}
function container(p){ try{return p.getComponent("minecraft:inventory")?.container;}catch(e){return null;} }
function hasIngredients(p,recipe){
  const c=container(p); if(!c) return false;
  const need=new Map();
  for(const i of recipe?.ingredients||[]){ const k=ingKey(i); if(k) need.set(k,(need.get(k)||0)+ingCount(i)); }
  for(const [k,n] of need){
    let have=0;
    const tag=String(k).startsWith("#")?k.slice(1):"";
    for(let i=0;i<c.size;i++){ const s=c.getItem(i); if(itemMatches(s,k,tag)) have+=s.amount||0; }
    if(have<n) return false;
  }
  return true;
}
function consumeIngredients(p,recipe){
  const c=container(p); if(!c) return;
  for(const i of recipe?.ingredients||[]){
    const k=ingKey(i); if(!k) continue;
    let left=ingCount(i);
    const tag=String(k).startsWith("#")?k.slice(1):"";
    for(let slot=0;slot<c.size&&left>0;slot++){
      let s=c.getItem(slot); if(!itemMatches(s,k,tag)) continue;
      const amt=s.amount||1; const take=Math.min(amt,left);
      if(amt-take<=0){ try{c.setItem(slot);}catch(e){} } else { s.amount=amt-take; try{c.setItem(slot,s);}catch(e){} }
      left-=take;
    }
  }
}
function giveResult(p,result){
  const key=result?.id||result?.item||result?.typeId; if(!key) return false;
  const count=Math.max(1,Math.floor(Number(result?.count??result?.amount??1))||1);
  const idstr=String(key).toLowerCase();
  // @minecraft/server ItemStack; fallback /give.
  try{
    const s=new ItemStack(idstr,count);
    const c=container(p);
    if(c){ const rest=c.addItem(s); if(!rest) return true; }
    p.dimension?.spawnItem?.(s,p.location); return true;
  }catch(e){}
  try{ p.runCommand(`give @s ${idstr} ${count}`); return true; }catch(e){ return false; }
}

// ---- efectos (minecraft:food.effects / minecraft:suspicious_stew_effects + Cobblemon seasoning) ----
function applyRecipeEffects(player,recipe){
  if(!player||!recipe) return;
  const lists=[]
    .concat(recipe.effects||[])
    .concat(recipe.mob_effects||[])
    .concat(recipe.seasoningEffects||[])
    .concat(recipe.result?.effects||[])
    .concat(recipe.result?.minecraft_food?.effects||[])
    .concat(recipe.result?.minecraft_food?.minecraft_food_effects||[])
    .concat(recipe.result?.suspicious_stew_effects||[])
    .concat(recipe.result?.minecraft_suspicious_stew_effects||[])
    .concat(recipe.result?.minecraft_food_effects||[])
    // minecraft:food.effects (item component) + minecraft:suspicious_stew_effects si vienen en result
    .concat(recipe.result?.["minecraft:food"]?.effects||[])
    .concat(recipe.result?.minecraft_food?.["minecraft:food"]?.effects||[])
    .concat(recipe.result?.["minecraft:suspicious_stew_effects"]||[])
    .concat(recipe?.["minecraft:suspicious_stew_effects"]||[]);
  // Cobblemon `seasoningProcessors` (ride_boosts, etc.) no tienen equivalente Bedrock completo: adapted no-op.
  for(const eff of lists){
    try{
      if(!eff) continue;
      const chance=Number(eff.chance??eff.probability??eff.effect_probability??1.0);
      if(Math.random()>chance) continue;
      const eid=eff.name||eff.id||eff.effect?.id||eff.effect||eff.type||eff.mob_effect||eff.effect_id;
      if(!eid) continue;
      const s=String(eid).toLowerCase();
      const effectId=s.startsWith("minecraft:")?s:"minecraft:"+s.replace(/^minecraft:/,"");
      const duration=Math.max(1,Math.floor(Number(eff.duration??eff.ticks??eff.duration_ticks??200)));
      const amplifier=Math.max(0,Math.floor(Number(eff.amplifier??eff.level??eff.effect_level??0)));
      const showParticles=eff.showParticles??eff.show_icon??true;
      if(typeof player.addEffect==="function"){ player.addEffect(effectId,duration,{amplifier,showParticles}); }
      else { player.runCommand(`effect @s ${effectId} ${Math.floor(duration/20)} ${amplifier}`); }
    }catch(e){}
  }
}

// ---- cojin / seat (opcional; NO spam) ----
function seat(block){
  const d=block?.dimension,l=block?.location; if(!d||!l) return;
  const pos={x:l.x+.5,y:l.y,z:l.z+.5};
  try{
    for(const e of d.getEntities({location:pos,maxDistance:0.6})){
      try{ if(String(e.typeId||"").includes("cojin")||(e.nameTag==="cobbleverse_seat")) e.remove(); }catch(e2){}
    }
  }catch(e){}
  for(const t of ["cobblemon:cojin","cobbleverse:cojin","minecraft:cojin","minecraft:armor_stand"]){
    try{ const e=d.spawnEntity(t,pos); try{ e.nameTag="cobbleverse_seat"; e.addTag?.("cobbleverse_seat"); }catch(e3){} return; }catch(e){}
  }
}

// ---- loom-like (telar) state ----
const potState=new Map(); // playerId -> {slots:[a,b,c], seasoning:null}
function stateFor(p){ const k=p?.id||p?.name||"x"; if(!potState.has(k)) potState.set(k,{slots:[null,null,null],seasoning:null}); return potState.get(k); }
function invItems(p){
  const c=container(p); const out=[]; if(!c) return out; const seen=new Set();
  for(let i=0;i<c.size;i++){ const s=c.getItem(i); if(!s) continue; const key=String(s.typeId||"").toLowerCase(); const k=key+"|"+(s.nameTag||""); if(seen.has(k)) continue; seen.add(k);
    let have=0; for(let j=0;j<c.size;j++){ const sj=c.getItem(j); if(sj&&String(sj.typeId||"").toLowerCase()===key) have+=sj.amount||0; }
    out.push({typeId:key,nameTag:s.nameTag||"",amount:have}); }
  out.sort((a,b)=>a.typeId.localeCompare(b.typeId)); return out;
}
function slotLabel(s,empty){ return s?`${s.typeId} x${s.amount}`:empty; }

// match recipe for loom mode: núcleo (slots) + sazón opcional; sólo recetas con <=3 ingredientes núcleo
function matchLoom(state){
  const chosen=state.slots.filter(Boolean).map(s=>String(s.typeId||"").toLowerCase());
  const extra=state.seasoning?String(state.seasoning.typeId||"").toLowerCase():null;
  const corePicked={}; for(const t of chosen) corePicked[t]=(corePicked[t]||0)+1;
  let best=null;
  for(const r of RECIPES){
    const need={}; let total=0; let ok=true;
    for(const i of r.ingredients||[]){ const k=ingKey(i); if(!k) continue; need[k]=(need[k]||0)+ingCount(i); total+=ingCount(i); }
    const coreKeys=Object.keys(need); if(coreKeys.length>3) continue; // 3 espacios + sazon
    for(const k of coreKeys){ if((corePicked[k]||0)<need[k]) { ok=false; break; } }
    if(!ok) continue;
    if(chosen.length<total) continue; // faltan items en los 3 espacios
    const exact=Object.keys(corePicked).every(k=>need[k]!==undefined||k===extra);
    if(exact) return r; if(!best) best=r;
  }
  return best;
}
function loomBody(p,block,state){
  const heat=nearHeatSource(block);
  const m=matchLoom(state);
  return [
    `Calor cercano: ${heat?"sí":"no"}`,
    `Espacio 1: ${slotLabel(state.slots[0],"vacío")}`,
    `Espacio 2: ${slotLabel(state.slots[1],"vacío")}`,
    `Espacio 3: ${slotLabel(state.slots[2],"vacío")}`,
    `Sazón: ${slotLabel(state.seasoning,"vacío")}`,
    `Resultado: ${m?(m.result?.id||m.result?.item||m.name||"?")+" -> "+(m.name||m.id):"(sin receta)"}`,
    `Recetas totales: ${RECIPES.length}. Recetas con >3 ingredientes requieren lista.`
  ].join("\n");
}

async function pickItem(p,block,state,slotIndex){
  const items=invItems(p);
  let form=new ActionFormData().title(`Espacio ${slotIndex<3?slotIndex+1:"Sazón"}`).body("Elige un item de tu inventario.");
  form=form.button("Quitar (vaciar)");
  for(const it of items) form=form.button(`${it.typeId} x${it.amount}`);
  let res; try{ res=await form.show(p); }catch(e){ return; }
  if(!res||res.canceled) return;
  if(res.selection===0){ if(slotIndex<3) state.slots[slotIndex]=null; else state.seasoning=null; }
  else { const it=items[res.selection-1]; if(it){ const pick={typeId:it.typeId,amount:it.amount,nameTag:it.nameTag}; if(slotIndex<3) state.slots[slotIndex]=pick; else state.seasoning=pick; } }
  await openLoomMenu(p,block);
}

async function openLoomMenu(p,block){
  const state=stateFor(p);
  let form=new ActionFormData().title("Campfire Pot — Telar").body(loomBody(p,block,state));
  form=form.button(`Espacio 1: ${slotLabel(state.slots[0],"vacío")}`)
    .button(`Espacio 2: ${slotLabel(state.slots[1],"vacío")}`)
    .button(`Espacio 3: ${slotLabel(state.slots[2],"vacío")}`)
    .button(`Sazón: ${slotLabel(state.seasoning,"vacío")}`)
    .button("Quitar todo")
    .button("Cocinar")
    .button("Recetas (lista)")
    .button("Cerrar");
  let res; try{ res=await form.show(p); }catch(e){ send(p,"[Cobbleverse] No se pudo abrir el menú."); return; }
  if(!res||res.canceled) return;
  switch(res.selection){
    case 0: return pickItem(p,block,state,0);
    case 1: return pickItem(p,block,state,1);
    case 2: return pickItem(p,block,state,2);
    case 3: return pickItem(p,block,state,3);
    case 4: state.slots=[null,null,null]; state.seasoning=null; return openLoomMenu(p,block);
    case 5: { const m=matchLoom(state); if(!m){ send(p,"[Cobbleverse] Sin receta para esos 3 items."); return openLoomMenu(p,block);} return doCraft(p,block,m); }
    case 6: return openRecipeList(p,block);
    default: return;
  }
}

async function openRecipeList(p,block){
  const recipes=RECIPES;
  let form=new ActionFormData().title("Campfire Pot").body(`${recipes.length} recetas. Calor cercano: ${nearHeatSource(block)?"sí":"no"}.`);
  for(const r of recipes){ const txt=(r.ingredients||[]).map(i=>`${ingKey(i)} x${ingCount(i)}`).join(", "); form=form.button(`${r.name||"receta"}\n-> ${r.result?.id||r.result?.item||"?"}${txt?" | "+txt:""}`); }
  let res; try{ res=await form.show(p); }catch(e){ send(p,"[Cobbleverse] No se pudo abrir el menú."); return; }
  if(!res||res.canceled) return; const r=recipes[res.selection]; if(!r) return; return doCraft(p,block,r);
}

function doCraft(p,block,recipe){
  if(!recipe) return;
  if(!nearHeatSource(block)){ send(p,"[Cobbleverse] Falta fuente de calor cercana."); return; }
  if(recipe.heatRequired===false){ /* ok */ } 
  if(!hasIngredients(p,recipe)){ send(p,`[Cobbleverse] Faltan ingredientes para ${recipe.name||recipe.id}.`); return; }
  consumeIngredients(p,recipe);
  const ok=giveResult(p,recipe.result);
  applyRecipeEffects(p,recipe); // reapply
  const seasoning=recipe.seasoningTag||"cobblemon:empty";
  send(p,`[Cobbleverse] ${recipe.name||recipe.id}: ${ok?"craft/cocinado":"no se pudo entregar"}. Seasoning tag: ${seasoning}.`);
}

// ---- interacción ----
const recentHit=new Map(); // dedupe before/after + blockInteract
function markOnce(key){ const t=Date.now(); const last=recentHit.get(key)||0; if(t-last<150) return false; recentHit.set(key,t); return true; }
function hit(ev){
  const b=ev?.block,p=ev?.player; if(!p||!b||!isPot(b)) return;
  const k=`${p.id||p.name}@${b.dimension?.id||""}@${b.location?.x},${b.location?.y},${b.location?.z}`;
  if(!markOnce(k)) return;
  system.run(()=>{ try{ seat(b); }catch(e){} void openLoomMenu(p,b); });
}
world.afterEvents.playerInteractWithBlock?.subscribe(hit);
world.afterEvents.blockInteract?.subscribe(hit);
world.beforeEvents.playerInteractWithBlock?.subscribe(hit);
world.afterEvents.chatSend?.subscribe(ev=>{
  const p=ev.sender; if(!p) return; const m=(ev.message||"").trim();
  if(m==="!campfire"||m==="!campfirepot") send(p,`[Cobbleverse] ${RECIPES.length} recetas. Click una campfire pot (cobblemon:campfire_pot_*) con calor cercano. Menú telar 3 espacios + sazón.`);
});
