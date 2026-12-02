# AGENTS.md: setting up Checkpoint App for a user

This file is for an AI coding assistant (Claude Code, Cursor, Copilot, Codex...) helping someone put Checkpoint App to work on their own Monday board. Follow the steps in order. Talk to the user in their language; the app itself is in Portuguese (see the glossary in `docs/SETUP.md`).

## What you are setting up

Checkpoint App reads one Monday board and recalculates every card's dates through its dependencies. It only works if the board has the columns it reads, and if `src/renderer/board-profile.js` says which column is which. The script `scripts/setup-board.js` does both: it checks the board, creates the missing columns, and writes the profile.

The board is the plan; the plan comes from the spec. Each card should implement a part of the spec ("Spec reference" column) and list the cards it waits for ("Predecessors" column, monday item ids separated by commas). If the user has no cards yet, help them create the cards from their spec after the setup, not before.

## Rules

1. **The token is the user's.** Ask the user to type it themselves in their terminal (`MONDAY_TOKEN`) or to save it in the app (Configurações). Never ask them to paste it in the chat, never print it, never write it to any file other than the app's own `config.json` (which is git-ignored).
2. **Check before you change.** Always run the script without `--apply` first and show the user the result.
3. **Ask before `--apply`.** It creates columns on the user's real board. Tell them which columns will be created and get a clear yes. The script never deletes, renames or edits an existing column or card.
4. **Do not edit `board-profile.js` by hand** unless the script cannot do what is needed; run the script again instead.

## Steps

### 1. Install and test

```bash
npm install
npm test
```

All tests must pass. They need no Monday account.

### 2. The token

Ask the user to create a personal API token in Monday (profile picture, Developers, My access tokens) and to set it in their own terminal:

```powershell
# Windows PowerShell
$env:MONDAY_TOKEN = "<the user types it here>"
```
```bash
# macOS / Linux
export MONDAY_TOKEN="<the user types it here>"
```

If the user already saved the token in the app, the script finds it in `config.json` and nothing else is needed.

### 3. The board id

Ask for the board URL. The id is the number after `/boards/`.

### 4. Check the board (changes nothing)

```bash
node scripts/setup-board.js --board <BOARD_ID>
```

It lists every column the app uses, as `ok`, `MISSING` or `TYPE?`, and any problem with the labels. Show this to the user.

What the app needs:

| Column | Monday type | Required | Why |
|---|---|---|---|
| Status | Status, with the labels `Working on it`, `Done`, `Stuck`, `Aguardando` | yes | card status; the app changes it on a decision |
| Estimated days | Numbers | yes | effort in business days |
| Assignee | Dropdown, one label per person | yes | one cascade queue per person (a dropdown, not a People column) |
| Predecessors | Text | yes | ids of the cards it waits for, comma separated |
| Schedule | Timeline | yes | the app writes the recalculated dates here |
| Sprint | Dropdown, labels like `S03 16-20/Mar`, last label `Backlog` | yes | weekly sprints |
| Real completion | Date | no | date the card was really done |
| Real days, Days late | Numbers | no | written by the app |
| Area | Dropdown | no | grouping |
| Spec reference, Dependency note | Text | no | shown on cards and agendas |
| Doc reference | Long text | no | shown on cards |
| Pack | Dropdown | no | pack progress in the overview |

Existing columns are matched by title, in English or Portuguese, ignoring accents and case (for example `Atribuído` matches Assignee, `Cronograma` matches Schedule). If a column has the right title but another type, the script leaves it alone and creates a new one.

### 5. Create what is missing and write the profile (after the user's yes)

```bash
node scripts/setup-board.js --board <BOARD_ID> --apply --sprints 2026-03-02:10 --people "Ana,Bruno,Carla"
```

- `--sprints <first Monday>:<count>` is needed only if the Sprint column is missing. It creates one label per week plus `Backlog`. Sprints cannot cross into the next year.
- `--people` is needed only if the Assignee column is missing.
- `--areas` and `--packs` are optional labels for those dropdowns.

The script reads the board back after creating, so the label ids in the profile are the real ones. If it reports a problem (for example, an existing Status column without the `Aguardando` label), ask the user to fix it in Monday and run step 5 again.

### 6. Run the app

```bash
npm start
```

In the app: click the red **Monday** badge (or Configurações), let the user paste the token, **Testar Token**, **Salvar**. Then **Sync**. The left side should show the overview and the sprints.

### 7. If the board has no cards yet

Help the user turn their spec into cards: one card per deliverable, with estimated days, assignee, sprint, the spec section in "Spec reference", and the ids of the cards it depends on in "Predecessors". Create the cards in an order where each predecessor exists first, so you have its id. Sync again after each batch.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `board ... not found` | wrong id, or the token's user cannot see the board | check the URL; the board must be shared with the token's user |
| `monday API: ...` on create | the token's user cannot add columns | the user needs edit rights on the board structure |
| Sync shows no cards | the profile points to another board | run step 5 again with the right `--board` |
| Cards have no dates | no assignee | fill the Assignee column; the cascade skips cards without one |
| Closing a sprint does not move cards | sprint label ids not in order, or `Backlog` not last | recreate the Sprint column with `--sprints`, or fix the order in Monday |
