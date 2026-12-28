import crypto from 'crypto';
import type {
  AgentIdentity,
  ChangeNode,
  ProofGateResult,
  SemanticConflict,
  SignedVerificationProof,
  TrunkProtectionRules,
} from '../src/shared/types.ts';

// Process-scoped signing key (override via PINERUNG_SIGNING_KEY env var in production).
const VERIFIER_SIGNING_KEY =
  process.env.PINERUNG_SIGNING_KEY || crypto.randomBytes(32).toString('hex');

function createEd25519Identity(input: {
  id: string;
  name: string;
  allowedWorkspace: string;
  scopes: string[];
}): AgentIdentity {
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const fp = crypto.createHash('sha256').update(spki).digest('base64').replace(/=+$/, '');
  const pubHex = spki.toString('hex');
  return {
    id: input.id,
    name: input.name,
    keyAlgorithm: 'ed25519',
    keyFingerprint: `SHA256:${fp}`,
    publicKeyShort: `ed25519:${pubHex.slice(-16)}`,
    scopes: input.scopes,
    allowedWorkspace: input.allowedWorkspace,
    canApproveSelf: false,
    canEditTrunkRules: false,
    canLand: false,
    revoked: false,
    createdAt: new Date().toISOString(),
  };
}

export function buildSeedAgentIdentities(): AgentIdentity[] {
  return [
    createEd25519Identity({
      id: 'ag-schema',
      name: 'Agent-Schema',
      allowedWorkspace: 'ephemeral/agent-schema',
      scopes: ['draft:write', 'stack:push'],
    }),
    createEd25519Identity({
      id: 'ag-go-api',
      name: 'Agent-Go-API',
      allowedWorkspace: 'ephemeral/agent-go-api',
      scopes: ['draft:write', 'stack:push'],
    }),
    createEd25519Identity({
      id: 'ag-vite-ui',
      name: 'Agent-Vite-UI',
      allowedWorkspace: 'ephemeral/agent-vite-ui',
      scopes: ['draft:write', 'stack:push'],
    }),
  ];
}

export function buildDefaultTrunkRules(): TrunkProtectionRules {
  return {
    trunkName: 'main',
    requireSignedProof: true,
    requireHumanApproval: true,
    blockSemanticConflicts: true,
    updatedBy: 'System',
    updatedAt: new Date().toISOString(),
  };
}

export function isAgentActor(
  actor: string,
  actorKind: string | undefined,
  identities: AgentIdentity[]
): AgentIdentity | null {
  const norm = actor.trim().toLowerCase();
  const matched = identities.find(
    (ag) => ag.name.toLowerCase() === norm || ag.id.toLowerCase() === norm
  );
  if (matched) return matched;
  if (actorKind === 'agent' || norm.startsWith('agent-')) {
    return {
      id: 'ag-unregistered',
      name: actor || 'Unknown-Agent',
      keyAlgorithm: 'ed25519',
      keyFingerprint: 'SHA256:unregistered',
      publicKeyShort: 'ed25519:unregistered',
      scopes: ['draft:write'],
      allowedWorkspace: 'ephemeral/untrusted',
      canApproveSelf: false,
      canEditTrunkRules: false,
      canLand: false,
      revoked: false,
      createdAt: new Date().toISOString(),
    };
  }
  return null;
}

interface ParsedEntity {
  name: string;
  fields: Set<string>;
}

function parseSchemaEntities(source: string): Map<string, ParsedEntity> {
  const entities = new Map<string, ParsedEntity>();
  const regex = /entity\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(source)) !== null) {
    const name = m[1];
    const body = m[2];
    const fields = new Set<string>();
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/^\*\s*/, '');
      if (!line || line === '--' || line.startsWith("'")) continue;
      const fieldMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
      if (fieldMatch) fields.add(fieldMatch[1]);
    }
    entities.set(name, { name, fields });
  }
  return entities;
}

function extractEndpoints(source: string): Set<string> {
  const matches = source.match(/(?:GET|POST|PUT|DELETE|PATCH)\s+\/api\/[a-zA-Z0-9_/:.-]+/g) ?? [];
  return new Set(matches.map((s) => s.replace(/\s+/g, ' ').trim()));
}

/**
 * Cross-layer semantic contract checker: detects breaking mismatches between
 * schema, backend, frontend, and spec nodes even when zero textual git conflict exists.
 */
export function detectStackSemanticConflicts(
  nodes: ChangeNode[],
  stackId?: string
): SemanticConflict[] {
  const conflicts: SemanticConflict[] = [];
  const stackIds = stackId
    ? [stackId]
    : Array.from(new Set(nodes.map((n) => n.stackId)));

  for (const sid of stackIds) {
    const stackNodes = nodes.filter((n) => n.stackId === sid);
    const schemaNodes = stackNodes.filter((n) => n.layer === 'schema');
    const backendNodes = stackNodes.filter((n) => n.layer === 'backend');
    const frontendNodes = stackNodes.filter((n) => n.layer === 'frontend');
    const specNodes = stackNodes.filter((n) => n.layer === 'spec');

    // 1. Schema entity.field references in Backend / Spec
    const entityOwners = new Map<string, { node: ChangeNode; entity: ParsedEntity }>();
    for (const sn of schemaNodes) {
      const entities = parseSchemaEntities(sn.headSource);
      for (const [ename, entity] of entities.entries()) {
        entityOwners.set(ename, { node: sn, entity });
      }
    }

    for (const consumer of [...backendNodes, ...specNodes]) {
      const refs = consumer.headSource.match(/\b([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)\b/g) ?? [];
      for (const ref of new Set(refs)) {
        const [tbl, col] = ref.split('.');
        const owner = entityOwners.get(tbl);
        if (owner && !owner.entity.fields.has(col)) {
          conflicts.push({
            id: `sem-field-${sid}-${owner.node.changeId}-${consumer.changeId}-${tbl}-${col}`,
            stackId: sid,
            contractKind: 'schema_field',
            severity: 'error',
            sourceChangeId: owner.node.changeId,
            targetChangeId: consumer.changeId,
            symbol: ref,
            summary: `Conflit sémantique inter-fichiers : ${consumer.changeId} référence "${ref}", absent du schéma déclaré dans ${owner.node.changeId}.`,
            remediation: `Aligner le nom de colonne dans ${consumer.changeId} ou rétablir "${col}" dans ${owner.node.changeId}.`,
          });
        }
      }
    }

    // 2. Temporal / quota contract drift: schema defines reset_at, UI handles 429 without reset_at
    for (const sn of schemaNodes) {
      if (/\breset_at\b/.test(sn.headSource)) {
        for (const fn of frontendNodes) {
          if (/\b429\b/.test(fn.headSource) && !/\breset_at\b/.test(fn.headSource)) {
            conflicts.push({
              id: `sem-payload-${sid}-${sn.changeId}-${fn.changeId}-reset_at`,
              stackId: sid,
              contractKind: 'api_payload',
              severity: 'error',
              sourceChangeId: sn.changeId,
              targetChangeId: fn.changeId,
              symbol: 'reset_at',
              summary: `Dérive de contrat sans conflit textuel : ${sn.changeId} expose "reset_at" mais la couche UI ${fn.changeId} (bannière 429) ne le consomme pas.`,
              remediation: `Mettre à jour ${fn.changeId} pour lire "reset_at" (ISO timestamp) ou résoudre le conflit embarqué.`,
            });
          }
        }
      }
    }

    // 3. Backend vs Frontend HTTP contract key check (retry_after_sec)
    for (const bn of backendNodes) {
      if (/\bretry_after_sec\b/.test(bn.headSource)) {
        for (const fn of frontendNodes) {
          if (/\bQuotaExceeded\b/.test(fn.headSource) && !/\bretry_after_sec\b/.test(fn.headSource) && !/\breset_at\b/.test(fn.headSource)) {
            conflicts.push({
              id: `sem-payload-${sid}-${bn.changeId}-${fn.changeId}-retry_after_sec`,
              stackId: sid,
              contractKind: 'api_payload',
              severity: 'warning',
              sourceChangeId: bn.changeId,
              targetChangeId: fn.changeId,
              symbol: 'retry_after_sec',
              summary: `Contrat API asymétrique : ${bn.changeId} renvoie "retry_after_sec" sur 429 QuotaExceeded, mais ${fn.changeId} ne le documente pas dans son composant.`,
              remediation: `Référencer explicitement "retry_after_sec" dans la spec ou le composant UI ${fn.changeId}.`,
            });
          }
        }
      }
    }

    // 4. Endpoint parity between Backend and Frontend / Spec
    const backendEndpoints = new Set<string>();
    for (const bn of backendNodes) {
      for (const ep of extractEndpoints(bn.headSource)) backendEndpoints.add(ep);
    }
    if (backendEndpoints.size > 0) {
      for (const consumer of [...frontendNodes, ...specNodes]) {
        for (const ep of extractEndpoints(consumer.headSource)) {
          if (!backendEndpoints.has(ep)) {
            conflicts.push({
              id: `sem-ep-${sid}-${consumer.changeId}-${ep.replace(/[^a-zA-Z0-9]/g, '')}`,
              stackId: sid,
              contractKind: 'endpoint',
              severity: 'error',
              sourceChangeId: backendNodes[0]?.changeId ?? 'BACKEND',
              targetChangeId: consumer.changeId,
              symbol: ep,
              summary: `Endpoint manquant : ${consumer.changeId} appelle "${ep}", non exposé dans la couche Backend.`,
              remediation: `Ajouter la route "${ep}" dans la couche Backend ou corriger l’appel dans ${consumer.changeId}.`,
            });
          }
        }
      }
    }
  }

  return conflicts;
}

export function evaluateAndSignNodeGates(
  node: ChangeNode,
  stackSemanticConflicts: SemanticConflict[]
): {
  passed: boolean;
  gates: ProofGateResult[];
  signedProof?: SignedVerificationProof;
} {
  const src = node.headSource;
  const trimmed = src.trim();
  const hasStart = /@start(uml|mindmap)/i.test(trimmed);
  const hasEnd = /@end(uml|mindmap)/i.test(trimmed);
  const syntaxOk = hasStart && hasEnd;

  const promptMatches = trimmed.match(/'\s*@prompt(?:\[[^\]]+\])?/gi) ?? [];
  const promptOk = promptMatches.length > 0;

  // SonarQube-like static policy rules
  const unsafePatterns: Array<{ re: RegExp; msg: string }> = [
    { re: /\bDROP\s+TABLE\b/i, msg: 'Instruction destructive DROP TABLE détectée.' },
    { re: /\beval\s*\(/i, msg: 'Appel dynamique eval() interdit.' },
    { re: /\bTODO_BROKEN\b/i, msg: 'Marqueur TODO_BROKEN bloquant.' },
    { re: /(?:password|secret|api_key)\s*[:=]\s*["'][^"']{4,}["']/i, msg: 'Secret codé en dur détecté.' },
  ];
  const staticHit = unsafePatterns.find((p) => p.re.test(src));

  const unresolvedFirstClass = (node.conflicts ?? []).filter((c) => !c.resolved);
  const nodeSemanticErrors = stackSemanticConflicts.filter(
    (c) =>
      c.severity === 'error' &&
      (c.targetChangeId === node.changeId || c.sourceChangeId === node.changeId)
  );
  // Ignore source-side blame if the target layer is the one missing a field already declared cleanly in schema
  const blockingSemantic = nodeSemanticErrors.filter((c) => c.targetChangeId === node.changeId);
  const contractsOk = unresolvedFirstClass.length === 0 && blockingSemantic.length === 0;

  const ext = node.externalStaticGate;
  const externalOk = !ext || ext.status === 'OK';
  const staticOk = !staticHit && externalOk;
  const staticDetail = staticHit
    ? staticHit.msg
    : ext
    ? ext.status === 'OK'
      ? `SonarQube Quality Gate OK (${ext.projectKey}) + règles locales validées.`
      : `SonarQube Quality Gate ${ext.status} (${ext.projectKey}) — quarantaine maintenue.`
    : 'Aucun secret codé en dur, instruction destructive ni marqueur bloquant (mode local).';

  const gates: ProofGateResult[] = [
    {
      id: 'plantuml_syntax',
      label: 'Compilation / Syntaxe PlantUML',
      status: syntaxOk ? 'passed' : 'failed',
      detail: syntaxOk
        ? 'Balises @start/@end équilibrées et parsables.'
        : 'Balises @startuml / @enduml manquantes.',
    },
    {
      id: 'prompt_specs',
      label: 'Traçabilité @prompt',
      status: promptOk ? 'passed' : 'failed',
      detail: promptOk
        ? `${promptMatches.length} directive(s) @prompt vérifiée(s).`
        : 'Au moins une directive @prompt est requise avant revue humaine.',
    },
    {
      id: 'static_analysis',
      label: 'Analyse statique (SonarQube)',
      status: staticOk ? 'passed' : 'failed',
      detail: staticDetail,
    },
    {
      id: 'contract_tests',
      label: 'Tests de contrat & sémantique',
      status: contractsOk ? 'passed' : 'failed',
      detail: contractsOk
        ? 'Aucun conflit textuel ou sémantique bloquant sur ce nœud.'
        : [
            unresolvedFirstClass.length > 0
              ? `${unresolvedFirstClass.length} conflit(s) de première classe ouvert(s)`
              : '',
            blockingSemantic.length > 0
              ? `${blockingSemantic.length} conflit(s) sémantique(s) (${blockingSemantic.map((x) => x.symbol).join(', ')})`
              : '',
          ]
            .filter(Boolean)
            .join(' · '),
    },
  ];

  const passed = gates.every((g) => g.status === 'passed');
  if (!passed) {
    return { passed: false, gates };
  }

  const patchId = node.patchId ?? node.contentHash;
  const signedAt = new Date().toISOString();
  const payloadToSign = JSON.stringify({
    changeId: node.changeId,
    rev: node.revision,
    contentHash: node.contentHash,
    patchId,
    gates: gates.map((g) => `${g.id}:${g.status}`),
  });
  const signature = crypto
    .createHmac('sha256', VERIFIER_SIGNING_KEY)
    .update(payloadToSign)
    .digest('hex');

  return {
    passed: true,
    gates,
    signedProof: {
      proofId: `prf-${signature.slice(0, 10)}`,
      changeId: node.changeId,
      rev: node.revision,
      contentHash: node.contentHash,
      patchId,
      gates,
      signature,
      verifierId: 'pinerung-gatekeeper-v1',
      signedAt,
    },
  };
}
