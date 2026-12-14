import { z } from "zod";
import { Activity, ActivityFailure } from "@barry-rocks/sdk/workflows";

export const BacklogSnapshotSchema = z.object({
  team: z.string().optional(),
  project: z.string().optional(),
  ticket_count: z.number().int(),
  tickets: z.unknown(),
  statuses: z.unknown().optional(),
  labels: z.unknown().optional(),
});

export const ProposedUpdateSchema = z.object({
  identifier: z.string().describe("Ticket identifier (e.g. BAR-123)"),
  status: z.string().optional().describe("Proposed new status name"),
  priority: z.number().int().min(0).max(4).optional().describe("0=none, 1=urgent, 2=high, 3=medium, 4=low"),
  label: z.string().optional().describe("Proposed label name"),
  assignee: z.string().optional().describe("Proposed assignee name"),
  comment: z.string().optional().describe("Optional markdown comment to post on the ticket"),
  reason: z.string().describe("Why this update is proposed"),
});

export const GroomingProposalSchema = z.object({
  duplicates: z.array(
    z.object({
      primary: z.string(),
      duplicate: z.string(),
      reason: z.string(),
    }),
  ),
  stale_issues: z.array(
    z.object({
      identifier: z.string(),
      title: z.string(),
      reason: z.string(),
    }),
  ),
  proposed_updates: z.array(ProposedUpdateSchema),
  summary: z.string(),
});

export const AppliedUpdateResultSchema = z.object({
  identifier: z.string(),
  ok: z.boolean(),
  updated_fields: z.boolean(),
  commented: z.boolean(),
  error: z.string().optional(),
});

export const fetchBacklog = Activity({
  name: "fetch-backlog",
  description:
    "Deterministically fetch open Linear backlog tickets (and optional team statuses/labels) via linear:ticket_list.",
  input: z.object({
    team: z.string().optional().describe("Team key (e.g. BAR)"),
    project: z.string().optional().describe("Filter by project name"),
    status: z.string().optional().describe("Filter by status name"),
    label: z.string().optional().describe("Filter by label name"),
    limit: z.number().int().min(1).max(100).optional().describe("Max tickets to fetch (default: 50)"),
  }),
  output: BacklogSnapshotSchema,
  effect: "repeatable",
  timeout: "2m",
  requires: {
    tools: ["linear:ticket_list", "linear:ticket_list_statuses", "linear:ticket_list_labels"],
  },
  run: async ({ team, project, status, label, limit }, context) => {
    const linearTools = context.tools.linear;
    if (!linearTools || typeof linearTools.ticket_list !== "function") {
      throw new ActivityFailure("Tool linear:ticket_list is not permitted", "ToolNotPermitted");
    }

    const listResult = (await linearTools.ticket_list({
      ...(team !== undefined ? { team } : {}),
      ...(project !== undefined ? { project } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(label !== undefined ? { label } : {}),
      limit: limit ?? 50,
      include_completed: false,
    })) as { count?: number; tickets?: unknown[] };

    let statuses: unknown = undefined;
    if (team && typeof linearTools.ticket_list_statuses === "function") {
      try {
        statuses = await linearTools.ticket_list_statuses({ team });
      } catch {
        // Optional metadata; continue without blocking backlog fetch.
      }
    }

    let labels: unknown = undefined;
    if (typeof linearTools.ticket_list_labels === "function") {
      try {
        labels = await linearTools.ticket_list_labels({
          ...(team !== undefined ? { team } : {}),
        });
      } catch {
        // Optional metadata; continue without blocking backlog fetch.
      }
    }

    const tickets = Array.isArray(listResult?.tickets) ? listResult.tickets : [];
    const ticketCount = typeof listResult?.count === "number" ? listResult.count : tickets.length;

    return {
      ...(team !== undefined ? { team } : {}),
      ...(project !== undefined ? { project } : {}),
      ticket_count: ticketCount,
      tickets,
      ...(statuses !== undefined ? { statuses } : {}),
      ...(labels !== undefined ? { labels } : {}),
    };
  },
});

export const proposeGrooming = Activity({
  name: "propose-grooming",
  description:
    "Analyze fetched Linear backlog tickets to identify duplicates, stale issues, and concrete proposed updates.",
  input: z.object({
    snapshot: BacklogSnapshotSchema,
  }),
  output: GroomingProposalSchema,
  effect: "repeatable",
  timeout: "10m",
  agent: {
    instructions: "./briefs/groom-backlog.md",
    context: [],
  },
});

export const applyUpdates = Activity({
  name: "apply-updates",
  description:
    "Deterministically apply approved grooming updates to Linear via linear:ticket_update and linear:ticket_add_comment.",
  input: z.object({
    updates: z.array(ProposedUpdateSchema),
  }),
  output: z.object({
    attempted: z.number().int(),
    succeeded: z.number().int(),
    failed: z.number().int(),
    results: z.array(AppliedUpdateResultSchema),
  }),
  effect: "non-repeatable",
  timeout: "5m",
  requires: { tools: ["linear:ticket_update", "linear:ticket_add_comment"] },
  run: async ({ updates }, context) => {
    const linearTools = context.tools.linear;
    if (
      !linearTools ||
      typeof linearTools.ticket_update !== "function" ||
      typeof linearTools.ticket_add_comment !== "function"
    ) {
      throw new ActivityFailure(
        "Tools linear:ticket_update and linear:ticket_add_comment are not permitted",
        "ToolNotPermitted",
      );
    }

    const results: Array<z.output<typeof AppliedUpdateResultSchema>> = [];
    for (const update of updates) {
      let updatedFields = false;
      let commented = false;
      try {
        const hasFieldChanges =
          update.status !== undefined ||
          update.priority !== undefined ||
          update.label !== undefined ||
          update.assignee !== undefined;

        if (hasFieldChanges) {
          await linearTools.ticket_update({
            identifier: update.identifier,
            ...(update.status !== undefined ? { status: update.status } : {}),
            ...(update.priority !== undefined ? { priority: update.priority } : {}),
            ...(update.label !== undefined ? { label: update.label } : {}),
            ...(update.assignee !== undefined ? { assignee: update.assignee } : {}),
          });
          updatedFields = true;
        }

        if (update.comment) {
          await linearTools.ticket_add_comment({
            identifier: update.identifier,
            body: update.comment,
          });
          commented = true;
        }

        results.push({
          identifier: update.identifier,
          ok: true,
          updated_fields: updatedFields,
          commented,
        });
      } catch (err) {
        results.push({
          identifier: update.identifier,
          ok: false,
          updated_fields: updatedFields,
          commented,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const succeeded = results.filter((r) => r.ok).length;
    return {
      attempted: results.length,
      succeeded,
      failed: results.length - succeeded,
      results,
    };
  },
});
