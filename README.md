# Checkpoint App

![tests](https://github.com/ZZtopBR/checkpoint-app/actions/workflows/test.yml/badge.svg)

A desktop app (Node.js + Electron) that sits on top of a Monday.com board and runs the weekly sprint checkpoint: it syncs the cards, recalculates every date through the dependencies, shows the critical path and the real end date, records the team's decisions, writes them back to Monday and closes each sprint with minutes.

Part of the [TrustForge Solutions](https://github.com/ZZtopBR) toolkit.

**New here? Follow the [setup guide](docs/SETUP.md)**: install, Monday token, preparing your board, first sync and build. **Using an AI assistant?** Point it at [`AGENTS.md`](AGENTS.md): it walks the assistant through the whole setup.

![A sprint in progress: cards per person on the right; on the left, the project's end date, the critical path and the progress of each sprint and pack](docs/screen_sprint.png)

## Why

A Monday board shows status, not consequences. When one card slips, nobody sees what moves downstream or when the sprint (or the project) really ends. With several engineers on the same board and dependencies across people, the weekly meeting turned into a long read of the board, and the decisions taken there were lost by the next week.

Checkpoint App does the arithmetic and keeps the record: one sync, one screen per sprint, one decision per card, one set of minutes per sprint.

## Where the spec comes in

The app does not read the spec; it reads the board, and the board comes from the spec. On the project below, every card was written from the approved spec: a "Ref. Spec" column points to the section the card implements, and the predecessors column carries the dependencies that section implies. Checkpoint App turns those dependencies into dates. If the dependencies on the board are wrong, the cascade is wrong too, so the spec comes first and the board follows it.

Its sister tool, [Figma Mapper](https://github.com/ZZtopBR/figma-mapper), checks the design against the same spec.

## What your Monday board needs

The app reads specific columns, so the board has to have them: Status (with the labels `Working on it`, `Done`, `Stuck`, `Aguardando`), Estimated days, Assignee (a dropdown, one label per person), Predecessors (the ids of the cards each one waits for), Schedule (a timeline) and Sprint (weekly labels like `S03 16-20/Mar`, plus `Backlog`). Real completion, Real days, Days late, Area, Spec reference, Dependency note, Doc reference and Pack are optional.

You don't have to build them by hand. With your Monday token, `scripts/setup-board.js` checks the board, creates the missing columns (with the right labels) and writes `src/renderer/board-profile.js`, the file that tells the app which column is which. It never deletes or changes an existing column or card:

```bash
node scripts/setup-board.js --board 1234567890                     # check only
node scripts/setup-board.js --board 1234567890 --apply \
  --sprints 2026-03-02:10 --people "Ana,Bruno,Carla"               # create and write the profile
```

The full table, with the types and what the app does with each column, is in the [setup guide](docs/SETUP.md) and in [`AGENTS.md`](AGENTS.md).

## A real run

Built and used by the project manager of a mobile-app project, from the first sprint to the last snapshot of the board:

- **Minutes for 5 finished sprints** (S01 to S05, 02/03 to 03/04/2026), each one written by the app when the sprint was closed;
- **9 meeting agendas** generated from the syncs (09/03 to 27/07/2026);
- **92 cards** in the last snapshot of the board (24/07/2026): 66 done, 26 to go, with the end date and the critical path recalculated at each sync.

The screenshots on this page are that run, with the people renamed (Dev 1, Dev 2...). A sample agenda and a sample set of minutes are in [`docs/example/`](docs/example/).

## What it does

- **Syncs the board.** Reads the cards straight from the Monday GraphQL API (no SDK): status, estimated days, assignee, sprint, predecessors, schedule, pack. Each sync is saved as a snapshot, and the app shows what changed since the last one.
- **Cascades the dates.** One queue per person, ordered by dependencies and then by position on the board. A card in a sprint gets that sprint's week; the other cards follow in sequence after the person's last sprint. A finished card is frozen on its real completion date and becomes the anchor for the cards that depend on it. Weekends are skipped.
- **Finds the critical path.** Builds the dependency graph, detects cycles, and computes the critical path both in total and for the work that is left (done cards count as zero). The sidebar shows the project's end date, the path, and the progress of each sprint and pack.
- **Prepares the meeting.** Generates an agenda in Markdown: cards whose status changed, cards still stuck, cards with missing fields, new cards, open points, and metrics per group.
- **Records decisions on the spot.** In the sprint view, each card has quick actions: move to another sprint, change the assignee, change the status, take it out of the sprint; backlog cards can be pulled into a sprint. A commit screen lists what will be written to Monday and can run as a dry run first.
- **Closes the sprint.** "Finalizar Sprint" writes the minutes (done, working, stuck and waiting cards, each person's share of the effort, the decisions) and moves the unfinished cards to the next sprint. The minutes can also be exported to PDF.
- **Keeps an audit trail.** Every sync, cascade and commit goes to a timeline; snapshots can be restored.

![Recording a decision: moving a stuck card to the next sprint](docs/screen_decide.png)

![Minutes of a finished sprint, written by the app when the sprint was closed](docs/screen_ata.png)

## Run it

```bash
npm install
npm test           # engines and board setup script, no Monday account needed
node scripts/setup-board.js --board <id>   # check your board (add --apply to prepare it)
npm start          # opens the app
npm run build      # Windows portable .exe in dist/
```

The first time, open **Configurações** (or click the red **Monday** badge), paste a Monday personal API token, test it and save. Then click **Sync**. The [setup guide](docs/SETUP.md) has the details.

## Project layout

```
src/
  main.js              Electron main process: window, menu, data folder, PDF export
  preload.js           Bridge between the window and the disk (config, data files)
  renderer/
    index.html, app.js, styles.css   The interface
    board-profile.js   Which board and which columns (generated by scripts/setup-board.js)
    monday-client.js   Monday GraphQL client
    sync-engine.js     Sync, snapshots and change detection
    bruto-parser.js    Turns the raw board data into cards
    business-days.js   Business-day arithmetic (Mon-Fri)
    sprint-utils.js    Sprint week dates
    dependency-graph.js  Graph, cycles, critical path
    cascade-engine.js  Date cascade per person and across people
    decision-manager.js, commit-engine.js  Decisions and write-back to Monday
    audit.js           Timeline and snapshots
    pdf-generator.js   Minutes to PDF
scripts/setup-board.js Checks the board, creates missing columns, writes board-profile.js
tests/                 node --test, no extra packages
docs/                  Setup guide, screenshots and examples
AGENTS.md              Setup instructions for AI coding assistants
```

Data lives next to the app (or in the folder set by `CHECKPOINT_DATA_PATH`): `DB/` for the syncs and snapshots, `Pautas Geradas/` for the agendas, `Atas Finalizadas/` for the minutes, and `config.json` for the token. None of it goes into git.

## Notes

- The interface and the generated documents are in Portuguese; the code comments are mostly in Portuguese too.
- The `board-profile.js` in the repository is the original project's, with the ids and names replaced. Run `scripts/setup-board.js` to replace it with your board's.
- The sprint calendar is weekly (Monday to Friday) and one year per profile.
- Windows is the tested platform (the build script targets a Windows portable .exe). The engines and tests run anywhere Node runs.

## License

MIT
