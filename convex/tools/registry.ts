/**
 * The tool surface exposed to AI agents (MCP): every command in convex/core/, so agents can do
 * anything a person can in the app that its `access` lets agents do (convex/lib/access.ts).
 */
import { agentMayRun } from '../lib/access';
import type { AnyCommand } from '../lib/commands';
import * as account from '../core/account';
import * as activity from '../core/activity';
import * as alerts from '../core/alerts';
import * as calendar from '../core/calendar';
import * as connections from '../core/connections';
import * as habits from '../core/habits';
import * as inbox from '../core/inbox';
import * as library from '../core/library';
import * as medical from '../core/medical';
import * as money from '../core/money';
import * as moneyLinks from '../core/moneyLinks';
import * as music from '../core/music';
import * as notes from '../core/notes';
import * as partners from '../core/partners';
import * as nutrition from '../core/nutrition';
import * as photos from '../core/photos';
import * as planner from '../core/planner';
import * as profile from '../core/profile';
import * as programs from '../core/programs';
import * as progress from '../core/progress';
import * as screen from '../core/screen';
import * as spend from '../core/spend';
import * as statements from '../core/statements';
import * as tokens from '../core/tokens';
import * as whoop from '../core/whoop';
import * as workouts from '../core/workouts';

export const CORE_MODULES = {
  account,
  activity,
  alerts,
  calendar,
  connections,
  habits,
  inbox,
  library,
  medical,
  money,
  moneyLinks,
  music,
  notes,
  nutrition,
  partners,
  photos,
  planner,
  profile,
  programs,
  progress,
  screen,
  spend,
  statements,
  tokens,
  whoop,
  workouts,
};

const isCommand = (value: unknown): value is AnyCommand =>
  typeof value === 'object' &&
  value !== null &&
  'kind' in value &&
  'name' in value &&
  'run' in value &&
  (value.kind === 'query' || value.kind === 'mutation' || value.kind === 'action');

export const COMMANDS: AnyCommand[] = Object.values(CORE_MODULES).flatMap((m) => Object.values(m).filter(isCommand));
export const TOOLS = COMMANDS.filter(agentMayRun);
export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
