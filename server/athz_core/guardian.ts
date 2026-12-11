import fs from 'fs';
import path from 'path';
import type { GuardianAuditEntry } from '../../src/types.ts';
import { appendGuardianAudit, getSetting, setSetting } from '../database/db_manager.ts';

export const WORKSPACE_ROOT = path.resolve(process.cwd(), 'athz_workspace');

export function validateUserId(userId: string): string {
  if (!userId || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) {
    throw new Error('Invalid user workspace identifier.');
  }
  return userId;
}

export function getUserWorkspaceRoot(userId: string): string {
  const safeUid = validateUserId(userId);
  return path.resolve(WORKSPACE_ROOT, safeUid);
}

export function isEmergencyStopActive(userId: string): boolean {
  return getSetting<{ active: boolean }>(userId, 'emergency_stop', { active: false }).active;
}

export function setEmergencyStop(userId: string, active: boolean, actor = 'USER'): void {
  setSetting(userId, 'emergency_stop', { active });
  recordAudit(userId, {
    actor,
    action: active ? 'emergency_stop_engaged' : 'emergency_stop_cleared',
    target: 'ATHZ Guardian',
    decision: 'emergency_stop',
    detail: active
      ? 'All autonomous tasks, workspace writes, and command execution halted.'
      : 'Normal operation resumed by user.',
  });
}

export function recordAudit(
  userId: string,
  entry: Omit<GuardianAuditEntry, 'id' | 'createdAt'>
): GuardianAuditEntry {
  const full: GuardianAuditEntry = {
    ...entry,
    id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  appendGuardianAudit(userId, full);
  return full;
}

function isWithinRoot(targetPath: string, rootPath: string): boolean {
  return targetPath === rootPath || targetPath.startsWith(`${rootPath}${path.sep}`);
}

export function resolveSandboxedPath(userId: string, relativePath: string): string {
  const userRoot = getUserWorkspaceRoot(userId);
  const rawInput = String(relativePath || '.');
  if (rawInput.includes('\0')) {
    throw new Error('Access denied: invalid path characters.');
  }
  const cleaned = rawInput.replace(/^[/\\]+/, '');
  const resolved = path.resolve(userRoot, cleaned);
  if (!isWithinRoot(resolved, userRoot)) {
    recordAudit(userId, {
      actor: 'ATHZ_GUARDIAN',
      action: 'path_escape_blocked',
      target: relativePath,
      decision: 'blocked',
      detail: 'Blocked attempt to access path outside your private athz_workspace sandbox.',
    });
    throw new Error('Access denied: operations are strictly confined to your private workspace.');
  }

  // Symlink traversal defense: verify nearest existing ancestor's realpath stays inside realUserRoot
  const realUserRoot = fs.existsSync(userRoot) ? fs.realpathSync(userRoot) : userRoot;
  let probe = resolved;
  while (!fs.existsSync(probe) && probe !== userRoot) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (fs.existsSync(probe)) {
    const realProbe = fs.realpathSync(probe);
    if (!isWithinRoot(realProbe, realUserRoot)) {
      recordAudit(userId, {
        actor: 'ATHZ_GUARDIAN',
        action: 'symlink_escape_blocked',
        target: relativePath,
        decision: 'blocked',
        detail: 'Blocked symbolic link pointing outside private athz_workspace sandbox.',
      });
      throw new Error('Access denied: symbolic links outside your workspace are blocked.');
    }
  }

  const lower = resolved.toLowerCase();
  if (lower.includes('.env') || lower.includes('athz_sakhi.db') || lower.includes('firebase-applet-config')) {
    recordAudit(userId, {
      actor: 'ATHZ_GUARDIAN',
      action: 'sensitive_file_blocked',
      target: relativePath,
      decision: 'blocked',
      detail: 'Blocked access to protected credential or database files.',
    });
    throw new Error('Access denied by ATHZ Guardian.');
  }
  return resolved;
}

const BLOCKED_COMMAND_PATTERNS = [
  /\brm\s+-rf\b/i,
  /\bsudo\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bchmod\s+777\b/i,
  /\bprintenv\b/i,
  /\benv\b/i,
  /GEMINI_API_KEY/i,
  /curl\s+.*\|\s*(ba)?sh/i,
  /wget\s+.*\|\s*(ba)?sh/i,
];

const ALLOWED_COMMAND_BINARIES = new Set([
  'ls',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'find',
  'python3',
  'python',
  'pytest',
  'node',
  'npm',
  'npx',
  'git',
  'echo',
  'mkdir',
]);

export function validateWorkspaceCommand(
  userId: string,
  command: string
): {
  allowed: boolean;
  binary: string;
  args: string[];
  reason?: string;
} {
  const trimmed = command.trim();
  if (!trimmed) {
    return { allowed: false, binary: '', args: [], reason: 'Empty command.' };
  }
  if (isEmergencyStopActive(userId)) {
    return {
      allowed: false,
      binary: '',
      args: [],
      reason: 'Emergency Stop is active. Resume operations in Guardian settings first.',
    };
  }
  for (const pattern of BLOCKED_COMMAND_PATTERNS) {
    if (pattern.test(trimmed)) {
      recordAudit(userId, {
        actor: 'ATHZ_GUARDIAN',
        action: 'dangerous_command_blocked',
        target: trimmed.slice(0, 120),
        decision: 'blocked',
        detail: 'Blocked potentially destructive or credential-exposing command.',
      });
      return {
        allowed: false,
        binary: '',
        args: [],
        reason: 'Command blocked by ATHZ Guardian security policy.',
      };
    }
  }
  if (/[;&|`$<>]/.test(trimmed)) {
    return {
      allowed: false,
      binary: '',
      args: [],
      reason: 'Shell chaining/redirection operators are disabled for sandbox safety.',
    };
  }

  const parts = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  const cleanParts = parts.map((p) => p.replace(/^['"]|['"]$/g, ''));
  const binary = cleanParts[0] || '';
  const args = cleanParts.slice(1);

  if (!ALLOWED_COMMAND_BINARIES.has(binary)) {
    return {
      allowed: false,
      binary,
      args,
      reason: `Executable "${binary}" is not in the permitted sandboxed workspace tool list (${Array.from(
        ALLOWED_COMMAND_BINARIES
      ).join(', ')}).`,
    };
  }

  return { allowed: true, binary, args };
}
