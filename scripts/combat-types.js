/** Combat-type tags used by encounter composition (separate from tactical-role profiles). */
export const COMBAT_TYPES = Object.freeze(["frontline", "backline", "caster"]);
export const COMBAT_TYPE_LABELS = Object.freeze({ frontline: "Frontline", backline: "Backline", caster: "Caster" });

/** Apply a world override without changing source Actor data. */
export function applyCombatTypeOverride(result, override) {
  if (!override || !Array.isArray(override.types)) return result;
  const types = [...new Set(override.types.filter((type) => COMBAT_TYPES.includes(type)))];
  const scores = Object.fromEntries(types.map((type) => [type, 1]));
  return {
    ...result,
    types,
    primary: types[0] ?? null,
    confidence: "manual",
    manual: true,
    reason: types.length ? `Manual GM assignment: ${types.map((type) => COMBAT_TYPE_LABELS[type]).join(", ")}.` : "Manual GM assignment: Unclassified.",
    evidence: result?.evidence ?? [],
    scores,
  };
}

/** Normalize composition fields while keeping presets written before this schema loadable. */
export function normalizeCompositionPreset(preset, desiredCount, allowedRoles = []) {
  const count = Math.max(0, Math.floor(Number(desiredCount) || 0));
  const roles = new Set(allowedRoles);
  let remaining = count;
  const combatTypeDistribution = Object.fromEntries(COMBAT_TYPES.map((type) => {
    const slots = Math.max(0, Math.min(remaining, Math.floor(Number(preset?.combatTypeDistribution?.[type]) || 0)));
    remaining -= slots;
    return [type, slots];
  }));
  return {
    compositionMode: ["combatTypes", "legacyRoles", "unconstrained"].includes(preset?.compositionMode) ? preset.compositionMode : "combatTypes",
    combatTypeDistribution,
    roleConstraints: (Array.isArray(preset?.roleConstraints) ? preset.roleConstraints : [])
      .filter((entry) => roles.has(entry.role) && Number(entry.count) > 0)
      .map((entry) => ({ role: entry.role, count: Math.floor(Number(entry.count)) })),
  };
}

const values = (value) => {
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return [...value];
  if (Array.isArray(value?.contents)) return value.contents;
  if (value && typeof value === "object" && !value.constructor?.name?.includes("Collection")) return Object.values(value);
  return [];
};
const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const damageFormula = (part) => {
  if (part?.custom?.enabled && part.custom.formula) return String(part.custom.formula);
  if (part?.formula || part?.value) return String(part.formula ?? part.value);
  const number = Number(part?.number);
  const denomination = Number(part?.denomination);
  const dice = number > 0 && denomination > 0 ? `${number}d${denomination}` : "";
  const bonus = String(part?.bonus ?? "").trim();
  return [dice, bonus].filter(Boolean).join(" + ");
};
const avgDamage = (parts) => values(parts).reduce((total, part) => {
  const formula = damageFormula(part);
  const dice = [...formula.matchAll(/(\d+)\s*d\s*(\d+)/gi)];
  const average = dice.reduce((sum, [, count, sides]) => sum + Number(count) * (Number(sides) + 1) / 2, 0);
  const flat = formula.replace(/\d+\s*d\s*\d+/gi, "").match(/[+-]?\s*\d+/g)?.reduce((sum, n) => sum + Number(n.replace(/\s/g, "")), 0) ?? 0;
  return total + average + flat;
}, 0);
const isLimited = (item, activity) => [activity?.uses, item?.system?.uses].some((u) => positive(u?.max) || values(u?.recovery).some((r) => r?.period === "recharge"));
const activityDamage = (item, activity) => {
  const parts = activity?.damage?.parts ?? activity?.damage;
  const explicit = avgDamage(parts);
  if (explicit > 0) return explicit;
  // dnd5e Activities can include damage from the parent Item's base entry.
  // That damage is not necessarily copied into activity.damage.parts.
  const base = item?.system?.damage?.base;
  return activity?.damage?.includeBase !== false ? (avgDamage(base?.parts) || avgDamage([base])) : 0;
};

/** Classify intrinsic functions from structured dnd5e Actor data, independent of CR cohorts and UI filters. */
export function classifyCombatTypes(actor) {
  const items = values(actor?.items);
  if (!items.length) return { types: [], primary: null, confidence: "unclear", evidence: [], reason: "Actor- oder Item-Daten fehlen." };
  const evidence = [];
  const attacks = [];
  let casterEvidence = false;
  for (const item of items) {
    const activities = values(item?.system?.activities);
    const siblingDamage = Math.max(0, ...activities
      .filter((activity) => String(activity?.type ?? "").toLowerCase() === "damage")
      .map((activity) => activityDamage(item, activity)));
    const itemType = String(item?.type ?? item?.system?.type?.value ?? "").toLowerCase();
    const spellItem = itemType === "spell" || item?.system?.type?.value === "spell";
    const description = String(item?.system?.description?.value ?? "").toLowerCase();
    for (const activity of activities) {
      const type = String(activity?.type ?? "").toLowerCase();
      const ownDamage = activityDamage(item, activity);
      // Older/imported stat blocks commonly store the attack roll and damage
      // as sibling Activities on one Item. Associate that damage with attacks.
      const damage = type === "attack" && ownDamage <= 0 ? siblingDamage : ownDamage;
      const range = Number(activity?.range?.value ?? item?.system?.range?.value ?? 0);
      const longRange = Number(item?.system?.range?.long ?? activity?.range?.long ?? 0);
      const attackKind = String(activity?.attack?.type?.value ?? activity?.attack?.type ?? "").toLowerCase();
      const weaponKind = String(item?.system?.type?.value ?? "");
      const ranged = attackKind.includes("ranged") || ["simpleR", "martialR"].includes(weaponKind) || longRange > 0;
      const melee = attackKind.includes("melee") || ["natural", "simpleM", "martialM"].includes(weaponKind) || (!ranged && range > 0 && range <= 10);
      const limited = isLimited(item, activity);
      if (type === "attack" && damage > 0) {
        attacks.push({ melee, ranged, range: longRange || range, damage, limited });
        evidence.push({ kind: melee ? "melee-attack" : ranged ? "ranged-attack" : "attack", source: `${item.name ?? "Item"}/${activity.name ?? type}`, detail: `${damage.toFixed(1)} average damage; ${limited ? "limited use" : "repeatable"}` });
      }
      const templateSize = Number(activity?.target?.template?.size ?? activity?.target?.template?.distance ?? 0);
      const saveRange = Number(activity?.range?.value ?? 0);
      const distanceSave = type === "save" && damage > 0 && !spellItem && Math.max(templateSize, saveRange) >= 30;
      if (distanceSave) {
        attacks.push({ melee: false, ranged: true, range: Math.max(templateSize, saveRange), damage, limited: false, special: true });
        evidence.push({ kind: "distance-ability", source: `${item.name ?? "Item"}/${activity.name ?? type}`, detail: `${damage.toFixed(1)} average save-activity damage at ${Math.max(templateSize, saveRange)} ft` });
      }
      if (spellItem && ["attack", "save", "heal", "utility"].includes(type)) {
        const effects = values(activity?.effects).map((e) => `${e?.name ?? ""} ${e?.description ?? ""} ${values(e?.statuses).join(" ")}`).join(" ").toLowerCase();
        const meaningful = damage > 0 || type === "heal" || /restrain|stun|paraly|frighten|charm|blind|banish|incapacitat|slow|push|pull/.test(effects) || /restore hit points|heal|buff|bless|shield|protect|summon/.test(description);
        casterEvidence ||= meaningful;
        if (meaningful) evidence.push({ kind: "spell-function", source: `${item.name ?? "Spell"}/${activity.name ?? type}`, detail: `${type}${limited ? "; limited use/slot" : "; activity available"}` });
      }
      if (type === "cast") {
        casterEvidence = true;
        evidence.push({ kind: "spell-function", source: `${item.name ?? "Item"}/${activity.name ?? type}`, detail: "cast activity" });
      }
    }
  }
  const repeatable = attacks.filter((a) => !a.limited);
  const melee = repeatable.filter((a) => a.melee);
  const ranged = repeatable.filter((a) => a.ranged && a.range >= 30);
  const strongest = Math.max(0, ...repeatable.map((a) => a.damage));
  // A strong breath/area attack must not erase a meaningful melee option.
  // Scale relevance to each creature: a 1-point bite can be the creature's
  // only meaningful attack, while incidental melee must not outweigh a far
  // stronger repeatable distance option.
  const relevant = (attack) => attack.damage >= Math.max(1, strongest * 0.2);
  const frontline = melee.some(relevant);
  const backline = ranged.some(relevant);
  const types = [];
  if (frontline) types.push("frontline");
  if (backline) types.push("backline");
  if (casterEvidence) types.push("caster");
  const scores = { frontline: Math.max(0, ...melee.map((a) => a.damage)) / (strongest || 1), backline: Math.max(0, ...ranged.map((a) => a.damage)) / (strongest || 1), caster: casterEvidence ? 1 : 0 };
  const primary = types.length ? [...types].sort((a, b) => scores[b] - scores[a] || COMBAT_TYPES.indexOf(a) - COMBAT_TYPES.indexOf(b))[0] : null;
  const missingActivities = items.some((item) => {
    const type = String(item?.type ?? "").toLowerCase();
    const hasActivities = values(item?.system?.activities).length > 0;
    const hasCombatData = type === "weapon" || type === "spell" || positive(item?.system?.damage?.base?.parts?.length) || /attack|spellcasting|breath|multiattack/i.test(String(item?.name ?? ""));
    return hasCombatData && !hasActivities;
  });
  const confidence = types.length ? (missingActivities ? "partial" : "supported") : "unclear";
  const reason = types.length ? `Wiederholbare, relevante Optionen erkannt: ${types.map((t) => COMBAT_TYPE_LABELS[t]).join(", ")}.${missingActivities ? " Für mindestens ein Item fehlen Activities; Ergebnis unvollständig." : ""}` : "Keine hinreichend belegte, wiederholbare Nahkampf-, Fernkampf- oder wesentliche Magiefunktion in strukturierten Daten erkannt.";
  return { types, primary, confidence, evidence, reason };
}

/** Assign a hybrid to at most one currently requested slot. */
export function assignCombatType(tags, deficits) {
  return COMBAT_TYPES.filter((type) => (tags ?? []).includes(type) && (deficits[type] ?? 0) > 0).sort((a, b) => deficits[b] - deficits[a] || COMBAT_TYPES.indexOf(a) - COMBAT_TYPES.indexOf(b))[0] ?? null;
}

/** Selects the largest feasible slot mix, balancing partial role fulfilment. */
function planCombatTypeSlots(remainingSlots, availableBudget, deficits, pools, neutralSlots) {
  const minXp = Object.fromEntries(COMBAT_TYPES.map((type) => [type, pools[type].length ? Math.min(...pools[type].map((m) => m.xp)) : Infinity]));
  const neutralMinXp = pools.neutral.length ? Math.min(...pools.neutral.map((m) => m.xp)) : Infinity;
  const roleTypes = COMBAT_TYPES.filter((type) => deficits[type] > 0);
  let best = null;

  const consider = (counts) => {
    const typed = COMBAT_TYPES.reduce((sum, type) => sum + counts[type], 0);
    const total = typed + counts.neutral;
    if (total > remainingSlots) return;
    const minimumCost = COMBAT_TYPES.reduce((sum, type) => sum + (counts[type] ? counts[type] * minXp[type] : 0), counts.neutral ? counts.neutral * neutralMinXp : 0);
    if (!Number.isFinite(minimumCost) || minimumCost > availableBudget) return;
    const ratios = roleTypes.map((type) => counts[type] / deficits[type]);
    const mean = ratios.length ? ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length : 0;
    const balance = -ratios.reduce((sum, ratio) => sum + (ratio - mean) ** 2, 0);
    const score = { ...counts, typed, total, minimumCost, balance };
    if (!best || score.total > best.total ||
        (score.total === best.total && score.typed > best.typed) ||
        (score.total === best.total && score.typed === best.typed && score.balance > best.balance) ||
        (score.total === best.total && score.typed === best.typed && score.balance === best.balance && score.minimumCost < best.minimumCost) ||
        (score.total === best.total && score.typed === best.typed && score.balance === best.balance && score.minimumCost === best.minimumCost && COMBAT_TYPES.some((type, i) => score[type] !== best[type] && score[type] > best[type] && COMBAT_TYPES.slice(0, i).every((prior) => score[prior] === best[prior])))) {
      best = score;
    }
  };

  for (let frontline = 0; frontline <= deficits.frontline; frontline++) {
    if (frontline && !Number.isFinite(minXp.frontline)) continue;
    for (let backline = 0; backline <= deficits.backline; backline++) {
      if (backline && !Number.isFinite(minXp.backline)) continue;
      for (let caster = 0; caster <= deficits.caster; caster++) {
        if (caster && !Number.isFinite(minXp.caster)) continue;
        for (let neutral = 0; neutral <= neutralSlots; neutral++) {
          if (neutral && !Number.isFinite(neutralMinXp)) continue;
          consider({ frontline, backline, caster, neutral });
        }
      }
    }
  }
  return best ?? { frontline: 0, backline: 0, caster: 0, neutral: 0, typed: 0, total: 0, minimumCost: 0, balance: 0 };
}

/** Bounded beam search optimizes XP use and repetition only after a feasible slot plan is proven. */
export function autoFillEncounterByCombatTypes(budget, desiredCount, candidates, classifications, distribution, existingEntries = [], { beamWidth = 96 } = {}) {
  const slots = Math.max(0, Math.floor(Number(desiredCount) || 0));
  const requested = Object.fromEntries(COMBAT_TYPES.map((type) => [type, Math.max(0, Math.floor(Number(distribution?.[type]) || 0))]));
  const requestedTotal = COMBAT_TYPES.reduce((sum, type) => sum + requested[type], 0);
  if (!Number.isFinite(budget) || budget <= 0) return { entries: [], actualCount: 0, totalSpent: 0, warning: "No XP budget remains; no monsters were added.", deficits: requested };
  if (requestedTotal > slots) return { entries: [], actualCount: 0, totalSpent: 0, warning: `Combat-type slots (${requestedTotal}) exceed the total count (${slots}).`, deficits: requested };
  const deficits = { ...requested };
  let currentCount = 0;
  let spent = 0;
  for (const entry of existingEntries) {
    const count = Math.max(0, Math.floor(entry.count || 0));
    currentCount += count;
    spent += (Number(entry.monster?.xp) || 0) * count;
    for (let i = 0; i < count; i++) {
      const type = assignCombatType(classifications.get(entry.monster?.uuid)?.types, deficits);
      if (type) deficits[type]--;
    }
  }
  if (currentCount >= slots) return { entries: [], actualCount: 0, totalSpent: 0, warning: `Already at ${currentCount} creatures, meeting or exceeding the requested total of ${slots}.`, deficits };
  if (spent >= budget) return { entries: [], actualCount: 0, totalSpent: 0, warning: "The existing encounter has used the full XP budget; no monsters were added.", deficits };
  const pool = candidates.filter((m) => Number.isFinite(m.xp) && m.xp >= 0 && classifications.has(m.uuid));
  if (!pool.length) return { entries: [], actualCount: 0, totalSpent: 0, warning: "No classifiable monster candidates match the current filters.", deficits };
  const remainingSlots = slots - currentCount;
  let trimmedSlots = 0;
  while (COMBAT_TYPES.reduce((sum, type) => sum + deficits[type], 0) > remainingSlots) {
    const type = [...COMBAT_TYPES].sort((a, b) => deficits[b] - deficits[a] || COMBAT_TYPES.indexOf(b) - COMBAT_TYPES.indexOf(a))[0];
    if (!deficits[type]) break;
    deficits[type]--;
    trimmedSlots++;
  }
  const poolByType = Object.fromEntries(COMBAT_TYPES.map((type) => [type, pool.filter((monster) => classifications.get(monster.uuid)?.types?.includes(type))]));
  poolByType.neutral = pool;
  const slotPlan = planCombatTypeSlots(remainingSlots, budget - spent, deficits, poolByType, Math.max(0, remainingSlots - COMBAT_TYPES.reduce((sum, type) => sum + deficits[type], 0)));
  // Spread partial distributions across the requested roles before assigning
  // neutral slots. Hybrids still occupy only the one type of their instance.
  const plannedCounts = Object.fromEntries(COMBAT_TYPES.map((type) => [type, slotPlan[type]]));
  const targetSlots = [];
  while (COMBAT_TYPES.some((type) => plannedCounts[type] > 0)) {
    for (const type of COMBAT_TYPES) {
      if (plannedCounts[type] > 0) { targetSlots.push(type); plannedCounts[type]--; }
    }
  }
  for (let i = 0; i < slotPlan.neutral; i++) targetSlots.push("neutral");
  const slotPools = targetSlots.map((type) => poolByType[type]);
  const minimumSuffix = Array(targetSlots.length + 1).fill(0);
  for (let i = targetSlots.length - 1; i >= 0; i--) {
    minimumSuffix[i] = minimumSuffix[i + 1] + Math.min(...slotPools[i].map((monster) => monster.xp));
  }
  let beam = [{ chosen: [], counts: new Map(), spent: 0 }];
  for (let i = 0; i < targetSlots.length; i++) {
    const next = [];
    for (const state of beam) {
      for (const monster of slotPools[i]) {
        // Preserve enough XP for the cheapest possible completion of every
        // later slot. This prevents an early expensive pick from making the
        // search abandon a combination that is actually feasible.
        if (state.spent + monster.xp + minimumSuffix[i + 1] > budget - spent) continue;
        const counts = new Map(state.counts);
        counts.set(monster.uuid, (counts.get(monster.uuid) ?? 0) + 1);
        next.push({ chosen: [...state.chosen, monster], counts, spent: state.spent + monster.xp });
      }
    }
    next.sort((a, b) => {
      const repeatsA = [...a.counts.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
      const repeatsB = [...b.counts.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
      return b.spent - a.spent || repeatsA - repeatsB || a.chosen.map((m) => m.uuid).join("|").localeCompare(b.chosen.map((m) => m.uuid).join("|"));
    });
    if (!next.length) break; // Defensive only: slotPlan's minimum-cost witness should make this unreachable.
    beam = next.slice(0, Math.max(1, Math.floor(Number(beamWidth) || 96)));
  }
  const best = beam[0] ?? { chosen: [], spent: 0 };
  const grouped = new Map();
  for (const monster of best.chosen) {
    const entry = grouped.get(monster.uuid);
    if (entry) entry.count++;
    else grouped.set(monster.uuid, { monster, count: 1 });
  }
  const actualCount = best.chosen.length;
  const missing = remainingSlots - actualCount;
  const plannedTyped = slotPlan.typed;
  const requestedTyped = COMBAT_TYPES.reduce((sum, type) => sum + deficits[type], 0);
  const unavailableTypes = COMBAT_TYPES.filter((type) => deficits[type] > 0 && poolByType[type].length === 0);
  const unavailableSlots = unavailableTypes.reduce((sum, type) => sum + deficits[type], 0);
  const missingTyped = requestedTyped - plannedTyped;
  const missingTypedByBudget = Math.max(0, missingTyped - unavailableSlots);
  const missingNeutral = Math.max(0, Math.max(0, remainingSlots - requestedTyped) - slotPlan.neutral);
  const warnings = [];
  if (trimmedSlots) warnings.push(`${trimmedSlots} requested combat-type slot(s) could not fit because manual entries already use the remaining Count slots.`);
  if (unavailableTypes.length) warnings.push(`No classified candidates match: ${unavailableTypes.map((type) => COMBAT_TYPE_LABELS[type]).join(", ")}; ${unavailableSlots} requested slot(s) could not be filled and remain open.`);
  if (missingTypedByBudget) warnings.push(`${missingTypedByBudget} requested combat-type slot(s) could not fit within the remaining XP budget.`);
  if (missingNeutral) warnings.push(`${missingNeutral} unconstrained slot(s) could not fit within the remaining XP budget.`);
  const intentionalNeutral = Math.max(0, remainingSlots - requestedTyped);
  if (intentionalNeutral) warnings.push(`${intentionalNeutral} slot(s) were intentionally unconstrained because the requested combat-type counts total less than Count.`);
  if (missing && !unavailableTypes.length && !missingTypedByBudget && !missingNeutral) warnings.push(`${missing} slot(s) could not be filled within the remaining XP budget.`);
  return { entries: [...grouped.values()], actualCount, totalSpent: best.spent, warning: warnings.join(" ") || null, deficits, missingSlots: missing, filledDistribution: Object.fromEntries(COMBAT_TYPES.map((type) => [type, slotPlan[type]])) };
}


/** Boss-mode variant of composition fill. The boss is selected under budget first; remaining typed slots apply to adds. */
export function autoFillBossEncounterByCombatTypes(budget, desiredCount, candidates, classifications, distribution, existingEntries = [], bossShare = 0.75) {
  const pool = candidates.filter((m) => Number.isFinite(m.xp) && m.xp >= 0 && classifications.has(m.uuid));
  const spent = existingEntries.reduce((sum, e) => sum + (Number(e.monster?.xp) || 0) * Math.max(0, Math.floor(e.count || 0)), 0);
  const currentCount = existingEntries.reduce((sum, e) => sum + Math.max(0, Math.floor(e.count || 0)), 0);
  const remainingSlots = Math.max(0, Math.floor(desiredCount) - currentCount);
  const availableBudget = budget - spent;
  if (remainingSlots <= 0 || availableBudget <= 0) return { entries: [], actualCount: 0, totalSpent: 0, warning: "No XP budget or count slots remain; no boss was added." };
  const share = remainingSlots === 1 ? 1 : Math.max(0, Math.min(1, Number(bossShare) || 0));
  const bossPool = pool.filter((m) => m.xp <= availableBudget);
  if (!bossPool.length) return { entries: [], actualCount: 0, totalSpent: 0, warning: "No boss candidate fits within the remaining XP budget." };
  const bossTarget = availableBudget * share;
  const boss = [...bossPool].sort((a, b) => Math.abs(a.xp - bossTarget) - Math.abs(b.xp - bossTarget) || a.uuid.localeCompare(b.uuid))[0];
  if (remainingSlots === 1) return { entries: [{ monster: boss, count: 1, isBoss: true }], actualCount: 1, totalSpent: boss.xp, warning: null, bossUuid: boss.uuid };
  const existingWithBoss = [...existingEntries, { monster: boss, count: 1 }];
  const adds = autoFillEncounterByCombatTypes(budget, desiredCount, pool.filter((m) => m.uuid !== boss.uuid), classifications, distribution, existingWithBoss);
  return { ...adds, entries: [{ monster: boss, count: 1, isBoss: true }, ...adds.entries], actualCount: adds.actualCount + 1, totalSpent: adds.totalSpent + boss.xp, warning: adds.warning, bossUuid: boss.uuid };
}
