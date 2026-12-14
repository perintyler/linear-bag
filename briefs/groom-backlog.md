# Groom Linear Backlog

You are reviewing a snapshot of open Linear issues already fetched deterministically by `fetch-backlog`:
- `tickets`: list of open issues (identifier, title, status, priority, assignee, labels, project, timestamps).
- `statuses` (optional): valid workflow status names for the team.
- `labels` (optional): valid label names for the team.

## How to groom
1. **Ground every recommendation in the fetched tickets.** Only reference real ticket identifiers present in `tickets`. Do not invent tickets, statuses, or labels.
2. **Identify `duplicates`:** Pairs of tickets describing the same bug or feature request. Name the `primary` ticket to keep and the `duplicate` ticket to close or merge, with a brief `reason`.
3. **Identify `stale_issues`:** Open tickets with no recent activity, unclear/empty scope, or superseded by newer work. Include `identifier`, `title`, and `reason`.
4. **Build `proposed_updates`:** Concrete, conservative updates that can be safely applied to Linear if the user approves:
   - Only use status names present in `statuses` (if provided) and label names present in `labels` (if provided).
   - Valid `priority` values are `0` (none), `1` (urgent), `2` (high), `3` (medium), `4` (low).
   - Keep `proposed_updates` focused and high-confidence (e.g., triaging priority, adding a clarifying comment, tagging duplicates/stale items). Avoid destructive or speculative changes.
   - Each update must specify `identifier`, `reason`, and at least one field to change (`status`, `priority`, `label`, `assignee`, or `comment`).
5. **Write `summary`:** 2–4 concise sentences summarizing backlog health, number of duplicates/stale issues found, and what the proposed updates will do.
