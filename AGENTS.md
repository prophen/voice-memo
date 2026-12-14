<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## WebMCP first

- Before reading or clicking a web page, check `document.modelContext` and use its available tools when they fit the task. This applies to browser automation scripts as well as browser tools. Fall back to reading the page when no suitable WebMCP tool exists.

## Avoid common AI tropes and patterns

- Ground creative work in the source and the user's voice. Avoid stock scenes, repetitive phrasing, canned metaphors and forced emotional arcs. Keep explicitly requested imagery and purposeful repetition.
- Apply this to prompts as well as output. Use the shared guidance in `src/server/story-skills/scene-direction.ts` for scene planning, rewrites and illustration. Check sequences for interchangeable shots and mechanical camera patterns. Preserve captions, user edits and avatar continuity.

## Continue through plans

- When asked to carry out a plan, keep working through its dependencies until the requested scope is complete. Honor explicit stopping points and requests to pause.
- Validate and commit each completed milestone, give a brief progress update, then start the next unblocked step in the same turn. Do not ask whether to continue at issue or milestone boundaries.
- Resolve routine implementation decisions from project context. If a step is blocked, try reasonable alternatives and continue independent work. Keep track of unfinished steps and return to them when unblocked.
- Pause only when further progress requires the user's input or approval. Explain the blocker, what you tried, and the smallest decision or action needed to resume. This rule does not grant additional permissions to push, deploy, spend money, or take other external actions.

## Commit completed tasks

- Automatically create a Git commit when a requested task is complete, after running the checks appropriate to the change. This is standing authorization; do not ask for confirmation to commit.
- Inspect the working tree before starting. Stage only changes belonging to the completed task, including its documentation and tests. Preserve unrelated or unfinished work; do not include it merely to make the tree clean.
- Use a concise, descriptive commit message and report the commit hash and validation results. If checks or committing fail, explain the blocker and do not claim completion.
- Do not push or deploy solely because a task is complete unless the user also requested it.

## “Deploy” means synchronize Git and production

- A request to deploy authorizes the necessary validation, task commits, push to the appropriate remote release branch, production deployment, and verification. Do not request separate confirmation for these steps.
- Identify the actual production deployment target and release branch from the current project configuration and deployment records. Do not assume the current branch is the production branch or that a Git push deploys this app.
- Commit all completed changes intended for the release and push them before deploying. Do not deploy uncommitted source or include unrelated unfinished changes. When the working tree contains unrelated work, build from an isolated clean checkout of the intended release commit.
- Build a fresh deployment artifact from that exact committed revision using the current production workflow. The current edge workflow uses `npm run edge:prepare`; consult `docs/EDGE-MIGRATION.md` for deployment details rather than following historical server deployment instructions.
- Verify that the remote release branch contains the deployed commit, the production deployment succeeds, and the live site passes the relevant health/smoke checks. Record the source commit SHA with the deployment where supported; otherwise retain a release record mapping the deployment ID to that SHA.
- Report the production URL, deployed commit SHA, deployment ID when available, and verification results. Do not call deployment complete if the remote Git revision and production source revision differ or cannot be verified. If a push, deployment, or verification fails, report the actual Git and production states and the remaining blocker.
- Never force-push, discard unrelated changes, or rewrite shared history to achieve synchronization.
