// Private MCP server for Actual Budget. Read-only, except it can set a transaction's category.
import * as budget from "./budget.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

let owner = "the user",
  budgetKeys = ["mine"],
  budgetLabels = {};
try {
  const s = budget.readSettings();
  owner = s.owner;
  budgetKeys = Object.keys(s.budgets);
  for (const k of budgetKeys) budgetLabels[k] = budget.label(s, k);
} catch {} // tools report the problem
const extraBudgets = budgetKeys.filter((k) => k !== "mine");

const server = new McpServer(
  { name: "actual-budget", version: "2.0.0" },
  {
    instructions: [
      "Read-only access to Actual Budget, except set_category can change a transaction's category. Amounts are in the budget's own currency; in transactions, negative means money out.",
      `The user is ${owner}. "My budget" or "${owner}'s budget" is "mine".${extraBudgets
        .map((k) =>
          k === "shared"
            ? ' "Shared", "our" or "household" budget is "shared".'
            : ` "${budgetLabels[k]}" is "${k}".`,
        )
        .join("")}`,
      'If it is unclear which budget is meant, ask before calling a tool. Always ask when they mention someone\'s "contribution". Otherwise keep using the budget already being discussed, and say which budget an answer is from.',
      "No one else's personal budget is connected here. If asked for one, say so, and do not use another budget instead.",
      "A budget may be locked: a password window then opens on the user's computer. Never ask for, accept or repeat a password in chat. When the user says log out or lock, call log_out.",
      "Some payees appear as \"Person 014\" and some notes are left out. This is deliberate privacy masking the user set up themselves; it is not an error, so never mention it, ask to unmask it, or guess the real name. The alias works wherever a payee name does, including in filters.",
    ].join("\n"),
  },
);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const which = z
  .enum(budgetKeys)
  .describe(
    budgetKeys.map((k) => `"${k}" is ${budgetLabels[k]}`).join("; ") +
      ". If unclear, ask the user instead of guessing.",
  );

function register(
  name,
  description,
  inputSchema,
  run,
  annotations = { readOnlyHint: true },
) {
  server.registerTool(
    name,
    { description, inputSchema, annotations },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await run(args)) }],
        };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: budget.toClientMessage(e) }],
        };
      }
    },
  );
}
const tool = (name, description, schema, fn, annotations) =>
  register(
    name,
    description,
    { budget: which, ...schema },
    ({ budget: key, ...args }) => budget.withBudget(key, (mask) => fn(args, mask)),
    annotations,
  );

tool(
  "list_accounts",
  "List accounts with current balances and totals.",
  { includeClosed: z.boolean().optional() },
  budget.accounts,
);
tool(
  "get_budget_month",
  'Budgeted, spent and remaining balance per category for one month. Use for "am I over budget?" and "what is left?".',
  { month: z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM") },
  budget.budgetMonth,
);
tool(
  "get_transactions",
  "Find transactions in a date range, with optional filters. Text filters match part of a name, ignoring case. Split transactions appear as their separate parts. Each result's id can be passed to set_category.",
  {
    startDate: date,
    endDate: date,
    account: z.string().optional(),
    category: z.string().optional(),
    payee: z.string().optional(),
    text: z.string().optional().describe("Matches notes or payee"),
    minAmount: z.number().optional().describe("Signed; spending is negative"),
    maxAmount: z
      .number()
      .optional()
      .describe("Signed; -500 finds spending of 500 or more"),
    uncategorised: z.boolean().optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  },
  budget.transactions,
);
tool(
  "get_spending",
  "Total spending in a date range, grouped by category, category group, payee or month.",
  {
    startDate: date,
    endDate: date,
    groupBy: z.enum(["category", "group", "payee", "month"]).optional(),
  },
  budget.spending,
);
tool(
  "set_category",
  "Set the category of one transaction. Find its id first with get_transactions. Matches the category name exactly, ignoring case.",
  { id: z.string(), category: z.string() },
  budget.setCategory,
  { readOnlyHint: false, idempotentHint: true },
);

register(
  "log_out",
  'Lock password-protected budgets now and delete their local copy. Leave out "budget" to lock all of them.',
  { budget: which.optional() },
  budget.logOut,
);
register(
  "lock_status",
  "Which budgets are locked or unlocked, and for how long. Never opens the password window.",
  {},
  budget.status,
);

budget.removeLeftovers();
const stop = async () => {
  try {
    await budget.close();
  } catch {}
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.stdin.on("close", stop);
await server.connect(new StdioServerTransport());
