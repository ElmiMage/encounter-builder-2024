/** Pure, serializable enhancement helpers shared by the editor and deployment. */
export const ENHANCEMENT_OPTIONS = Object.freeze({
  ability: Object.freeze(Array.from({ length: 11 }, (_, n) => n)),
  ac: Object.freeze(Array.from({ length: 11 }, (_, n) => n)),
  attack: Object.freeze(Array.from({ length: 11 }, (_, n) => n)),
  damage: Object.freeze(Array.from({ length: 11 }, (_, n) => n * 2)),
  movement: Object.freeze(Array.from({ length: 9 }, (_, n) => n * 5)),
});

export const EMPTY_CUSTOM_ADJUSTMENTS = Object.freeze({
  abilities: {}, hpFlat: 0, hpPercent: 0, ac: 0, attack: 0, damage: 0, movement: 0,
});

const bounded = (value, min, max, step = 1) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(Math.max(min, Math.min(max, n)) / step) * step : 0;
};

export function normalizeCustomAdjustments(value = {}) {
  const abilities = {};
  for (const key of ["str", "dex", "con", "int", "wis", "cha"]) abilities[key] = bounded(value.abilities?.[key], 0, 10);
  const number = (key) => Number.isFinite(Number(value[key])) ? Number(value[key]) : 0;
  return {
    abilities,
    hpFlat: number("hpFlat"),
    hpPercent: number("hpPercent"),
    ac: bounded(value.ac, 0, 10),
    attack: bounded(value.attack, 0, 10),
    damage: bounded(value.damage, 0, 20, 2),
    movement: bounded(value.movement, 0, 40, 5),
  };
}

/** Return dnd5e 6.0.6 additive ActiveEffect changes for supported derived stats. */
export function buildCustomBonusEffectChanges(actorSystem, adjustments) {
  const config = normalizeCustomAdjustments(adjustments);
  const changes = [];
  const acCalc = actorSystem?.attributes?.ac?.calc;
  // Flat AC is an override in dnd5e's preparation and ignores ac.bonus.
  // Some dnd5e actors (especially imported/compendium documents) omit `calc`
  // even though their displayed AC is derived. Treat every non-flat mode,
  // including an omitted mode, as derived so the bonus is not silently lost.
  if (config.ac && acCalc !== "flat") {
    changes.push({ key: "system.attributes.ac.bonus", mode: 2, value: config.ac, priority: 20, type: "add" });
  }
  if (config.attack) for (const type of ["mwak", "rwak", "msak", "rsak"]) {
    changes.push({ key: `system.rolls.attack.${type}.bonus`, mode: 2, value: config.attack, priority: 20, type: "add" });
  }
  if (config.damage) for (const type of ["mwak", "rwak", "msak", "rsak"]) {
    changes.push({ key: `system.rolls.damage.${type}.bonus`, mode: 2, value: config.damage, priority: 20, type: "add" });
  }
  return changes;
}

export function applyCustomAdjustmentsToActor(actorData, adjustments) {
  const config = normalizeCustomAdjustments(adjustments);
  const data = structuredClone(actorData);
  for (const [key, delta] of Object.entries(config.abilities)) {
    if (!delta) continue;
    const current = Number(data.system?.abilities?.[key]?.value);
    if (Number.isFinite(current)) data.system.abilities[key].value = Math.max(1, Math.min(30, current + delta));
  }
  const hp = data.system?.attributes?.hp;
  if (hp) {
    const oldMax = Number(hp.max) || 0;
    const newMax = Math.max(1, Math.round(oldMax * (1 + config.hpPercent / 100)) + config.hpFlat);
    const current = Number.isFinite(Number(hp.value)) ? Number(hp.value) : oldMax;
    hp.max = newMax;
    hp.value = Math.max(0, newMax - Math.max(0, oldMax - current));
  }
  const ac = data.system?.attributes?.ac;
  if (ac?.calc === "flat" && config.ac) ac.flat = Math.max(0, (Number(ac.flat) || 0) + config.ac);
  const movement = data.system?.attributes?.movement?.speeds;
  if (movement && config.movement) for (const key of ["walk", "burrow", "climb", "fly", "swim"]) {
    if (Number.isFinite(Number(movement[key]))) movement[key] = Math.max(0, Number(movement[key]) + config.movement);
  }
  return data;
}

export function hasCustomAdjustments(value) {
  const config = normalizeCustomAdjustments(value);
  return Object.values(config.abilities).some(Boolean) ||
    [config.hpFlat, config.hpPercent, config.ac, config.attack, config.damage, config.movement].some(Boolean);
}
