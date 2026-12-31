import type { IncomingMessage } from 'node:http';

/** Ends a request with this status. `code` is for programs, `message` for people. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface Reply {
  status: number;
  headers?: Record<string, string>;
  /** Bytes are sent as they are, anything else as JSON. */
  body?: unknown;
}

export async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new HttpError(413, 'too_large', `The body must be at most ${maxBytes} bytes.`);
  if (Number(req.headers['content-length'] ?? 0) > maxBytes) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<unknown> {
  const body = await readBody(req, maxBytes);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', 'The body is not valid JSON.');
  }
}

/** The largest PostgreSQL `integer`, the type of the revision column. */
const MAX_REVISION = 2_147_483_647;

export const etag = (revision: number) => `"${revision}"`;

/** The revision in `If-Match`. A proxy that compresses may have made the tag weak. */
export function ifMatchRevision(req: IncomingMessage): number | undefined {
  const header = req.headers['if-match'];
  if (header === undefined) return undefined;
  const match = /^(?:W\/)?"([1-9]\d{0,9})"$/.exec(header.trim());
  if (!match || Number(match[1]) > MAX_REVISION) throw new HttpError(400, 'invalid_if_match', 'If-Match must be one revision, such as "3".');
  return Number(match[1]);
}
