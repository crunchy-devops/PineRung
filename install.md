# Guide d’installation et d’initialisation — PineRung

Ce guide explique comment déployer **PineRung** (en local ou via Docker), choisir les bons diagrammes PlantUML à partir de votre cahier des charges et initialiser votre premier projet piloté par des directives `@prompt`.

---

## 1. Prérequis

Selon le mode de déploiement choisi :

- **Mode local (Express + Vite + WebSocket)** : Node.js **22+**, `npm` et une clé `GEMINI_API_KEY` pour les fonctionnalités IA.
- **Mode conteneurisé (Vite + Backend Go + PostgreSQL 16)** : **Docker** et **Docker Compose v2**, ainsi qu’une clé `GEMINI_API_KEY`.
- **Optionnel (workflow colocalisé)** : le client **Jujutsu (`jj`)** à côté de **Git** si vous souhaitez piloter vos dépôts locaux avec la même sémantique que le *Change Graph*.

---

## 2. Déployer PineRung

### Option A — Démarrage rapide en local (recommandé pour démarrer)

1. Copiez le fichier d’environnement et renseignez votre clé Gemini :
   ```bash
   cp .env.example .env
   ```
   Variables attendues dans `.env` :
   ```env
   GEMINI_API_KEY="votre_cle_api_gemini"
   APP_URL="http://localhost:3000"
   ```
   > Ne placez jamais de clé API côté frontend : tous les appels Gemini passent par les routes serveur `/api/ai/*`.

2. Installez les dépendances et lancez le serveur :
   ```bash
   npm install
   npm run dev
   ```

3. Ouvrez **http://localhost:3000**.  
   Les données de l’espace de travail (diagrammes, branches, commits, Pull Requests, nœuds du *Change Graph*, journal d’opérations et lots de *Merge Queue*) sont persistées automatiquement dans `.pinerung-data/store.json`.

4. Pour un build et une exécution de production :
   ```bash
   npm run build
   npm start
   ```

---

### Option B — Déploiement Docker complet (Vite + Go + PostgreSQL 16)

Le blueprint conteneurisé se trouve dans le dossier `deploy/` (`docker-compose.yml`, `Dockerfile.frontend`, `Dockerfile.backend`, `backend/main.go`, `backend/schema.sql`).

1. Exportez la variable `GEMINI_API_KEY` et remplacez le mot de passe PostgreSQL par défaut (`change_me_in_env`) dans `deploy/docker-compose.yml` avant la mise en production :
   ```bash
   export GEMINI_API_KEY="votre_cle_api_gemini"
   ```

2. Démarrez la stack complète :
   ```bash
   docker compose -f deploy/docker-compose.yml up --build -d
   ```

3. Au premier démarrage de PostgreSQL (`pinerung-db`), le script `deploy/backend/schema.sql` est exécuté automatiquement pour créer :
   - Les tables cœur : `diagrams`, `branches`, `commits`, `pull_requests`.
   - Le moteur DAG *greenfield* : `stacks`, `stack_nodes` (avec `change_id` stable et `patch_id` sémantique), `stack_node_approvals`, `stack_node_comments` et `merge_queue_batches`.

4. Vérifiez l’état des services :
   ```bash
   docker compose -f deploy/docker-compose.yml ps
   ```
   - Interface web PineRung : **http://localhost:3000**
   - API Go & serveur Git / WebSocket : **http://localhost:8080**
   - PostgreSQL 16 : interne au réseau Docker `pinerung` (port `5432` non exposé publiquement).

---

### Option C — Activer un workspace colocalisé `.jj` / `.git` (optionnel)

Pour que vos développeurs et votre CI continuent d’utiliser Git normalement tout en profitant des révisions immédiates et du retour arrière trivial (`jj op undo`) :

```bash
jj git init --colocate   # Initialise .jj à côté de .git sans casser la CI
jj status                # Inspecte le commit de copie de travail @ (sans git add)
jj new                   # Ouvre une nouvelle révision atomique
jj op undo               # Annule la dernière mutation ou hallucination d’agent
```

---

## 3. Choisir les bons diagrammes selon le cahier des charges

Chaque section de votre cahier des charges ou liste d’exigences correspond à un type de diagramme précis dans PineRung. Commencez toujours par les exigences métier avant de descendre vers le schéma et les contrats techniques.

| Nature des exigences dans le cahier des charges | Diagramme PineRung à créer | Ce qu’il produit / vérifie |
| --- | --- | --- |
| **Vision produit, découpage fonctionnel, périmètre MVP** | `mindmap` | Arborescence claire des modules, epics et fonctionnalités à prioriser. |
| **Processus métier, responsabilités, validations, circuits d’approbation** | `activity` *(BPM avec swimlanes `\|Rôle\|`)* | Colonnes par rôle + **génération automatique de la matrice RACI** (et export CSV/Markdown). |
| **Échanges API, parcours utilisateur, webhooks, orchestration IA/asynchrone** | `sequence` | Chronologie des appels, blocs `alt`/`else`, codes d’erreur et contrats de requêtes. |
| **Modèle de données, règles de persistance, contraintes d’unicité** | `er` | Entités, clés primaires/étrangères, cardinalités et contraintes SQL. |
| **Architecture technique, microservices, conteneurs, flux réseau** | `component` | Topologie des services (frontend, API, DB, queues, services externes). |
| **Contrats de domaine, structs Go, interfaces et méthodes** | `class` | Types, attributs, signatures et dépendances exploitables par les agents. |
| **Cycles de vie (commande, ticket, PR, paiement, statut dossier)** | `state` | États autorisés, transitions valides et garde-fous métier. |

> **Règle pratique** : pour un projet complet, 4 diagrammes suffisent généralement à cadrer le socle avant le premier commit de code : **1 `activity` (BPM + RACI)**, **1 `er` (données)**, **1 `sequence` (flux critique)** et **1 `component` (architecture)**.

---

## 4. Initialiser votre premier projet à partir des exigences

### Étape 1 — Transformer les exigences en directives `@prompt`

PineRung reconnaît des commentaires PlantUML structurés directement liés aux diagrammes :

```plantuml
' @prompt[system] Rôle ou composant : contexte global et invariants d’architecture.
' @prompt[feature] Cible : comportement fonctionnel attendu.
' @prompt[constraint] Cible : règle de sécurité, performance ou gouvernance.
' @prompt[test] Cible : scénario de vérification ou cas d’erreur obligatoire.
```

Exemples tirés d’un cahier des charges « Gestion des commandes » :
- *Exigence métier* : « Toute commande dépassant le plafond de crédit doit être validée par la Direction. »  
  → `' @prompt[constraint] Finance: Exiger l’approbation Direction si le crédit est insuffisant.`
- *Exigence technique* : « L’API doit répondre HTTP 429 avec `retry_after_sec` en cas de dépassement de quota. »  
  → `' @prompt[test] Go API: Vérifier que HTTP 429 renvoie retry_after_sec.`

### Étape 2 — Créer vos diagrammes dans l’ordre recommandé

Cliquez sur **New Diagram** (en haut à droite) et créez chaque diagramme en sélectionnant son type.

#### 1. Cadrage fonctionnel (`mindmap`)
Listez les grands domaines fonctionnels issus du cahier des charges.

#### 2. Processus métier & gouvernance (`activity` BPM → Tableau RACI)
Décrivez les étapes dans des *swimlanes* `|Rôle|` et ajoutez des annotations `' @raci`. Exemple prêt à copier-coller :

```plantuml
@startuml
title Validation Commande (BPM)
' @prompt[feature] BPM: Générer le tableau RACI depuis les swimlanes et contrôler l’unicité du rôle Accountable (A).
' @prompt[constraint] Gouvernance: Chaque décision métier doit avoir exactement un rôle A.

|Client|
start
:Soumettre la commande; ' @raci R=Client, I=Commercial

|Commercial|
:Vérifier le dossier client; ' @raci R=Commercial, C=Finance

|Finance|
if (Crédit suffisant ?) then (oui)
  :Valider le paiement; ' @raci R/A=Finance, I=Commercial
else (non)
  :Demander accord Direction; ' @raci R=Finance, A=Direction, I=Client
endif

|Direction|
:Approuver et clôturer; ' @raci R/A=Direction, I=Finance
stop
@enduml
```

Basculez ensuite l’aperçu à droite du Studio sur **Tableau RACI** :
- Le tableau est généré automatiquement à partir des *swimlanes*.
- Vous pouvez vérifier les alertes de gouvernance (absence de `A`, doublon de `A`, etc.), enrichir la matrice par IA puis exporter en **CSV** ou **Markdown** ou réécrire les annotations `@raci` directement dans le source.

#### 3. Modèle de données (`er`)
Traduisez les objets métier et leurs contraintes d’intégrité en entités et relations (`||--o{`).

#### 4. Flux critiques (`sequence`)
Modélisez les scénarios nominaux et les cas d’erreur (`alt` / `else`) pour figer les contrats d’API avant développement.

#### 5. Architecture (`component`) et contrats (`class` / `state`)
Complétez avec la topologie conteneurisée (`component`) et, si nécessaire, les interfaces métier (`class`) ou cycles de vie (`state`).

### Étape 3 — Générer ou raffiner avec la barre IA du Studio

Dans le **Studio**, utilisez la barre de prompt en bas de l’écran pour transformer une exigence brute du cahier des charges en PlantUML enrichi de directives `@prompt` :

> Exemple : *« Ajoute une étape de notification webhook après la validation du paiement, un retry avec backoff exponentiel et une directive @prompt[test] correspondante. »*

Le diagramme SVG se met à jour en direct et est synchronisé par WebSocket avec les collaborateurs présents sur la même branche.

### Étape 4 — Compiler le pack de prompts de mise en œuvre

Ouvrez l’onglet **Prompts** dans la barre supérieure :
- Consultez toutes les directives `@prompt` extraites de vos diagrammes.
- Compilez un **Prompt Pack** structuré à partir d’un diagramme pour guider le *vibe-coding* ou vos agents de génération de code (backend Go, frontend Vite, migrations SQL et tests).

### Étape 5 — Orchestrer les changements dans le **Change Graph**

Ouvrez l’onglet **Change Graph** pour passer des exigences aux changements empilés (DAG) :

1. **Planifier une stack multi-agents** : saisissez l’objectif fonctionnel dans la barre *Planifier une stack multi-agents* (ex. *« Ajouter la journalisation d’audit RBAC sur Schema + API Go + UI Vite »*) et cliquez sur **Générer Stack IA**.
2. **Suivre l’identité logique (`Change ID`) et l’`Interdiff`** :
   - Cliquez sur **Approuver** pour figer la référence de revue humaine et le `patch-id` sémantique.
   - Après une nouvelle révision (`@rN`), ouvrez l’onglet **Interdiff** pour ne relire que ce qui a évolué depuis la dernière revue.
   - Les commentaires et approbations restent attachés au `Change ID` (et les approbations sont préservées après un rebase serveur si le `patch-id` n’a pas changé).
3. **Arbitrer les conflits de première classe** : un conflit détecté sur un nœud reste stocké dans son commit sans bloquer les maillons suivants. Choisissez *Garder courant*, *Garder upstream* ou *Fusionner les deux*.
4. **Fusionner via la `Merge Queue` atomique** :
   - Passez sur la vue **Merge Queue** puis cliquez sur **Enfiler la stack active**.
   - Lancez **Exécuter** (ou **Simuler échec maillon #N** pour vérifier que le maillon fautif et ses dépendants sont éjectés proprement sans polluer `main`).
5. **Annuler en un clic (`Op Log`)** : en cas d’erreur ou d’hallucination d’un agent, ouvrez **Op Log** et cliquez sur **Annuler** sur l’opération concernée.

---

## 5. Collaboration temps réel et Pull Requests

- **Branches & Commits** : dans le Studio, créez une branche dédiée (bouton **Branch**), modifiez le diagramme, puis enregistrez un snapshot avec **Commit**.
- **Pull Requests** : sur une branche autre que `main`, cliquez sur **Open PR**. Dans l’onglet **Pull Requests**, l’équipe peut consulter le diff ligne par ligne, commenter, lancer une **revue IA**, approuver puis fusionner.
- **Présence en direct** : le compteur en ligne et les curseurs distants dans l’éditeur sont synchronisés via WebSocket (`/ws`).

---

## 6. Vérification et dépannage rapide

- **Les fonctionnalités IA renvoient une erreur** : vérifiez que `GEMINI_API_KEY` est bien définie dans `.env` (mode local) ou dans l’environnement Docker avant `docker compose up`, puis redémarrez le serveur.
- **Réinitialiser les données locales de démonstration** : arrêtez le serveur, supprimez `.pinerung-data/store.json`, puis relancez `npm run dev` — les diagrammes et la stack de référence seront régénérés automatiquement.
- **Vérifier le schéma PostgreSQL sous Docker** :
  ```bash
  docker compose -f deploy/docker-compose.yml exec postgres \
    psql -U pinerung -d pinerung_meta -c "\dt"
  ```
- **Vérifier la compilation TypeScript et le build** :
  ```bash
  npm run lint && npm run build
  ```
