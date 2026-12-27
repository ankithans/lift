import { v } from 'convex/values';

export const actor = v.union(v.literal('user'), v.literal('agent'), v.literal('import'), v.literal('system'));
