// The one shared layer every tool's output passes through before it reaches Claude.
import * as configStore from "./config.js";
import * as people from "./people.js";

const GENERIC_WARNING =
  "Privacy masking config problem. Showing everything masked until this is fixed.";

// Built once per tool call, for the budget being used.
export function loadMaskContext(budgetKey, realAccountIds) {
  const cfg = configStore.load();
  const peopleStore = people.load(); // throws SafeError on a corrupt map; never falls back to real data
  const budgetCfg = cfg.ok ? cfg.data.budgets[budgetKey] : undefined;
  const maskedIds = new Set(budgetCfg?.maskedAccountIds ?? []);
  const missingConfigured = [...maskedIds].some((id) => !realAccountIds.has(id));
  const failSafe = !cfg.ok || missingConfigured;
  const accountAliases = failSafe ? {} : (budgetCfg?.accountAliases ?? {});
  const categoryAliases = failSafe ? {} : (budgetCfg?.categoryAliases ?? {});
  const groupAliases = failSafe ? {} : (budgetCfg?.groupAliases ?? {});
  const isMasked = (accountId) => failSafe || maskedIds.has(accountId);

  return {
    failSafe,
    warning: failSafe ? GENERIC_WARNING : undefined,
    isMasked,
    displayAccount: (id, real) => accountAliases[id] ?? real,
    displayCategory: (id, real) => categoryAliases[id] ?? real,
    displayGroup: (id, real) => groupAliases[id] ?? real,
    // { text, omitNotes } for a payee shown on a transaction belonging to `accountId`.
    async displayPayee(accountId, real) {
      if (!real) return { text: real, omitNotes: false };
      const entry = people.lookup(peopleStore, real);
      if (entry?.isBusiness) return { text: real, omitNotes: false };
      if (entry) return { text: entry.alias, omitNotes: true };
      if (!isMasked(accountId)) return { text: real, omitNotes: false };
      const assigned = await people.assignAlias(real);
      // Keeps the rest of this same batch consistent: a payee first aliased here, in a masked
      // account, must already show as aliased if it also appears later in an unmasked one.
      peopleStore.people[people.normalizeName(real)] = assigned;
      return { text: assigned.alias, omitNotes: true };
    },
  };
}
