import { GoogleGenAI } from '@google/genai';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateUMLFromPrompt(params: {
  prompt: string;
  currentSource?: string;
  diagramType?: string;
  mode: 'create' | 'refine';
}): Promise<{ source: string; summary: string; promptsAdded: string[] }> {
  const ai = getClient();
  const sys = `You are a PlantUML architecture engineer inside PineRung, a collaborative diagram studio that embeds AI prompts inside PlantUML comments.
Rules:
1. Return ONLY valid JSON matching the schema.
2. Wrap PlantUML output in @startuml ... @enduml (or @startmindmap ... @endmindmap for mindmaps).
3. Include 2 to 4 crisp embedded prompt comments using the exact syntax:
   ' @prompt[system|feature|constraint|test] TargetName: clear actionable engineering instruction
4. Keep syntax compatible with standard PlantUML (sequence, class, activity, component, er, state, or mindmap).
5. Prefer clean, readable participant/node names and clear arrow labels.`;

  const userPrompt =
    params.mode === 'refine' && params.currentSource
      ? `Refine or extend the following PlantUML diagram according to this instruction:\n\nInstruction: ${params.prompt}\n\nCurrent diagram:\n${params.currentSource}`
      : `Create a ${params.diagramType || 'sequence'} PlantUML diagram for the following requirement:\n\n${params.prompt}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: userPrompt,
    system_instruction: sys,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Complete valid PlantUML source including @prompt comment lines.' },
          summary: { type: 'string', description: 'One-sentence summary of what was generated or changed.' },
          promptsAdded: {
            type: 'array',
            items: { type: 'string' },
            description: 'Short list of the AI prompt directives embedded in the diagram.',
          },
        },
        required: ['source', 'summary', 'promptsAdded'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Model returned an empty response.');
  }
  return JSON.parse(text) as { source: string; summary: string; promptsAdded: string[] };
}

export async function reviewPullRequestDiff(params: {
  title: string;
  description: string;
  baseSource: string;
  headSource: string;
}): Promise<{ summary: string; score: string; risks: string[]; promptSuggestions: string[] }> {
  const ai = getClient();
  const sys = `You are a principal software architect reviewing a vibe-coding Pull Request containing PlantUML changes and @prompt specifications.
Evaluate architectural clarity, missing failure modes, security constraints, and prompt completeness. Return ONLY JSON matching the schema. Keep points concrete and concise.`;

  const prompt = `PR Title: ${params.title}
Description: ${params.description || 'No description provided'}

--- BASE (target branch) ---
${params.baseSource}

--- HEAD (source branch) ---
${params.headSource}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction: sys,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Concise 2-3 sentence architectural review summary.' },
          score: { type: 'string', description: 'Readiness label such as Ready, Needs Clarification, or Changes Recommended.' },
          risks: {
            type: 'array',
            items: { type: 'string' },
            description: 'Up to 4 concrete architectural risks or missing edge cases.',
          },
          promptSuggestions: {
            type: 'array',
            items: { type: 'string' },
            description: 'Up to 3 copy-ready @prompt[...] annotation lines to improve the diagram.',
          },
        },
        required: ['summary', 'score', 'risks', 'promptSuggestions'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Model returned an empty review.');
  }
  return JSON.parse(text) as { summary: string; score: string; risks: string[]; promptSuggestions: string[] };
}

export async function compilePromptPackFromUML(params: {
  title: string;
  source: string;
}): Promise<{ systemPrompt: string; tasks: string[]; edgeCases: string[] }> {
  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: `Compile a vibe-coding implementation prompt pack from this PlantUML diagram.\n\nDiagram title: ${params.title}\n\n${params.source}`,
    system_instruction:
      'Transform the PlantUML diagram and its @prompt annotations into a crisp engineering prompt pack for building the system (Vite/React + Go + PostgreSQL friendly). Return ONLY JSON.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          systemPrompt: { type: 'string', description: 'A cohesive prompt developers can paste into a coding assistant.' },
          tasks: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered implementation milestones derived from the UML.',
          },
          edgeCases: {
            type: 'array',
            items: { type: 'string' },
            description: 'Important validation, failure, or concurrency edge cases to verify.',
          },
        },
        required: ['systemPrompt', 'tasks', 'edgeCases'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Model returned an empty prompt pack.');
  }
  return JSON.parse(text) as { systemPrompt: string; tasks: string[]; edgeCases: string[] };
}

export async function enrichRaciFromBPM(params: {
  source: string;
  roles: string[];
  tasks: Array<{ index: number; label: string; ownerLane: string; kind: string }>;
}): Promise<{
  summary: string;
  assignments: Array<{
    taskIndex: number;
    entries: Array<{ role: string; code: 'R' | 'A' | 'C' | 'I' | 'R/A' }>;
  }>;
}> {
  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: `Analyze this PlantUML BPM swimlane diagram and propose a complete, balanced RACI matrix.

Roles (swimlanes): ${params.roles.join(', ')}

Tasks:
${params.tasks.map((t) => `#${t.index} [${t.ownerLane}] (${t.kind}): ${t.label}`).join('\n')}

Diagram source:
${params.source}`,
    system_instruction: `You are a BPM & IT governance expert.
Assign R (Responsible), A (Accountable), C (Consulted), I (Informed), or R/A for every task across the given swimlane roles.
Strict RACI rules:
- Every task MUST have at least one R (or R/A), usually the ownerLane.
- Every task MUST have EXACTLY ONE A (or R/A).
- Add realistic C (Consulted) and I (Informed) stakeholders where cross-functional handoffs or notifications occur.
- Use ONLY exact role names from the provided Roles list.
- Write the short summary in French. Return ONLY valid JSON matching the schema.`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Short 1-2 sentence French summary of the RACI recommendations.' },
          assignments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                taskIndex: { type: 'integer' },
                entries: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      role: { type: 'string' },
                      code: { type: 'string', enum: ['R', 'A', 'C', 'I', 'R/A'] },
                    },
                    required: ['role', 'code'],
                  },
                },
              },
              required: ['taskIndex', 'entries'],
            },
          },
        },
        required: ['summary', 'assignments'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Model returned an empty RACI proposal.');
  }
  return JSON.parse(text) as {
    summary: string;
    assignments: Array<{
      taskIndex: number;
      entries: Array<{ role: string; code: 'R' | 'A' | 'C' | 'I' | 'R/A' }>;
    }>;
  };
}

export async function planMultiAgentStack(params: {
  featureGoal: string;
}): Promise<{
  stackTitle: string;
  nodes: Array<{
    changeKey: string;
    title: string;
    intent: string;
    layer: 'schema' | 'backend' | 'frontend' | 'spec' | 'infra';
    author: string;
    parentKeys: string[];
    headSource: string;
  }>;
}> {
  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: `Decompose this feature requirement into a 4-node AI-native stacked Change Graph (DAG) across interdependent layers so multiple agents can work in parallel:

Requirement: ${params.featureGoal}`,
    system_instruction: `You are the architect of PineRung's greenfield Verified Change Graph engine.
Produce exactly 4 ChangeNodes in topological order:
1. A root node (layer "schema", parentKeys: [], author: "Agent-Schema") with an ER PlantUML diagram.
2. A backend node (layer "backend", parentKeys: [key1], author: "Agent-Go-API") with a Sequence PlantUML diagram.
3. A frontend node (layer "frontend", parentKeys: [key1], author: "Agent-Vite-UI") with a Component PlantUML diagram (parallel to backend!).
4. An integration gate node (layer "spec", parentKeys: [key2, key3], author: "Agent-Verifier") with an Activity/BPM swimlane PlantUML diagram.

Rules:
- Every headSource MUST start with @startuml and end with @enduml.
- Every headSource MUST include at least one ' @prompt[role] Target: ... comment line.
- Write stackTitle, title, and intent in French.
- Keep PlantUML syntax clean and concise. Return ONLY valid JSON matching the schema.`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          stackTitle: { type: 'string' },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                changeKey: { type: 'string', description: 'Short uppercase key like DB-01, API-02, UI-03, GATE-04' },
                title: { type: 'string' },
                intent: { type: 'string' },
                layer: { type: 'string', enum: ['schema', 'backend', 'frontend', 'spec', 'infra'] },
                author: { type: 'string' },
                parentKeys: { type: 'array', items: { type: 'string' } },
                headSource: { type: 'string' },
              },
              required: ['changeKey', 'title', 'intent', 'layer', 'author', 'parentKeys', 'headSource'],
            },
          },
        },
        required: ['stackTitle', 'nodes'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Model returned an empty stack plan.');
  return JSON.parse(text);
}

export async function verifyChangeGraphCoherence(params: {
  stackTitle: string;
  nodes: Array<{
    changeId: string;
    layer: string;
    title: string;
    parentIds: string[];
    headSource: string;
  }>;
}): Promise<{
  summary: string;
  verdicts: Array<{
    changeId: string;
    status: 'verified' | 'conflict' | 'pending';
    note: string;
  }>;
}> {
  const ai = getClient();
  const payloadText = params.nodes
    .map(
      (n) =>
        `=== ${n.changeId} [${n.layer}] — ${n.title} (parents: ${n.parentIds.join(', ') || 'ROOT'}) ===\n${n.headSource}`
    )
    .join('\n\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: `Audit semantic coherence across all layers of this stacked Change Graph:\nStack: ${params.stackTitle}\n\n${payloadText}`,
    system_instruction: `You are a formal verification & architecture reviewer checking a multi-agent stacked Change Graph.
Inspect field names, contract endpoints, error codes, and @prompt alignment across layers (schema -> backend -> frontend -> spec).
For each changeId, return verdict "verified", "conflict", or "pending" and a crisp 1-sentence note in French. Return ONLY JSON.`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          verdicts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                changeId: { type: 'string' },
                status: { type: 'string', enum: ['verified', 'conflict', 'pending'] },
                note: { type: 'string' },
              },
              required: ['changeId', 'status', 'note'],
            },
          },
        },
        required: ['summary', 'verdicts'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Model returned an empty coherence audit.');
  return JSON.parse(text);
}


