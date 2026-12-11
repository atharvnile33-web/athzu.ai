import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { WorkspaceFileEntry } from '../../src/types.ts';
import {
  getUserWorkspaceRoot,
  isEmergencyStopActive,
  recordAudit,
  resolveSandboxedPath,
  validateWorkspaceCommand,
  WORKSPACE_ROOT,
} from './guardian.ts';

const execFileAsync = promisify(execFile);

export function ensureWorkspaceRoot(): void {
  if (!fs.existsSync(WORKSPACE_ROOT)) {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  }
}

export function ensureUserWorkspaceRoot(userId: string): string {
  ensureWorkspaceRoot();
  const userRoot = getUserWorkspaceRoot(userId);
  if (!fs.existsSync(userRoot)) {
    fs.mkdirSync(userRoot, { recursive: true });
  }
  return userRoot;
}

export function listWorkspaceFiles(userId: string, subDir = '.'): WorkspaceFileEntry[] {
  const userRoot = ensureUserWorkspaceRoot(userId);
  const targetDir = resolveSandboxedPath(userId, subDir);
  if (!fs.existsSync(targetDir)) return [];

  const entries: WorkspaceFileEntry[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'node_modules' || item.name === '.git' || item.name === '__pycache__') {
        continue;
      }
      const abs = path.join(dir, item.name);
      const stat = fs.statSync(abs);
      entries.push({
        name: item.name,
        relativePath: path.relative(userRoot, abs),
        isDirectory: item.isDirectory(),
        sizeBytes: stat.size,
        modifiedAt: stat.mtimeMs,
      });
      if (item.isDirectory()) {
        walk(abs, depth + 1);
      }
    }
  };
  walk(targetDir, 0);
  return entries.sort((a, b) =>
    a.isDirectory === b.isDirectory
      ? a.relativePath.localeCompare(b.relativePath)
      : a.isDirectory
        ? -1
        : 1
  );
}

export function readWorkspaceFile(userId: string, relativePath: string): string {
  ensureUserWorkspaceRoot(userId);
  const abs = resolveSandboxedPath(userId, relativePath);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
    throw new Error(`File not found: ${relativePath}`);
  }
  return fs.readFileSync(abs, 'utf-8').slice(0, 120000);
}

export function writeWorkspaceFile(
  userId: string,
  relativePath: string,
  content: string,
  actor = 'ATHZ_AUTOMATION'
): string {
  if (isEmergencyStopActive(userId)) {
    throw new Error('Emergency Stop is active. Workspace writes are disabled.');
  }
  ensureUserWorkspaceRoot(userId);
  const abs = resolveSandboxedPath(userId, relativePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf-8');
  recordAudit(userId, {
    actor,
    action: 'write_file',
    target: relativePath,
    decision: 'approved_by_user',
    detail: `Wrote ${Buffer.byteLength(content, 'utf-8')} bytes.`,
  });
  return `Saved ${relativePath}`;
}

export function createWorkspaceDirectory(
  userId: string,
  relativePath: string,
  actor = 'ATHZ_AUTOMATION'
): string {
  if (isEmergencyStopActive(userId)) {
    throw new Error('Emergency Stop is active.');
  }
  ensureUserWorkspaceRoot(userId);
  const abs = resolveSandboxedPath(userId, relativePath);
  fs.mkdirSync(abs, { recursive: true });
  recordAudit(userId, {
    actor,
    action: 'create_directory',
    target: relativePath,
    decision: 'approved_by_user',
  });
  return `Created directory ${relativePath}`;
}

export function deleteWorkspaceEntry(
  userId: string,
  relativePath: string,
  actor = 'USER'
): string {
  if (isEmergencyStopActive(userId)) {
    throw new Error('Emergency Stop is active.');
  }
  const userRoot = ensureUserWorkspaceRoot(userId);
  const abs = resolveSandboxedPath(userId, relativePath);
  if (abs === userRoot) {
    throw new Error('Cannot delete workspace root.');
  }
  if (!fs.existsSync(abs)) {
    throw new Error(`Path not found: ${relativePath}`);
  }
  fs.rmSync(abs, { recursive: true, force: true });
  recordAudit(userId, {
    actor,
    action: 'delete_entry',
    target: relativePath,
    decision: 'approved_by_user',
  });
  return `Deleted ${relativePath}`;
}

export function scaffoldDeveloperProject(
  userId: string,
  params: {
    projectName: string;
    template: 'python' | 'esp32' | 'arduino' | 'matlab';
  }
): string[] {
  const safeName =
    params.projectName
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'athz_project';

  const created: string[] = [];

  if (params.template === 'python') {
    writeWorkspaceFile(
      userId,
      `${safeName}/main.py`,
      `"""${safeName} — Scaffolded by ATHZ Code & SAKHI AI."""\n\n\ndef main() -> None:\n    print("Hello from ${safeName}")\n\n\nif __name__ == "__main__":\n    main()\n`,
      'ATHZ_CODE'
    );
    writeWorkspaceFile(
      userId,
      `${safeName}/test_main.py`,
      `import main\n\n\ndef test_module_loads():\n    assert callable(main.main)\n`,
      'ATHZ_CODE'
    );
    writeWorkspaceFile(
      userId,
      `${safeName}/README.md`,
      `# ${safeName}\n\nPython project scaffolded by ATHZ Developer Mode.\n`,
      'ATHZ_CODE'
    );
    created.push(`${safeName}/main.py`, `${safeName}/test_main.py`, `${safeName}/README.md`);
  } else if (params.template === 'esp32') {
    writeWorkspaceFile(
      userId,
      `${safeName}/${safeName}.ino`,
      `// ${safeName} — ESP32 Firmware Starter (ATHZ Developer Mode)\n#include <WiFi.h>\n\nconst int STATUS_LED = 2;\n\nvoid setup() {\n  Serial.begin(115200);\n  pinMode(STATUS_LED, OUTPUT);\n  Serial.println("ESP32 node initialized.");\n}\n\nvoid loop() {\n  digitalWrite(STATUS_LED, HIGH);\n  delay(500);\n  digitalWrite(STATUS_LED, LOW);\n  delay(500);\n}\n`,
      'ATHZ_CODE'
    );
    writeWorkspaceFile(
      userId,
      `${safeName}/platformio.ini`,
      `[env:esp32dev]\nplatform = espressif32\nboard = esp32dev\nframework = arduino\nmonitor_speed = 115200\n`,
      'ATHZ_CODE'
    );
    created.push(`${safeName}/${safeName}.ino`, `${safeName}/platformio.ini`);
  } else if (params.template === 'arduino') {
    writeWorkspaceFile(
      userId,
      `${safeName}/${safeName}.ino`,
      `// ${safeName} — Arduino Sketch (ATHZ Developer Mode)\nvoid setup() {\n  Serial.begin(9600);\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(1000);\n  digitalWrite(LED_BUILTIN, LOW);\n  delay(1000);\n}\n`,
      'ATHZ_CODE'
    );
    created.push(`${safeName}/${safeName}.ino`);
  } else if (params.template === 'matlab') {
    writeWorkspaceFile(
      userId,
      `${safeName}/analyze_signal.m`,
      `% ${safeName} — MATLAB Analysis Script (ATHZ Developer Mode)\nfs = 1000;\nt = 0:1/fs:1-1/fs;\nsignal = sin(2*pi*50*t) + 0.2*randn(size(t));\n\nfprintf('Mean: %.4f, RMS: %.4f\\n', mean(signal), rms(signal));\n`,
      'ATHZ_CODE'
    );
    created.push(`${safeName}/analyze_signal.m`);
  }

  return created;
}

export async function runApprovedWorkspaceCommand(
  userId: string,
  command: string
): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const userRoot = ensureUserWorkspaceRoot(userId);
  const check = validateWorkspaceCommand(userId, command);
  if (!check.allowed) {
    throw new Error(check.reason || 'Command rejected by ATHZ Guardian.');
  }

  try {
    const { stdout, stderr } = await execFileAsync(check.binary, check.args, {
      cwd: userRoot,
      timeout: 8000,
      maxBuffer: 1024 * 256,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: userRoot,
        LANG: 'C.UTF-8',
      },
    });
    recordAudit(userId, {
      actor: 'ATHZ_AUTOMATION',
      action: 'run_command',
      target: command,
      decision: 'approved_by_user',
      detail: 'Completed with exit code 0.',
    });
    return { stdout: stdout || '', stderr: stderr || '', exitCode: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number; message?: string };
    recordAudit(userId, {
      actor: 'ATHZ_AUTOMATION',
      action: 'run_command',
      target: command,
      decision: 'approved_by_user',
      detail: `Exited with code ${e.code ?? 1}.`,
    });
    return {
      stdout: e.stdout || '',
      stderr: e.stderr || e.message || 'Command failed.',
      exitCode: typeof e.code === 'number' ? e.code : 1,
    };
  }
}
