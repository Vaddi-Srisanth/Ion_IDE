/**
 * Reads an OpenAI-compatible Chat Completions SSE stream, emitting assistant
 * text deltas as they arrive. Hardened like the explanation reader: validates
 * the content type, bounds wire/answer/line/event sizes, accepts only text
 * deltas (no tool/function calls), and cancels the reader on abort.
 */

const wireLimit = 4 * 1024 * 1024
const answerLimit = 256 * 1024
const lineLimit = 64 * 1024
const eventLimit = 128 * 1024
const eventCountLimit = 16384
const invalid = 'The chat provider returned an incomplete or unsupported stream.'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one text-only streamed chat choice, calling onDelta for each content chunk. Returns the assembled answer. */
export async function readChatStream(response: Response, signal: AbortSignal, onDelta: (text: string) => void): Promise<string> {
  const reader = response.body?.getReader()
  if (signal.aborted || !reader || !response.ok
    || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(invalid)
  }
  let cleanup: Promise<void> | undefined
  const cancelReader = () => { if (!cleanup) cleanup = reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancelReader, { once: true })

  const answer: string[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let buffer = ''
  let wireBytes = 0, eventBytes = 0, events = 0, answerBytes = 0
  let data: string[] = [], eventName = '', stopped = false, done = false

  function dispatch(): void {
    if (data.length === 0) return
    if (++events > eventCountLimit || (eventName !== '' && eventName !== 'message')) throw new Error(invalid)
    const message = data.join('\n')
    data = []; eventName = ''; eventBytes = 0
    if (message === '[DONE]') { done = true; return }
    const chunk: unknown = JSON.parse(message)
    if (!object(chunk) || 'error' in chunk || !Array.isArray(chunk.choices)) throw new Error(invalid)
    if (chunk.choices.length === 0) return // usage-only trailer
    const choice: unknown = chunk.choices[0]
    if (!object(choice) || !object(choice.delta)) throw new Error(invalid)
    const delta = choice.delta
    if (delta.function_call != null || delta.tool_calls != null || delta.refusal != null
      || (delta.role !== undefined && delta.role !== 'assistant')) throw new Error(invalid)
    if (delta.content != null) {
      if (typeof delta.content !== 'string') throw new Error(invalid)
      answerBytes += Buffer.byteLength(delta.content)
      if (answerBytes > answerLimit) throw new Error(invalid)
      if (delta.content) { answer.push(delta.content); onDelta(delta.content) }
    }
    if (choice.finish_reason === 'stop' || choice.finish_reason === 'length') stopped = true
    else if (choice.finish_reason != null) throw new Error(invalid)
  }

  function takeLine(line: string): void {
    if (line.length > lineLimit) throw new Error(invalid)
    eventBytes += Buffer.byteLength(line) + 1
    if (eventBytes > eventLimit) throw new Error(invalid)
    if (line === '') { dispatch(); return }
    const colon = line.indexOf(':')
    if (colon === 0) return // comment
    const field = colon < 0 ? line : line.slice(0, colon)
    const value = colon < 0 ? '' : line.slice(line[colon + 1] === ' ' ? colon + 2 : colon + 1)
    if (field === 'data') data.push(value)
    else if (field === 'event') eventName = value
  }

  try {
    for (;;) {
      const read = await reader.read()
      if (signal.aborted) throw new Error('The chat stream was cancelled.')
      if (read.done) break
      wireBytes += read.value.byteLength
      if (wireBytes > wireLimit) throw new Error(invalid)
      buffer += decoder.decode(read.value, { stream: true })
      let index: number
      while ((index = buffer.search(/\r\n|\n|\r/)) >= 0) {
        const match = buffer.slice(index).match(/^\r\n|^\n|^\r/)![0]
        takeLine(buffer.slice(0, index))
        buffer = buffer.slice(index + match.length)
        if (signal.aborted) throw new Error('The chat stream was cancelled.')
        if (done) break
      }
      if (done) break
    }
    if (buffer) takeLine(buffer)
    dispatch()
    if (!stopped && !done) throw new Error(invalid)
    return answer.join('')
  } finally {
    signal.removeEventListener('abort', cancelReader)
    cancelReader()
    await cleanup
  }
}
