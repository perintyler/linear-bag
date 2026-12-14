import { z } from "zod";
import { Workflow, activitiesFrom, humanDecision } from "@barry-rocks/sdk/workflows";
import type * as activities from "./activities.js";

const activity = activitiesFrom<typeof activities>();

const ProposedUpdateSchema = z.object({
  identifier: z.string(),
  status: z.string().optional(),
  priority: z.number().int().min(0).max(4).optional(),
  label: z.string().optional(),
  assignee: z.string().optional(),
  comment: z.string().optional(),
  reason: z.string(),
});

const AppliedUpdateResultSchema = z.object({
  identifier: z.string(),
  ok: z.boolean(),
  updated_fields: z.boolean(),
  commented: z.boolean(),
  error: z.string().optional(),
});

export const groomBacklog = Workflow({
  name: "groom-backlog",
  description:
    "Fetch open Linear backlog tickets, propose deduplication/stale-issue cleanup updates, and optionally pause for human approval before applying changes.",
  input: z.object({
    team: z.string().optional().describe("Team key (e.g. BAR)"),
    project: z.string().optional().describe("Filter by project name"),
    status: z.string().optional().describe("Filter by status name"),
    label: z.string().optional().describe("Filter by label name"),
    limit: z.number().int().min(1).max(100).optional().describe("Max tickets to inspect (default: 50)"),
    apply: z
      .boolean()
      .optional()
      .describe("When true, pause for human approval to apply proposed updates to Linear (default: false)"),
  }),
  output: z.object({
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
    decision: z.enum(["dry-run", "apply", "skip"]),
    applied: z.boolean(),
    applied_summary: z
      .object({
        attempted: z.number().int(),
        succeeded: z.number().int(),
        failed: z.number().int(),
        results: z.array(AppliedUpdateResultSchema),
      })
      .optional(),
  }),
  uses: ["fetch-backlog", "propose-grooming", "apply-updates"],
  slashCommand: true,
  *run(input) {
    const snapshot = yield* activity("fetch-backlog", {
      ...(input.team !== undefined ? { team: input.team } : {}),
      ...(input.project !== undefined ? { project: input.project } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    const proposal = yield* activity("propose-grooming", { snapshot });

    if (input.apply !== true || proposal.proposed_updates.length === 0) {
      return {
        ...proposal,
        decision: "dry-run" as const,
        applied: false,
      };
    }

    const preview = proposal.proposed_updates
      .slice(0, 10)
      .map((u) => `- ${u.identifier}: ${u.reason}`)
      .join("\n");
    const more =
      proposal.proposed_updates.length > 10
        ? `\n...and ${proposal.proposed_updates.length - 10} more update(s).`
        : "";

    const response = yield* humanDecision("confirm-grooming-updates", {
      prompt: `Apply ${proposal.proposed_updates.length} proposed Linear backlog update(s)? (default: skip)\n\n${preview}${more}`,
      options: [
        { id: "skip", label: "Skip — keep proposal read-only" },
        { id: "apply", label: `Apply ${proposal.proposed_updates.length} update(s) to Linear` },
      ],
    });

    const selected =
      response && typeof response === "object" && !Array.isArray(response) && typeof response.option_id === "string"
        ? response.option_id
        : typeof response === "string"
          ? response
          : "skip";

    if (selected !== "apply") {
      return {
        ...proposal,
        decision: "skip" as const,
        applied: false,
      };
    }

    const applied_summary = yield* activity("apply-updates", {
      updates: proposal.proposed_updates,
    });

    return {
      ...proposal,
      decision: "apply" as const,
      applied: true,
      applied_summary,
    };
  },
});
