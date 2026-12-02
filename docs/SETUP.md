# Setup guide

From zero to your first sync, step by step. About 20 minutes, most of it in step 5 (adapting the board profile).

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

You should see 5 tests passing. These are the date, dependency and cascade engines; they need no Monday account.

## 4. Get a Monday API token

In Monday: click your profile picture, then **Developers**, then **My access tokens** (Personal API token), and copy it. The token has the same access you have, so keep it private. The app stores it only in `config.json`, which is never committed.

## 5. Adapt the board profile to your board

Open `src/renderer/monday-client.js`. The block at the top, marked **BOARD PROFILE**, describes the board the app was built for. Change it to match yours:

1. **`BOARD_ID` and `BOARDS`**: the id of your main board (the number in the board URL, `.../boards/<id>`), and of any other boards you want to read.
2. **`COLUMNS`**: the column ids of your board. To see them, open the board in Monday, click a column's menu, **Settings**, and look for the column id; or run this query in the Monday API playground:
   ```graphql
   { boards(ids: [YOUR_BOARD_ID]) { columns { id title type } } }
   ```
   The app expects: status, estimated days (number), area and assignee (dropdowns), dependency and spec reference (text), schedule (timeline), predecessors (text with card ids), real completion date, real days, days late, sprint (dropdown) and pack (dropdown). You can leave out the ones you don't use; the related features will just show empty.
3. **`SPRINT_MAP`**: the options of your sprint dropdown, by option id, with the week in the label (for example `S01 02-06/Mar`). The cascade uses those dates to give each sprint card its week.
4. **`STATUS_MAP`, `ATRIBUIDO_MAP`, `RESPONSAVEL_MAP`, `PACK_MAP`**: the option ids and labels of your status and dropdown columns.

Then, in `src/renderer/app.js`, find `team: [` (near the top) and put your team's names and roles. This is the list used in the "Responsável" selector.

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
| Sync runs but no cards appear | `BOARD_ID` or `COLUMNS` in `monday-client.js` do not match your board (step 5). |
| Cards have no dates after the sync | The card has no assignee. The cascade plans per person and skips cards without one (it lists them as a warning). |
| Sprint cards get odd dates | The sprint labels in `SPRINT_MAP` must carry the week, like `S03 16-20/Mar`. |
| "Sync necessário" on the left | No sync yet, or the last one found no cards on the main board. |
| `npm install` fails on Electron | Check the network or proxy; Electron downloads its binary during install. |

## Using an AI assistant to adapt it

The board profile is the only part tied to the original project. If you use an AI coding assistant, a prompt like this one usually does it in one go:

> Here is the output of `{ boards(ids: [ID]) { columns { id title type settings_str } } }` for my Monday board. Update the BOARD PROFILE block in `src/renderer/monday-client.js` (BOARD_ID, BOARDS, COLUMNS, SPRINT_MAP, STATUS_MAP, ATRIBUIDO_MAP, RESPONSAVEL_MAP, PACK_MAP) to match it, keeping the same keys. Then update the `team` list in `src/renderer/app.js`. Run `npm test` at the end.
