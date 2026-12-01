export const MODULES = [
  'training',
  'plan',
  'calendar',
  'health',
  'music',
  'screen',
  'account',
  'money',
  'inbox',
  'email',
  'notes',
  'sources',
] as const;
export type Module = (typeof MODULES)[number];

export const SENSITIVE_MODULES: ReadonlySet<string> = new Set<Module>(['money', 'inbox', 'email', 'notes']);

export const AGENT_ACCESS = ['read', 'write', 'none'] as const;
export type AgentAccess = (typeof AGENT_ACCESS)[number];

export type Access = { module: Module; agent: AgentAccess; agentWriteOptIn?: string };

export function access(module: Module, agent: AgentAccess, agentWriteOptIn?: string): Access {
  return agentWriteOptIn === undefined ? { module, agent } : { module, agent, agentWriteOptIn };
}

export type Declared = { name: string; kind: string; readOnly?: boolean; access?: unknown };

export function writes(cmd: Declared): boolean {
  return cmd.kind === 'mutation' || (cmd.kind === 'action' && cmd.readOnly !== true);
}

export function agentMayRun(cmd: Declared): boolean {
  const declared = cmd.access as Access | undefined;
  if (!declared) return false;
  return declared.agent === 'write' || (declared.agent === 'read' && !writes(cmd));
}

const known = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

export function accessProblems(commands: readonly Declared[]): string[] {
  const problems: string[] = [];
  for (const cmd of commands) {
    const where = `command ${cmd.name}`;
    const declared = cmd.access;
    if (typeof declared !== 'object' || declared === null) {
      problems.push(`${where} declares no access: add access(module, 'read' | 'write' | 'none')`);
      continue;
    }
    const { module, agent, agentWriteOptIn } = declared as Record<string, unknown>;
    if (!known(MODULES, module)) {
      problems.push(`${where} names module ${JSON.stringify(module)}: use one of ${MODULES.join(', ')}`);
    }
    if (!known(AGENT_ACCESS, agent)) {
      problems.push(`${where} gives agents ${JSON.stringify(agent)}: use 'read', 'write' or 'none'`);
      continue;
    }
    if (agent === 'write' && !writes(cmd)) {
      problems.push(`${where} only reads, so agent 'write' grants nothing more: declare 'read'`);
    }
    const sensitive = typeof module === 'string' && SENSITIVE_MODULES.has(module);
    const optedIn = typeof agentWriteOptIn === 'string' && agentWriteOptIn.trim() !== '';
    if (sensitive && agent === 'write' && !optedIn) {
      problems.push(
        `${where} lets agents write ${module}, a sensitive module: declare 'read', or say why in agentWriteOptIn`,
      );
    }
    if (agentWriteOptIn !== undefined && !(sensitive && agent === 'write')) {
      problems.push(`${where} has agentWriteOptIn, which only a sensitive module's agent 'write' uses: remove it`);
    }
  }
  return problems;
}
