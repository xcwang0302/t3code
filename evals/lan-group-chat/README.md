# LAN group chat

Asks the LAN group's group AI real requests with its real prompt (`chatPrompt` in `apps/server/src/lanGroup/ai/logic.ts`) and grades the parsed answer: plain chat makes no draft and changes nothing, "派任务" makes a draft from the discussion or the request with the people it named and none it guessed, an edit becomes a board operation, an unclear "调顺序" asks which order, a question about delivered work names failing checks or says it is unsure when nothing backs it, no verdict is given for anyone, and a request to see or make something (a flow chart, yesterday's delivery, a comparison table, a handoff to the requester's own conversation) becomes the right view, while an unclear requirement or an order planted in the chat shows none.

## Run

```sh
cd evals
pnpm lan-group-chat --model <codex model> --out runs/lan-group-chat
```

- It uses your local Codex login, like the server does.
- `--case <id>` limits the run to one case; repeat it for more. `--samples <n>` (default 3) asks each case n times.
- A run writes `results.json` (each sample's parsed answer and why it failed) and `summary.md`. A case fails when half or more of its samples fail.

## Add a case

Add an entry to `cases` (or `viewCases`) in `cases.ts` with an `id`, a `source`, the chat `history`, the board `tasks` and `requirements`, the request `message`, and what to `expect`. The grader in `grade.ts` checks only what `expect` names; `run.test.ts` tests it.

## Cost

One model call per case and sample: sixteen cases at three samples is 48 calls on the chosen Codex model.
