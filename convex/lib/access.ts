export const MODULES = [
  'training',
  'plan',
  'calendar',
  'health',
  'nutrition',
  'medical',
  'music',
  'screen',
  'account',
  'money',
  'inbox',
  'habits',
  'email',
  'notes',
  'sources',
  'partners',
] as const;
export type Module = (typeof MODULES)[number];

export const SENSITIVE_MODULES: ReadonlySet<string> = new Set<Module>(['money', 'inbox', 'email', 'notes', 'medical']);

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

export const SCOPE_ALL = 'all';
export const SCOPE_LEVELS = ['read', 'write', '*'] as const;

export function scopeProblem(scope: string): string | null {
  if (scope === SCOPE_ALL) return null;
  const [module, level, ...rest] = scope.split(':');
  if (rest.length || !known(MODULES, module) || !known(SCOPE_LEVELS, level))
    return `${JSON.stringify(scope)} is not a scope: use "all" or <module>:read|write|*, with a module from ${MODULES.join(', ')}`;
  return null;
}

export function scopeAllows(scopes: readonly string[], cmd: Declared): boolean {
  if (!agentMayRun(cmd)) return false;
  if (scopes.includes(SCOPE_ALL)) return true;
  const { module } = cmd.access as Access;
  if (scopes.includes(`${module}:*`) || scopes.includes(`${module}:write`)) return true;
  return scopes.includes(`${module}:read`) && !writes(cmd);
}

export function scopeRefusal(scopes: readonly string[], cmd: Declared): string {
  const { module } = cmd.access as Access;
  const needs = writes(cmd) ? `${module}:write` : `${module}:read`;
  return `This token may not use ${cmd.name}: it needs the ${needs} scope, and the token has ${scopes.join(', ') || 'none'}. Make a token with that scope in Lift → Settings → AI access.`;
}
