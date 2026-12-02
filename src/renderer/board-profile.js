// BOARD PROFILE: which Monday board the app reads and where each piece of data lives.
//
// Do not edit by hand unless you have to. Generate it for your own board with:
//   node scripts/setup-board.js --board <BOARD_ID>          (check only, changes nothing)
//   node scripts/setup-board.js --board <BOARD_ID> --apply  (creates missing columns, rewrites this file)
// See AGENTS.md and docs/SETUP.md.
//
// The values below are the demo profile of the original project (ids replaced).

window.BOARD_PROFILE = {
  "boardId": 1000000001,
  "boards": {
    "preparacao": { "id": 1000000001, "name": "É1 Preparação" },
    "ux": { "id": 1000000002, "name": "UX" },
    "apis": { "id": 1000000003, "name": "APIs Transversal" },
    "setup": { "id": 1000000004, "name": "Setup & Registros" },
    "infra": { "id": 1000000005, "name": "Infra Transversal" }
  },
  "columns": {
    "name": "name",
    "status": "color_mm0wc5rk",
    "dias": "numeric_mm0wavnh",
    "responsavel": "dropdown_mm0wx0s7",
    "atribuido": "dropdown_mm0wstt2",
    "dependencia": "text_mm0ww6wv",
    "ref_doc": "long_text_mm0w4m3c",
    "ref_spec": "text_mm0wqsp7",
    "cronograma": "timerange_mm0wd62c",
    "predecessores": "text_mm12735t",
    "conclusaoReal": "date_mm12m217",
    "diasReais": "numeric_mm12w7qn",
    "diasAtraso": "numeric_mm12dsww",
    "sprint": "dropdown_mm13r8gd",
    "pack": "dropdown_mm19s5ev"
  },
  "sprintYear": 2026,
  "sprintMap": {
    "1": "S01 02-06/Mar",
    "2": "S02 09-13/Mar",
    "3": "S03 16-20/Mar",
    "4": "S04 23-27/Mar",
    "5": "S05 30Mar-03/Abr",
    "6": "S06 06-10/Abr",
    "7": "S07 13-17/Abr",
    "8": "S08 20-24/Abr",
    "9": "S09 27Abr-01/Mai",
    "10": "S10 04-08/Mai",
    "11": "Backlog"
  },
  "backlogSprintId": 11,
  "statusMap": {
    "0": { "label": "Working on it", "hex": "#fdab3d" },
    "1": { "label": "Done", "hex": "#00c875" },
    "2": { "label": "Stuck", "hex": "#df2f4a" },
    "7": { "label": "Aguardando", "hex": "#579bfc" }
  },
  "atribuidoMap": {
    "1": "Dev 1",
    "2": "Dev 2",
    "3": "Dev 3",
    "4": "Dev 4 (Jr. Backend)",
    "5": "Frontend Sr (a definir)",
    "6": "Jr. FrontEnd (a definir)",
    "7": "Diretoria"
  },
  "responsavelMap": {
    "1": "DevOps",
    "2": "Backend",
    "3": "FrontEnd",
    "4": "AI/ML",
    "5": "Diretoria"
  },
  "packMap": {
    "1": "Pack 1",
    "2": "Pack 2",
    "3": "Pack 3",
    "5": "N/A"
  },
  "groups": {
    "group_mm0w2sn2": "DevOps — Ajustes Dev (Dev 1)",
    "group_mm0w3fsf": "DevOps — Produção (Dev 1)",
    "group_mm0w8xd": "Backend — Sem Dep DevOps (Dev 3)",
    "group_mm0ws9e5": "Backend — Bloco B Cadastros (Dev 3)",
    "group_mm0wd07r": "Backend — Com Dep DevOps (Dev 3)",
    "group_mm0wdaaz": "AI/ML — Pipeline + Moderação (Dev 2)",
    "group_mm0w89xp": "Pendências Externas (Diretoria + Decisões)"
  },
  "team": [
    { "id": "luciano", "nome": "Luciano Vasconcellos", "cargo": "PM" },
    { "id": "dev1", "nome": "Dev 1", "cargo": "DevOps" },
    { "id": "dev3", "nome": "Dev 3", "cargo": "Backend Sr" },
    { "id": "dev4", "nome": "Dev 4", "cargo": "Backend Pleno" },
    { "id": "dev2", "nome": "Dev 2", "cargo": "AI/ML" },
    { "id": "frontend_sr", "nome": "(a definir)", "cargo": "Frontend Sr" },
    { "id": "frontend_pleno", "nome": "(a definir)", "cargo": "Frontend Pleno" },
    { "id": "diretoria", "nome": "Diretoria", "cargo": "Diretoria" }
  ]
};
