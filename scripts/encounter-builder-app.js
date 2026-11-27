import { computeBudget, evaluateSpend, xpForChallengeRating } from "./xp-budget.js";
import { listMonsterCompendiums, loadMonsterIndex, loadFullActor, getAvailableCreatureTypes, getAvailableSubtypes, getAvailableSizes, getAvailableHabitats } from "./compendium-browser.js";
import { groupPacksBySource } from "./pack-grouping.js";
import { computeSpiralPositions, clampToSceneBounds } from "./token-placement.js";
import { autoFillEncounter, autoFillBossEncounter, autoFillEncounterWithRoles, autoFillBossEncounterWithRoles } from "./auto-fill.js";
import { COMBAT_TYPES, COMBAT_TYPE_LABELS, applyCombatTypeOverride, classifyCombatTypes, autoFillEncounterByCombatTypes, autoFillBossEncounterByCombatTypes, normalizeCompositionPreset } from "./combat-types.js";
import { pickCanvasPoint } from "./canvas-picker.js";
import { createLootActor, suggestLootPlan, suggestSmoothedLootPlan, rerollMagicItems, rerollSingleItem, listItemCompendiums, loadItemIndex, getAvailableRarities, RARITY_TIERS } from "./loot-generator.js";
import { getAvailableCategories } from "./item-categories.js";
import { rollIndividualTreasureForEncounter } from "./individual-treasure-tables.js";
import { humanizeToken, formatCR } from "./format.js";
import { bossifyActor, revertBossify, minionifyActor, revertMinionify, scaleEncounterHp, enhanceActor, revertCustomEnhancements, findVariantActor } from "./monster-scaling.js";
import { EnhanceMonsterDialog } from "./enhance-monster-dialog.js";
import { applyCustomAdjustmentsToActor, hasCustomAdjustments, normalizeCustomAdjustments } from "./enhancement-model.js";
import { BOSSIFY_TIERS, mergeTierConfig, resolveEntryVariant } from "./bossify-scaling.js";
import { BossifyDialog } from "./bossify-dialog.js";
import { ItemCustomizeDialog } from "./item-customize-dialog.js";
import { resolveMinionXpMultiplier } from "./minion-scaling.js";
import { computeMonsterRoles } from "./monster-role-data.js";
import { ROLE_LABELS } from "./monster-roles.js";
import { classifyTacticalRolePool, getTacticalRoleDisplay, getTacticalRoleDocumentUuid, getTacticalRoleLoadPlan, getTacticalRoleOverride, TACTICAL_ROLE_LABELS, TACTICAL_ROLES } from "./tactical-roles.js";
import { HandoffLedger, findMonsterForManualAdd, resolveHandoffPlan } from "./assistant-handoff.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;
const entryForTarget = (app, target) => app.encounter.get(target.dataset.entryId) ?? app.encounter.get(target.dataset.uuid);

export class EncounterBuilderApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "encounter-builder-2024",
    tag: "form",
    window: {
      title: "Encounter Builder (2024 Rules)",
      icon: "fa-solid fa-dragon",
      resizable: true,
    },
    position: { width: 1280, height: 900 },
    actions: {
      showHelp: EncounterBuilderApp.#onShowHelp,
      syncParty: EncounterBuilderApp.#onSyncParty,
      toggleCompendium: EncounterBuilderApp.#onToggleCompendium,
      toggleCompendiumGroup: EncounterBuilderApp.#onToggleCompendiumGroup,
      computeRoles: EncounterBuilderApp.#onComputeRoles,
      inspectCombatTypes: EncounterBuilderApp.#onInspectCombatTypes,
      editCombatTypes: EncounterBuilderApp.#onEditCombatTypes,
      computeTacticalRoles: EncounterBuilderApp.#onComputeTacticalRoles,
      refreshTacticalRoles: EncounterBuilderApp.#onRefreshTacticalRoles,
      editTacticalRoles: EncounterBuilderApp.#onEditTacticalRoles,
      addRoleConstraint: EncounterBuilderApp.#onAddRoleConstraint,
      removeRoleConstraint: EncounterBuilderApp.#onRemoveRoleConstraint,
      addMonster: EncounterBuilderApp.#onAddMonster,
      viewMonster: EncounterBuilderApp.#onViewMonster,
      removeMonster: EncounterBuilderApp.#onRemoveMonster,
      deleteMonster: EncounterBuilderApp.#onDeleteMonster,
      toggleLair: EncounterBuilderApp.#onToggleLair,
      toggleBoss: EncounterBuilderApp.#onToggleBoss,
      openBossifyDialog: EncounterBuilderApp.#onOpenBossifyDialog,
      revertBossify: EncounterBuilderApp.#onRevertBossify,
      toggleElite: EncounterBuilderApp.#onToggleElite,
      toggleMinionify: EncounterBuilderApp.#onToggleMinionify,
      enhanceMonster: EncounterBuilderApp.#onEnhanceMonster,
      revertCustomEnhancements: EncounterBuilderApp.#onRevertCustomEnhancements,
      revertMinionify: EncounterBuilderApp.#onRevertMinionify,
      createCombat: EncounterBuilderApp.#onCreateCombat,
      autoFill: EncounterBuilderApp.#onAutoFill,
      reset: EncounterBuilderApp.#onReset,
      savePreset: EncounterBuilderApp.#onSavePreset,
      loadPreset: EncounterBuilderApp.#onLoadPreset,
      deletePreset: EncounterBuilderApp.#onDeletePreset,
      generateLoot: EncounterBuilderApp.#onGenerateLoot,
      switchTab: EncounterBuilderApp.#onSwitchTab,
      rollHoard: EncounterBuilderApp.#onRollHoard,
      rerollHoard: EncounterBuilderApp.#onRerollHoard,
      rollIndividualTreasure: EncounterBuilderApp.#onRollIndividualTreasure,
      toggleLootCompendium: EncounterBuilderApp.#onToggleLootCompendium,
      toggleLootGroup: EncounterBuilderApp.#onToggleLootGroup,
      addLootItem: EncounterBuilderApp.#onAddLootItem,
      removeLootItem: EncounterBuilderApp.#onRemoveLootItem,
      deleteLootItem: EncounterBuilderApp.#onDeleteLootItem,
      viewLootItem: EncounterBuilderApp.#onViewLootItem,
      customizeLootItem: EncounterBuilderApp.#onCustomizeLootItem,
      rerollItem: EncounterBuilderApp.#onRerollItem,
    },
  };

  static PARTS = {
    form: { template: "modules/encounter-builder-2024/templates/encounter-builder.hbs" },
  };

  /** @type {{collection:string,label:string,total:number,enabled:boolean}[]} */
  compendiums = [];
  /** @type {object[]} full monster index across enabled compendiums */
  monsterIndex = [];
  /** @type {Map<string, {monster:object, count:number}>} keyed by uuid */
  encounter = new Map();
  /** Tracks imported Assistant contributions per handoff so alternative variants replace only the prior imported counts. */
  handoffLedger = new HandoffLedger();
  assistantHandoff = null;

  /** How every monster's HP in the encounter is determined at Create Combat time: "raw" (printed stat block, no change), "minroll", or "maxroll". Independent of Boss-ify — see scaleEncounterHp() in monster-scaling.js. */
  encounterHpMode = "raw";

  partyLevel = 4;
  partySize = 4;
  // Tracks whether we've already auto-pulled Party Level/Size from
  // Foundry's own designated Party actor (dnd5e's game.actors.party) for
  // this "session" of the app being open — a one-time default on open,
  // not re-applied every render, so manual edits during a session aren't
  // silently overwritten. Reset on close so reopening re-syncs.
  #partyAutoSynced = false;
  // Tracks whether the one-time module-settings defaults (Default
  // Difficulty, Default Loot Basis) have been applied yet for this
  // "session" of the app being open — same one-time-on-open, reset-on-close
  // pattern as #partyAutoSynced, and deliberately applied AFTER the party
  // sync above so "match Party Level" can see the just-synced value.
  #defaultsApplied = false;
  difficulty = "moderate";
  searchTerm = "";
  desiredCount = 4;
  creatureTypeFilter = "any";
  crFilter = "any";
  sizeFilter = "any";
  subtypeFilter = "any";
  habitatFilter = "any";
  bossMode = false;
  autoFillWarning = null;

  // Encounter Composition: role tags (Brute/Tank/Skirmisher/Cleric/Caster,
  // see monster-roles.js) computed lazily via #onComputeRoles, not on
  // every render — gathering the raw stats behind them needs a full Actor
  // document per monster (damage/spellcasting data isn't in the
  // lightweight index), live-measured at roughly 40ms/monster, so doing it
  // for the whole enabled compendium set unprompted could take a minute or
  // more. roleData persists across re-renders/filter changes once
  // computed; roleFilter falls back to "any" (no filtering) until the GM
  // explicitly triggers a computation via the "Compute Roles" button.
  roleFilter = "any";
  /** @type {Map<string, string[]>} monster uuid -> role tags, filled in by #onComputeRoles */
  roleData = new Map();
  /** @type {Map<string, object>} UUID -> evidence-based tactical evaluation */
  tacticalRoleData = new Map();
  tacticalRolesComputing = false;
  tacticalRoleProgress = null;
  rolesComputing = false;
  /** @type {{done:number, total:number}|null} */
  roleComputeProgress = null;
  // Auto-Fill role constraints: "2 Brute + 2 Skirmisher" reserves that many
  // slots for monsters carrying that role tag; any remaining slots (out of
  // desiredCount) fill unconstrained from the whole pool, same as plain
  // Auto-Fill. A compact add-one-at-a-time builder (dropdown + count +
  // "Add", producing removable chips) instead of five permanently-visible
  // fields — most GMs only ever set 0-2 constraints, so five full rows was
  // mostly empty space (user feedback). Also work in Boss Mode (user
  // feedback: the boss reserves one slot for itself, never role-constrained
  // — see #roleConstraintMaxFor/autoFillBossEncounterWithRoles — and the
  // remaining slots are still constrainable, same as the non-boss path).
  /** @type {{role:string, count:number}[]} */
  roleConstraints = [];
  roleConstraintDraftRole = "brute";
  roleConstraintDraftCount = 1;
  compositionMode = "combatTypes";
  combatTypeDistribution = { frontline: 0, backline: 0, caster: 0 };
  /** @type {Map<string, object>} UUID -> filter-independent combat-type classification */
  combatTypeData = new Map();
  combatTypesComputing = false;
  combatTypeProgress = null;

  // Persists <details> open/closed state across re-renders — a full
  // render replaces the DOM from scratch, which would otherwise reset
  // every collapsible section back to closed on every single click.
  compendiumTreeOpen = false;
  openGroups = new Set();
  lootCompendiumTreeOpen = false;
  openLootGroups = new Set();

  activeTab = "encounter";
  /** @type {object|null} shape from suggestLootPlan(), edited in place by the UI */
  hoardPlan = null;
  // "auto" = follow Party Level via the RAW tier tables (current/default
  // behavior); a string "1".."20" = homebrew smoothed per-level table
  // (see smoothed-loot-tables.js), overriding Party Level for the Hoard
  // tab only.
  hoardLootBasis = "auto";
  /** @type {object[]} lazy-loaded index of all items across all Item compendiums */
  lootItemIndex = [];
  /** @type {{collection:string,label:string,total:number,enabled:boolean}[]} */
  lootCompendiums = [];
  // Search/rarity filter for the item browser is kept separate per tab —
  // otherwise typing in one tab's search box would still be applied after
  // switching to the other tab, which reads as "connected" fields.
  hoardSearchTerm = "";
  hoardRarityFilter = "any";
  hoardCategoryFilter = "any";
  individualSearchTerm = "";
  individualRarityFilter = "any";
  individualCategoryFilter = "any";

  /** @type {{coins:{cp:number,sp:number,ep:number,gp:number,pp:number}, rolledCount:number}|null} last Individual Treasure roll for the "loot" tab */
  individualTreasureResult = null;

  /** Checks the 5 dropdown-based filters, optionally skipping one — used to compute cascading dropdown options (e.g. Subtype should only list values that still exist given the current Type/Size/CR/Habitat selection). */
  #matchesSelectFilters(m, excludeKey) {
    const checks = {
      type: () => this.creatureTypeFilter === "any" || m.creatureType === this.creatureTypeFilter,
      cr: () => this.crFilter === "any" || m.cr === Number(this.crFilter),
      size: () => this.sizeFilter === "any" || m.size === this.sizeFilter,
      subtype: () => this.subtypeFilter === "any" || m.subtype === this.subtypeFilter,
      // A monster whose own habitat data literally says "any" (book-legit
      // tag meaning "found in any habitat", e.g. Aberrant Cultist) matches
      // every specific habitat filter too, not just the unfiltered state —
      // see the confidence note on getAvailableHabitats() for why that raw
      // value is excluded from the dropdown itself.
      habitat: () =>
        this.habitatFilter === "any" || m.habitats.includes(this.habitatFilter) || m.habitats.includes("any"),
      // Before #onComputeRoles has run, roleData is empty and every
      // monster fails a non-"any" role filter — intentional: showing zero
      // results (rather than silently ignoring the filter) is the honest
      // signal that roles haven't been computed for this monster yet.
      role: () => this.roleFilter === "any" || (this.roleData.get(m.uuid) ?? []).includes(this.roleFilter),
    };
    return Object.entries(checks).every(([key, fn]) => key === excludeKey || fn());
  }

  /** Monsters matching every dropdown filter except `excludeKey` — the basis for that dropdown's own option list. */
  #getMonstersExcluding(excludeKey) {
    return this.monsterIndex.filter((m) => this.#matchesSelectFilters(m, excludeKey));
  }

  #getFilteredMonsters() {
    return this.monsterIndex.filter((m) => {
      const matchesSearch = m.name.toLowerCase().includes(this.searchTerm.toLowerCase());
      return matchesSearch && this.#matchesSelectFilters(m, null);
    });
  }

  #getHighestCr() {
    return Math.max(0, ...[...this.encounter.values()].map((e) => e.monster.cr ?? 0));
  }

  /**
   * XP to use for budget-spending purposes for one encounter entry.
   * Minion-ify checked first: a minion-ified copy counts as only the GM's
   * configured percentage of its normal XP (minionXpMultiplier setting,
   * default 10% — see minion-scaling.js's resolveMinionXpMultiplier();
   * MCDM's table has no XP value at all, this is a Hausregel reflecting how
   * much weaker a single minion is), overriding everything else below
   * since a minion-ified monster's lair-action/Elite XP bump wouldn't make
   * sense at its now-trivial combat weight (Minion is mutually exclusive
   * with Elite on the same entry anyway — see #onToggleMinionify — so this
   * only actually short-circuits the lair adjustment in practice).
   *
   * Otherwise, starting from the monster's normal XP: the CR+1 value if the
   * GM has marked it as fighting in its own lair (only meaningful for
   * monsters that actually have lair actions per hasLairActions — matches
   * the 2024/2025 Monster Manual's own fix for a 2014-MM oversight, where
   * lair-fighting monsters didn't get any XP bump at all, verified against
   * the dnd5e system source's system.resources.lair.value/.inside, which
   * computes the same CR+1 adjustment internally on a fully-loaded Actor);
   * then, if the entry is also marked Elite, that value is scaled by the
   * GM's configured Moderate Boss-ify tier percentage (bossifyTierConfig
   * setting, default 130% — the exact same multiplier Elite uses to scale
   * the actual actor's HP/damage at Create Combat, see #onToggleElite/
   * monster-scaling.js, so the budget line and the actor's real combat
   * weight always agree). Lair and Elite stack multiplicatively rather
   * than one overriding the other, unlike Minion above: a lair-fighting
   * Elite monster is genuinely tougher than either bump alone, whereas a
   * minion-ified monster's lair bonus is nonsensical once it's down to
   * 1 HP-or-dead combat weight.
   */
  #getEffectiveXp(entry) {
    if (entry.minionify) {
      const multiplier = resolveMinionXpMultiplier(game.settings.get("encounter-builder-2024", "minionXpMultiplier"));
      return Math.round((entry.monster.xp ?? 0) * multiplier);
    }
    const lairXp = (entry.inLair && entry.monster.hasLairActions && entry.monster.cr != null)
      ? (xpForChallengeRating(entry.monster.cr + 1) ?? entry.monster.xp ?? 0)
      : (entry.monster.xp ?? 0);
    if (entry.isElite) {
      const tierConfig = mergeTierConfig(game.settings.get("encounter-builder-2024", "bossifyTierConfig"));
      return Math.round(lairXp * (tierConfig.moderate.percent / 100));
    }
    return lairXp;
  }

  /** Item search/rarity/category filter state is kept separate per tab (hoardSearchTerm/hoardRarityFilter/hoardCategoryFilter vs individualSearchTerm/individualRarityFilter/individualCategoryFilter) so typing/filtering in one tab doesn't leak into the other's — this reads whichever trio belongs to the currently active tab. */
  #getFilteredLootItems() {
    const searchTerm = this.activeTab === "loot" ? this.individualSearchTerm : this.hoardSearchTerm;
    const rarityFilter = this.activeTab === "loot" ? this.individualRarityFilter : this.hoardRarityFilter;
    const categoryFilter = this.activeTab === "loot" ? this.individualCategoryFilter : this.hoardCategoryFilter;
    return this.lootItemIndex.filter((i) => {
      const matchesSearch = i.name.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesRarity = rarityFilter === "any" || i.rarity === rarityFilter;
      const matchesCategory = categoryFilter === "any" || i.category === categoryFilter;
      return matchesSearch && matchesRarity && matchesCategory;
    });
  }

  /**
   * Prepares loot/hoard plan items for the template:
   * - Guarantees a usable `key` for the row's +/−/×/Customize buttons,
   *   even if the underlying entry itself doesn't carry one — items
   *   rolled via resolveMagicItems() now always get one (see
   *   loot-generator.js), but entries loaded from a preset saved before
   *   that existed still won't. Without this, `{{this.key}}` renders as
   *   an empty string, which never matches any entry's `(i.key ??
   *   i.uuid)` in the action handlers below — every button on that row
   *   would silently no-op.
   * - Adds `canCustomize`: the "Customize…" button only makes sense for
   *   Weapon/Armor entries (Magic Bonus is the only field that applies to
   *   anything else, and it doesn't mechanically do anything off those
   *   two categories — see item-customization.js). Entries without a
   *   `category` (old presets/manual adds from before that field existed)
   *   default to showing the button rather than hiding a feature they
   *   might still legitimately want.
   */
  #withDisplayFields(items) {
    return (items ?? []).map((i) => ({
      ...i,
      key: i.key || i.uuid,
      canCustomize: !i.category || i.category === "Weapon" || i.category === "Armor",
    }));
  }

  /** Escapes text inserted via innerHTML, since monster names/sources come from compendium data we don't fully control (homebrew, etc.). */
  #escapeHtml(text) {
    return String(text ?? "").replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  /** Builds the monster-list <li> markup directly, mirroring the Handlebars template, so the search handler can patch just this list without a full app re-render. */
  #buildMonsterListHtml(monsters) {
    return monsters
      .map(
        (m) => {
          const evaluation = this.tacticalRoleData.get(m.documentUuid);
          const override = getTacticalRoleOverride(game.settings.get("encounter-builder-2024", "tacticalRoleOverrides"), m);
          const display = getTacticalRoleDisplay(evaluation, override);
          const roles = display.roles.filter((role) => role.status !== "Unklar");
          const stale = display.stale;
          const combatTypes = this.combatTypeData.get(m.documentUuid);
          const combatOverride = Boolean(combatTypes?.manual);
          const combatSummary = combatTypes?.types?.length ? combatTypes.types.map((type) => COMBAT_TYPE_LABELS[type]).join(" · ") : combatTypes ? "Unclassified" : "";
          const autoEvidence = evaluation ? Object.entries(evaluation.roles).map(([role, data]) => `${TACTICAL_ROLE_LABELS[role]}: ${data.status} — ${data.reason}`).join("; ") : "Automatic evidence not computed";
          return `
        <li class="monster-entry" draggable="true" data-action="viewMonster" data-uuid="${this.#escapeHtml(m.uuid)}" title="Click to view stat block, or drag onto the canvas to place a token">
          <img src="${this.#escapeHtml(m.img)}" width="24" height="24" />
          <span class="monster-name" title="${this.#escapeHtml(m.name)}">${this.#escapeHtml(m.name)}</span>
          <span class="monster-cr">CR ${this.#escapeHtml(m.cr)}</span>
          <span class="monster-xp">${m.xp ? this.#escapeHtml(m.xp) : "?"} XP</span>
          <span class="monster-source">${this.#escapeHtml(m.sourceLabel)}</span>
          ${roles.length ? `<span class="tactical-role-badges" title="Automatic evidence: ${this.#escapeHtml(autoEvidence)}">${this.#escapeHtml(roles.map((role) => role.label).join(", "))}${override ? " · manual" : ""}${stale ? " · possibly outdated" : ""}</span>` : ""}
          ${combatSummary ? `<span class="combat-type-badges" title="${this.#escapeHtml(combatTypes.reason)}">${this.#escapeHtml(combatSummary)}${combatOverride ? " · manual" : ""}</span>` : ""}
          ${combatTypes ? `<button type="button" class="square-btn" data-action="editCombatTypes" data-combat-uuid="${this.#escapeHtml(m.documentUuid)}" title="Set or clear world-wide combat-type assignment">Edit Types</button>` : ""}
          ${(evaluation || override) ? `<button type="button" class="square-btn" data-action="editTacticalRoles" data-tactical-uuid="${this.#escapeHtml(m.documentUuid)}" title="Edit or reset world-wide tactical role correction">Edit Roles</button>` : ""}
          <button type="button" class="add-item-btn square-btn" data-action="addMonster" data-uuid="${this.#escapeHtml(m.uuid)}" title="Add to encounter">+</button>
        </li>`
        }
      )
      .join("");
  }

  /** Builds the loot-item-list <li> markup directly, mirroring the monster list's search-patch pattern. */
  #buildLootItemListHtml(items) {
    return items
      .map(
        (i) => `
        <li class="loot-item-entry" draggable="true" data-action="viewLootItem" data-uuid="${this.#escapeHtml(i.uuid)}" title="Click to view description, or drag onto the canvas/an actor sheet">
          <img src="${this.#escapeHtml(i.img)}" width="24" height="24" />
          <span class="monster-name" title="${this.#escapeHtml(i.name)}">${this.#escapeHtml(i.name)}</span>
          <span class="monster-cr">${this.#escapeHtml(humanizeToken(i.rarity))}</span>
          <span class="monster-source">${this.#escapeHtml(i.sourceLabel)}</span>
          <button type="button" class="add-item-btn square-btn" data-action="addLootItem" data-uuid="${this.#escapeHtml(i.uuid)}" title="Add to plan">+</button>
        </li>`
      )
      .join("");
  }

  /**
   * Reads Foundry's own designated Party actor (dnd5e's Group/Party
   * feature — game.actors.party) and, if one is set with at least one
   * character in it, uses its average character level and character
   * count as Party Level/Size. Silent on first-open auto-sync (no need
   * to nag if the GM hasn't set up a Party actor); vocal when triggered
   * explicitly via the "Sync from Party" button, so a no-op has visible
   * feedback instead of looking like the button did nothing.
   *
   * Prefers whoever actually has a token on the active scene over the full
   * roster — a Party actor can list every character in the campaign, but a
   * GM playing tonight with 3 of their 6 usual players wants the budget to
   * reflect who showed up, not who's in the group sheet. Falls back to the
   * full roster whenever no roster member has a token on the scene (e.g.
   * planning before placing tokens, or playing theater-of-the-mind).
   */
  #syncFromPartyActor({ silent = false } = {}) {
    const party = game.actors.party;
    if (!party) {
      if (!silent) ui.notifications.warn("No Party actor is set in this world — open a Group actor's sheet and mark it as your Party first.");
      return;
    }
    const pcs = party.system.playerCharacters ?? [];
    if (pcs.length === 0) {
      if (!silent) ui.notifications.warn(`Your Party actor ("${party.name}") has no player characters in it yet.`);
      return;
    }

    const presentActorIds = new Set((canvas?.scene?.tokens ?? []).map((t) => t.actorId));
    const presentPcs = pcs.filter((pc) => presentActorIds.has(pc.id));
    const activePcs = presentPcs.length > 0 ? presentPcs : pcs;

    this.partyLevel = Math.round(activePcs.reduce((sum, pc) => sum + pc.system.details.level, 0) / activePcs.length);
    this.partySize = activePcs.length;
    if (!silent) {
      const scope = presentPcs.length > 0 ? `${activePcs.length} character(s) on the scene` : `${activePcs.length} character(s), full roster`;
      ui.notifications.info(`Synced from Party "${party.name}": level ${this.partyLevel}, ${scope}.`);
    }
  }

  async importAssistantPlan(plan) {
    const pending = await resolveHandoffPlan(plan, loadFullActor, xpForChallengeRating, (pack) => game.packs.get(pack)?.metadata.label);
    const signature = JSON.stringify([...pending.entries()].map(([uuid, entry]) => [uuid, entry.count]).sort(([a], [b]) => a.localeCompare(b)));
    const previous = this.handoffLedger.handoffs.get(plan.handoffId);
    if (previous?.signature === signature) return { opened: true, duplicate: true };
    const affected = new Set([...pending.keys(), ...(previous?.counts.keys() ?? [])]);
    for (const uuid of affected) this.handoffLedger.adopt(uuid, this.encounter.get(uuid)?.count ?? 0);
    this.handoffLedger.replace(plan.handoffId, signature, new Map([...pending].map(([uuid, entry]) => [uuid, entry.count])));
    for (const uuid of affected) {
      const current = this.encounter.get(uuid);
      const nextCount = this.handoffLedger.total(uuid);
      if (nextCount <= 0) this.encounter.delete(uuid);
      else if (current) current.count = nextCount;
      else {
        const imported = pending.get(uuid);
        this.encounter.set(uuid, { ...imported, inLair: false });
      }
    }
    this.activeTab = "encounter";
    this.assistantHandoff = { roomCode: plan.roomCode, roomName: plan.roomName, sourceUuid: plan.sourceUuid, monsterCount: [...pending.values()].reduce((sum, entry) => sum + entry.count, 0) };
    return { opened: true, imported: pending.size };
  }

  async _prepareContext() {
    if (!this.#partyAutoSynced) {
      this.#partyAutoSynced = true;
      if (game.settings.get("encounter-builder-2024", "autoSyncParty")) {
        this.#syncFromPartyActor({ silent: true });
      }
    }
    if (!this.#defaultsApplied) {
      this.#defaultsApplied = true;
      this.difficulty = game.settings.get("encounter-builder-2024", "defaultDifficulty");
      if (game.settings.get("encounter-builder-2024", "defaultLootBasis") === "partyLevel") {
        this.hoardLootBasis = String(this.partyLevel);
      }
      this.encounterHpMode = game.settings.get("encounter-builder-2024", "defaultEncounterHpMode");
      this.bossMode = game.settings.get("encounter-builder-2024", "defaultBossMode");
    }
    if (this.compendiums.length === 0) {
      const disabled = new Set(game.settings.get("encounter-builder-2024", "disabledMonsterCompendiums"));
      this.compendiums = (await listMonsterCompendiums()).map((c) => ({ ...c, enabled: !disabled.has(c.collection) }));
      await this.#refreshMonsterIndex();
    }
    if ((this.activeTab === "hoard" || this.activeTab === "loot") && this.lootCompendiums.length === 0) {
      const disabled = new Set(game.settings.get("encounter-builder-2024", "disabledLootCompendiums"));
      this.lootCompendiums = (await listItemCompendiums()).map((c) => ({ ...c, enabled: !disabled.has(c.collection) }));
      await this.#refreshLootItemIndex();
    }

    const budget = computeBudget(this.partyLevel, this.partySize, this.difficulty);
    const selectedXp = [...this.encounter.values()].flatMap((e) =>
      Array(e.count).fill(this.#getEffectiveXp(e))
    );
    const spend = evaluateSpend(budget, selectedXp);

    // Elite always scales at the Moderate Boss-ify tier (see #onToggleElite/
    // #getEffectiveXp) — built here instead of hard-coding the shipped
    // defaults in the template, so the Elite button's tooltip stays correct
    // after a GM edits the Moderate row in Settings → "Boss-ify / Minion-ify
    // Values".
    const eliteTier = mergeTierConfig(game.settings.get("encounter-builder-2024", "bossifyTierConfig")).moderate;
    const eliteTooltip = `Scale this monster up at the fixed Moderate Boss-ify tier (${eliteTier.percent}% HP/damage, +${eliteTier.acBonus} AC, +${eliteTier.abilityBonus} to ability scores) — no per-monster tuning, any number of entries can be Elite at once`;

    const creatureTypes = getAvailableCreatureTypes(this.#getMonstersExcluding("type"));
    const availableCrs = [...new Set(this.#getMonstersExcluding("cr").map((m) => m.cr))]
      .sort((a, b) => a - b)
      .map((cr) => ({ value: String(cr), label: formatCR(cr) }));
    const availableSizes = getAvailableSizes(this.#getMonstersExcluding("size"));
    const availableSubtypes = getAvailableSubtypes(this.#getMonstersExcluding("subtype"));
    const availableHabitats = getAvailableHabitats(this.#getMonstersExcluding("habitat"));
    const filtered = this.#getFilteredMonsters();

    const availableLootRarities = getAvailableRarities(this.lootItemIndex);
    const availableLootCategories = getAvailableCategories(this.lootItemIndex);
    const filteredLootItems = this.#getFilteredLootItems();
    const rarityRows = RARITY_TIERS.map((rarity) => ({
      rarity,
      count: this.hoardPlan?.rarityCounts?.[rarity] ?? 0,
    }));

    return {
      levelOptions: Array.from({ length: 20 }, (_, i) => i + 1),
      sizeOptions: Array.from({ length: 10 }, (_, i) => i + 1),
      desiredCountOptions: Array.from({ length: 10 }, (_, i) => i + 1),
      activeTab: this.activeTab,
      assistantHandoff: this.assistantHandoff,
      lootCompendiums: this.lootCompendiums,
      groupedLootCompendiums: groupPacksBySource(this.lootCompendiums).map((g) => ({
        ...g,
        isOpen: this.openLootGroups.has(g.groupKey),
      })),
      lootCompendiumTreeOpen: this.lootCompendiumTreeOpen,
      highestCr: this.#getHighestCr(),
      hoardTierBasis: this.partyLevel,
      hoardLootBasis: this.hoardLootBasis,
      lootLevelOptions: Array.from({ length: 20 }, (_, i) => String(i + 1)),
      hoardPlan: this.hoardPlan,
      // Fallbacks so the Hoard tab's search/coins/gems/items UI can render
      // (and be edited) even before the GM has rolled anything, mirroring
      // the Loot tab's individualTreasure* fallbacks.
      hoardPlanCoins: this.hoardPlan?.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
      hoardPlanGemsOrArt: this.hoardPlan?.gemsOrArt ?? { type: "none", count: 0, unitValue: 0 },
      hoardPlanItems: this.#withDisplayFields(this.hoardPlan?.items),
      rarityRows,
      lootItems: filteredLootItems,
      hoardSearchTerm: this.hoardSearchTerm,
      hoardRarityFilter: this.hoardRarityFilter,
      hoardCategoryFilter: this.hoardCategoryFilter,
      individualSearchTerm: this.individualSearchTerm,
      individualRarityFilter: this.individualRarityFilter,
      individualCategoryFilter: this.individualCategoryFilter,
      availableLootRarities,
      availableLootCategories,
      individualTreasureResult: this.individualTreasureResult,
      individualTreasureCreatureCount: [...this.encounter.values()].reduce((sum, e) => sum + e.count, 0),
      // Fallbacks so the Loot tab's search/coins/items UI can render (and
      // items can be added) even before the GM has rolled anything.
      individualTreasureCoins: this.individualTreasureResult?.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
      individualTreasureItems: this.#withDisplayFields(this.individualTreasureResult?.items),
      individualTreasureRolledCount: this.individualTreasureResult?.rolledCount ?? 0,
      partyLevel: this.partyLevel,
      partySize: this.partySize,
      difficulty: this.difficulty,
      searchTerm: this.searchTerm,
      desiredCount: this.desiredCount,
      combatTypeDistribution: this.combatTypeDistribution,
      combatTypeRows: COMBAT_TYPES.map((type) => ({ type, label: COMBAT_TYPE_LABELS[type], count: this.combatTypeDistribution[type] ?? 0 })),
      compositionMode: this.compositionMode,
      compositionOverflow: COMBAT_TYPES.reduce((sum, type) => sum + (this.combatTypeDistribution[type] ?? 0), 0) > this.desiredCount,
      combatTypesComputing: this.combatTypesComputing,
      combatTypeProgress: this.combatTypeProgress,
      creatureTypeFilter: this.creatureTypeFilter,
      creatureTypes,
      crFilter: this.crFilter,
      availableCrs,
      sizeFilter: this.sizeFilter,
      availableSizes,
      subtypeFilter: this.subtypeFilter,
      availableSubtypes,
      habitatFilter: this.habitatFilter,
      availableHabitats,
      roleFilter: this.roleFilter,
      availableRoles: Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label })),
      rolesComputing: this.rolesComputing,
      roleComputeProgress: this.roleComputeProgress,
      roleConstraints: this.roleConstraints.map((c) => ({ ...c, label: ROLE_LABELS[c.role] })),
      roleConstraintDraftRole: this.roleConstraintDraftRole,
      roleConstraintDraftCount: this.roleConstraintDraftCount,
      // How many slots are still available for the CURRENTLY drafted role:
      // Count minus whatever's already reserved by every OTHER constraint
      // (picking a role that already has a constraint replaces its count
      // rather than adding a second one — see #onAddRoleConstraint — so
      // that role's own existing count doesn't count against itself here).
      // Drives the count dropdown's option range below, so it's simply
      // impossible to build a Role-constraint set that overflows Count in
      // the first place, rather than warning about it after the fact.
      roleConstraintDraftCountOptions: Array.from(
        { length: this.#roleConstraintMaxFor(this.roleConstraintDraftRole) },
        (_, i) => i + 1
      ),
      roleConstraintOverflow:
        this.roleConstraints.reduce((sum, c) => sum + c.count, 0) >
        (this.bossMode ? Math.max(0, this.desiredCount - 1) : this.desiredCount),
      bossMode: this.bossMode,
      eliteTooltip,
      autoFillWarning: this.autoFillWarning,
      compendiums: this.compendiums,
      groupedCompendiums: groupPacksBySource(this.compendiums).map((g) => ({
        ...g,
        isOpen: this.openGroups.has(g.groupKey),
      })),
      compendiumTreeOpen: this.compendiumTreeOpen,
      monsters: filtered.map((monster) => {
        const evaluation = this.tacticalRoleData.get(monster.documentUuid);
        const override = getTacticalRoleOverride(game.settings.get("encounter-builder-2024", "tacticalRoleOverrides"), monster);
        const display = getTacticalRoleDisplay(evaluation, override);
        const stale = display.stale;
        const shownRoles = display.roles.filter((role) => role.status !== "Unklar");
        const automaticEvidence = evaluation ? Object.entries(evaluation.roles).map(([role, data]) => `${TACTICAL_ROLE_LABELS[role]}: ${data.status} / ${evaluation.significance?.[role] ?? "Possible"} — ${data.reason}`).join("; ") : "Automatic evidence not computed";
        const combatTypes = this.combatTypeData.get(monster.documentUuid);
        return { ...monster, combatTypes, combatTypeSummary: combatTypes ? (combatTypes.types?.map((type) => COMBAT_TYPE_LABELS[type]).join(" · ") || "Unclassified") : "", combatTypeTitle: combatTypes ? `${combatTypes.reason} Evidence: ${combatTypes.evidence.map((fact) => `${fact.source}: ${fact.detail}`).join("; ")}` : "Combat types not inspected", canEditCombatTypes: Boolean(combatTypes), tacticalRoles: shownRoles, tacticalRoleSummary: shownRoles.filter((r) => r.status !== "Unklar").map((r) => `${r.label} (${r.significance})`).join(", "), tacticalRoleTitle: `Automatic evidence: ${automaticEvidence}`, tacticalRoleStale: stale, canEditTacticalRoles: Boolean(evaluation || override) };
      }),
      tacticalRolesComputing: this.tacticalRolesComputing,
      tacticalRoleProgress: this.tacticalRoleProgress,
      encounterHpMode: this.encounterHpMode,
      encounterEntries: [...this.encounter.values()].map((e) => {
        // Find the world Actor already spawned from this compendium monster
        // (if Create Combat has been run before) so the template can show a
        // Revert button once it carries the matching snapshot flag.
        // findVariantActor() (fed by resolveEntryVariant(), the exact same
        // resolution #onCreateCombat's own reuse lookup uses — see
        // bossify-scaling.js/monster-scaling.js) matches on tier and the
        // apply* flags too, not just sourceUuid — otherwise, with more than
        // one existing variant of the same source monster (e.g. a
        // Moderate-Elite Actor AND a separately-scaled High-Boss Actor of
        // the same creature), this could offer a Revert button for the
        // wrong one. Returns undefined (no Revert button) for a plain entry,
        // since findVariantActor() only matches Boss/Elite/Minion variants.
        const worldActor = findVariantActor(e.monster.uuid, { ...resolveEntryVariant(e), customAdjustments: e.customAdjustments });
        return {
          ...e,
          entryId: e.entryId ?? e.monster.uuid,
          isEnhanced: Boolean(e.isElite || e.minionify || hasCustomAdjustments(e.customAdjustments)),
          enhancedActorId: (e.isElite || e.minionify || hasCustomAdjustments(e.customAdjustments)) ? (worldActor?.id ?? null) : null,
          customEnhancedActorId: hasCustomAdjustments(e.customAdjustments) ? (worldActor?.id ?? null) : null,
          effectiveXp: this.#getEffectiveXp(e),
          // worldActor is already exactly the matching variant (or
          // undefined) from findVariantActor() above — no need to
          // re-check its snapshot flag here too.
          bossifiedActorId: (e.isBoss || e.isElite) ? (worldActor?.id ?? null) : null,
          minionifiedActorId: e.minionify ? (worldActor?.id ?? null) : null,
          combatTypeSummary: this.combatTypeData.get(e.monster.documentUuid)?.types?.map((type) => COMBAT_TYPE_LABELS[type]).join(" · ") || "Unclassified",
          transformationSummary: [e.isElite && "Elite", e.minionify && "Minion", e.inLair && "Lair", e.isBoss && "Boss"].filter(Boolean).join(" · "),
          // Whatever roles this monster is currently tagged with (empty if
          // roles were never computed for it, e.g. it was added manually
          // and Auto-Fill/Compute Roles never ran against its filters) —
          // purely informational here, no fallback fetch triggered just
          // from having it in the encounter list.
          roleLabels: (this.roleData.get(e.monster.uuid) ?? []).map((role) => ROLE_LABELS[role]),
        };
      }),
      budget,
      spend,
      // For the progress bar: clamp visually at 100% even if over budget
      spendPercentClamped: Math.min(100, Math.round(spend.percentUsed * 100)),
      // Only meaningful when over budget: the fill then represents
      // spend.spent (not budget) at 100% width, with this marking where
      // the actual budget line falls within it — always <=100 since
      // overBudget implies budget < spend.spent.
      budgetMarkerPercent: spend.overBudget ? Math.round((budget / spend.spent) * 100) : 0,
      presets: game.settings.get("encounter-builder-2024", "encounterPresets"),
    };
  }

  async #refreshMonsterIndex() {
    const enabledIds = this.compendiums.filter((c) => c.enabled).map((c) => c.collection);
    this.monsterIndex = await loadMonsterIndex(enabledIds);
  }

  #getEnabledLootCollections() {
    return this.lootCompendiums.filter((c) => c.enabled).map((c) => c.collection);
  }

  async #refreshLootItemIndex() {
    this.lootItemIndex = await loadItemIndex(this.#getEnabledLootCollections());
  }

  /** Persists which monster compendiums are currently OFF, so the choice survives reloading Foundry instead of resetting to "everything enabled" every time. */
  #persistCompendiumSelection() {
    const disabled = this.compendiums.filter((c) => !c.enabled).map((c) => c.collection);
    game.settings.set("encounter-builder-2024", "disabledMonsterCompendiums", disabled);
  }

  /** Same as #persistCompendiumSelection, for the Loot tab's item compendiums. */
  #persistLootCompendiumSelection() {
    const disabled = this.lootCompendiums.filter((c) => !c.enabled).map((c) => c.collection);
    game.settings.set("encounter-builder-2024", "disabledLootCompendiums", disabled);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);

    // Best-effort fix for Foundry's global Tab hotkey (likely bound to
    // "cycle controlled token") intercepting Tab before it reaches normal
    // browser form navigation. Capturing at the form root — rather than
    // on the individual fields — gives this the best chance of running
    // before a document/window-level listener, though if Foundry's
    // handler is itself registered with capture:true on document/window,
    // no module-side JS can fully preempt it; if Tab still misbehaves,
    // Enter (handled below) is a guaranteed-working alternative, or the
    // hotkey can be unbound in Foundry's own Settings > Configure Controls.
    const tabOrder = ["partyLevel", "partySize", "difficulty", "desiredCount", "creatureTypeFilter"];
    const advanceFocus = (currentName) => {
      const idx = tabOrder.indexOf(currentName);
      const next = tabOrder[idx + 1];
      if (next) this.element.querySelector(`[name="${next}"]`)?.focus();
    };

    this.element.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key !== "Tab" && ev.key !== "Enter") return;
        const name = ev.target?.name;
        if (!tabOrder.includes(name)) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        advanceFocus(name);
      },
      { capture: true }
    );

    // NOTE: no special handling needed for the group checkbox living
    // inside a <summary> — modern Chromium (which Foundry runs on)
    // already excludes clicks on interactive descendants (inputs,
    // buttons, links) from triggering the parent <details> toggle, so
    // adding our own stopPropagation/preventDefault here previously
    // ended up blocking Foundry's own action-click handling instead,
    // silently breaking data-action="toggleCompendiumGroup" entirely.

    // Delegated (not per-row) so it keeps working after the search inputs'
    // innerHTML-only patches of .monster-list/.loot-item-list rebuild their
    // <li> elements — this.element itself is untouched by those patches.
    // Same drag payload shape Foundry's own compendium/sidebar entries use
    // (Document#toDragData()), for Items dropped on an actor sheet — Foundry's
    // built-in inventory handling picks that up with no custom drop code on
    // our side. Actor payloads carry an extra encounterBuilder2024 marker so
    // main.js's dropCanvasData hook can recognize drags that came from this
    // list specifically (vs. e.g. Foundry's own compendium browser sidebar)
    // and file the resulting Actor into the "Encounter Builder" folder with
    // the same sourceUuid-flag dedup Create Combat already uses, instead of
    // Foundry's default of a fresh unfoldered duplicate on every drop. A
    // dragged monster becomes a plain, unscaled token — Boss-ify/Minion-ify
    // still only apply via the Encounter-tab list + Create Combat.
    this.element.addEventListener("dragstart", (ev) => {
      const monsterLi = ev.target.closest(".monster-entry");
      const itemLi = ev.target.closest(".loot-item-entry");
      if (monsterLi) {
        ev.dataTransfer.setData(
          "text/plain",
          JSON.stringify({ type: "Actor", uuid: monsterLi.dataset.uuid, encounterBuilder2024: true })
        );
      } else if (itemLi) {
        ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: itemLi.dataset.uuid }));
      }
    });

    // Persist <details> open/closed state across re-renders — otherwise
    // every checkbox click (which triggers a full render) would snap
    // every tree/group back to closed, since the template has no memory
    // of what the user had manually expanded.
    const encounterTree = this.element.querySelector('.compendium-tree[data-tree="encounter"]');
    encounterTree?.addEventListener("toggle", () => { this.compendiumTreeOpen = encounterTree.open; });
    const lootTree = this.element.querySelector('.compendium-tree[data-tree="loot"]');
    lootTree?.addEventListener("toggle", () => { this.lootCompendiumTreeOpen = lootTree.open; });

    for (const groupEl of this.element.querySelectorAll(".compendium-group")) {
      const key = groupEl.dataset.group;
      const isLootGroup = !!lootTree?.contains(groupEl);
      const store = isLootGroup ? this.openLootGroups : this.openGroups;
      groupEl.addEventListener("toggle", () => {
        if (groupEl.open) store.add(key);
        else store.delete(key);
      });

      // Sets the native indeterminate DOM property (can't be done via
      // template/attribute) — the actual VISIBLE "mixed" styling comes
      // from the mixed-state class rendered directly in the template
      // (more reliable than matching elements up after the fact here).
      const groupData = [...(context.groupedCompendiums ?? []), ...(context.groupedLootCompendiums ?? [])].find(
        (g) => g.groupKey === key
      );
      const checkbox = groupEl.querySelector(':scope > summary input[type="checkbox"]');
      if (groupData && checkbox) {
        checkbox.indeterminate = groupData.mixed;
      }
    }

    this.element.querySelector('[name="partyLevel"]')?.addEventListener("change", (ev) => {
      this.partyLevel = Number(ev.target.value) || 1;
      this.render();
    });
    this.element.querySelector('[name="partySize"]')?.addEventListener("change", (ev) => {
      this.partySize = Number(ev.target.value) || 1;
      this.render();
    });
    this.element.querySelector('[name="difficulty"]')?.addEventListener("change", (ev) => {
      this.difficulty = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="searchTerm"]')?.addEventListener("input", (ev) => {
      // Deliberately does NOT call this.render() — a full re-render replaces
      // the input element itself, which resets focus and cursor position
      // after every keystroke. Instead, only the monster list markup is
      // patched directly, leaving the input (and the user's typing) alone.
      this.searchTerm = ev.target.value;
      const listEl = this.element.querySelector(".monster-list");
      if (listEl) listEl.innerHTML = this.#buildMonsterListHtml(this.#getFilteredMonsters());
    });
    this.element.querySelector('[name="desiredCount"]')?.addEventListener("change", (ev) => {
      this.desiredCount = Number(ev.target.value) || 1;
      this.#clampRoleConstraintDraftCount();
      this.render();
    });
    for (const type of COMBAT_TYPES) {
      const slotInput = this.element.querySelector(`[name="${type}Slots"]`);
      const updateCombatTypeCount = (ev) => {
        this.combatTypeDistribution[type] = Math.max(0, Math.min(this.desiredCount, Number(ev.target.value) || 0));
      };
      // Keep the model current while the GM edits a number field. Some
      // browser/test input paths do not emit a blur/change before another
      // control causes ApplicationV2 to re-render, which otherwise resets
      // the visible value back to the previous distribution.
      slotInput?.addEventListener("input", updateCombatTypeCount);
      slotInput?.addEventListener("change", (ev) => {
        updateCombatTypeCount(ev);
        this.render();
      });
    }
    this.element.querySelector('[name="compositionMode"]')?.addEventListener("change", (ev) => {
      this.compositionMode = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="bossMode"]')?.addEventListener("change", (ev) => {
      this.bossMode = ev.target.checked;
      // Toggling Boss Mode changes how many Count slots are actually
      // available for role constraints (one goes to the boss) — re-clamp
      // so the draft count select never points at a now-invalid option.
      this.#clampRoleConstraintDraftCount();
      this.render();
    });
    this.element.querySelector('[name="creatureTypeFilter"]')?.addEventListener("change", (ev) => {
      this.creatureTypeFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="crFilter"]')?.addEventListener("change", (ev) => {
      this.crFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="sizeFilter"]')?.addEventListener("change", (ev) => {
      this.sizeFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="subtypeFilter"]')?.addEventListener("change", (ev) => {
      this.subtypeFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="habitatFilter"]')?.addEventListener("change", (ev) => {
      this.habitatFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="roleFilter"]')?.addEventListener("change", (ev) => {
      this.roleFilter = ev.target.value;
      this.render();
    });
    this.element.querySelector('[name="roleConstraintDraftRole"]')?.addEventListener("change", (ev) => {
      this.roleConstraintDraftRole = ev.target.value;
      // A different role can have a different existing constraint (or
      // none), which changes how many slots are still available — re-render
      // so the count dropdown's own option list reflects the new role.
      this.#clampRoleConstraintDraftCount();
      this.render();
    });
    this.element.querySelector('[name="roleConstraintDraftCount"]')?.addEventListener("change", (ev) => {
      this.roleConstraintDraftCount = Math.max(1, Number(ev.target.value) || 1);
    });

    this.element.querySelector('[name="encounterHpMode"]')?.addEventListener("change", (ev) => {
      this.encounterHpMode = ev.target.value;
    });

    // --- Loot tab ---
    for (const el of this.element.querySelectorAll(".eb-tab-button")) {
      el.classList.toggle("active", el.dataset.tab === this.activeTab);
    }

    // Same reasoning as the monster search field: patch the list directly
    // instead of this.render(), so typing doesn't lose focus. Hoard and
    // Loot tab each have their own search/rarity fields (see
    // hoardSearchTerm/individualSearchTerm etc.) so only one pair ever
    // matches an element in the DOM at a time.
    this.element.querySelector('[name="hoardSearchTerm"]')?.addEventListener("input", (ev) => {
      this.hoardSearchTerm = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });
    this.element.querySelector('[name="hoardRarityFilter"]')?.addEventListener("change", (ev) => {
      this.hoardRarityFilter = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });
    this.element.querySelector('[name="hoardCategoryFilter"]')?.addEventListener("change", (ev) => {
      this.hoardCategoryFilter = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });
    // Only updates state — takes effect on the next "Roll Suggested
    // Loot" / auto-roll, rather than immediately discarding whatever
    // plan (and any manually-added items) is already on screen.
    this.element.querySelector('[name="hoardLootBasis"]')?.addEventListener("change", (ev) => {
      this.hoardLootBasis = ev.target.value;
    });
    this.element.querySelector('[name="individualSearchTerm"]')?.addEventListener("input", (ev) => {
      this.individualSearchTerm = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });
    this.element.querySelector('[name="individualRarityFilter"]')?.addEventListener("change", (ev) => {
      this.individualRarityFilter = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });
    this.element.querySelector('[name="individualCategoryFilter"]')?.addEventListener("change", (ev) => {
      this.individualCategoryFilter = ev.target.value;
      const listEl = this.element.querySelector(".loot-item-list");
      if (listEl) listEl.innerHTML = this.#buildLootItemListHtml(this.#getFilteredLootItems());
    });

    for (const coin of ["cp", "sp", "ep", "gp", "pp"]) {
      this.element.querySelector(`[name="hoardCoin-${coin}"]`)?.addEventListener("change", (ev) => {
        this.#ensureHoardPlan().coins[coin] = Math.max(0, Number(ev.target.value) || 0);
      });
      this.element.querySelector(`[name="individualCoin-${coin}"]`)?.addEventListener("change", (ev) => {
        this.#ensureIndividualTreasureResult().coins[coin] = Math.max(0, Number(ev.target.value) || 0);
      });
    }
    this.element.querySelector('[name="hoardGemsArtCount"]')?.addEventListener("change", (ev) => {
      const plan = this.#ensureHoardPlan();
      plan.gemsOrArt.count = Math.max(0, Number(ev.target.value) || 0);
      // Type is always "gems" now (Art Objects removed for simplicity) —
      // set it here too in case a plan was built before this change and
      // still carries an old "art"/"none" value.
      plan.gemsOrArt.type = "gems";
    });
    this.element.querySelector('[name="hoardGemsArtValue"]')?.addEventListener("change", (ev) => {
      const plan = this.#ensureHoardPlan();
      plan.gemsOrArt.unitValue = Math.max(0, Number(ev.target.value) || 0);
      plan.gemsOrArt.type = "gems";
    });
    for (const rarity of RARITY_TIERS) {
      this.element.querySelector(`[name="hoardRarity-${rarity}"]`)?.addEventListener("change", (ev) => {
        this.#ensureHoardPlan().rarityCounts[rarity] = Math.max(0, Number(ev.target.value) || 0);
      });
    }

    if (this._pendingScrollRestore) {
      const { selector, top } = this._pendingScrollRestore;
      const el = this.element.querySelector(selector);
      if (el) el.scrollTop = top;
      this._pendingScrollRestore = null;
    }
  }

  /** Opens a static, plain-language help dialog explaining what each button/field on the Encounter/Loot/Treasure Hoard tabs actually does — user-facing, no implementation detail. */
  static #onShowHelp(event, target) {
    foundry.applications.api.DialogV2.wait({
      window: { title: "Encounter Builder — Help", icon: "fa-solid fa-circle-question" },
      // DialogV2's .window-content defaults to overflow: hidden — fine for
      // short dialogs, but this one's content is taller than the window
      // can grow to on a typical screen, silently clipping everything
      // past that point with no way to scroll to it. classes (not
      // window.classes) is what actually lands on the outer .application
      // element — verified live, since DialogV2's config shape isn't
      // otherwise documented in this codebase.
      classes: ["encounter-builder-2024-help-dialog"],
      position: { width: 520 },
      content: `
        <div class="eb-help">
          <h3>Party &amp; Budget</h3>
          <p><strong>Party Level / Party Size / Difficulty</strong> set how much total XP this encounter is allowed to spend. <strong>Sync from Party</strong> fills Level and Size in automatically from your world's Party.</p>

          <h3>Building the Encounter</h3>
          <p>Pick which compendiums to draw from, filter the monster list, and click <strong>+</strong> to add monsters (click a monster's name instead to preview its stat block first) — or use <strong>Auto-Fill Encounter</strong> to fill available slots with matching monsters while respecting the XP budget. Creature Type is one shared filter: it narrows both this browser list and the Auto-Fill candidate pool. Choose <strong>Any</strong> to clear it. You can also drag a monster's name straight onto the map to place a single plain token immediately, without going through the list below.</p>
          <p><strong>Boss Encounter</strong>: when checked, Auto-Fill spends most of the budget on one strong "boss" creature and the rest on a few supporting monsters, instead of spreading it evenly.</p>
          <p><strong>Boss</strong> (button on an entry): marks that monster as the boss, whether Auto-Fill picked it or you added it yourself. Only one monster can be the boss at a time.</p>
          <p><strong>Boss-ify…</strong>: opens a dialog to make the boss tougher. Pick RAW (no change), Moderate, High, or Deadly — this scales the boss's HP and damage up (with a small boost to AC and ability scores too), so a single boss can actually threaten a whole party.</p>
          <p><strong>Elite</strong> (button on an entry): a quicker alternative to Boss-ify — scales that monster up at a fixed "Moderate" difficulty with one click, no dialog. Unlike Boss, any number of monsters can be Elite at the same time. A monster can only be Boss, Elite, or Minion at once, never two together.</p>
          <p><strong>Minion</strong>: turns a monster into a fragile "minion" with fixed low HP and fixed damage (no rolling) — great for fast, disposable group fights. Costs much less of the XP budget, so a crowd of them is affordable.</p>
          <p><strong>Lair</strong>: marks a monster as fighting in its own lair, correctly increasing its XP cost per the 2024 rules (only shown for monsters that actually have lair actions).</p>
          <p><strong>Encounter HP</strong>: choose how every monster's HP is set when placed — RAW (as printed), Minroll (always the lowest possible roll), or Maxroll (always the highest possible roll).</p>
          <p><strong>Deploy Encounter</strong>: places tokens on the map and starts a Combat with everything currently in the list.</p>
          <p><strong>Revert</strong> (shows up once Boss-ify/Elite/Minion-ify has been applied): restores that specific monster's original stats.</p>
          <p><strong>Save As… / Load / Delete</strong> (below "Encounter"): save the current monster list, party config, and any already-rolled Treasure Hoard as a named preset — visible to every GM in this world, so a prepared encounter can be pulled back up in a later session.</p>

          <h3>Encounter Composition</h3>
          <p><strong>Total Count</strong> sets how many creatures Auto-Fill aims to select. Frontline, Backline and Caster slot counts reserve those functions; slots left unassigned are filled without a combat-type constraint. If the requested slot total is too high, or too few matching creatures fit under the XP budget, the builder reports the remaining slots. It does not silently substitute a creature of a different requested type. A hybrid with several tags fills at most one requested slot.</p>
          <p><strong>Combat types</strong> (Frontline / Backline / Caster) are inferred from repeatable structured monster activities. Unclear entries can remain untagged. Use <strong>Inspect Combat Types</strong> to classify the currently filtered pool. These categories are separate from both the legacy CR-relative roles and AP04 tactical profiles.</p>
          <p><strong>Legacy role constraints</strong> use CR-relative homebrew roles: <strong>Brute</strong> (high HP), <strong>Tank</strong> (high AC), <strong>Skirmisher</strong> (high damage relative to HP), <strong>Cleric</strong> (Wisdom-based spellcasting), and <strong>Caster</strong> (Intelligence/Charisma-based spellcasting). <strong>Compute Roles</strong> classifies the currently filtered list, and <strong>Any Role</strong> narrows the browser to a known role. Results are cached for the session; recompute after changing the candidate pool to include newly matched monsters. These are heuristics, not book rules.</p>
          <p><strong>AP04 Tactical Roles</strong> inspect structured dnd5e Actor, Item and Activity evidence across the enabled monster pool. Confidence (Belegt / Wahrscheinlich) is separate from tactical significance (Main / Secondary); Possible means evidence is insufficient. This profile is informational and does not change XP or Auto-Fill. Manual corrections are shared by GMs in this world; use <strong>Refresh Tactical Roles</strong> to check whether changed Actor data made them outdated.</p>

          <h3>Individual Treasure</h3>
          <p>Rolls <strong>Individual Treasure</strong> — the coins and small items each creature in the encounter is carrying.</p>

          <h3>Treasure Hoard</h3>
          <p>Rolls a full treasure hoard (coins, gems/art, and magic items) appropriate for the party's level or a chosen CR.</p>

          <h3>Item Customize</h3>
          <p><strong>Customize…</strong> (on a weapon or armor entry, rolled or manually added, in either loot tab): turns a generic item into this encounter's specific magic find before it's placed — a custom name and description, a flat magic bonus, up to two extra damage or resistance types, a Requires Attunement toggle, and an auto-suggested (but overridable) rarity. Homebrew, not an official DMG magic item generator.</p>
        </div>
      `,
      rejectClose: false,
      buttons: [{ action: "ok", label: "Close", default: true }],
    });
  }

  static #onSyncParty(event, target) {
    this.#syncFromPartyActor({ silent: false });
    this.render();
  }

  static async #onToggleCompendium(event, target) {
    const collection = target.dataset.collection;
    const entry = this.compendiums.find((c) => c.collection === collection);
    if (entry) entry.enabled = !entry.enabled;
    this.#persistCompendiumSelection();
    await this.#refreshMonsterIndex();
    this.render();
  }

  /** Toggles every pack within one source group (module/system/world) at once. */
  /**
   * Cascades EXACTLY the checkbox's new checked state to every pack in
   * the group — deliberately not "toggle relative to previous state",
   * since from a mixed (some-on/some-off) state that produced
   * unpredictable results (e.g. unchecking while mixed could flip
   * everything ON instead of OFF). Reading target.checked directly
   * means "uncheck the group" always means "every child goes off",
   * full stop, regardless of whatever mixed state it started from.
   */
  static async #onToggleCompendiumGroup(event, target) {
    const groupKey = target.dataset.group;
    const groupPacks = this.compendiums.filter((c) => c.groupKey === groupKey);
    for (const pack of groupPacks) pack.enabled = target.checked;
    this.#persistCompendiumSelection();
    await this.#refreshMonsterIndex();
    this.render();
  }

  /** Opens the monster's own sheet (stat block) so the GM can preview it before deciding whether to add it — read-only for locked compendium items, same as opening any other compendium document in Foundry. */
  static async #onViewMonster(event, target) {
    const monster = await fromUuid(target.dataset.uuid);
    if (!monster) {
      ui.notifications.warn("Could not load that monster.");
      return;
    }
    monster.sheet.render(true);
  }

  /**
   * Lazily computes role tags (Brute/Tank/Skirmisher/Cleric/Caster) for
   * every monster matching the currently-active dropdown/search filters
   * (deliberately excluding the role filter itself, same as
   * #getMonstersExcluding elsewhere) — NOT the whole enabled compendium
   * set, since that's the expensive part (a full Actor document load per
   * monster, live-measured ~40ms each; narrowing to CR/type/etc. first
   * keeps this fast in the common case). Results are cached in roleData
   * for the rest of the session (see computeMonsterRoles in
   * monster-role-data.js) — repeat clicks only fetch monsters not already
   * cached, so switching CR filters and re-running this is cheap after
   * the first pass.
   */
  /**
   * Ensures every monster in `scope` has an entry in roleData, fetching
   * only whatever's actually missing (computeMonsterRoles's own cache
   * already skips uuids it has raw stats for). Shared by #onComputeRoles
   * (the explicit button) and #onAutoFill (implicit, whenever role
   * constraints are active) — a monster the GM filtered to `AFTER` the
   * last "Compute Roles" click (e.g. switching Creature Type to Undead
   * after only ever computing roles for a different CR/type combination)
   * would otherwise have NO role data at all, which silently looks
   * identical to "computed, but doesn't qualify for any role" to
   * autoFillEncounterWithRoles — every role constraint would then fail to
   * match anything in that filtered pool, with a warning that doesn't
   * make it obvious this was a stale-scope problem rather than "none of
   * these monsters are actually Brutes". Calling this from Auto-Fill too
   * removes the need to get that button-click timing right at all.
   */
  static async #ensureRolesComputed(scope) {
    if (this.rolesComputing) return;
    this.rolesComputing = true;
    this.roleComputeProgress = { done: 0, total: 0 };
    this.render();

    try {
      const roles = await computeMonsterRoles(scope, {
        onProgress: (done, total) => {
          this.roleComputeProgress = { done, total };
          // Re-rendering on every single document load would be excessive
          // for a scope of hundreds of monsters — throttle to every 10th.
          if (done % 10 === 0 || done === total) this.render();
        },
      });
      for (const [uuid, tags] of roles) this.roleData.set(uuid, tags);
    } catch (err) {
      console.warn("Encounter Builder | role computation failed", err);
      ui.notifications.warn("Computing monster roles failed partway through — see console for details.");
    }

    this.rolesComputing = false;
    this.roleComputeProgress = null;
    this.render();
  }

  /** Cache intrinsic combat-type analysis per Actor UUID, not per UI filter/CR cohort. */
  static async #ensureCombatTypesComputed(scope) {
    const unique = [...new Map(scope.map((monster) => [monster.documentUuid ?? monster.uuid, monster])).values()];
    const missing = unique.filter((monster) => !this.combatTypeData.has(monster.documentUuid ?? monster.uuid));
    if (!missing.length || this.combatTypesComputing) return;
    this.combatTypesComputing = true;
    this.combatTypeProgress = { done: 0, total: missing.length };
    this.render();
    for (const monster of missing) {
      try {
        const uuid = monster.documentUuid ?? monster.uuid;
        const actor = await loadFullActor(uuid);
        const overrides = game.settings.get("encounter-builder-2024", "combatTypeOverrides") ?? {};
        this.combatTypeData.set(uuid, applyCombatTypeOverride(classifyCombatTypes(actor), overrides[uuid]));
      } catch (err) {
        console.warn(`Encounter Builder | combat-type analysis failed for "${monster.name}"`, err);
        this.combatTypeData.set(monster.documentUuid ?? monster.uuid, { types: [], primary: null, confidence: "unclear", evidence: [], reason: "Actor-Daten konnten nicht geladen werden." });
      }
      this.combatTypeProgress.done++;
      if (this.combatTypeProgress.done % 10 === 0 || this.combatTypeProgress.done === missing.length) this.render();
    }
    this.combatTypesComputing = false;
    this.combatTypeProgress = null;
    this.render();
  }

  static async #onInspectCombatTypes() {
    await EncounterBuilderApp.#ensureCombatTypesComputed.call(this, this.#getFilteredMonsters());
  }
  static async #onEditCombatTypes(event, target) {
    if (!game.user?.isGM) return ui.notifications.warn("Only a GM can edit world-wide combat-type assignments.");
    const uuid = target.dataset.combatUuid;
    const monster = this.monsterIndex.find((entry) => (entry.documentUuid ?? entry.uuid) === uuid) ?? [...this.encounter.values()].find((entry) => (entry.monster.documentUuid ?? entry.monster.uuid) === uuid)?.monster;
    const currentResult = this.combatTypeData.get(uuid);
    if (!monster || !currentResult) return;
    const overrides = game.settings.get("encounter-builder-2024", "combatTypeOverrides") ?? {};
    const current = overrides[uuid]?.types ?? currentResult.types ?? [];
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: `Combat Types — ${monster.name}` },
      content: `<p>Comma-separated categories. Use “Unclassified” to exclude this Actor from every typed slot while keeping it in the neutral pool.</p><p>Allowed: Frontline, Backline, Caster, Unclassified. Leave empty to restore automatic classification.</p><div class="form-group"><label>Combat types</label><input type="text" name="types" value="${this.#escapeHtml(current.join(", "))}" /></div>`,
      ok: { label: "Save" },
    });
    if (result === undefined) return;
    const text = String(result.types ?? "").trim();
    const values = text ? text.split(",").map((value) => value.trim().toLowerCase()) : [];
    const unclassified = values.length === 1 && ["unclassified", "ungeklärt"].includes(values[0]);
    const types = [...new Set(values.map((value) => COMBAT_TYPES.find((type) => type === value || COMBAT_TYPE_LABELS[type].toLowerCase() === value)).filter(Boolean))];
    if (text && !types.length && !unclassified) return ui.notifications.warn("No recognized combat types were entered; use Frontline, Backline, Caster, or Unclassified.");
    const next = { ...overrides };
    if (!text) delete next[uuid];
    else next[uuid] = { types: unclassified ? [] : types };
    if (monster.uuid && monster.uuid !== uuid) delete next[monster.uuid];
    await game.settings.set("encounter-builder-2024", "combatTypeOverrides", next);
    this.combatTypeData.set(uuid, applyCombatTypeOverride(classifyCombatTypes(await loadFullActor(uuid)), next[uuid]));
    this.render();
  }
  static async #onComputeRoles(event, target) {
    await EncounterBuilderApp.#ensureRolesComputed.call(this, this.#getMonstersExcluding("role"));
  }

  static async #onComputeTacticalRoles() {
    await EncounterBuilderApp.#runTacticalRoles.call(this, false);
  }

  static async #onRefreshTacticalRoles() {
    await EncounterBuilderApp.#runTacticalRoles.call(this, true);
  }

  static async #runTacticalRoles(forceRefresh) {
    // Brute comparisons must use a stable CR cohort independent of the UI's
    // current search/filter selection, so inspect the complete enabled index.
    const scope = this.monsterIndex;
    const toLoad = getTacticalRoleLoadPlan(scope, this.tacticalRoleData, forceRefresh);
    const invalidUuidCount = scope.filter((monster) => !getTacticalRoleDocumentUuid(monster)).length;
    if (invalidUuidCount) console.warn(`Encounter Builder | skipped ${invalidUuidCount} monster entries without a canonical Actor UUID`);
    this.tacticalRolesComputing = true;
    this.tacticalRoleProgress = { done: 0, total: toLoad.length || scope.length };
    this.render();
    let done = 0;
    const actors = [];
    if (!forceRefresh) {
      for (const monster of scope) {
        const cached = this.tacticalRoleData.get(monster.documentUuid);
        if (cached?.actor) actors.push(cached.actor);
      }
    }
    for (const monster of toLoad) {
      try {
        const actor = await loadFullActor(monster.documentUuid);
        if (actor) actors.push(actor);
      } catch (err) {
        console.warn(`Encounter Builder | tactical role data failed for "${monster.name}"`, err);
      }
      done++;
      this.tacticalRoleProgress.done = done;
      if (done % 10 === 0 || done === toLoad.length) this.render();
    }
    for (const [uuid, evaluation] of classifyTacticalRolePool(actors)) {
      evaluation.actor = actors.find((actor) => actor.uuid === uuid);
      this.tacticalRoleData.set(uuid, evaluation);
    }
    this.tacticalRolesComputing = false;
    this.tacticalRoleProgress = null;
    this.render();
  }

  static async #onEditTacticalRoles(event, target) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Only a GM can edit world-wide tactical role corrections.");
      return;
    }
    const uuid = target.dataset.tacticalUuid;
    const monster = this.monsterIndex.find((entry) => entry.documentUuid === uuid) ?? [...this.encounter.values()].find((entry) => entry.monster.documentUuid === uuid)?.monster;
    const evaluation = this.tacticalRoleData.get(uuid);
    if (!monster || !evaluation) return;
    const overrides = game.settings.get("encounter-builder-2024", "tacticalRoleOverrides") ?? {};
    const currentOverride = getTacticalRoleOverride(overrides, monster);
    const current = Array.isArray(currentOverride?.roles)
      ? currentOverride.roles.filter((role) => TACTICAL_ROLES.includes(role))
      : Object.entries(evaluation.roles).filter(([, value]) => value.status !== "Unklar").map(([role]) => role);
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: `Tactical Roles — ${monster.name}` },
      content: `<p>Enter role names separated by commas. Leave empty to clear the manual override and use automatic evidence again.</p><p>Allowed: ${TACTICAL_ROLES.map((role) => TACTICAL_ROLE_LABELS[role]).join(", ")}</p><div class="form-group"><label>Roles</label><input type="text" name="roles" value="${this.#escapeHtml(current.join(", "))}" /></div>`,
      ok: { label: "Save" },
    });
    if (result === undefined) return;
    const text = String(result.roles ?? "").trim();
    const roles = text ? [...new Set(text.split(",").map((role) => role.trim().toLowerCase()).map((role) => TACTICAL_ROLES.find((key) => TACTICAL_ROLE_LABELS[key].toLowerCase() === role || key === role)).filter(Boolean))] : [];
    if (text && !roles.length) {
      ui.notifications.warn("No recognized tactical roles were entered; allowed roles are listed in the dialog.");
      return;
    }
    const next = { ...overrides };
    if (!text) delete next[uuid];
    else next[uuid] = { roles, signature: evaluation.signature };
    if (monster.uuid && monster.uuid !== uuid) delete next[monster.uuid];
    await game.settings.set("encounter-builder-2024", "tacticalRoleOverrides", next);
    this.render();
  }

  /**
   * Slots still available for `role` given every OTHER active role
   * constraint (a role that already has a constraint gets replaced, not
   * added to, when re-added — see #onAddRoleConstraint — so its own
   * existing count doesn't count against itself here). Same calculation
   * as roleConstraintDraftCountOptions in _prepareContext, duplicated here
   * because #onAddRoleConstraint needs the true current max without
   * waiting for a fresh render.
   */
  #roleConstraintMaxFor(role) {
    // In Boss Mode, one of Count's slots always goes to the boss itself
    // (never role-constrained — see autoFillBossEncounterWithRoles), so
    // only the rest is actually available to reserve for the adds.
    const availableSlots = this.bossMode ? Math.max(0, this.desiredCount - 1) : this.desiredCount;
    const otherTotal = this.roleConstraints
      .filter((c) => c.role !== role)
      .reduce((sum, c) => sum + c.count, 0);
    return Math.max(0, availableSlots - otherTotal);
  }

  /** Keeps roleConstraintDraftCount in range whenever something that affects the max changes (Count, the drafted role, or the constraint list itself) — a no-op if the max is 0, since there's no valid option to clamp to (the template disables Add entirely in that case). */
  #clampRoleConstraintDraftCount() {
    const max = this.#roleConstraintMaxFor(this.roleConstraintDraftRole);
    if (max <= 0) return;
    this.roleConstraintDraftCount = Math.max(1, Math.min(this.roleConstraintDraftCount, max));
  }

  /** Adds (or updates the count of) one role constraint for Auto-Fill, from the draft role/count fields next to the "+ Add" button. Setting a role that's already in the list replaces its count rather than adding a second chip for the same role. Clamped against the true current max (not just whatever the dropdown happened to show) so this can never push the total past Count, even if the draft state was somehow stale. */
  static #onAddRoleConstraint(event, target) {
    const role = this.roleConstraintDraftRole;
    const max = this.#roleConstraintMaxFor(role);
    if (max <= 0) return;
    const count = Math.max(1, Math.min(Number(this.roleConstraintDraftCount) || 1, max));
    const existing = this.roleConstraints.find((c) => c.role === role);
    if (existing) existing.count = count;
    else this.roleConstraints.push({ role, count });
    this.#clampRoleConstraintDraftCount();
    this.render();
  }

  /** Removes one role constraint chip. */
  static #onRemoveRoleConstraint(event, target) {
    const role = target.dataset.role;
    this.roleConstraints = this.roleConstraints.filter((c) => c.role !== role);
    this.render();
  }

  static #onAddMonster(event, target) {
    const uuid = target.dataset.uuid;
    const existing = this.encounter.get(uuid);
    const monster = findMonsterForManualAdd(this.monsterIndex, existing, uuid);
    if (!monster) return;
    this.#captureScroll(".encounter-list");
    const count = this.handoffLedger.adjustManual(uuid, 1, existing?.count ?? 0);
    if (existing) existing.count = count;
    else this.encounter.set(uuid, { monster, count, inLair: false });
    this.render();
  }

  static #onRemoveMonster(event, target) {
    const uuid = target.dataset.uuid;
    const existing = entryForTarget(this, target);
    if (!existing) return;
    this.#captureScroll(".encounter-list");
    const count = this.handoffLedger.adjustManual(uuid, -1, existing.count);
    if (existing.count <= 1) this.encounter.delete(existing.entryId ?? uuid);
    else existing.count -= 1;
    this.render();
  }

  /** Removes a monster entry entirely, regardless of its current count. */
  static #onDeleteMonster(event, target) {
    this.#captureScroll(".encounter-list");
    const uuid = target.dataset.uuid;
    const entry = entryForTarget(this, target);
    this.encounter.delete(entry?.entryId ?? uuid);
    if (!entry?.entryId) this.handoffLedger.forget(uuid);
    this.render();
  }

  static #onEnhanceMonster(event, target) {
    const entry = this.encounter.get(target.dataset.entryId) ?? this.encounter.get(target.dataset.uuid);
    if (entry) new EnhanceMonsterDialog(entry, this).render({ force: true });
  }

  /** Apply a configuration to one stable encounter entry; split one creature from a counted stack when needed. */
  applyEnhancement(entry, preset, customAdjustments) {
    let target = entry;
    if (entry.count > 1) {
      entry.count -= 1;
      target = { ...entry, entryId: crypto.randomUUID(), count: 1, customAdjustments: structuredClone(entry.customAdjustments ?? {}) };
      this.encounter.set(target.entryId, target);
    }
    target.isElite = preset === "elite";
    target.minionify = preset === "minion";
    if (preset !== "normal") {
      target.isBoss = false;
      target.bossifyTier = null;
    }
    target.customAdjustments = normalizeCustomAdjustments(customAdjustments);
    this.render();
  }

  /** Marks/unmarks an encounter entry as fighting in its own lair — only shown for monsters with hasLairActions, adjusts XP-budget spending via #getEffectiveXp. */
  static #onToggleLair(event, target) {
    const entry = entryForTarget(this, target);
    if (!entry) return;
    entry.inLair = target.checked;
    this.render();
  }

  /**
   * Clears isBoss AND any Boss-ify configuration (tier + apply* flags) on
   * every encounter entry except `keep` — the single source of truth for
   * "only one entry is ever the boss." Used by both #onToggleBoss and
   * #onAutoFill so a monster that loses boss status can never keep a stale
   * bossifyTier around: previously only `isBoss` was cleared on the losing
   * entry, leaving its old tier in place — harmless on its own (Create
   * Combat gates on isBoss too), but fragile, and confusing if that entry
   * ever became the boss again without an explicit re-configure.
   */
  static #clearBossifyExcept(encounter, keep) {
    for (const other of encounter.values()) {
      if (other === keep) continue;
      other.isBoss = false;
      other.bossifyTier = null;
    }
  }

  /**
   * Marks/unmarks an encounter entry as the boss — shown for every entry
   * whenever Boss Mode is on, not just the one Auto-Fill happened to pick,
   * so a manually-added monster can become the boss too. Only one entry can
   * be the boss at a time: marking a new one un-marks whichever entry had
   * it before (and clears that entry's Boss-ify tier too, see
   * #clearBossifyExcept). Boss, Elite, and Minion are all mutually
   * exclusive on the SAME entry — becoming the boss clears that entry's
   * minionify and isElite flags (see #onToggleMinionify/#onToggleElite for
   * the other two directions).
   */
  static #onToggleBoss(event, target) {
    const entry = entryForTarget(this, target);
    if (!entry) return;
    const makingBoss = !entry.isBoss;

    EncounterBuilderApp.#clearBossifyExcept(this.encounter, entry);

    entry.isBoss = makingBoss;
    if (!makingBoss) entry.bossifyTier = null;
    else {
      entry.minionify = false; // Boss/Elite/Minion are mutually exclusive
      entry.isElite = false;
    }
    this.render();
  }

  /**
   * Marks/unmarks an encounter entry as Elite — unlike Boss, not exclusive
   * ACROSS entries: any number of entries can be Elite at once (there's no
   * "only one encounter boss"-style narrative constraint here, just a
   * flat difficulty bump). Reuses the exact same scaling engine as Boss-ify
   * at a fixed "moderate" tier (see BOSSIFY_TIERS in bossify-scaling.js —
   * literally the midpoint between raw and high) instead of introducing a
   * second, separately-configured tier system: no dialog, no per-monster
   * tuning, just a toggle. Mutually exclusive with Boss and Minion on the
   * SAME entry, same pattern as those two already use with each other.
   */
  static #onToggleElite(event, target) {
    const entry = entryForTarget(this, target);
    if (!entry) return;
    entry.isElite = !entry.isElite;
    if (entry.isElite) {
      entry.isBoss = false;
      entry.bossifyTier = null;
      entry.minionify = false;
    }
    this.render();
  }

  /** Opens the Boss-ify preview dialog for this encounter entry — only shown for the entry currently marked isBoss (set by #onAutoFill or manually via #onToggleBoss). The dialog writes its chosen settings (bossifyTier + apply* flags) back onto the entry itself and re-renders this app when closed via Apply. */
  static #onOpenBossifyDialog(event, target) {
    const entry = entryForTarget(this, target);
    if (!entry) return;
    new BossifyDialog(entry, this).render({ force: true });
  }

  /** Reverts a previously Boss-ified world Actor to its pre-scaling stats via its bossifySnapshot flag, then re-renders so the Revert button disappears. */
  static async #onRevertBossify(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    await revertBossify(actor);
    this.render();
  }

  /** Marks/unmarks an encounter entry for Minion-ify — unlike Boss, not exclusive ACROSS entries: any number of entries can be minions at once. It IS mutually exclusive with Boss and Elite status on the SAME entry though — a monster can't be both, so marking it a minion steps it down from boss/elite if it currently is one. Applied at Create Combat, like Boss-ify. */
  static #onToggleMinionify(event, target) {
    const entry = entryForTarget(this, target);
    if (!entry) return;
    entry.minionify = !entry.minionify;
    if (entry.minionify && (entry.isBoss || entry.isElite)) {
      // Boss/Elite and Minion are mutually exclusive — becoming a minion
      // steps this entry down from boss/elite status.
      entry.isBoss = false;
      entry.bossifyTier = null;
      entry.isElite = false;
    }
    this.render();
  }

  /** Reverts a previously Minion-ified world Actor to its pre-scaling stats via its minionifySnapshot flag. */
  static async #onRevertMinionify(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    await revertMinionify(actor);
    this.render();
  }

  static async #onRevertCustomEnhancements(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    await revertCustomEnhancements(actor);
    this.render();
  }

  /**
   * Fills the REMAINING budget and slot count with auto-selected
   * monsters, without touching what's already been picked manually or
   * from a previous Auto-Fill click. Repeated clicks keep adding on top
   * of the current selection instead of starting over.
   *
   * Draws only from the same monster list currently shown in the browser
   * (search term + every dropdown filter: type, CR, size, subtype,
   * habitat) — so what the GM sees filtered on screen is exactly what
   * Auto-Fill is allowed to pick from, not the whole enabled compendium set.
   */
  static async #onAutoFill(event, target) {
    const budget = computeBudget(this.partyLevel, this.partySize, this.difficulty);
    const currentEntries = [...this.encounter.values()];
    const alreadySpent = currentEntries.reduce((sum, e) => sum + this.#getEffectiveXp(e) * e.count, 0);
    const alreadyCount = currentEntries.reduce((sum, e) => sum + e.count, 0);
    const remainingSlots = this.desiredCount - alreadyCount;

    if (remainingSlots <= 0) {
      this.autoFillWarning = `Already at ${alreadyCount} creature(s), which meets or exceeds the desired count of ${this.desiredCount}. Raise the count or remove some monsters first.`;
      this.render();
      return;
    }

    const pool = this.#getFilteredMonsters();

    if (this.compositionMode === "combatTypes") {
      if (COMBAT_TYPES.reduce((sum, type) => sum + (this.combatTypeDistribution[type] ?? 0), 0) > this.desiredCount) {
        this.autoFillWarning = "Frontline, Backline and Caster slots exceed the total Count. Adjust the distribution before filling.";
        this.render();
        return;
      }
      const classificationScope = [...pool, ...currentEntries.map((entry) => entry.monster)];
      await EncounterBuilderApp.#ensureCombatTypesComputed.call(this, classificationScope);
      const classifications = new Map(classificationScope.map((monster) => [monster.uuid, this.combatTypeData.get(monster.documentUuid ?? monster.uuid)]).filter(([, value]) => value));
      // Existing transformations (Minion, Lair, Elite) count at the same effective XP as the budget bar.
      const normalizedExisting = currentEntries.map((entry) => ({ ...entry, monster: { ...entry.monster, xp: this.#getEffectiveXp(entry) } }));
      const bossShare = game.settings.get("encounter-builder-2024", "bossBudgetSharePercent") / 100;
      const result = this.bossMode
        ? autoFillBossEncounterByCombatTypes(budget, this.desiredCount, pool, classifications, this.combatTypeDistribution, normalizedExisting, bossShare)
        : autoFillEncounterByCombatTypes(budget, this.desiredCount, pool, classifications, this.combatTypeDistribution, normalizedExisting);
      for (const entry of result.entries) {
        if (result.bossUuid && entry.monster.uuid === result.bossUuid) {
          entry.isBoss = true;
          entry.bossifyTier = null;
          EncounterBuilderApp.#clearBossifyExcept(this.encounter, entry);
        }
        const existing = [...this.encounter.values()].find((e) => e.monster.uuid === entry.monster.uuid && !e.isBoss && !e.isElite && !e.minionify && !hasCustomAdjustments(e.customAdjustments));
        const count = this.handoffLedger.adjustManual(entry.monster.uuid, entry.count, existing?.count ?? 0);
        if (existing) {
          existing.count = count;
          if (entry.isBoss) { existing.isBoss = true; existing.bossifyTier ??= null; }
        } else {
          entry.count = count;
          const key = this.encounter.has(entry.monster.uuid) ? crypto.randomUUID() : entry.monster.uuid;
          entry.entryId = key;
          this.encounter.set(key, entry);
        }
      }
      this.autoFillWarning = result.warning;
      this.render();
      return;
    }
    // Role constraints work in Boss Mode too — they just never apply to
    // the boss itself (picked purely by budget fit, same as plain Boss
    // Encounter); one Count slot always goes to the boss, and constraints
    // reserve from what's left for the supporting adds (see
    // #roleConstraintMaxFor and autoFillBossEncounterWithRoles). Whether
    // the constraint counts sum to more than the adds' available slots is
    // handled inside autoFillEncounterWithRoles/autoFillBossEncounterWithRoles
    // themselves (trims + warns) — not re-checked here, so this always
    // reflects the actual result even if the UI's own roleConstraintOverflow
    // warning was somehow stale.
    const roleConstraints = this.compositionMode === "legacyRoles" ? this.roleConstraints.filter((c) => c.count > 0) : [];

    // Make sure roleData actually covers THIS pool before relying on it —
    // see #ensureRolesComputed for why (switching filters after the last
    // "Compute Roles" click would otherwise silently starve every
    // constraint of candidates it never even looked at).
    if (roleConstraints.length > 0) {
      await EncounterBuilderApp.#ensureRolesComputed.call(this, pool);
    }

    // GM-tunable via the "Boss-ify / Minion-ify Values" settings menu
    // (bossBudgetSharePercent) — defaults to DEFAULT_BOSS_SHARE (75%).
    const bossShare = game.settings.get("encounter-builder-2024", "bossBudgetSharePercent") / 100;

    const result = this.bossMode
      ? roleConstraints.length > 0
        ? autoFillBossEncounterWithRoles(budget - alreadySpent, remainingSlots, pool, this.roleData, roleConstraints, null, bossShare)
        : autoFillBossEncounter(budget - alreadySpent, remainingSlots, pool, null, bossShare)
      : roleConstraints.length > 0
        ? autoFillEncounterWithRoles(budget - alreadySpent, remainingSlots, pool, this.roleData, roleConstraints, null)
        : autoFillEncounter(budget - alreadySpent, remainingSlots, pool, null);
    for (const entry of result.entries) {
      if (result.bossUuid && entry.monster.uuid === result.bossUuid) {
        entry.isBoss = true;
        entry.bossifyTier = null;
        // Auto-Fill's pick always wins — un-mark (and un-configure) any
        // entry the GM had marked/boss-ified before, so only one boss ever
        // exists and none of the others keep a stale tier around (see
        // #clearBossifyExcept).
        EncounterBuilderApp.#clearBossifyExcept(this.encounter, entry);
      }
      const existing = [...this.encounter.values()].find((e) => e.monster.uuid === entry.monster.uuid && !e.isBoss && !e.isElite && !e.minionify && !hasCustomAdjustments(e.customAdjustments));
      const count = this.handoffLedger.adjustManual(entry.monster.uuid, entry.count, existing?.count ?? 0);
      if (existing) {
        existing.count = count;
        if (entry.isBoss) {
          existing.isBoss = true;
          existing.bossifyTier ??= null;
        }
      } else {
        entry.count = count;
        const key = this.encounter.has(entry.monster.uuid) ? crypto.randomUUID() : entry.monster.uuid;
        entry.entryId = key;
        this.encounter.set(key, entry);
      }
    }
    this.autoFillWarning = result.warning;
    this.render();
  }

  /**
   * Clears the current encounter selection only — party config, compendium
   * selection, and filters are kept, since those usually stay the same
   * across multiple encounters in one session. Deliberately leaves
   * hoardPlan/individualTreasureResult alone, same as the Hoard tab
   * already did — the coin totals may end up rolled against a now-cleared
   * encounter, but clearing them automatically would also wipe out any
   * manually-added items, which aren't tied to the encounter at all.
   */
  static async #onReset(event, target) {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Reset Encounter" },
      content: "<p>Reset the entire encounter? This clears every monster in the list — party config and filters are kept.</p>",
    });
    if (!confirmed) return;

    this.encounter = new Map();
    this.handoffLedger.clear();
    this.assistantHandoff = null;
    this.autoFillWarning = null;
    this.render();
  }

  /**
   * Saves the current encounter list + party config as a named, world-scoped
   * preset (game.settings, not a Document) so any GM in this world can load
   * it back later — prepared content, not a personal tool preference like
   * the other client-scoped settings in this module. Only the monster's
   * uuid/count/scaling flags are stored, not a full snapshot of the monster
   * itself, so it always reflects whatever that compendium entry currently
   * looks like when loaded (see #onLoadPreset for what happens if it's gone
   * by then). Overwrites an existing preset of the same name rather than
   * creating a duplicate.
   *
   * The Treasure Hoard plan (this.hoardPlan) is included as-is when one
   * exists — it's already the same lightweight preview shape (coins,
   * gems/art, and a flat {uuid,name,img,rarity,count,source} item list) that
   * createLootActor() consumes, so a GM's hand-edited item selection (added
   * search results, tweaked rarity counts, adjusted coin values) survives
   * the round-trip exactly as left, not just whatever the tier table would
   * roll fresh. Omitted entirely if no hoard has been rolled yet for this
   * session, so old presets and encounters without a hoard don't carry a
   * meaningless null around.
   */
  static async #onSavePreset(event, target) {
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: "Save Encounter Preset" },
      content: `<div class="form-group"><label>Preset Name</label><input type="text" name="presetName" required autofocus /></div>`,
      ok: { label: "Save" },
    });
    const name = result?.presetName?.trim();
    if (!name) return;

    const snapshot = {
      name,
      partyLevel: this.partyLevel,
      partySize: this.partySize,
      difficulty: this.difficulty,
      compositionMode: this.compositionMode,
      combatTypeDistribution: { ...this.combatTypeDistribution },
      roleConstraints: this.roleConstraints.map(({ role, count }) => ({ role, count })),
      monsters: [...this.encounter.values()].map((e) => ({
        uuid: e.monster.uuid,
        entryId: e.entryId,
        count: e.count,
        inLair: e.inLair,
        isBoss: e.isBoss,
        bossifyTier: e.bossifyTier ?? null,
        isElite: e.isElite,
        minionify: e.minionify,
        applyAC: e.applyAC,
        applyHP: e.applyHP,
        applyAbilities: e.applyAbilities,
        applyDamageDice: e.applyDamageDice,
        customAdjustments: normalizeCustomAdjustments(e.customAdjustments),
      })),
    };
    if (this.hoardPlan) {
      snapshot.hoardPlan = this.hoardPlan;
      snapshot.hoardLootBasis = this.hoardLootBasis;
    }

    const presets = game.settings.get("encounter-builder-2024", "encounterPresets");
    const existingIndex = presets.findIndex((p) => p.name === name);
    if (existingIndex >= 0) presets[existingIndex] = snapshot;
    else presets.push(snapshot);
    await game.settings.set("encounter-builder-2024", "encounterPresets", presets);

    ui.notifications.info(`Encounter preset "${name}" saved${snapshot.hoardPlan ? " (including its Treasure Hoard)" : ""}.`);
    this.render();
  }

  /**
   * Loads a saved preset, replacing the current encounter list and party
   * config. Monsters are re-resolved by uuid against the currently loaded
   * monster index (only enabled compendiums) — any that can't be found
   * (compendium disabled, or the content itself removed since saving) are
   * silently dropped from the loaded list, with one warning summarizing how
   * many, same pattern as #onCreateCombat's failedMonsters handling.
   *
   * Reads `preset.monsters ?? preset.entries` and `preset.hoardPlan ??
   * preset.lootPlan` — both fields were renamed for clarity after the first
   * few presets already existed in the wild (`entries` didn't read as
   * obviously as "the monster list" in a raw settings dump, and `lootPlan`
   * collided in spirit with the separate "Loot" tab, which is Individual
   * Treasure, not the Hoard). The old key names are still read here so
   * presets saved before the rename keep loading correctly; new saves
   * always write the new names.
   */
  static #onLoadPreset(event, target) {
    const name = this.element.querySelector('[name="presetSelect"]')?.value;
    if (!name) {
      ui.notifications.warn("Select a preset to load first.");
      return;
    }
    const preset = game.settings.get("encounter-builder-2024", "encounterPresets").find((p) => p.name === name);
    if (!preset) return;

    this.partyLevel = preset.partyLevel;
    this.partySize = preset.partySize;
    this.difficulty = preset.difficulty;
    const composition = normalizeCompositionPreset(preset, this.desiredCount, Object.keys(ROLE_LABELS));
    this.compositionMode = composition.compositionMode;
    this.combatTypeDistribution = composition.combatTypeDistribution;
    this.roleConstraints = composition.roleConstraints;
    this.#clampRoleConstraintDraftCount();

    const monsterEntries = preset.monsters ?? preset.entries ?? [];
    const newEncounter = new Map();
    let missingCount = 0;
    for (const entry of monsterEntries) {
      const monster = this.monsterIndex.find((m) => m.uuid === entry.uuid);
      if (!monster) {
        missingCount++;
        continue;
      }
      const key = entry.entryId ?? (newEncounter.has(entry.uuid) ? crypto.randomUUID() : entry.uuid);
      newEncounter.set(key, {
        monster,
        entryId: key,
        count: entry.count,
        inLair: entry.inLair,
        isBoss: entry.isBoss,
        bossifyTier: entry.bossifyTier,
        isElite: entry.isElite,
        minionify: entry.minionify,
        applyAC: entry.applyAC,
        applyHP: entry.applyHP,
        applyAbilities: entry.applyAbilities,
        applyDamageDice: entry.applyDamageDice,
        customAdjustments: normalizeCustomAdjustments(entry.customAdjustments),
      });
    }
    this.encounter = newEncounter;
    this.handoffLedger.clear();
    this.assistantHandoff = null;
    // So the per-entry Boss checkbox/"Boss-ify…" button is actually visible
    // for a boss carried in from the preset, instead of silently applying
    // at Create Combat with no on-screen indication (bossMode only gates
    // display, not the Boss-ify logic itself).
    if (monsterEntries.some((e) => e.isBoss)) this.bossMode = true;
    this.autoFillWarning = null;

    // Older presets (saved before Treasure Hoard support was added) simply
    // won't have this field — leaves whatever hoard is currently on screen
    // alone rather than clearing it out from under the GM.
    const hoardPlan = preset.hoardPlan ?? preset.lootPlan;
    if (hoardPlan) {
      this.hoardPlan = hoardPlan;
      this.hoardLootBasis = preset.hoardLootBasis;
    }

    if (missingCount > 0) {
      ui.notifications.warn(
        `Preset "${name}" loaded, but ${missingCount} monster(s) could not be found (compendium disabled, or content removed) and were skipped.`
      );
    } else {
      ui.notifications.info(`Preset "${name}" loaded${hoardPlan ? " (including its Treasure Hoard)" : ""}.`);
    }
    this.render();
  }

  static async #onDeletePreset(event, target) {
    const name = this.element.querySelector('[name="presetSelect"]')?.value;
    if (!name) {
      ui.notifications.warn("Select a preset to delete first.");
      return;
    }
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Delete Preset" },
      content: `<p>Delete the preset "${name}"? This cannot be undone.</p>`,
    });
    if (!confirmed) return;

    const presets = game.settings.get("encounter-builder-2024", "encounterPresets").filter((p) => p.name !== name);
    await game.settings.set("encounter-builder-2024", "encounterPresets", presets);
    ui.notifications.info(`Preset "${name}" deleted.`);
    this.render();
  }

  /** Also reset automatically when the window is closed, so reopening starts clean even if the user forgot to click Reset. */
  async _onClose(options) {
    this.encounter = new Map();
    this.handoffLedger.clear();
    this.assistantHandoff = null;
    this.autoFillWarning = null;
    // Re-sync from the Party actor next time the app opens, in case
    // characters leveled up or the party roster changed while it was closed.
    this.#partyAutoSynced = false;
    this.#defaultsApplied = false;
    return super._onClose?.(options);
  }

  /**
   * Imports the selected monsters into the world (reusing a previous
   * import if the same compendium monster was already brought in before,
   * tracked via a flag), places tokens on the canvas in a spiral
   * formation around a point the GM clicks, and creates a Combat
   * encounter from those tokens.
   */
  static async #onCreateCombat(event, target) {
    if (this.encounter.size === 0) {
      ui.notifications.warn("Add at least one monster before creating a combat.");
      return;
    }

    const scene = canvas.scene ?? game.scenes.current;
    if (!scene) {
      ui.notifications.error("No active scene to place tokens on.");
      return;
    }

    const folder =
      game.folders.find((f) => f.type === "Actor" && f.name === "Encounter Builder") ??
      (await Folder.create({ name: "Encounter Builder", type: "Actor" }));

    const gridSize = scene.grid?.size ?? 100;
    const dims = scene.dimensions ?? { width: scene.width, height: scene.height };

    // Minimize the app so the GM can actually see and click the canvas.
    // Falls back gracefully if minimize() isn't available for some reason.
    try { await this.minimize?.(); } catch (err) { console.warn("Encounter Builder | minimize failed", err); }
    const dropPoint = await pickCanvasPoint(scene);
    try { await this.maximize?.(); } catch (err) { console.warn("Encounter Builder | maximize failed", err); }

    // Flatten { monster, count } into one entry per individual creature, so
    // the spiral positions map 1:1 onto tokens. Carries isBoss/bossifyTier/
    // isElite, minionify, and the apply* checkboxes along too, since
    // they're needed once actors are actually spawned below.
    const spawnList = [...this.encounter.values()].flatMap(
      ({ monster, count, isBoss, bossifyTier, isElite, minionify, applyAC, applyHP, applyAbilities, applyDamageDice, customAdjustments }) =>
        Array(count).fill({
          monster,
          isBoss: Boolean(isBoss),
          bossifyTier: bossifyTier ?? null,
          isElite: Boolean(isElite),
          minionify: Boolean(minionify),
          applyAC,
          applyHP,
          applyAbilities,
          applyDamageDice,
          customAdjustments: normalizeCustomAdjustments(customAdjustments),
        })
    );

    const positions = clampToSceneBounds(
      computeSpiralPositions(dropPoint.x, dropPoint.y, spawnList.length, gridSize),
      dims.width,
      dims.height
    );

    const tokenData = [];
    const failedMonsters = [];

    // Per-run cache for Boss-ify/Minion-ify Actor reuse: entry.monster.uuid
    // + the scaling params that fully determine the result (tier + apply*
    // flags for Boss-ify; nothing extra for Minion-ify, which only depends
    // on the source monster's CR) → the Actor already created for that exact
    // variant. Without this, "7 Goblin Minions" in one encounter would
    // import 7 separate identical Actors instead of one shared one. Reuse
    // is only ever cached when the resulting prototype token is UNLINKED
    // (actorLink === false, the dnd5e default for NPC statblocks) — linked
    // tokens share one HP pool with their Actor, so sharing an Actor across
    // multiple linked tokens would mean damaging one damages all of them.
    const scaledActorReuse = new Map();
    const variantKeyFor = (monster, shouldBossify, bossifyTier, shouldMinionify, applyAC, applyHP, applyAbilities, applyDamageDice, customAdjustments) => {
      const custom = hasCustomAdjustments(customAdjustments) ? JSON.stringify(normalizeCustomAdjustments(customAdjustments)) : "";
      if (shouldBossify) return `boss:${monster.uuid}:${bossifyTier}:${applyAC}:${applyHP}:${applyAbilities}:${applyDamageDice}:${custom}`;
      if (shouldMinionify) return `minion:${monster.uuid}:${custom}`;
      return custom ? `custom:${monster.uuid}:${custom}` : null;
    };

    for (let i = 0; i < spawnList.length; i++) {
      const { monster } = spawnList[i];
      // resolveEntryVariant() (bossify-scaling.js) resolves Elite down to
      // Boss-ify's "moderate" tier and fills in the apply* defaults — the
      // exact same resolution _prepareContext()'s Revert-button lookup
      // uses (via findVariantActor(), see monster-scaling.js), so the two
      // can never disagree about which Actor a given entry means.
      const { shouldBossify, tier: effectiveTier, applyAC: effectiveApplyAC, applyHP: effectiveApplyHP, applyAbilities: effectiveApplyAbilities, applyDamageDice: effectiveApplyDamageDice, shouldMinionify } =
        resolveEntryVariant(spawnList[i]);
      const variantKey = variantKeyFor(
        monster,
        shouldBossify,
        effectiveTier,
        shouldMinionify,
        effectiveApplyAC,
        effectiveApplyHP,
        effectiveApplyAbilities,
        effectiveApplyDamageDice,
        spawnList[i].customAdjustments
      );

      // Plain (non-Boss/Minion) entries keep the original lookup: any world
      // Actor imported from this same compendium monster, as long as it
      // isn't still carrying a scaling snapshot flag from an earlier
      // encounter — otherwise changing which monster is the boss (or
      // dropping Boss-ify/Minion-ify entirely) after a previous Create
      // Combat run could silently reuse that old, already-scaled Actor for
      // what's now supposed to be a plain, unscaled copy of the same
      // monster. Boss/Minion entries instead match the exact variant via
      // findVariantActor() (monster-scaling.js), first against this run's
      // own cache, then against any matching Actor left over from an
      // earlier Create Combat run.
      let worldActor = variantKey
        ? scaledActorReuse.get(variantKey) ??
          findVariantActor(monster.uuid, {
            shouldBossify,
            tier: effectiveTier,
            applyAC: effectiveApplyAC,
            applyHP: effectiveApplyHP,
            applyAbilities: effectiveApplyAbilities,
            applyDamageDice: effectiveApplyDamageDice,
            shouldMinionify,
            customAdjustments: spawnList[i].customAdjustments,
          })
        : game.actors.find(
            (a) =>
              a.getFlag("encounter-builder-2024", "sourceUuid") === monster.uuid &&
              !a.getFlag("encounter-builder-2024", "bossifySnapshot") &&
              !a.getFlag("encounter-builder-2024", "minionifySnapshot") &&
              !a.getFlag("encounter-builder-2024", "customEnhancementSnapshot")
          );

      if (!worldActor) {
        let sourceActor;
        try {
          sourceActor = await loadFullActor(monster.uuid);
        } catch (err) {
          console.warn(`Encounter Builder | failed to load monster "${monster.name}" (${monster.uuid})`, err);
        }
        if (!sourceActor) {
          failedMonsters.push(monster.name);
          continue;
        }
        const data = sourceActor.toObject();
        data.folder = folder.id;
        worldActor = await Actor.create(data);
        await worldActor.setFlag("encounter-builder-2024", "sourceUuid", monster.uuid);

        if (shouldBossify) {
          try {
            await bossifyActor(worldActor, effectiveTier, {
              applyAC: effectiveApplyAC,
              applyHP: effectiveApplyHP,
              applyAbilities: effectiveApplyAbilities,
              applyDamageDice: effectiveApplyDamageDice,
            });
            // Disambiguates this Actor from the plain version and from
            // other tiers in the "Encounter Builder" folder — tokens
            // themselves keep the plain monster.name (set below). Elite
            // and a manually-chosen Boss-ify "Moderate" tier are
            // mechanically identical (same fixed tier), so they
            // intentionally share this same "(Moderate)" name/Actor.
            await worldActor.update({ name: `${worldActor.name} (${BOSSIFY_TIERS[effectiveTier]?.label ?? effectiveTier})` });
          } catch (err) {
            // bossifyActor already reports failures to the user itself —
            // don't abort the rest of the encounter over one boss-ify error.
            console.warn(`Encounter Builder | Boss-ify failed for "${worldActor.name}"`, err);
          }
        }

        if (shouldMinionify) {
          try {
            await minionifyActor(worldActor);
            await worldActor.update({ name: `${worldActor.name} (Minion)` });
          } catch (err) {
            console.warn(`Encounter Builder | Minion-ify failed for "${worldActor.name}"`, err);
          }
        }

        // Global HP mode: only for freshly-created, plain (non-Boss/Minion)
        // actors — Boss-ify and Minion-ify already fully determine HP
        // themselves, and this would otherwise immediately overwrite their
        // work with a fresh minroll/maxroll computed from the ORIGINAL
        // hp.formula, undoing whatever they just set.
        if (this.encounterHpMode !== "raw" && !shouldBossify && !shouldMinionify) {
          try {
            await scaleEncounterHp(worldActor, this.encounterHpMode);
          } catch (err) {
            console.warn(`Encounter Builder | Encounter HP scaling failed for "${worldActor.name}"`, err);
          }
        }

        if (hasCustomAdjustments(spawnList[i].customAdjustments)) {
          try {
            await enhanceActor(worldActor, spawnList[i].customAdjustments);
          } catch (err) {
            console.warn(`Encounter Builder | Custom enhancement failed for "${worldActor.name}"`, err);
          }
        }

        if (variantKey) {
          if (worldActor.prototypeToken.actorLink) {
            console.warn(
              `Encounter Builder | "${worldActor.name}" uses a linked prototype token — skipping Actor reuse for repeated Boss-ify/Minion-ify entries of this monster to avoid a shared HP pool.`
            );
          } else {
            scaledActorReuse.set(variantKey, worldActor);
          }
        }
      }

      const proto = worldActor.prototypeToken.toObject();
      const pos = positions[i];

      // Wildcard token art (texture.src literally "flameskull-*.webp",
      // randomImg: true) is normally resolved to one real matching file by
      // Foundry's own Actor#getTokenDocument() — the code path the core
      // sidebar's drag-and-drop uses. We build tokenData ourselves from the
      // raw prototypeToken instead (to control x/y/name for the spiral
      // layout), which skips that resolution entirely, so the literal "*"
      // path gets used as-is and 404s. Resolve it the same way here.
      if (proto.randomImg) {
        try {
          const images = await worldActor.getTokenImages();
          if (images.length > 0) proto.texture.src = images[Math.floor(Math.random() * images.length)];
        } catch (err) {
          console.warn(`Encounter Builder | wildcard token image resolution failed for "${worldActor.name}"`, err);
        }
      }

      // Some compendium monsters ship with a portrait (actor.img) but no
      // dedicated token art — prototypeToken.texture.src comes back empty
      // or as Foundry's generic mystery-man placeholder. Fall back to the
      // actor's portrait so the token isn't blank. This does NOT help if
      // texture.src points to a specific file that's just missing/broken
      // (a genuinely missing asset in that compendium's content) — that
      // case needs fixing at the source, not here.
      const tokenTexture =
        !proto.texture?.src || proto.texture.src === "icons/svg/mystery-man.svg"
          ? { ...proto.texture, src: worldActor.img }
          : proto.texture;

      tokenData.push({
        ...proto,
        texture: tokenTexture,
        actorId: worldActor.id,
        x: pos.x - (proto.width * gridSize) / 2,
        y: pos.y - (proto.height * gridSize) / 2,
        name: spawnList.filter((s) => s.monster === monster).length > 1 ? `${monster.name}` : proto.name,
      });
    }

    if (tokenData.length === 0) {
      ui.notifications.error("Could not load any of the selected monsters.");
      return;
    }

    const createdTokens = await scene.createEmbeddedDocuments("Token", tokenData);

    const combat = await Combat.create({ scene: scene.id });
    await combat.createEmbeddedDocuments(
      "Combatant",
      createdTokens.map((t) => ({ tokenId: t.id, sceneId: scene.id }))
    );

    ui.notifications.info(`Encounter created: ${createdTokens.length} token(s) placed and added to combat.`);
    if (failedMonsters.length > 0) {
      ui.notifications.warn(
        `${failedMonsters.length} monster instance(s) could not be loaded and were skipped: ${[...new Set(failedMonsters)].join(", ")}`
      );
    }
  }

  /**
   * Footer "Place Loot" button — dispatches based on the active tab,
   * since the two loot tabs produce different Actors from different
   * state (a full Treasure Hoard plan vs. a per-creature Individual
   * Treasure roll).
   */
  static async #onGenerateLoot(event, target) {
    if (this.activeTab === "loot") return EncounterBuilderApp.#generateIndividualTreasureActor.call(this);
    return EncounterBuilderApp.#generateHoardActor.call(this);
  }

  /**
   * Rolls a fresh Hoard suggestion using whichever basis is currently
   * selected — the RAW party-level/tier tables (default), or the
   * homebrew smoothed per-level table if the GM picked a specific level
   * from the "Loot Basis" dropdown. Shared by the explicit "Roll
   * Suggested Loot" button and the auto-roll fallback in
   * #generateHoardActor, so both always agree on which basis to use.
   */
  #rollHoardPlan() {
    if (this.hoardLootBasis === "auto") {
      return suggestLootPlan(this.partyLevel, this.#getEnabledLootCollections());
    }
    return suggestSmoothedLootPlan(Number(this.hoardLootBasis), this.#getEnabledLootCollections());
  }

  /**
   * Generates a treasure hoard based on the party's level (not the
   * monsters' CR — ties loot to what the party can actually use,
   * matching the DMG's per-character budget philosophy elsewhere in
   * this module), and places it as a hidden, non-combat token.
   */
  static async #generateHoardActor() {
    // If the GM never visited the Treasure Hoard tab / never rolled a
    // suggestion, roll one now automatically rather than generating an
    // empty hoard. If a plan already exists (including a manually-built
    // empty one from #ensureHoardPlan) it's left as-is — auto-rolling on
    // top of it would silently overwrite whatever the GM already edited.
    if (!this.hoardPlan) this.hoardPlan = await this.#rollHoardPlan();

    const { coins, gemsOrArt, items } = this.hoardPlan;
    const hasCoins = Object.values(coins).some((v) => v > 0);
    const hasGemsOrArt = (gemsOrArt?.count ?? 0) > 0;
    if (!hasCoins && !hasGemsOrArt && items.length === 0) {
      ui.notifications.warn("Nothing to generate — roll Suggested Loot or add at least one item first.");
      return;
    }

    try { await this.minimize?.(); } catch (err) { console.warn("Encounter Builder | minimize failed", err); }
    await createLootActor(this.hoardPlan, `Treasure Hoard (CR ${this.partyLevel})`);
    try { await this.maximize?.(); } catch (err) { console.warn("Encounter Builder | maximize failed", err); }

    if (this.hoardPlan.confidence === "approximate") {
      ui.notifications.warn(
        `Loot generated using an APPROXIMATE table (tier ${this.hoardPlan.tier}) — double-check against your DMG for high-level treasure.`
      );
    } else {
      ui.notifications.info("Loot generated, placed as a hidden token — not added to combat.");
    }
  }

  /**
   * Generates Individual Treasure — one roll per creature currently
   * selected in the Encounter tab, summed into a single purse, plus any
   * items manually added on the Loot tab — and places it as a hidden,
   * non-combat token. Reuses createLootActor with an empty gemsOrArt
   * payload since Individual Treasure never rolls gems/art itself.
   */
  static async #generateIndividualTreasureActor() {
    if (!this.individualTreasureResult) {
      this.individualTreasureResult = { ...EncounterBuilderApp.#rollIndividualTreasure.call(this), items: [] };
    }

    const { coins, rolledCount, items } = this.individualTreasureResult;
    const hasCoins = Object.values(coins).some((v) => v > 0);
    if (!hasCoins && items.length === 0) {
      ui.notifications.warn("Nothing to generate — roll Individual Treasure or add at least one item first.");
      return;
    }

    const actorName = `Loot (${rolledCount} creature${rolledCount === 1 ? "" : "s"})`;

    try { await this.minimize?.(); } catch (err) { console.warn("Encounter Builder | minimize failed", err); }
    await createLootActor({ coins, gemsOrArt: { type: "none", count: 0 }, items }, actorName);
    try { await this.maximize?.(); } catch (err) { console.warn("Encounter Builder | maximize failed", err); }

    ui.notifications.info("Individual treasure generated, placed as a hidden token — not added to combat.");
    this.render();
  }

  static async #onToggleLootCompendium(event, target) {
    const collection = target.dataset.collection;
    const entry = this.lootCompendiums.find((c) => c.collection === collection);
    if (entry) entry.enabled = !entry.enabled;
    this.#persistLootCompendiumSelection();
    await this.#refreshLootItemIndex();
    this.render();
  }

  /** Cascades EXACTLY the checkbox's new checked state to every pack in the group — see #onToggleCompendiumGroup for why. */
  static async #onToggleLootGroup(event, target) {
    const groupKey = target.dataset.group;
    const groupPacks = this.lootCompendiums.filter((c) => c.groupKey === groupKey);
    for (const pack of groupPacks) pack.enabled = target.checked;
    this.#persistLootCompendiumSelection();
    await this.#refreshLootItemIndex();
    this.render();
  }

  static #onSwitchTab(event, target) {
    this.activeTab = target.dataset.tab;
    this.render();
  }

  /** Rolls a fresh starting point (RAW tier, or the homebrew smoothed level table if selected) — coins, gems/art, AND resolved items, all previewed immediately. */
  static async #onRollHoard(event, target) {
    this.hoardPlan = await this.#rollHoardPlan();
    this.render();
  }

  /** Re-rolls just the magic items using whatever rarity counts are currently in the boxes, keeping manually-added items untouched. */
  static async #onRerollHoard(event, target) {
    if (!this.hoardPlan) {
      ui.notifications.warn('Click "Roll Suggested Loot" first.');
      return;
    }
    this.hoardPlan.items = await rerollMagicItems(this.hoardPlan, this.#getEnabledLootCollections());
    this.render();
  }

  /** Rolls Individual Treasure once per creature currently selected in the Encounter tab and sums it into one purse — shared by the explicit button below and the auto-roll fallback in #generateIndividualTreasureActor. */
  static #rollIndividualTreasure() {
    const entries = [...this.encounter.values()].map((e) => ({ cr: e.monster.cr ?? 0, count: e.count }));
    return rollIndividualTreasureForEncounter(entries);
  }

  /** Rerolls just the coin total — any manually-added items are kept, mirroring how Reroll Magic Items on the Hoard tab leaves manual items untouched. */
  static #onRollIndividualTreasure(event, target) {
    const existingItems = this.individualTreasureResult?.items ?? [];
    const rolled = EncounterBuilderApp.#rollIndividualTreasure.call(this);
    this.individualTreasureResult = { ...rolled, items: existingItems };
    this.render();
  }

  /** Captures the current scroll position of a container so it can be restored after the next render (a full render replaces the DOM, which otherwise snaps every scrollable panel back to the top). */
  #captureScroll(selector) {
    const el = this.element?.querySelector(selector);
    if (el) this._pendingScrollRestore = { selector, top: el.scrollTop };
  }

  /** Ensures individualTreasureResult exists (zero coins, no items, 0 rolled) so the Loot tab's coin/item inputs work even before the GM has explicitly rolled. */
  #ensureIndividualTreasureResult() {
    if (!this.individualTreasureResult) {
      this.individualTreasureResult = { coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, rolledCount: 0, items: [] };
    }
    return this.individualTreasureResult;
  }

  /** Ensures hoardPlan exists (zero coins/gems, no items, no tier yet) so the Hoard tab's coin/gems/rarity/item inputs work even before the GM has clicked "Roll Suggested Loot". */
  #ensureHoardPlan() {
    if (!this.hoardPlan) {
      this.hoardPlan = {
        tier: null,
        confidence: null,
        coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
        gemsOrArt: { type: "none", count: 0, unitValue: 0 },
        rarityCounts: Object.fromEntries(RARITY_TIERS.map((r) => [r, 0])),
        items: [],
      };
    }
    return this.hoardPlan;
  }

  /**
   * Returns the items array that addLootItem/removeLootItem/deleteLootItem
   * should mutate for whichever tab is active — the Treasure Hoard plan's
   * items, or the Individual Treasure result's items.
   */
  #getActiveLootItemsContainer() {
    return this.activeTab === "loot" ? this.#ensureIndividualTreasureResult() : this.#ensureHoardPlan();
  }

  /**
   * Shared by two different call sites with different semantics, told
   * apart by which data attribute is present:
   * - From the browsable item list (data-uuid only): merge into an
   *   existing PLAIN (non-customized) stack of the same compendium item,
   *   or create a new one. Never merges into a customized entry — a
   *   fresh "+1" from the browser shouldn't silently inflate someone's
   *   already-customized magic item's count.
   * - From a plan-list row's own "+" button (data-key): bump that EXACT
   *   entry's count, customized or not — every entry (see
   *   #onCustomizeLootItem) has a stable `key` distinct from its `uuid`
   *   precisely so multiple entries can share a source item without
   *   colliding here.
   */
  static #onAddLootItem(event, target) {
    const container = this.#getActiveLootItemsContainer();
    if (!container) return;
    this.#captureScroll(".loot-plan-column");

    if (target.dataset.key) {
      const existing = container.items.find((i) => (i.key ?? i.uuid) === target.dataset.key);
      if (existing) existing.count += 1;
    } else {
      const uuid = target.dataset.uuid;
      const item = this.lootItemIndex.find((i) => i.uuid === uuid);
      if (!item) return;
      const existing = container.items.find((i) => i.uuid === uuid && !i.customization);
      if (existing) existing.count += 1;
      else {
        container.items.push({
          key: foundry.utils.randomID(),
          uuid: item.uuid,
          name: item.name,
          img: item.img,
          rarity: item.rarity,
          category: item.category,
          count: 1,
          source: "manual",
        });
      }
    }
    this.render();
  }

  /** Opens the item's own sheet (description, stats, etc.) so the GM can preview it before deciding whether to add it — read-only for locked compendium items, same as opening any other compendium document in Foundry. Always shows the ORIGINAL compendium item, even for a customized plan entry — there's no sheet for the not-yet-materialized customized version. */
  static async #onViewLootItem(event, target) {
    const item = await fromUuid(target.dataset.uuid);
    if (!item) {
      ui.notifications.warn("Could not load that item.");
      return;
    }
    item.sheet.render(true);
  }

  /** Targets by `key` (falling back to `uuid` for plan entries saved before that field existed) — see #onAddLootItem for why key-based targeting matters once customized entries can share a uuid with a plain stack. */
  static #onRemoveLootItem(event, target) {
    const key = target.dataset.key;
    const container = this.#getActiveLootItemsContainer();
    if (!container) return;
    const existing = container.items.find((i) => (i.key ?? i.uuid) === key);
    if (!existing) return;
    this.#captureScroll(".loot-plan-column");
    existing.count -= 1;
    if (existing.count <= 0) {
      container.items = container.items.filter((i) => (i.key ?? i.uuid) !== key);
    }
    this.render();
  }

  static #onDeleteLootItem(event, target) {
    const key = target.dataset.key;
    const container = this.#getActiveLootItemsContainer();
    if (!container) return;
    this.#captureScroll(".loot-plan-column");
    container.items = container.items.filter((i) => (i.key ?? i.uuid) !== key);
    this.render();
  }

  /**
   * Opens the Customize Item dialog for a loot-plan entry — homebrew
   * name/magic-bonus/extra-damage-type, written back onto the plan entry
   * (not the real Item, which doesn't exist yet). See item-customize-
   * dialog.js for the split-one-copy-off-the-stack behavior when count > 1.
   */
  static #onCustomizeLootItem(event, target) {
    const key = target.dataset.key;
    const container = this.#getActiveLootItemsContainer();
    if (!container) return;
    const entry = container.items.find((i) => (i.key ?? i.uuid) === key);
    if (!entry) return;
    new ItemCustomizeDialog(entry, container, this).render({ force: true });
  }

  /** Re-rolls a single Treasure Hoard item entry in place (same rarity, fresh pick) — a targeted alternative to "Reroll Magic Items", which replaces every rolled entry at once. Individual Treasure has no rolled magic items (coins only), so this action only ever fires from the Hoard tab's item list. */
  static async #onRerollItem(event, target) {
    const container = this.#getActiveLootItemsContainer();
    if (!container) return;
    this.#captureScroll(".loot-plan-column");
    container.items = await rerollSingleItem(container, target.dataset.key, this.#getEnabledLootCollections());
    this.render();
  }
}
