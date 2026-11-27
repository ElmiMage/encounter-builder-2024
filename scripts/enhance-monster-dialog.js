import { ENHANCEMENT_OPTIONS, normalizeCustomAdjustments } from "./enhancement-model.js";
import { loadFullActor } from "./compendium-browser.js";
import { computeBossifyScale, mergeTierConfig } from "./bossify-scaling.js";
import { getMinionStats } from "./minion-scaling.js";
import { computeHpForMode } from "./hp-formula.js";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

export class EnhanceMonsterDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  #sourceActor;
  constructor(entry, app, options = {}) {
    super(options);
    this.entry = entry;
    this.app = app;
    this.preset = entry.isElite ? "elite" : entry.minionify ? "minion" : "normal";
    this.custom = normalizeCustomAdjustments(entry.customAdjustments);
    this._escapeHandler = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A nested ApplicationV2 owns its own key events; never let this dialog
      // consume Escape from a child window or forward it to the Builder.
      const activeApplication = event.target?.closest?.(".application");
      if (activeApplication && activeApplication !== this.element) return;
      event.preventDefault();
      event.stopPropagation();
      this.close();
    };
  }

  static DEFAULT_OPTIONS = {
    id: "encounter-builder-enhance-monster",
    tag: "form",
    window: { title: "Enhance Monster", resizable: true },
    position: { width: 500 },
    actions: { applyEnhancements: this.#apply, resetEnhancements: this.#reset, cancelEnhancements: this.#cancel },
  };
  static PARTS = { form: { template: "modules/encounter-builder-2024/templates/enhance-monster-dialog.hbs" } };

  #buildPreview() {
    const source = this.#sourceActor;
    if (!source) return { presetEffects: [], customBonuses: [] };
    const hp = source.system?.attributes?.hp;
    const ac = source.system?.attributes?.ac;
    const presetEffects = [];
    const customBonuses = [];
    const tier = mergeTierConfig(game.settings.get("encounter-builder-2024", "bossifyTierConfig")).moderate;
    const hpBase = hp?.max ?? null;
    let presetHp = hpBase;
    if (this.preset === "elite" && presetHp !== null) presetHp += computeBossifyScale({ hp: { max: presetHp, value: presetHp } }, "moderate", mergeTierConfig(game.settings.get("encounter-builder-2024", "bossifyTierConfig"))).hpMaxDelta;
    if (this.preset === "minion") presetHp = getMinionStats(this.entry.monster.cr ?? 0).row.hp;
    else if (presetHp !== null && this.app.encounterHpMode !== "raw") presetHp = computeHpForMode(presetHp, hp?.formula, this.app.encounterHpMode);
    if (hpBase !== null && presetHp !== null && presetHp !== hpBase) presetEffects.push({ label: "HP", before: hpBase, after: presetHp });
    const customHp = presetHp === null ? null : Math.max(1, Math.round(presetHp * (1 + this.custom.hpPercent / 100)) + this.custom.hpFlat);
    if (customHp !== null && customHp !== presetHp) customBonuses.push({ label: "HP", before: presetHp, after: customHp });

    for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
      const value = source.system?.abilities?.[key]?.value;
      if (value === undefined) continue;
      const elite = this.preset === "elite" && value > 10 ? tier.abilityBonus : 0;
      const presetValue = Math.max(1, Math.min(30, value + elite));
      if (presetValue !== value) presetEffects.push({ label: key.toUpperCase(), before: value, after: presetValue });
      const customValue = Math.max(1, Math.min(30, presetValue + this.custom.abilities[key]));
      if (customValue !== presetValue) customBonuses.push({ label: key.toUpperCase(), before: presetValue, after: customValue });
    }
    const acValue = ac?.value;
    const eliteAc = this.preset === "elite" && ["natural", "flat"].includes(ac?.calc) ? tier.acBonus : 0;
    const presetAc = Number.isFinite(acValue) ? acValue + eliteAc : null;
    if (presetAc !== null && presetAc !== acValue) presetEffects.push({ label: "AC", before: acValue, after: presetAc });
    if (presetAc !== null && this.custom.ac) customBonuses.push({ label: "AC", before: presetAc, after: presetAc + this.custom.ac });
    if (this.custom.attack) customBonuses.push({ label: "Attack bonus", before: "+0", after: `+${this.custom.attack}` });
    if (this.custom.damage) customBonuses.push({ label: "Damage per eligible hit", before: "+0", after: `+${this.custom.damage}` });
    const walk = source.system?.attributes?.movement?.speeds?.walk;
    if (Number.isFinite(walk) && this.custom.movement) customBonuses.push({ label: "Walk speed", before: `${walk} ft`, after: `${walk + this.custom.movement} ft` });
    if (this.preset === "minion") {
      const damage = getMinionStats(this.entry.monster.cr ?? 0).row.damage;
      presetEffects.push({ label: "Minion damage", before: "Weapon damage", after: `${damage} flat per hit` });
    } else if (this.preset === "elite") presetEffects.push({ label: "Elite damage", before: "Weapon damage", after: `×${tier.percent}%` });
    return { presetEffects, customBonuses };
  }

  #presetPreview() {
    if (this.preset === "minion") {
      const { row } = getMinionStats(this.entry.monster.cr ?? 0);
      return `Minion preset: HP set to ${row.hp}; damage becomes flat ${row.damage} per hit.`;
    }
    if (this.preset === "elite") {
      const moderate = mergeTierConfig(game.settings.get("encounter-builder-2024", "bossifyTierConfig")).moderate;
      const ac = this.#sourceActor?.system?.attributes?.ac;
      const acChange = ["natural", "flat"].includes(ac?.calc)
        ? `AC +${moderate.acBonus}`
        : "AC unchanged for this Actor's AC calculation";
      return `Elite preset (Moderate): HP and damage ×${moderate.percent}%; ${acChange}; ability scores +${moderate.abilityBonus} when above 10.`;
    }
    return "Normal preset: no preset scaling; only the custom adjustments below apply.";
  }

  #refreshPreview() {
    const presetPreview = this.element.querySelector(".preset-preview");
    if (presetPreview) presetPreview.textContent = this.#presetPreview();
    const preview = this.#buildPreview();
    const presetHeading = this.element.querySelector(".preset-effects-heading");
    const customHeading = this.element.querySelector(".custom-bonuses-heading");
    const previewSection = this.element.querySelector(".enhancement-preview");
    if (presetHeading) presetHeading.hidden = preview.presetEffects.length === 0;
    if (customHeading) customHeading.hidden = preview.customBonuses.length === 0;
    if (previewSection) previewSection.hidden = Boolean(this.#sourceActor)
      && this.preset === "normal"
      && preview.presetEffects.length === 0
      && preview.customBonuses.length === 0;
    for (const [key, selector] of [["presetEffects", ".preset-effect-tiles"], ["customBonuses", ".custom-bonus-tiles"]]) {
      const container = this.element.querySelector(selector);
      if (container) container.replaceChildren(...preview[key].map(({ label, before, after }) => {
        const tile = document.createElement("div");
        tile.className = "enhancement-tile";
        const title = document.createElement("span"); title.textContent = label;
        const value = document.createElement("b"); value.textContent = `${before} → ${after}`;
        tile.append(title, value); return tile;
      }));
    }
  }

  async _prepareContext() {
    if (this.#sourceActor === undefined) {
      try { this.#sourceActor = await loadFullActor(this.entry.monster.uuid); }
      catch (err) { console.warn("Encounter Builder | Enhance preview could not load actor", err); this.#sourceActor = null; }
    }
    const source = this.#sourceActor;
    const hp = source?.system?.attributes?.hp;
    const ac = source?.system?.attributes?.ac;
    const preview = this.#buildPreview();
    const options = (values, current, suffix = "") => values.map((value) => ({ value, label: value ? `+${value}${suffix}` : "0", selected: current === value }));
    return {
      monsterName: this.entry.monster.name,
      count: this.entry.count,
      splitNotice: this.entry.count > 1,
      custom: this.custom,
      presets: ["normal", "minion", "elite"].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1), selected: this.preset === value })),
      abilities: [["str", "Strength"], ["dex", "Dexterity"], ["con", "Constitution"], ["int", "Intelligence"], ["wis", "Wisdom"], ["cha", "Charisma"]].map(([key, label]) => ({
        key,
        label,
        options: options(ENHANCEMENT_OPTIONS.ability, this.custom.abilities[key]),
      })),
      acOptions: options(ENHANCEMENT_OPTIONS.ac, this.custom.ac),
      attackOptions: options(ENHANCEMENT_OPTIONS.attack, this.custom.attack),
      damageOptions: options(ENHANCEMENT_OPTIONS.damage, this.custom.damage),
      movementOptions: options(ENHANCEMENT_OPTIONS.movement, this.custom.movement, " ft"),
      presetEffects: preview.presetEffects,
      customBonuses: preview.customBonuses,
      showPreview: !source || this.preset !== "normal" || preview.presetEffects.length > 0 || preview.customBonuses.length > 0,
      presetPreview: this.#presetPreview(),
      previewSummary: source ? null : "Actor data could not be loaded; deployment preview is unavailable.",
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this._escapeTarget !== this.element) {
      this._escapeTarget?.removeEventListener("keydown", this._escapeHandler);
      this._escapeTarget = this.element;
      this._escapeTarget?.addEventListener("keydown", this._escapeHandler);
    }
    this.element.querySelectorAll(".enhance-grid input[type='number']:not(:disabled)").forEach((input) => input.addEventListener("input", () => {
      if (Object.hasOwn(this.custom, input.name)) this.custom[input.name] = Number(input.value) || 0;
      this.custom = normalizeCustomAdjustments(this.custom);
      this.#refreshPreview();
    }));
    this.element.querySelectorAll(".enhance-grid select:not(:disabled)").forEach((select) => select.addEventListener("change", () => {
      if (select.name.startsWith("ability-")) this.custom.abilities[select.name.slice(8)] = Number(select.value) || 0;
      else if (Object.hasOwn(this.custom, select.name)) this.custom[select.name] = Number(select.value) || 0;
      this.custom = normalizeCustomAdjustments(this.custom);
      this.#refreshPreview();
    }));
    this.element.querySelectorAll("[name='enhancementPreset']").forEach((input) => input.addEventListener("change", () => { this.preset = input.value; this.#refreshPreview(); }));
    // Initialize computed tiles and hide empty section headings on first render.
    this.#refreshPreview();
  }

  static #apply() { this.app.applyEnhancement(this.entry, this.preset, this.custom); this.close(); }
  static #reset() { this.app.applyEnhancement(this.entry, "normal", normalizeCustomAdjustments()); this.close(); }
  static #cancel() { this.close(); }
}
