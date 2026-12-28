# PineRung

**PineRung** est un studio collaboratif inspiré de [PlantUML](https://github.com/plantuml/plantuml) conçu pour piloter des **prompts IA directement depuis des diagrammes UML**, avec un workflow Git intégré (branches, commits, Pull Requests, diffs code & visuels) dédié au *vibe-coding*, à la revue d'architecture et à l'approbation en équipe.

---

## Fonctionnalités principales

- **Éditeur et rendu PlantUML temps réel (SVG natif)**
  - Parseur et moteur de rendu SVG côté client (aucun serveur PlantUML externe requis) avec thèmes visuels (*Pine Light*, *Slate Dark*, *Blueprint*, *Draft Paper*).
  - Types de diagrammes pris en charge : **Sequence**, **Class**, **Activity**, **Component**, **ER Schema**, **State** et **Mindmap**.
  - Zoom/panoramique interactif, diagnostics de syntaxe en ligne, insertion rapide d'extraits (`actor`, `alt/else`, `class`, `entity`, `@prompt`), copie du code UML et export **SVG / PNG**.

- **Collaboration en temps réel (WebSockets)**
  - Synchronisation en direct des modifications de diagrammes entre plusieurs onglets ou utilisateurs sur le serveur `/ws`.
  - Présence en temps réel (utilisateurs connectés, initiales, couleur) et suivi de la ligne active du curseur dans la gouttière de l'éditeur.
  - Reconnexion automatique avec backoff exponentiel.

- **Gestion des prompts IA intégrée (`@prompt`)**
  - Les directives de prompts s'écrivent directement en commentaire PlantUML :
    ```plantuml
    ' @prompt[system] Orchestrator: Coordonner la validation avant merge.
    ' @prompt[feature] Prompt Engine: Compiler les specs en tâches JSON.
    ' @prompt[constraint] Security: Exiger une approbation avant fusion.
    ' @prompt[test] Verification: Tester la reconnexion WebSocket.
    ```
  - **Registre de prompts (`Prompts`)** : index centralisé, filtrable par rôle (`system`, `feature`, `constraint`, `test`) et recherchable à travers tous les diagrammes canoniques.
  - **Assistance IA côté serveur (Gemini API)** : génération et raffinement de diagrammes depuis une consigne en langage naturel, revue de Pull Requests et compilation d'un *Prompt Pack* d'implémentation.

- **Workflow Git & Pull Requests**
  - Création de branches de fonctionnalités, commits horodatés avec identifiant SHA-1 et historique par diagramme.
  - Ouverture de **Pull Requests** avec deux modes de comparaison :
    - **Code Diff** : diff ligne par ligne (ajouts/suppressions) des sources PlantUML.
    - **Visual SVG Diff** : comparaison côte à côte du diagramme avant/après.
  - Commentaires ancrés par ligne, revue IA automatisée, statuts (*Open*, *Changes Requested*, *Approved*, *Merged*) et fusion directe vers la branche principale.

- **Blueprint Docker / Go / PostgreSQL (`Deploy`)**
  - Inclut des fichiers prêts à l'emploi dans `deploy/` pour auto-héberger l'architecture cible avec **Vite/React**, un backend **Go** et **PostgreSQL 16** dans des conteneurs Docker.

---

## Architecture du projet

```text
.
├── server.ts                    # Serveur Express + WebSocket (/ws) + intégration Vite
├── server/
│   ├── store.ts                 # Stockage Git/PR/diagrammes (.pinerung-data/store.json)
│   └── ai.ts                    # Appels Gemini API côté serveur (@google/genai)
├── src/
│   ├── App.tsx                  # Interface principale (Studio, PRs, Prompts, Deploy)
│   ├── shared/
│   │   ├── types.ts             # Types partagés client/serveur
│   │   └── diff.ts              # Calcul de diff ligne par ligne (LCS)
│   ├── hooks/
│   │   └── usePineRungSocket.ts # Hook WebSocket (présence, curseurs, synchro doc)
│   ├── lib/plantuml/            # Parseurs, thèmes et renderers SVG PlantUML
│   └── components/              # Éditeur, Canvas, PRs, Registre, Modales, Deploy
└── deploy/
    ├── docker-compose.yml       # Stack conteneurisée (postgres, api Go, web Nginx)
    ├── Dockerfile.backend       # Image Go minimaliste
    ├── Dockerfile.frontend      # Build Vite servi par Nginx
    └── backend/
        ├── main.go              # Starter API REST + Hub WebSocket en Go
        └── schema.sql           # Schéma SQL PostgreSQL 16
```

> **Note sur la persistance** : dans cet environnement d'exécution, les diagrammes, branches, commits et Pull Requests sont persistés dans un fichier serveur local (`.pinerung-data/store.json`) afin de fonctionner sans base de données externe. Le dossier `deploy/` fournit le schéma et la configuration nécessaires pour basculer vers PostgreSQL et Go en auto-hébergement.

---

## Démarrage rapide (développement local)

### Prérequis
- Node.js 20+
- Une clé API Gemini (`GEMINI_API_KEY`) pour activer la génération UML, les revues de PR IA et la compilation des *Prompt Packs*.

### Installation et lancement

```bash
npm install
```

Configurez vos variables d'environnement à partir de `.env.example` :

```bash
GEMINI_API_KEY="votre_cle_api"
APP_URL="http://localhost:3000"
```

Démarrez le serveur complet (Express + WebSocket + Vite sur le port `3000`) :

```bash
npm run dev
```

Ouvrez ensuite `http://localhost:3000` dans deux onglets différents pour tester la collaboration en temps réel.

### Commandes utiles

| Commande | Description |
| :--- | :--- |
| `npm run dev` | Lance le serveur Express + WebSocket + Vite en mode développement |
| `npm run build` | Compile le frontend React/Vite dans `dist/` |
| `npm run lint` | Vérifie le typage TypeScript (`tsc --noEmit`) |
| `npm start` | Démarre le serveur via `tsx server.ts` |

---

## Déploiement conteneurisé (Docker + Go + PostgreSQL)

Les fichiers de déploiement pour l'architecture cible se trouvent dans le dossier `deploy/` et sont également consultables et téléchargeables depuis l'onglet **Deploy** de l'application :

```bash
docker compose -f deploy/docker-compose.yml up --build
```

Services démarrés :
- **`web`** (`:3000`) : frontend Vite compilé et servi par Nginx.
- **`api`** (`:8080`) : serveur HTTP et WebSocket en Go.
- **`postgres`** (réseau interne) : PostgreSQL 16 initialisé avec `deploy/backend/schema.sql`.

---

## Licence

Ce projet est distribué à des fins de prototypage et de développement collaboratif autour de PlantUML et de l'ingénierie de prompts assistée par IA.
