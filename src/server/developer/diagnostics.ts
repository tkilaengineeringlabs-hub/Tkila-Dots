/** Development-only metadata. Never log source, paths, hashes, or credentials. */
export function contentMetrics(input: unknown) {
  const value =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : {};
  const texts: string[] = [];
  if (typeof value.content === 'string') texts.push(value.content);
  if (Array.isArray(value.contentLines))
    texts.push(
      ...value.contentLines.filter(
        (line): line is string => typeof line === 'string',
      ),
    );
  if (Array.isArray(value.edits))
    for (const edit of value.edits) {
      for (const lines of [edit?.oldLines, edit?.newLines])
        if (Array.isArray(lines))
          texts.push(
            ...lines.filter((line): line is string => typeof line === 'string'),
          );
    }
  return {
    expectedHashPresent: typeof value.expectedHash === 'string',
    expectedHashLength:
      typeof value.expectedHash === 'string' ? value.expectedHash.length : null,
    contentPresent: typeof value.content === 'string',
    contentLinesCount: Array.isArray(value.contentLines)
      ? value.contentLines.length
      : null,
    editCount: Array.isArray(value.edits) ? value.edits.length : null,
    textBytes: texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    realNewlineCount: texts.reduce(
      (sum, text) => sum + (text.match(/\n/g)?.length ?? 0),
      0,
    ),
    literalBackslashNCount: texts.reduce(
      (sum, text) => sum + (text.match(/\\n/g)?.length ?? 0),
      0,
    ),
  };
}
function payload(input: unknown) {
  const value =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : {};
  return JSON.stringify([
    value.content,
    value.contentLines,
    Array.isArray(value.edits)
      ? value.edits.map((edit) => [edit?.oldLines, edit?.newLines])
      : value.edits,
  ]);
}
export function traceDeveloperArguments(
  stage:
    'provider_arguments' | 'model_decoded' | 'executor_input' | 'writer_input',
  input: unknown,
  rawJson?: string,
) {
  if (process.env.DEV_TOOL_DIAGNOSTICS !== '1') return;
  let rawDecoded: unknown;
  let jsonParseComplete: boolean | undefined;
  if (rawJson !== undefined) {
    try {
      rawDecoded = JSON.parse(rawJson);
      jsonParseComplete = true;
    } catch {
      jsonParseComplete = false;
    }
  }
  console.info(
    '[developer-contract]',
    JSON.stringify({
      stage,
      ...contentMetrics(input),
      jsonParseComplete,
      rawDecodedMetrics:
        rawDecoded === undefined ? undefined : contentMetrics(rawDecoded),
      decodedContentUnchanged:
        rawDecoded === undefined
          ? undefined
          : payload(rawDecoded) === payload(input),
    }),
  );
}

/** Observe original provider SSE arguments before TanStack parsing/normalization.
 * Enabled only in development. Pass the response bytes through unchanged.
 */
export function developerDiagnosticFetch(): typeof fetch | undefined {
  if (process.env.DEV_TOOL_DIAGNOSTICS !== '1') return undefined;
  const underlying = globalThis.fetch.bind(globalThis);
  return async (input, init) => {
    const response = await underlying(input, init);
    if (
      !response.body ||
      !response.headers.get('content-type')?.includes('text/event-stream')
    )
      return response;
    const decoder = new TextDecoder();
    let pending = '';
    const calls = new Map<number, { name: string; arguments: string }>();
    const report = () => {
      for (const call of calls.values()) {
        if (!['project_edit_file', 'project_create_file'].includes(call.name))
          continue;
        let decoded: unknown;
        try {
          decoded = JSON.parse(call.arguments);
        } catch {
          /* counts only */
        }
        traceDeveloperArguments('provider_arguments', decoded, call.arguments);
      }
      calls.clear();
    };
    const consume = (line: string) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        report();
        return;
      }
      try {
        const event = JSON.parse(data);
        for (const choice of event.choices ?? []) {
          for (const delta of choice.delta?.tool_calls ?? []) {
            const call = calls.get(delta.index) ?? { name: '', arguments: '' };
            if (delta.function?.name) call.name += delta.function.name;
            if (
              typeof delta.function?.arguments === 'string' &&
              call.arguments.length < 1000000
            )
              call.arguments += delta.function.arguments;
            calls.set(delta.index, call);
          }
          if (['length', 'tool_calls', 'stop'].includes(choice.finish_reason))
            console.info(
              '[developer-contract]',
              JSON.stringify({
                stage: 'provider_finish',
                reason: choice.finish_reason,
              }),
            );
        }
      } catch {
        /* malformed SSE never changes execution or exposes its data */
      }
    };
    const transform = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        pending += decoder.decode(chunk, { stream: true });
        let index: number;
        while ((index = pending.indexOf('\n')) >= 0) {
          consume(pending.slice(0, index).replace(/\r$/, ''));
          pending = pending.slice(index + 1);
        }
        if (pending.length > 1000000) pending = '';
      },
      flush() {
        pending += decoder.decode();
        consume(pending);
        report();
      },
    });
    return new Response(response.body.pipeThrough(transform), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}
