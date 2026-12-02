# Setup guide

From zero to your first sync, step by step. About 15 minutes. Step 5 prepares your Monday board with a script.

## Words you will see in the app

The interface is in Portuguese. These are the words that matter:

| In the app | Means |
|---|---|
| Configurações | Settings |
| Sync / Sync Monday | Pull the board from Monday |
| Visão Geral | Overview (end date, critical path, progress) |
| Sprints em andamento | Sprints in progress |
| Sprints Finalizados | Finished sprints |
| Ata | Minutes of a finished sprint |
| Pauta | Agenda for the meeting |
| Finalizar Sprint | Close the sprint (writes the minutes, moves unfinished cards) |
| Aguardando | Waiting (not started) |
| Atribuído / Responsável | Assignee / Area |
| Cronograma | Schedule (start and end dates) |
| Dias | Estimated days |
| Mover para | Move to |
| Rota crítica | Critical path |

## 1. Install Node.js

Node.js 18 or newer (20 or 22 recommended), from <https://nodejs.org>. Check it in a terminal:

```bash
node --version
```

## 2. Get the code

```bash
git clone https://github.com/ZZtopBR/checkpoint-app.git
cd checkpoint-app
npm install
```

`npm install` downloads Electron (about 100 MB). It takes a minute or two.

## 3. Check that the engines work

```bash
npm test
```

You should see 12 tests passing. They cover the date, dependency and cascade engines and the board setup script; they need no Monday account.

## 4. Get a Monday API token

In Monday: click your profile picture, then **Developers**, then **My access tokens** (Personal API token), and copy it. The token has the same access you have, so keep it private. The app stores it only in `config.json`, which is never committed.

## 5. Prepare your board (the script does it)

The app reads specific columns from the board. `scripts/setup-board.js` checks your board, creates the columns that are missing and writes `src/renderer/board-profile.js`, the file that tells the app which column is which. It never deletes or changes an existing column or card.

First set the token in the terminal (type it yourself; it is never printed):

```bash
# Windows PowerShell
$env:MONDAY_TOKEN = "your token"
# macOS / Linux
export MONDAY_TOKEN="your token"
```

Then check the board. The id is the number in the board URL, `.../boards/<id>`. This only reads:

```bash
node scripts/setup-board.js --board 1234567890
```

It lists each column the app uses as `ok`, `MISSING` or `TYPE?`. Existing columns are matched by title, in English or Portuguese (`Assignee` or `Atribuído`, `Schedule` or `Cronograma`...). When you are happy with the list, create what is missing and write the profile:

```bash
node scripts/setup-board.js --board 1234567890 --apply --sprints 2026-03-02:10 --people "Ana,Bruno,Carla"
```

- `--sprints <first Monday>:<count>`: only if the Sprint column is missing; one label per week (`S01 02-06/Mar`...) plus `Backlog`.
- `--people`: only if the Assignee column is missing; one label per person.
- `--areas`, `--packs`: optional labels for those dropdowns.

The columns the app uses:

| Column | Monday type | Required |
|---|---|---|
| Status (labels `Working on it`, `Done`, `Stuck`, `Aguardando`) | Status | yes |
| Estimated days | Numbers | yes |
| Assignee (one label per person) | Dropdown | yes |
| Predecessors (ids of the cards it waits for, comma separated) | Text | yes |
| Schedule | Timeline | yes |
| Sprint (`S03 16-20/Mar`..., last label `Backlog`) | Dropdown | yes |
| Real completion | Date | no |
| Real days, Days late | Numbers | no |
| Area, Pack | Dropdown | no |
| Spec reference, Dependency note | Text | no |
| Doc reference | Long text | no |

Run the script again (with `--apply`) whenever you add people, sprints or labels in Monday, so the profile follows.

## 6. Start the app

```bash
npm start
```

The window opens with an empty screen and a red **Monday** badge at the top.

## 7. Save the token

Click the red **Monday** badge (or the menu **Configurações...**). Paste the token, click **Testar Token**, and when it says OK, click **Salvar**. The badge turns green.

## 8. First sync

Click **Sync**. The app reads the boards, saves a snapshot in `DB/` and runs the cascade. A summary shows what changed. The left side now shows the overview (end date, critical path, cards per sprint) and the list of sprints in progress.

## 9. Use it in the meeting

1. Before the meeting, sync. The agenda is written to `Pautas Geradas/`.
2. Open the sprint in progress on the left. Each card has quick actions on the right: **→** move to another sprint, **👤** change the assignee, **🧹** take it out of the sprint, **🔄** change the status. Each action goes straight to Monday and the app syncs again.
3. At the end of the sprint, click **Finalizar Sprint**. The minutes go to `Atas Finalizadas/`, and the cards that are not done move to the next sprint.

## 10. Where the data goes

By default, next to the app: the project folder when you run from source, or the folder of the `.exe` when you run the build. To keep the data somewhere else (or to try the app with a second board), set `CHECKPOINT_DATA_PATH` before starting:

```bash
# Windows (PowerShell)
$env:CHECKPOINT_DATA_PATH = "C:\CheckpointData"; npm start
# macOS / Linux
CHECKPOINT_DATA_PATH=~/CheckpointData npm start
```

`config.example.json` shows the shape of `config.json`.

## 11. Build the .exe (Windows)

```bash
npm run build
```

The portable `Checkpoint-App-1.0.0.exe` appears in `dist/`. Put it in its own folder: it keeps its data next to itself.

## Troubleshooting

| What you see | What to do |
|---|---|
| Badge stays red after saving | The token was not accepted. Generate a new one in Monday and test again. |
| Sync runs but no cards appear | The board profile points to another board, or is the demo one. Run step 5 again with your board id. |
| Cards have no dates after the sync | The card has no assignee. The cascade plans per person and skips cards without one (it lists them as a warning). |
| Sprint cards get odd dates | The sprint labels in `SPRINT_MAP` must carry the week, like `S03 16-20/Mar`. |
| "Sync necessário" on the left | No sync yet, or the last one found no cards on the main board. |
| `npm install` fails on Electron | Check the network or proxy; Electron downloads its binary during install. |

## Using an AI assistant

[`AGENTS.md`](../AGENTS.md), at the root of the repository, is written for AI coding assistants: it walks them through the whole setup (token, board check, creating the columns, first sync, turning a spec into cards) with the safety rules. Point your assistant at it: "Read AGENTS.md and set up Checkpoint App for my Monday board."
