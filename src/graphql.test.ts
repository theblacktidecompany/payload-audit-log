import { Kind, parse } from 'graphql'
import { describe, expect, it } from 'vitest'

import { argumentValues, failedMutationOf, mutationTargets } from './graphql.js'

const fieldsOf = (query: string) => {
  const document = parse(query)
  return document.definitions.flatMap((definition) => {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      return []
    }
    return definition.selectionSet.selections.flatMap((selection) =>
      selection.kind === Kind.FIELD ? [selection] : [],
    )
  })
}

const argsOf = (query: string): unknown[] => {
  const field = fieldsOf(query)[0]
  return field?.arguments ? [...field.arguments] : []
}

describe('mutationTargets', () => {
  it('maps collection slugs and singular names to mutation fields', () => {
    const targets = mutationTargets([
      { slug: 'posts', versions: { drafts: true } },
      { slug: 'users', auth: true },
      { slug: 'media', graphQL: false },
      { slug: 'blog-posts', disableDuplicate: true, graphQL: { singularName: 'Article' } },
    ])
    expect(targets.get('updatePost')).toEqual({ collection: 'posts', op: 'update' })
    expect(targets.get('restoreVersionPost')).toEqual({ collection: 'posts', op: 'restoreVersion' })
    expect(targets.get('loginUser')).toEqual({ collection: 'users', op: 'login' })
    expect(targets.get('createArticle')).toEqual({ collection: 'blog-posts', op: 'create' })
    expect(targets.get('duplicateArticle')).toBeUndefined()
    expect(targets.get('createMedia')).toBeUndefined()
    expect(targets.get('loginPost')).toBeUndefined()
    expect(targets.get('logoutUser')).toBeUndefined()
  })
})

describe('argumentValues', () => {
  it('evaluates arguments and variables', () => {
    const args = argsOf(
      'mutation ($d: PostUpdateInput) { updatePost(id: 1, data: $d, draft: true) { id } }',
    )
    expect(argumentValues(args, { d: { title: 'x' } })).toEqual({
      id: 1,
      data: { title: 'x' },
      draft: true,
    })
  })

  it('evaluates missing variables and non-object variables safely', () => {
    const args = argsOf('mutation { updatePost(data: $missing) { id } }')
    expect(argumentValues(args, {}).data).toBeUndefined()
    expect(() => argumentValues(args, 'junk')).not.toThrow()
    expect(argumentValues(args, 'junk').data).toBeUndefined()
  })

  it('round-trips list and nested object literals', () => {
    const args = argsOf(
      'mutation { updatePost(data: { tags: ["a", "b"], meta: { count: 2, level: 1.5, ok: true, none: null } }) { id } }',
    )
    expect(argumentValues(args, undefined)).toEqual({
      data: {
        meta: { count: 2, level: 1.5, none: null, ok: true },
        tags: ['a', 'b'],
      },
    })
  })

  it('never throws on malformed nodes', () => {
    expect(() =>
      argumentValues([{ name: { value: 'n' }, kind: 'IntValue', value: 'not-a-number' }], null),
    ).not.toThrow()
    expect(
      argumentValues([{ name: { value: 'n' }, kind: 'IntValue', value: 'not-a-number' }], null),
    ).toEqual({ n: undefined })
  })
})

describe('failedMutationOf', () => {
  it('reads the real mutation name from an aliased field', () => {
    const field = fieldsOf('mutation { renamed: updatePost(id: 1) { id } }')[0]
    const failed = failedMutationOf({
      name: 'GraphQLError',
      message: 'nope',
      nodes: [field],
      path: ['renamed'],
    })
    expect(failed?.name).toBe('updatePost')
    expect(failed?.args).toHaveLength(1)
  })

  it('returns null when path is missing or not a single string', () => {
    const field = fieldsOf('mutation { updatePost(id: 1) { id } }')[0]
    expect(failedMutationOf({ nodes: [field] })).toBeNull()
    expect(failedMutationOf({ nodes: [field], path: [0] })).toBeNull()
  })

  it('returns null for nested paths and malformed errors', () => {
    const field = fieldsOf('mutation { updatePost(id: 1) { id } }')[0]
    expect(failedMutationOf({ nodes: [field], path: ['updatePost', 'author'] })).toBeNull()
    expect(failedMutationOf({})).toBeNull()
    expect(failedMutationOf(null)).toBeNull()
    expect(
      failedMutationOf({ nodes: [{ arguments: [], kind: 'Field' }], path: ['updatePost'] }),
    ).toBeNull()
    expect(
      failedMutationOf({ nodes: [{ name: { value: 'x' }, kind: 'Field' }], path: ['updatePost'] }),
    ).toBeNull()
    expect(
      failedMutationOf({
        nodes: [{ name: { value: 'x' }, arguments: [], kind: 'FragmentSpread' }],
        path: ['updatePost'],
      }),
    ).toBeNull()
  })
})
