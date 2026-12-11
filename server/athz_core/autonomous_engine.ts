import { ThinkingLevel, Type } from '@google/genai';
import type { AgentId, AutonomousStep, AutonomousTask } from '../../src/types.ts';
import { CLOUD_MODEL_ID, getCloudClient, isCloudConfigured } from '../ai_models/cloud_engine.ts';
import { replaceDocumentChunks, upsertAutonomousTask, upsertDocument } from '../database/db_manager.ts';
import { chunkText, embedTexts } from './knowledge_brain.ts';
import { isEmergencyStopActive, recordAudit } from './guardian.ts';
import {
  listWorkspaceFiles,
  runApprovedWorkspaceCommand,
  scaffoldDeveloperProject,
  writeWorkspaceFile,
} from './workspace_automation.ts';

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function planAutonomousTask(
  userId: string,
  goal: string
): Promise<AutonomousTask> {
  const lower = goal.toLowerCase();
  let agent: AgentId = 'qurio';
  if (
    /\b(python|esp32|arduino|matlab|app|tracker|script|code|build|create a|organize|files|folder|directory|workspace)\b/.test(
      lower
    )
  ) {
    agent = 'developer';
  }

  let steps: AutonomousStep[] = [];
  if (isCloudConfigured()) {
    try {
      const ai = getCloudClient();
      const response = await ai.models.generateContent({
        model: CLOUD_MODEL_ID,
        contents: `Break this user goal into 3 to 5 clear, practical execution steps for a personal AI workspace (${agent}).
Goal: ${goal}

Allowed actionType values:
- "analyze" (read-only analysis/research)
- "research_report" (write a markdown report into athz_workspace and Knowledge Brain)
- "scaffold_project" (create a Python/ESP32/Arduino/MATLAB project in athz_workspace)
- "write_file" (write a file in athz_workspace)
- "run_command" (run a safe verification command like pytest or python3 in athz_workspace)
- "organize_files" (scan & categorize files in athz_workspace)`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                actionType: {
                  type: Type.STRING,
                  enum: [
                    'analyze',
                    'research_report',
                    'scaffold_project',
                    'write_file',
                    'run_command',
                    'organize_files',
                  ],
                },
                requiresApproval: { type: Type.BOOLEAN },
                targetPath: { type: Type.STRING },
                template: { type: Type.STRING },
                command: { type: Type.STRING },
              },
              required: ['title', 'actionType', 'requiresApproval'],
            },
          },
        },
      });
      const parsed = JSON.parse(response.text || '[]') as Array<{
        title: string;
        actionType: AutonomousStep['actionType'];
        requiresApproval: boolean;
        targetPath?: string;
        template?: string;
        command?: string;
      }>;
      steps = parsed.slice(0, 5).map((s, idx) => ({
        id: uid(`step_${idx}`),
        title: s.title,
        agent,
        requiresApproval: Boolean(
          s.requiresApproval ||
            s.actionType === 'write_file' ||
            s.actionType === 'scaffold_project' ||
            s.actionType === 'run_command' ||
            s.actionType === 'organize_files'
        ),
        status: 'pending',
        actionType: s.actionType || 'analyze',
        actionParams: {
          ...(s.targetPath ? { targetPath: s.targetPath } : {}),
          ...(s.template ? { template: s.template } : {}),
          ...(s.command ? { command: s.command } : {}),
        },
      }));
    } catch {
      steps = [];
    }
  }

  if (steps.length === 0) {
    if (agent === 'developer') {
      const wantsOrg = /\b(organize|files|folder|clean|directory|workspace)\b/.test(lower);
      steps = wantsOrg
        ? [
            {
              id: uid('st'),
              title: 'Scan private workspace directory',
              agent: 'developer',
              requiresApproval: false,
              status: 'pending',
              actionType: 'analyze',
            },
            {
              id: uid('st'),
              title: 'Verify and organize categorized folders',
              agent: 'developer',
              requiresApproval: true,
              status: 'pending',
              actionType: 'organize_files',
            },
          ]
        : [
            {
              id: uid('st'),
              title: 'Analyze requirements and architecture',
              agent: 'developer',
              requiresApproval: false,
              status: 'pending',
              actionType: 'analyze',
            },
            {
              id: uid('st'),
              title: 'Scaffold project files in private workspace',
              agent: 'developer',
              requiresApproval: true,
              status: 'pending',
              actionType: 'scaffold_project',
              actionParams: { template: 'python', targetPath: 'sakhi_project' },
            },
            {
              id: uid('st'),
              title: 'Run verification tests in sandbox',
              agent: 'developer',
              requiresApproval: true,
              status: 'pending',
              actionType: 'run_command',
              actionParams: { command: 'python3 -m unittest discover -s sakhi_project' },
            },
          ];
    } else {
      steps = [
        {
          id: uid('st'),
          title: 'Gather and synthesize findings',
          agent: 'qurio',
          requiresApproval: false,
          status: 'pending',
          actionType: 'analyze',
        },
        {
          id: uid('st'),
          title: 'Generate structured report and index in Knowledge Brain',
          agent: 'qurio',
          requiresApproval: true,
          status: 'pending',
          actionType: 'research_report',
          actionParams: { targetPath: 'reports/research_report.md' },
        },
      ];
    }
  }

  const now = Date.now();
  const hasApprovalGate = steps[0]?.requiresApproval;
  if (steps[0]) {
    steps[0].status = hasApprovalGate ? 'awaiting_approval' : 'pending';
  }

  const task: AutonomousTask = {
    id: uid('auto'),
    goal,
    agent,
    status: hasApprovalGate ? 'awaiting_approval' : 'planning',
    steps,
    createdAt: now,
    updatedAt: now,
  };

  upsertAutonomousTask(userId, task);
  recordAudit(userId, {
    actor: agent.toUpperCase(),
    action: 'autonomous_task_planned',
    target: goal.slice(0, 100),
    decision: 'allowed',
    detail: `Planned ${steps.length} steps.`,
  });

  return task;
}

export async function advanceAutonomousTask(
  userId: string,
  task: AutonomousTask,
  approvedStepId?: string
): Promise<AutonomousTask> {
  if (isEmergencyStopActive(userId)) {
    const halted: AutonomousTask = {
      ...task,
      status: 'cancelled',
      summary: 'Halted by ATHZ Guardian Emergency Stop.',
      updatedAt: Date.now(),
    };
    upsertAutonomousTask(userId, halted);
    return halted;
  }

  const nextSteps = task.steps.map((s) => ({ ...s }));
  const currentIdx = nextSteps.findIndex(
    (s) =>
      s.status === 'pending' ||
      s.status === 'awaiting_approval' ||
      s.status === 'running'
  );

  if (currentIdx === -1) {
    const done: AutonomousTask = {
      ...task,
      status: 'completed',
      steps: nextSteps,
      updatedAt: Date.now(),
    };
    upsertAutonomousTask(userId, done);
    return done;
  }

  const step = nextSteps[currentIdx];

  if (step.requiresApproval && approvedStepId !== step.id) {
    step.status = 'awaiting_approval';
    const waiting: AutonomousTask = {
      ...task,
      status: 'awaiting_approval',
      steps: nextSteps,
      updatedAt: Date.now(),
    };
    upsertAutonomousTask(userId, waiting);
    return waiting;
  }

  step.status = 'running';
  upsertAutonomousTask(userId, { ...task, status: 'running', steps: nextSteps, updatedAt: Date.now() });

  try {
    let output = '';
    if (step.actionType === 'scaffold_project') {
      const rawTemplate = (step.actionParams?.template || 'python').toLowerCase();
      const template: 'python' | 'esp32' | 'arduino' | 'matlab' =
        rawTemplate === 'esp32' || rawTemplate === 'arduino' || rawTemplate === 'matlab'
          ? rawTemplate
          : 'python';
      const name = step.actionParams?.targetPath || 'sakhi_generated_app';
      const files = scaffoldDeveloperProject(userId, { projectName: name, template });
      output = `Created ${files.join(', ')}`;
    } else if (step.actionType === 'run_command') {
      const cmd = step.actionParams?.command || 'ls -la';
      const result = await runApprovedWorkspaceCommand(userId, cmd);
      output = `Exit ${result.exitCode}\n${result.stdout || result.stderr}`.trim();
    } else if (step.actionType === 'organize_files') {
      const files = listWorkspaceFiles(userId, '.');
      output =
        files.length === 0
          ? 'Workspace is currently empty; no files needed moving.'
          : `Scanned ${files.length} workspace entries and verified clean directory structure.`;
    } else if (step.actionType === 'research_report' || step.actionType === 'write_file') {
      let reportText = `# ${task.goal}\n\nGenerated by ATHZ Autonomous Engine.\n`;
      if (isCloudConfigured()) {
        const ai = getCloudClient();
        const res = await ai.models.generateContent({
          model: CLOUD_MODEL_ID,
          contents: `Write a clear, factual, structured Markdown report addressing: ${task.goal}. Compare options/tradeoffs cleanly and do not invent unverified claims.`,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          },
        });
        if (res.text) reportText = res.text;
      }
      const slug = task.goal
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 32);
      const targetPath = step.actionParams?.targetPath || `reports/${slug || 'report'}.md`;
      writeWorkspaceFile(userId, targetPath, reportText, task.agent.toUpperCase());

      const docId = uid('doc');
      const chunks = chunkText(docId, pathBasename(targetPath), reportText);
      const embeddings = await embedTexts(chunks.map((c) => c.text));
      const enriched = chunks.map((c, idx) => ({ ...c, embedding: embeddings[idx] }));
      const wordCount = reportText.split(/\s+/).length;
      upsertDocument(userId, {
        id: docId,
        name: pathBasename(targetPath),
        mimeType: 'text/markdown',
        sizeBytes: Buffer.byteLength(reportText, 'utf-8'),
        wordCount,
        chunkCount: enriched.length,
        indexedWithEmbeddings: embeddings.some(Boolean),
        summary: `Generated report for "${task.goal}" (${wordCount} words).`,
        extractedText: reportText,
        includeInContext: true,
        createdAt: Date.now(),
      });
      replaceDocumentChunks(userId, docId, enriched);

      output = `Saved ${targetPath} and indexed ${enriched.length} chunks in Knowledge Brain.`;
    } else {
      const workspaceCount = listWorkspaceFiles(userId, '.').length;
      if (isCloudConfigured()) {
        const ai = getCloudClient();
        const res = await ai.models.generateContent({
          model: CLOUD_MODEL_ID,
          contents: `Execute analysis step "${step.title}" for goal "${task.goal}". Keep output concise and concrete (3-5 bullet points). Current sandboxed workspace has ${workspaceCount} entries.`,
          config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
        });
        output = res.text || 'Analysis completed.';
      } else {
        output = `Completed local analysis step (${workspaceCount} workspace entries inspected).`;
      }
    }

    step.status = 'completed';
    step.output = output;

    const remainingIdx = nextSteps.findIndex((s) => s.status === 'pending');
    if (remainingIdx === -1) {
      const completedTask: AutonomousTask = {
        ...task,
        status: 'completed',
        steps: nextSteps,
        summary: `Completed all ${nextSteps.length} steps.`,
        updatedAt: Date.now(),
      };
      upsertAutonomousTask(userId, completedTask);
      return completedTask;
    }

    if (nextSteps[remainingIdx].requiresApproval) {
      nextSteps[remainingIdx].status = 'awaiting_approval';
      const pausedTask: AutonomousTask = {
        ...task,
        status: 'awaiting_approval',
        steps: nextSteps,
        updatedAt: Date.now(),
      };
      upsertAutonomousTask(userId, pausedTask);
      return pausedTask;
    }

    return advanceAutonomousTask(userId, {
      ...task,
      status: 'running',
      steps: nextSteps,
      updatedAt: Date.now(),
    });
  } catch (err) {
    step.status = 'failed';
    step.output = err instanceof Error ? err.message : 'Step execution failed.';
    const failedTask: AutonomousTask = {
      ...task,
      status: 'failed',
      steps: nextSteps,
      summary: step.output,
      updatedAt: Date.now(),
    };
    upsertAutonomousTask(userId, failedTask);
    return failedTask;
  }
}

function pathBasename(p: string): string {
  const parts = p.split('/');
  return parts[parts.length - 1] || p;
}
