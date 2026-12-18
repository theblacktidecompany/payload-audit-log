type FieldConfig = Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isId = (value: unknown): value is number | string =>
  typeof value === 'number' || typeof value === 'string'

const childrenOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function clone(value: unknown, seen: WeakMap<object, unknown> = new WeakMap()): unknown {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (value instanceof Date) {
    return new Date(value.getTime())
  }
  const existing = seen.get(value)
  if (existing !== undefined) {
    return existing
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = []
    seen.set(value, copy)
    for (const item of value) {
      copy.push(clone(item, seen))
    }
    return copy
  }
  const copy: Record<string, unknown> = {}
  seen.set(value, copy)
  for (const [key, child] of Object.entries(value)) {
    copy[key] = clone(child, seen)
  }
  return copy
}

function normaliseSingle(value: unknown): unknown {
  if (value === null || value === undefined || isId(value)) {
    return value
  }
  if (isRecord(value) && isId(value.id)) {
    return value.id
  }
  return clone(value)
}

function normalisePolymorphicEntry(value: unknown): unknown {
  if (!isRecord(value) || !('relationTo' in value) || !('value' in value)) {
    return clone(value)
  }
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    out[key] = clone(child)
  }
  out.value = normaliseSingle(value.value)
  return out
}

function normaliseRelationValue(value: unknown, field: FieldConfig): unknown {
  const polymorphic = Array.isArray(field.relationTo)
  const hasMany = field.hasMany === true
  if (polymorphic) {
    if (!hasMany) {
      return normalisePolymorphicEntry(value)
    }
    if (!Array.isArray(value)) {
      return clone(value)
    }
    return value.map((entry) => normalisePolymorphicEntry(entry))
  }
  if (hasMany) {
    if (!Array.isArray(value)) {
      return clone(value)
    }
    return value.map((entry) => normaliseSingle(entry))
  }
  return normaliseSingle(value)
}

function findExternalBlock(blocks: undefined | unknown[], slug: string): FieldConfig | undefined {
  if (!Array.isArray(blocks)) {
    return undefined
  }
  for (const block of blocks) {
    if (isRecord(block) && block.slug === slug) {
      return block
    }
  }
  return undefined
}

function findBlock(
  field: FieldConfig,
  slug: string,
  blocks: undefined | unknown[],
): FieldConfig | undefined {
  const inline = Array.isArray(field.blocks) ? field.blocks : []
  for (const entry of inline) {
    if (isRecord(entry) && entry.slug === slug) {
      return entry
    }
    if (typeof entry === 'string' && entry === slug) {
      const found = findExternalBlock(blocks, slug)
      if (found) {
        return found
      }
    }
  }
  const references = field.blockReferences
  const referencesSet = Array.isArray(references)
    ? references.length > 0
    : references !== undefined && references !== null && references !== false
  if (referencesSet) {
    return findExternalBlock(blocks, slug)
  }
  return undefined
}

function normaliseBlockRow(
  row: unknown,
  field: FieldConfig,
  blocks: undefined | unknown[],
): unknown {
  if (!isRecord(row) || typeof row.blockType !== 'string') {
    return clone(row)
  }
  const block = findBlock(field, row.blockType, blocks)
  if (!block) {
    return clone(row)
  }
  return normaliseNode(row, childrenOf(block.fields), blocks)
}

function applyFields(
  source: Record<string, unknown>,
  out: Record<string, unknown>,
  fields: unknown[],
  blocks: undefined | unknown[],
): void {
  for (const rawField of fields) {
    if (!isRecord(rawField)) {
      continue
    }
    const field = rawField as FieldConfig
    const type = field.type
    const name = typeof field.name === 'string' ? field.name : undefined

    if (type === 'relationship' || type === 'upload') {
      if (name && name in source) {
        out[name] = normaliseRelationValue(source[name], field)
      }
      continue
    }

    if (type === 'group') {
      if (name) {
        if (name in source) {
          const value = source[name]
          out[name] = isRecord(value)
            ? normaliseNode(value, childrenOf(field.fields), blocks)
            : clone(value)
        }
      } else {
        applyFields(source, out, childrenOf(field.fields), blocks)
      }
      continue
    }

    if (type === 'row' || type === 'collapsible') {
      applyFields(source, out, childrenOf(field.fields), blocks)
      continue
    }

    if (type === 'tabs' && Array.isArray(field.tabs)) {
      for (const rawTab of field.tabs) {
        if (!isRecord(rawTab)) {
          continue
        }
        const tabName = typeof rawTab.name === 'string' && rawTab.name ? rawTab.name : undefined
        const tabFields = childrenOf(rawTab.fields)
        if (tabName) {
          if (tabName in source) {
            const value = source[tabName]
            out[tabName] = isRecord(value) ? normaliseNode(value, tabFields, blocks) : clone(value)
          }
        } else {
          applyFields(source, out, tabFields, blocks)
        }
      }
      continue
    }

    if (type === 'array' && name && name in source) {
      const value = source[name]
      if (Array.isArray(value)) {
        const rowFields = childrenOf(field.fields)
        out[name] = value.map((row) =>
          isRecord(row) ? normaliseNode(row, rowFields, blocks) : clone(row),
        )
      } else {
        out[name] = clone(value)
      }
      continue
    }

    if (type === 'blocks' && name && name in source) {
      const value = source[name]
      if (Array.isArray(value)) {
        out[name] = value.map((row) => normaliseBlockRow(row, field, blocks))
      } else {
        out[name] = clone(value)
      }
    }
  }
}

function normaliseNode(
  value: Record<string, unknown>,
  fields: unknown[],
  blocks: undefined | unknown[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    out[key] = clone(child)
  }
  applyFields(value, out, fields, blocks)
  return out
}

export function normaliseRelations(
  doc: Record<string, unknown>,
  fields: undefined | unknown[],
  blocks?: unknown[],
): Record<string, unknown> {
  return normaliseNode(doc, fields ?? [], blocks)
}
