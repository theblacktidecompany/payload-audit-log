export interface DiffPart {
  text: string
  type: 'add' | 'remove' | 'same'
}

/** Above this many token pairs the table gets too big, so the whole value is shown as replaced. */
const MAX_CELLS = 250_000

const tokens = (value: string): string[] => value.split(/\s+/).filter((token) => token !== '')

const push = (parts: DiffPart[], type: DiffPart['type'], word: string) => {
  const last = parts[parts.length - 1]
  if (last && last.type === type) {
    last.text = `${last.text} ${word}`
  } else {
    parts.push({ type, text: word })
  }
}

/** A small word diff: longest common subsequence over whitespace-split tokens. */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = tokens(before)
  const b = tokens(after)
  if (a.length === 0 && b.length === 0) {
    return []
  }
  if (a.length * b.length > MAX_CELLS) {
    return [
      { type: 'remove', text: a.join(' ') },
      { type: 'add', text: b.join(' ') },
    ]
  }

  // lcs[i][j] is the common length of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  )
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const parts: DiffPart[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push(parts, 'same', a[i])
      i += 1
      j += 1
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      push(parts, 'remove', a[i])
      i += 1
    } else {
      push(parts, 'add', b[j])
      j += 1
    }
  }
  for (; i < a.length; i += 1) {
    push(parts, 'remove', a[i])
  }
  for (; j < b.length; j += 1) {
    push(parts, 'add', b[j])
  }
  return parts
}
