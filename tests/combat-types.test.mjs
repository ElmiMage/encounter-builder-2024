import test from "node:test";
import assert from "node:assert/strict";
import { applyCombatTypeOverride, assignCombatType, autoFillBossEncounterByCombatTypes, autoFillEncounterByCombatTypes, classifyCombatTypes, normalizeCompositionPreset } from "../scripts/combat-types.js";

const attack = (kind, formula, range = 5, extra = {}) => ({ type: "attack", attack: { type: { value: kind } }, range: { value: range }, damage: { parts: [{ formula }] }, ...extra });
const weapon = (name, activity, type = "simpleM", range = { value: 5 }) => ({ name, type: "weapon", system: { type: { value: type }, range, activities: { a: activity } } });
const spell = (name, type, extra = {}) => ({ name, type: "spell", system: { activities: { s: { type, ...extra } } } });

test("repeatable melee and ranged functions are recognized; weak incidental ranged attack is excluded", () => {
  const result = classifyCombatTypes({ items: [
    weapon("Sword", attack("melee", "1d8 + 3")),
    weapon("Shortbow", attack("ranged", "1d6 + 2", 80), "simpleR", { value: 80, long: 320 }),
  ] });
  assert.deepEqual(result.types, ["frontline", "backline"]);
  assert.equal(result.confidence, "supported");
  const weak = classifyCombatTypes({ items: [
    weapon("Greatclub", attack("melee", "2d8 + 5")),
    weapon("Pebble", attack("ranged", "1" , 30), "simpleR", { value: 30, long: 30 }),
  ] });
  assert.deepEqual(weak.types, ["frontline"]);
});

test("Caster requires a meaningful spell activity and missing activities remain explicit", () => {
  assert.deepEqual(classifyCombatTypes({ items: [spell("Fire Bolt", "attack", { damage: { parts: [{ formula: "2d10" }] } })] }).types, ["caster"]);
  assert.deepEqual(classifyCombatTypes({ items: [spell("Minor Illusion", "utility")] }).types, []);
  const partial = classifyCombatTypes({ items: [weapon("Sword", attack("melee", "1d8")), { name: "Unparsed", type: "weapon", system: { activities: {} } }] });
  assert.deepEqual(partial.types, ["frontline"]);
  assert.equal(partial.confidence, "partial");
  assert.match(partial.reason, /unvollständig/);
  assert.equal(classifyCombatTypes({}).confidence, "unclear");
});

test("limited/recharge attacks do not establish a repeatable combat type", () => {
  const result = classifyCombatTypes({ items: [weapon("Breath", attack("ranged", "6d6", 60, { uses: { max: 1, recovery: [{ period: "recharge" }] } }), "simpleR", { value: 60, long: 60 })] });
  assert.deepEqual(result.types, []);
});

test("included item base damage is counted when the attack has no explicit damage parts", () => {
  const item = weapon("Smother", { type: "attack", attack: { type: { value: "melee" } }, damage: { includeBase: true, parts: [] } });
  item.system.damage = { base: { formula: "2d6 + 3" } };
  assert.deepEqual(classifyCombatTypes({ items: [item] }).types, ["frontline"]);
});

test("dnd5e 6 damage fields use number, denomination, and bonus", () => {
  const result = classifyCombatTypes({ items: [{ name: "Rend", type: "feat", system: {
    damage: { base: { number: 1, denomination: 10, bonus: "8", types: ["slashing"] } },
    activities: { a: { type: "attack", attack: { type: { value: "melee" } }, damage: { includeBase: true, parts: [] } } },
  } }] });
  assert.deepEqual(result.types, ["frontline"]);
  assert.ok(result.evidence.some((entry) => entry.detail.includes("13.5 average damage")));
  const explicit = classifyCombatTypes({ items: [spell("Example", "attack", { damage: { parts: [{ number: 2, denomination: 6, bonus: "3" }] } })] });
  assert.deepEqual(explicit.types, ["caster"]);
  assert.ok(explicit.evidence.some((entry) => entry.detail.includes("10.0 average damage")));
});

test("attack and sibling damage Activities form one combat option", () => {
  const result = classifyCombatTypes({ items: [{ name: "Smother", type: "feat", system: { activities: {
    attack: { type: "attack", attack: { type: { value: "melee" } }, range: { value: 5 } },
    damage: { type: "damage", damage: { parts: [{ formula: "2d6 + 3" }] } },
  } } }] });
  assert.deepEqual(result.types, ["frontline"]);
  assert.ok(result.evidence.some((entry) => entry.detail.includes("10.0 average damage")));
});

test("a strong distance ability does not suppress a substantial repeatable melee option", () => {
  const result = classifyCombatTypes({ items: [
    weapon("Bite", attack("melee", "2d10 + 8")),
    { name: "Fire Breath", type: "feat", system: { activities: {
      breath: { type: "save", target: { template: { size: 60 } }, damage: { parts: [{ formula: "18d6" }] } },
    } } },
  ] });
  assert.deepEqual(result.types, ["frontline", "backline"]);
});

test("non-spell area save damage supports Backline without becoming a spell", () => {
  const result = classifyCombatTypes({ items: [{ name: "Fire Breath", type: "feat", system: { activities: {
    breath: { type: "save", target: { template: { size: 60 } }, damage: { parts: [{ formula: "18d6" }] } },
  } } }] });
  assert.deepEqual(result.types, ["backline"]);
  assert.equal(result.evidence[0].kind, "distance-ability");
});

test("spell distance attacks remain Caster rather than also Backline", () => {
  const result = classifyCombatTypes({ items: [spell("Fireball", "save", { range: { value: 150 }, target: { template: { size: 20 } }, damage: { parts: [{ formula: "8d6" }] } })] });
  assert.deepEqual(result.types, ["caster"]);
});

test("manual combat-type overrides can assign hybrids, explicitly unclassify, and be cleared", () => {
  const automatic = { types: ["frontline"], primary: "frontline", evidence: [{ source: "Claw" }] };
  assert.deepEqual(applyCombatTypeOverride(automatic, { types: ["backline", "caster", "invalid", "backline"] }).types, ["backline", "caster"]);
  const unclassified = applyCombatTypeOverride(automatic, { types: [] });
  assert.deepEqual(unclassified.types, []);
  assert.equal(unclassified.confidence, "manual");
  assert.match(unclassified.reason, /Unclassified/);
  assert.equal(applyCombatTypeOverride(automatic, undefined), automatic);
});

test("passive items without Activities do not lower confidence", () => {
  const result = classifyCombatTypes({ items: [weapon("Sword", attack("melee", "1d8")), { name: "Magic Resistance", type: "feat", system: { activities: {} } }] });
  assert.equal(result.confidence, "supported");
});

test("a hybrid is assigned to only one requested slot", () => {
  assert.equal(assignCombatType(["frontline", "backline"], { frontline: 1, backline: 2, caster: 0 }), "backline");
  assert.equal(assignCombatType(["frontline", "backline"], { frontline: 0, backline: 0, caster: 0 }), null);
});

const monsters = [
  { uuid: "F1", name: "Front A", xp: 100 }, { uuid: "F2", name: "Front B", xp: 100 },
  { uuid: "B1", name: "Back A", xp: 100 }, { uuid: "C1", name: "Caster", xp: 100 },
  { uuid: "H1", name: "Hybrid", xp: 100 }, { uuid: "C2", name: "Caster B", xp: 100 },
];
const tags = new Map([["F1", { types: ["frontline"] }], ["F2", { types: ["frontline"] }], ["B1", { types: ["backline"] }], ["C1", { types: ["caster"] }], ["H1", { types: ["frontline", "backline"] }], ["C2", { types: ["caster"] }]]);

test("composition fills typed slots exactly once, avoids repeats, and respects XP budget", () => {
  const result = autoFillEncounterByCombatTypes(600, 6, monsters, tags, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(result.actualCount, 6);
  assert.equal(result.totalSpent, 600);
  assert.equal(result.warning, null);
  assert.ok(result.entries.every((entry) => entry.count === 1));
  const noBudget = autoFillEncounterByCombatTypes(0, 6, monsters, tags, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(noBudget.actualCount, 0);
});

test("composition preserves a feasible full distribution when many expensive candidates crowd out the cheapest", () => {
  const candidates = [];
  const classifications = new Map();
  for (let i = 0; i < 97; i++) {
    const uuid = `F${String(i).padStart(3, "0")}`;
    candidates.push({ uuid, name: uuid, xp: 300 });
    classifications.set(uuid, { types: ["frontline"] });
  }
  for (const [uuid, type] of [["F-CHEAP", "frontline"], ["B1", "backline"], ["C1", "caster"]]) {
    candidates.push({ uuid, name: uuid, xp: 100 });
    classifications.set(uuid, { types: [type] });
  }
  const result = autoFillEncounterByCombatTypes(600, 6, candidates, classifications, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(result.actualCount, 6);
  assert.equal(result.totalSpent, 600);
  assert.deepEqual(result.filledDistribution, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(result.warning, null);
});

test("unavailable early role slots do not block later requested roles", () => {
  const candidates = [
    { uuid: "B1", name: "Back A", xp: 100 }, { uuid: "B2", name: "Back B", xp: 100 },
    { uuid: "C1", name: "Caster A", xp: 100 }, { uuid: "C2", name: "Caster B", xp: 100 },
  ];
  const classifications = new Map(candidates.map((m) => [m.uuid, { types: [m.uuid.startsWith("B") ? "backline" : "caster"] }]));
  const result = autoFillEncounterByCombatTypes(500, 6, candidates, classifications, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(result.actualCount, 4);
  assert.equal(result.totalSpent, 400);
  assert.deepEqual(result.filledDistribution, { frontline: 0, backline: 2, caster: 2 });
  assert.match(result.warning, /No classified candidates match: Frontline/);
  assert.equal(result.missingSlots, 2);
});

test("tight budgets maximize filled slots and keep partial role distribution balanced", () => {
  const candidates = [
    { uuid: "F1", name: "Front", xp: 100 }, { uuid: "B1", name: "Back", xp: 100 }, { uuid: "C1", name: "Caster", xp: 100 },
  ];
  const classifications = new Map([["F1", { types: ["frontline"] }], ["B1", { types: ["backline"] }], ["C1", { types: ["caster"] }]]);
  const result = autoFillEncounterByCombatTypes(350, 6, candidates, classifications, { frontline: 2, backline: 2, caster: 2 });
  assert.equal(result.actualCount, 3);
  assert.equal(result.totalSpent, 300);
  assert.deepEqual(result.filledDistribution, { frontline: 1, backline: 1, caster: 1 });
  assert.equal(result.missingSlots, 3);
  assert.match(result.warning, /3 requested combat-type slot\(s\) could not fit/);
});

test("manual entries are preserved and consume matching deficits; hybrids never double-count", () => {
  const result = autoFillEncounterByCombatTypes(400, 4, monsters, tags, { frontline: 1, backline: 1, caster: 1 }, [{ monster: monsters[4], count: 1 }]);
  assert.equal(result.actualCount, 3);
  assert.equal(result.entries.reduce((n, e) => n + e.count, 0), 3);
  assert.equal(result.deficits.frontline, 0);
  assert.equal(result.deficits.backline, 1);
});

test("unavailable types do not silently fall back; explicit neutral slots are reported", () => {
  const noCaster = new Map([...tags].filter(([, value]) => !value.types.includes("caster")));
  const unavailable = autoFillEncounterByCombatTypes(100, 1, monsters, noCaster, { frontline: 0, backline: 0, caster: 1 });
  assert.equal(unavailable.actualCount, 0);
  assert.match(unavailable.warning, /could not be filled/);
  const neutral = autoFillEncounterByCombatTypes(200, 2, monsters, tags, { frontline: 1, backline: 0, caster: 0 });
  assert.equal(neutral.actualCount, 2);
  assert.match(neutral.warning, /intentionally unconstrained/);
});

test("unclassified monsters remain eligible for explicitly neutral Auto-Fill slots", () => {
  const candidates = [{ uuid: "U", name: "Utility", xp: 50 }, { uuid: "F", name: "Front", xp: 50 }];
  const classifications = new Map([["U", { types: [], confidence: "unclear" }], ["F", { types: ["frontline"] }]]);
  const result = autoFillEncounterByCombatTypes(100, 2, candidates, classifications, { frontline: 1, backline: 0, caster: 0 });
  assert.equal(result.actualCount, 2);
  assert.ok(result.entries.some((entry) => entry.monster.uuid === "U"));
});

test("over-constrained distributions and exhausted remaining budget are rejected safely", () => {
  const invalid = autoFillEncounterByCombatTypes(500, 2, monsters, tags, { frontline: 2, backline: 1, caster: 0 });
  assert.equal(invalid.actualCount, 0);
  assert.match(invalid.warning, /exceed/);
  const spent = autoFillEncounterByCombatTypes(100, 2, monsters, tags, { frontline: 1, backline: 1, caster: 0 }, [{ monster: monsters[0], count: 1 }]);
  assert.equal(spent.actualCount, 0);
  assert.match(spent.warning, /full XP budget/);
});

test("manual entries already occupying count slots cannot cause the total count to overflow", () => {
  const result = autoFillEncounterByCombatTypes(600, 4, monsters, tags, { frontline: 2, backline: 1, caster: 1 }, [{ monster: monsters[0], count: 3 }]);
  assert.equal(result.actualCount, 1);
  assert.match(result.warning, /manual entries already use/);
});

test("repeat reduction prefers distinct fitting alternatives", () => {
  const result = autoFillEncounterByCombatTypes(250, 2, monsters, tags, { frontline: 2, backline: 0, caster: 0 });
  assert.equal(result.actualCount, 2);
  assert.equal(result.entries.length, 2);
  assert.ok(result.entries.every((entry) => entry.count === 1));
});

test("boss mode selects one boss and keeps typed adds within count and budget", () => {
  const result = autoFillBossEncounterByCombatTypes(450, 3, monsters, tags, { frontline: 1, backline: 1, caster: 0 }, [], 0.5);
  assert.equal(result.actualCount, 3);
  assert.equal(result.entries.filter((entry) => entry.isBoss).length, 1);
  assert.ok(result.totalSpent <= 450);
});

test("legacy presets load with safe defaults; new composition settings round-trip within Count", () => {
  const legacy = normalizeCompositionPreset({ monsters: [{ uuid: "Goblin", count: 2 }] }, 4, ["brute", "tank"]);
  assert.equal(legacy.compositionMode, "combatTypes");
  assert.deepEqual(legacy.combatTypeDistribution, { frontline: 0, backline: 0, caster: 0 });
  assert.deepEqual(legacy.roleConstraints, []);
  const modern = normalizeCompositionPreset({
    compositionMode: "legacyRoles",
    combatTypeDistribution: { frontline: 3, backline: 2, caster: -1 },
    roleConstraints: [{ role: "brute", count: 2 }, { role: "invalid", count: 9 }, { role: "tank", count: 0 }],
  }, 3, ["brute", "tank"]);
  assert.equal(modern.compositionMode, "legacyRoles");
  assert.deepEqual(modern.combatTypeDistribution, { frontline: 3, backline: 0, caster: 0 });
  assert.deepEqual(modern.roleConstraints, [{ role: "brute", count: 2 }]);
});
