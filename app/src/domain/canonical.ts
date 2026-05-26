import { createHash } from 'crypto'

/**
 * RFC 8785-compatible canonical JSON serialization.
 * Sorts object keys lexicographically, handles all JSON types.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value.toString()
  if (typeof value === 'number') {
    if (!isFinite(value)) throw new Error('Non-finite number in canonical JSON')
    return value.toString()
  }
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']'
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj).sort()
    const pairs = keys.map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    return '{' + pairs.join(',') + '}'
  }
  throw new Error(`Unsupported type: ${typeof value}`)
}

export function computeHash(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex')
}

export function hashValue(value: unknown): string {
  return computeHash(canonicalJson(value))
}

export interface EntryHashInput {
  timeline_id: string
  seq: number
  prev_hash: string | null
  operation_id: string
  channel_id: string
  operation_request: unknown
  dependencies: unknown
}

export function canonicalizeEntry(input: EntryHashInput): string {
  return canonicalJson({
    timeline_id:       input.timeline_id,
    seq:               input.seq,
    prev_hash:         input.prev_hash,
    operation_id:      input.operation_id,
    channel_id:        input.channel_id,
    operation_request: input.operation_request,
    dependencies:      input.dependencies,
  })
}

export function computeEntryHash(input: EntryHashInput): string {
  return computeHash(canonicalizeEntry(input))
}
