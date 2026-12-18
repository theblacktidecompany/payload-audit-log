import { formatNames, toWords } from 'payload'

export type MutationOp = 'create' | 'delete' | 'duplicate' | 'login' | 'restoreVersion' | 'update'

export interface MutationTarget {
  collection: string
  op: MutationOp
}

export interface CollectionLike {
  auth?: unknown
  disableDuplicate?: boolean
  graphQL?: { singularName?: string } | false
  slug: string
  versions?: unknown
}

export function mutationTargets(
  collections: readonly CollectionLike[],
): Map<string, MutationTarget> {
  const targets = new Map<string, MutationTarget>()
  for (const collection of collections) {
    if (collection.graphQL === false) {
      continue
    }
    const singularName =
      collection.graphQL !== null &&
      typeof collection.graphQL === 'object' &&
      collection.graphQL.singularName
        ? toWords(collection.graphQL.singularName, true)
        : formatNames(collection.slug).singular
    const add = (name: string, op: MutationOp) => {
      targets.set(name, { collection: collection.slug, op })
    }
    add(`create${singularName}`, 'create')
    add(`update${singularName}`, 'update')
    add(`delete${singularName}`, 'delete')
    if (collection.disableDuplicate !== true) {
      add(`duplicate${singularName}`, 'duplicate')
    }
    if (collection.versions) {
      add(`restoreVersion${singularName}`, 'restoreVersion')
    }
    if (collection.auth) {
      add(`login${singularName}`, 'login')
    }
  }
  return targets
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function evaluateValue(node: unknown, variables: null | Record<string, unknown>): unknown {
  try {
    if (!isPlainObject(node)) {
      return undefined
    }
    switch (node.kind) {
      case 'BooleanValue':
        return typeof node.value === 'boolean' ? node.value : undefined
      case 'EnumValue':
      case 'StringValue':
        return typeof node.value === 'string' ? node.value : undefined
      case 'FloatValue':
      case 'IntValue': {
        if (typeof node.value !== 'string' && typeof node.value !== 'number') {
          return undefined
        }
        const value = Number(node.value)
        return Number.isNaN(value) ? undefined : value
      }
      case 'ListValue': {
        if (!Array.isArray(node.values)) {
          return undefined
        }
        return node.values.map((child) => evaluateValue(child, variables))
      }
      case 'NullValue':
        return null
      case 'ObjectValue': {
        if (!Array.isArray(node.fields)) {
          return undefined
        }
        const result: Record<string, unknown> = {}
        for (const field of node.fields) {
          if (!isPlainObject(field)) {
            continue
          }
          const nameNode = field.name
          if (!isPlainObject(nameNode) || typeof nameNode.value !== 'string') {
            continue
          }
          result[nameNode.value] = evaluateValue(field.value, variables)
        }
        return result
      }
      case 'Variable': {
        const nameNode = node.name
        if (!variables || !isPlainObject(nameNode) || typeof nameNode.value !== 'string') {
          return undefined
        }
        return Object.prototype.hasOwnProperty.call(variables, nameNode.value)
          ? variables[nameNode.value]
          : undefined
      }
      default:
        return undefined
    }
  } catch {
    return undefined
  }
}

export function argumentValues(args: unknown[], variables: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const vars = isPlainObject(variables) ? variables : null
  if (!Array.isArray(args)) {
    return result
  }
  for (const arg of args) {
    try {
      if (!isPlainObject(arg)) {
        continue
      }
      const nameNode = arg.name
      if (!isPlainObject(nameNode) || typeof nameNode.value !== 'string') {
        continue
      }
      result[nameNode.value] = evaluateValue(arg.value, vars)
    } catch {
      // malformed argument nodes are skipped
    }
  }
  return result
}

export function failedMutationOf(error: unknown): { args: unknown[]; name: string } | null {
  if (!isPlainObject(error)) {
    return null
  }
  if (error.path !== undefined && error.path !== null) {
    if (!Array.isArray(error.path) || error.path.length !== 1) {
      return null
    }
  }
  if (!Array.isArray(error.nodes) || error.nodes.length === 0) {
    return null
  }
  const node = error.nodes[0]
  if (!isPlainObject(node) || node.kind !== 'Field') {
    return null
  }
  const nameNode = node.name
  if (!isPlainObject(nameNode) || typeof nameNode.value !== 'string') {
    return null
  }
  if (!Array.isArray(node.arguments)) {
    return null
  }
  return { name: nameNode.value, args: [...node.arguments] }
}
