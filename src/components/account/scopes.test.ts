import rateLimiter from '@convex-dev/rate-limiter/test'
import { convexTest } from 'convex-test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { api } from '../../../convex/_generated/api'
import { scopeProblem, writes } from '../../../convex/lib/access'
import schema from '../../../convex/schema'
import { TOOLS } from '../../../convex/tools/registry'
import { ScopePicker } from './ScopePicker'
import { AREAS, DEFAULT_PRESET, describeScopes, PRESETS, scopesFor } from './scopes'

const modules = import.meta.glob('../../../convex/**/*.ts')

test('new tokens start empty and custom access includes exactly the available tool levels', () => {
  expect(scopesFor(DEFAULT_PRESET, {})).toEqual([])
  expect(new Set(AREAS.map((a) => a.module))).toEqual(new Set(TOOLS.map((t) => t.access.module)))
  for (const area of AREAS) {
    const tools = TOOLS.filter((t) => t.access.module === area.module)
    expect(tools.some((t) => !writes(t))).toBe(true)
    expect(Boolean(area.write)).toBe(tools.some(writes))
    expect(scopesFor('custom', { [area.module]: 'read' })).toEqual([`${area.module}:read`])
    expect(scopesFor('custom', { [area.module]: 'write' })).toEqual(area.write ? [`${area.module}:write`] : [])
  }
})

test('the picker discloses photo access and never offers Money writes', () => {
  const html = renderToStaticMarkup(
    createElement(ScopePicker, { preset: 'custom', custom: {}, onPreset: () => {}, onCustom: () => {} }),
  )
  expect(html).toContain('scope-money-read')
  expect(html).not.toContain('scope-money-write')
  expect(html).toContain('scope-notes-write')
  expect(html).toContain('scope-partners-write')
  expect(html).toMatch(/progress photos/i)
  for (const p of PRESETS.filter((p) => p.id !== 'custom')) expect(p.detail).toMatch(/progress photos/i)
  for (const scope of ['training:read', 'training:write', 'training:*', 'all']) {
    expect(describeScopes([scope])).toMatch(/progress photos/i)
  }
  expect(describeScopes(['money:read'])).toBe('Money read only')
  expect(describeScopes(['notes:read'])).not.toMatch(/write|change|Money/i)
})

async function issue(scopes: string[]) {
  const t = convexTest(schema, modules)
  rateLimiter.register(t)
  const user = await t.run((ctx) => ctx.db.insert('users', { email: 'scope@example.com' }))
  const person = t.withIdentity({ subject: `${user}|session` })
  const { token } = await person.action(api.tokens.create, { name: 'Web test', scopes })
  const rpc = (method: string, params?: object) =>
    t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  const call = async (name: string) => {
    const response = await rpc('tools/call', { name, arguments: {} })
    const body = (await response.json()) as { result: { isError: boolean } }
    return body.result
  }
  return { person, rpc, call }
}

test.each(PRESETS)('$label lists and calls only the promised MCP tools', async ({ id }) => {
  const scopes = scopesFor(id, { money: 'read' })
  expect(scopes.map(scopeProblem).every((problem) => problem === null)).toBe(true)
  const { rpc, call } = await issue(scopes)
  const response = await rpc('tools/list')
  const { result } = (await response.json()) as { result: { tools: { name: string }[] } }
  const expected = TOOLS.filter((tool) => {
    if (id === 'custom') return tool.access.module === 'money' && !writes(tool)
    if (id === 'training') return tool.access.module === 'training'
    return id === 'all' || !writes(tool)
  })
  expect(result.tools.map((tool) => tool.name)).toEqual(expected.map((tool) => tool.name))
  expect((await call('list_progress_photos')).isError).toBe(id === 'custom')
  expect((await call('list_money_accounts')).isError).toBe(id === 'training')
  expect((await call('start_workout')).isError).toBe(id !== 'all' && id !== 'training')
})

test('Money alone logs a read in Activity and revoking the token stops access', async () => {
  const scopes = scopesFor('custom', { money: 'read' })
  expect(scopes).toEqual(['money:read'])
  const { person, rpc, call } = await issue(scopes)
  expect(await call('list_money_accounts')).toMatchObject({ isError: false })
  const feed = await person.query(api.activity.feed, { only: 'agents' })
  expect(feed.items).toMatchObject([{ kind: 'read', module: 'money', command: 'list_money_accounts' }])
  const [token] = await person.query(api.tokens.list, {})
  expect(token.scopes).toEqual(scopes)
  await person.mutation(api.tokens.revoke, { tokenId: token._id })
  expect((await rpc('tools/list')).status).toBe(401)
})

test('Activity records sensitive reads, including requests for progress photos and partners', async () => {
  const { person, call } = await issue(scopesFor('read', {}))
  const logged = [
    'list_inbox',
    'list_notes',
    'list_health_records',
    'list_money_accounts',
    'list_progress_photos',
    'list_partners',
  ]
  for (const name of logged) {
    expect(await call(name)).toMatchObject({ isError: false })
  }
  const feed = await person.query(api.activity.feed, { only: 'agents' })
  expect(feed.items.map((row) => row.command).sort()).toEqual(logged.sort())
})
