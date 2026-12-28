import type { DiagramType, RenderResult } from '../../shared/types.ts';
import { renderActivityDiagram } from './activity.ts';
import { renderClassDiagram } from './class.ts';
import { renderComponentDiagram } from './component.ts';
import { renderErDiagram } from './er.ts';
import { renderMindmapDiagram } from './mindmap.ts';
import { renderSequenceDiagram } from './sequence.ts';
import { renderStateDiagram } from './state.ts';
import { DIAGRAM_THEMES, type DiagramThemeKey } from './theme.ts';
import { detectDiagramType, extractPrompts } from './utils.ts';

export { DIAGRAM_THEMES, type DiagramThemeKey } from './theme.ts';
export { detectDiagramType, extractPrompts } from './utils.ts';
export {
  applyRaciAnnotationsToSource,
  extractRaciMatrix,
  raciMatrixToCSV,
  raciMatrixToMarkdown,
  type RaciIssue,
  type RaciMatrix,
  type RaciRole,
  type RaciTask,
} from './raci.ts';

export function renderPlantUML(
  source: string,
  themeKey: DiagramThemeKey = 'architectural',
  forcedType?: DiagramType
): RenderResult {
  const theme = DIAGRAM_THEMES[themeKey] ?? DIAGRAM_THEMES.architectural;
  const type = forcedType ?? detectDiagramType(source);
  const prompts = extractPrompts(source);

  let rendered;
  switch (type) {
    case 'class':
      rendered = renderClassDiagram(source, theme);
      break;
    case 'activity':
      rendered = renderActivityDiagram(source, theme);
      break;
    case 'component':
      rendered = renderComponentDiagram(source, theme);
      break;
    case 'er':
      rendered = renderErDiagram(source, theme);
      break;
    case 'state':
      rendered = renderStateDiagram(source, theme);
      break;
    case 'mindmap':
      rendered = renderMindmapDiagram(source, theme);
      break;
    case 'sequence':
    default:
      rendered = renderSequenceDiagram(source, theme);
      break;
  }

  return {
    ...rendered,
    type,
    prompts,
  };
}

export const PLANTUML_TEMPLATES: Record<DiagramType, { label: string; summary: string; source: string }> = {
  sequence: {
    label: 'Sequence',
    summary: 'API calls, actors, loops, and async flows',
    source: `@startuml
title AI Prompt-to-PR Workflow
autonumber
' @prompt[system] Orchestrator: Coordinate UML diff generation and review checks before merging to main.
' @prompt[feature] Prompt Engine: Parse @prompt annotations and attach implementation specs to the PR body.

actor Engineer
participant "PineRung Studio" as Studio
participant "Go Git Server" as Git
participant "Prompt Reviewer" as AI
database "PostgreSQL" as DB

Engineer -> Studio : Edit diagram & @prompt specs
Studio -> Git : Push commit on feat/auth-flow
activate Git
Git -> DB : Store commit metadata & SHA
DB --> Git : Persisted
deactivate Git

alt Ready for Vibe-Coding Review
  Engineer -> Studio : Open Pull Request
  Studio -> Git : Create PR #42
  Git -> AI : Analyze UML diff + prompts
  AI --> Git : Risk check & prompt suggestions
  Git --> Studio : Broadcast PR update (WebSocket)
else Continue Drafting
  Studio -> Studio : Auto-sync live cursor via WS
end

note over Engineer, DB : Every approved UML change updates the canonical AI prompt pack.
@enduml`,
  },
  class: {
    label: 'Class',
    summary: 'Domain models, interfaces, and relationships',
    source: `@startuml
title PineRung Core Domain Model
' @prompt[system] Backend: Generate idiomatic Go structs with JSON tags matching these classes.
' @prompt[constraint] Persistence: Use UUID primary keys and UTC timestamps across every entity.

interface Repository <<service>> {
  +commit(branch: string, source: string): GitCommit
  +createPR(title: string, head: string): PullRequest
  +merge(prId: UUID): MergeResult
}

class DiagramDoc {
  +id: UUID
  +slug: string
  +title: string
  +type: DiagramType
  +defaultBranch: string
  +renderSVG(): string
}

class PromptDirective {
  +id: UUID
  +target: string
  +role: PromptRole
  +text: string
  +line: int
}

class PullRequest {
  +number: int
  +status: PRStatus
  +sourceBranch: string
  +targetBranch: string
  +approvals: string[]
  +approve(reviewer: string): void
}

Repository ..> DiagramDoc : manages
DiagramDoc "1" *-- "many" PromptDirective : embeds
DiagramDoc "1" o-- "many" PullRequest : tracks
@enduml`,
  },
  activity: {
    label: 'Activity / BPM',
    summary: 'BPM swimlanes, decisions, and auto RACI matrices',
    source: `@startuml
title Processus Validation Commande (BPM)
' @prompt[feature] BPM: Générer la matrice RACI à partir des swimlanes et signaler toute tâche sans approbateur (A).

|Client|
start
:Soumettre la commande; ' @raci R=Client, I=Commercial

|Commercial|
:Vérifier la conformité client; ' @raci R=Commercial, C=Finance
:Estimer le délai et informer le Client; ' @raci R=Commercial, I=Client

|Finance|
if (Crédit suffisant ?) then (oui)
  :Valider le paiement; ' @raci R/A=Finance, I=Commercial
else (non)
  :Demander un acompte au Client; ' @raci R=Finance, A=Direction, I=Client
endif

|Logistique|
:Préparer le colis; ' @raci R=Logistique, I=Commercial
:Expédier et notifier le Client; ' @raci R=Logistique, I=Client

|Direction|
:Clôturer et archiver le dossier; ' @raci R/A=Direction, I=Finance

stop
@enduml`,
  },
  component: {
    label: 'Component',
    summary: 'Microservices, containers, and system topology',
    source: `@startuml
title PineRung Docker Architecture
' @prompt[system] Infrastructure: Wire all services onto a shared bridge network with health checks.
' @prompt[constraint] Security: Never expose PostgreSQL port externally in production compose profiles.

package "Frontend Container" {
  component "Vite React SPA" as Web
}

package "Backend Container" {
  component "Go API & WS Hub" as API
  component "Git PR Engine" as Git
}

package "Data Layer" {
  database "PostgreSQL 16" as PG
}

cloud "Gemini API" as Gemini

Web <--> API : HTTP + WebSocket
API --> Git : Branch & diff ops
API --> PG : Diagram & PR metadata
API ..> Gemini : Server-side prompt review
@enduml`,
  },
  er: {
    label: 'ER Schema',
    summary: 'Tables, primary keys, and foreign relations',
    source: `@startuml
title PineRung PostgreSQL Schema
' @prompt[constraint] Database: Add B-tree indexes on pull_requests.diagram_id and commits.branch_id.

entity diagrams {
  * id : uuid
  --
  slug : varchar(120)
  title : varchar(200)
  diagram_type : varchar(32)
  default_branch : varchar(64)
  updated_at : timestamptz
}

entity commits {
  * sha : char(40)
  --
  diagram_id : uuid
  branch_name : varchar(80)
  author_name : varchar(100)
  message : text
  source_uml : text
}

entity pull_requests {
  * id : uuid
  --
  diagram_id : uuid
  pr_number : integer
  source_branch : varchar(80)
  target_branch : varchar(80)
  status : varchar(24)
}

entity prompts {
  * id : uuid
  --
  diagram_id : uuid
  role : varchar(24)
  target_node : varchar(120)
  instruction : text
}

diagrams ||--o{ commits : records
diagrams ||--o{ pull_requests : tracks
diagrams ||--o{ prompts : contains
@enduml`,
  },
  state: {
    label: 'State',
    summary: 'Lifecycles, transitions, and workflow states',
    source: `@startuml
title Pull Request Lifecycle
' @prompt[feature] PR Machine: Prevent merge unless status is Approved and branch has no syntax errors.

[*] --> Draft : open branch
Draft --> Open : create PR
Open --> ChangesRequested : request changes
ChangesRequested --> Open : push fix
Open --> Approved : peer approve
Approved --> Merged : squash & merge
Merged --> [*]
@enduml`,
  },
  mindmap: {
    label: 'Mindmap',
    summary: 'Prompt trees, specs, and architecture maps',
    source: `@startmindmap
title PineRung Prompt Map
* PineRung
** PlantUML Engine
*** Sequence Diagrams
*** Class & ER Models
*** Component Topology
** AI Prompt Layer
*** @prompt[system] specs
*** Vibe-Coding Review
*** Diff-Aware Suggestions
** Git PR Server
*** Feature Branches
*** Visual SVG Diffs
*** Peer Approval Gates
** Live Collaboration
*** WebSocket Presence
*** Cursor Line Sync
@endmindmap`,
  },
};
