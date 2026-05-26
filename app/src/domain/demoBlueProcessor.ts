/**
 * Demo Blue document processor.
 *
 * A pure deterministic function: (state, operationRequest) → newState
 * No wall clock, no randomness, no I/O.
 *
 * Supported operations: increment, add_note, set_title
 */

export interface DocumentState {
  title:   string
  counter: number
  notes:   string[]
  [key: string]: unknown
}

export interface OperationRequest {
  type:    string
  [key: string]: unknown
}

export interface ProcessorError {
  type:    'processor_validation_error' | 'unsupported_operation'
  message: string
}

export type ProcessResult =
  | { ok: true;  state: DocumentState }
  | { ok: false; error: ProcessorError }

export const PROCESSOR_VERSION = '1.0.0'

export function applyOperation(
  state: DocumentState,
  request: OperationRequest
): ProcessResult {
  switch (request.type) {
    case 'increment': {
      const amount = request['amount']
      if (typeof amount !== 'number') {
        return { ok: false, error: { type: 'processor_validation_error', message: 'increment.amount must be a number' } }
      }
      return { ok: true, state: { ...state, counter: state.counter + amount } }
    }

    case 'add_note': {
      const text = request['text']
      if (typeof text !== 'string') {
        return { ok: false, error: { type: 'processor_validation_error', message: 'add_note.text must be a string' } }
      }
      return { ok: true, state: { ...state, notes: [...state.notes, text] } }
    }

    case 'set_title': {
      const title = request['title']
      if (typeof title !== 'string') {
        return { ok: false, error: { type: 'processor_validation_error', message: 'set_title.title must be a string' } }
      }
      return { ok: true, state: { ...state, title } }
    }

    case 'noop':
      return { ok: true, state }

    default:
      return {
        ok: false,
        error: { type: 'unsupported_operation', message: `Unknown operation type: ${request.type}` }
      }
  }
}

/**
 * Apply a sequence of operations to a state. Returns the final state or throws
 * with the failing entry hash if any operation fails.
 */
export function applyAll(
  state: DocumentState,
  ops: Array<{ entry_hash: string; operation_request: OperationRequest }>
): DocumentState {
  let current = state
  for (const op of ops) {
    const result = applyOperation(current, op.operation_request)
    if (!result.ok) {
      throw Object.assign(new Error(result.error.message), {
        errorType: result.error.type,
        entryHash: op.entry_hash,
      })
    }
    current = result.state
  }
  return current
}
