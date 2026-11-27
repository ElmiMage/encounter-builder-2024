import test from "node:test";
import assert from "node:assert/strict";
import {
  ENHANCEMENT_OPTIONS,
  applyCustomAdjustmentsToActor,
  buildCustomBonusEffectChanges,
  hasCustomAdjustments,
  normalizeCustomAdjustments,
} from "../scripts/enhancement-model.js";

const actor = (calc = "natural") => ({ system: {
  abilities: { str: { value: 16 }, con: { value: 14 } },
  attributes: { hp: { value: 30, max: 40 }, ac: { calc, flat: 13, bonus: 1, value: 16 }, movement: { speeds: { walk: 30, fly: 60 } } },
} });

test("all dropdown value sets match the UI contract", () => {
  assert.deepEqual(ENHANCEMENT_OPTIONS.ability, [0,1,2,3,4,5,6,7,8,9,10]);
  assert.deepEqual(ENHANCEMENT_OPTIONS.ac, ENHANCEMENT_OPTIONS.ability);
  assert.deepEqual(ENHANCEMENT_OPTIONS.attack, ENHANCEMENT_OPTIONS.ability);
  assert.deepEqual(ENHANCEMENT_OPTIONS.damage, [0,2,4,6,8,10,12,14,16,18,20]);
  assert.deepEqual(ENHANCEMENT_OPTIONS.movement, [0,5,10,15,20,25,30,35,40]);
});

test("normal adjustments are identity and normalization is stable", () => {
  const source = actor();
  assert.deepEqual(applyCustomAdjustmentsToActor(source, {}), source);
  assert.equal(hasCustomAdjustments({}), false);
});

test("all selectable bonuses normalize within their nonnegative ranges", () => {
  const normalized = normalizeCustomAdjustments({
    abilities: { str: -4, dex: 11 }, ac: -1, attack: 90, damage: 19, movement: 43,
  });
  assert.equal(normalized.abilities.str, 0);
  assert.equal(normalized.abilities.dex, 10);
  assert.equal(normalized.ac, 0);
  assert.equal(normalized.attack, 10);
  assert.equal(normalized.damage, 20);
  assert.equal(normalized.movement, 40);
});

test("ability bonus changes score and never mutates the input", () => {
  const source = actor();
  const result = applyCustomAdjustmentsToActor(source, { abilities: { str: 4 } });
  assert.equal(result.system.abilities.str.value, 20);
  assert.equal(source.system.abilities.str.value, 16);
});

test("HP flat and percentage remain percentage-first and preserve damage taken", () => {
  const result = applyCustomAdjustmentsToActor(actor(), { hpPercent: 25, hpFlat: 5 });
  assert.equal(result.system.attributes.hp.max, 55);
  assert.equal(result.system.attributes.hp.value, 45);
});

test("AC bonus adds to flat AC only when dnd5e uses flat override", () => {
  const result = applyCustomAdjustmentsToActor(actor("flat"), { ac: 2 });
  assert.equal(result.system.attributes.ac.flat, 15);
  assert.equal(actor("flat").system.attributes.ac.flat, 13);
});

test("AC bonus uses additive dnd5e effect for natural, armor, and existing-effect cases", () => {
  for (const calc of ["natural", "default", "unarmored"]) {
    const changes = buildCustomBonusEffectChanges(actor(calc).system, { ac: 3 });
    assert.deepEqual(changes, [{ key: "system.attributes.ac.bonus", mode: 2, value: 3, priority: 20, type: "add" }]);
  }
  const flatChanges = buildCustomBonusEffectChanges(actor("flat").system, { ac: 3 });
  assert.equal(flatChanges.some((change) => change.key.includes("ac.bonus")), false);
  const importedSystem = structuredClone(actor().system);
  delete importedSystem.attributes.ac.calc;
  assert.deepEqual(buildCustomBonusEffectChanges(importedSystem, { ac: 3 }), [
    { key: "system.attributes.ac.bonus", mode: 2, value: 3, priority: 20, type: "add" },
  ]);
});

test("attack and damage bonuses each add once per eligible roll channel", () => {
  const changes = buildCustomBonusEffectChanges(actor().system, { attack: 4, damage: 8 });
  assert.equal(changes.length, 8);
  for (const type of ["mwak", "rwak", "msak", "rsak"]) {
    assert.equal(changes.filter((c) => c.key === `system.rolls.attack.${type}.bonus`).length, 1);
    assert.equal(changes.filter((c) => c.key === `system.rolls.damage.${type}.bonus`).length, 1);
  }
  assert.equal(changes.find((c) => c.key.endsWith("attack.mwak.bonus")).value, 4);
  assert.equal(changes.find((c) => c.key.endsWith("damage.mwak.bonus")).value, 8);
});

test("elite and minion custom configurations remain distinct and serializable", () => {
  const elite = normalizeCustomAdjustments({ abilities: { str: 2 }, ac: 1, attack: 3, damage: 4 });
  const minion = normalizeCustomAdjustments({ hpFlat: 5, movement: 10, attack: 3, damage: 4 });
  assert.equal(hasCustomAdjustments(elite), true);
  assert.equal(hasCustomAdjustments(minion), true);
  assert.notDeepEqual(elite, minion);
  assert.deepEqual(normalizeCustomAdjustments(JSON.parse(JSON.stringify(elite))), elite);
});

test("movement applies only to the existing supported speed fields", () => {
  const result = applyCustomAdjustmentsToActor(actor(), { movement: 10 });
  assert.equal(result.system.attributes.movement.speeds.walk, 40);
  assert.equal(result.system.attributes.movement.speeds.fly, 70);
});

test("zero bonuses produce no active-effect changes and no duplicate stacking", () => {
  assert.deepEqual(buildCustomBonusEffectChanges(actor().system, {}), []);
  assert.equal(buildCustomBonusEffectChanges(actor().system, { ac: 2 }).length, 1);
});
