import { z } from 'zod';
import { googleCapabilities } from '../../shared/connectors.js';
import type { GoogleAction, GoogleRequest } from './google.js';
const id = z
  .string()
  .regex(/^[A-Za-z0-9_.@+-]+$/)
  .max(250);
const instant = z.iso.datetime({ offset: true });
const zone = z
  .string()
  .max(100)
  .refine((v) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: v });
      return true;
    } catch {
      return false;
    }
  });
const target = z
  .object({ calendarId: id.default('primary'), eventId: id })
  .strict();
const update = target
  .extend({
    title: z.string().min(1).max(300).optional(),
    start: instant.optional(),
    end: instant.optional(),
    timeZone: zone.optional(),
    location: z.string().max(1000).optional(),
    description: z.string().max(5000).optional(),
  })
  .refine(
    (v) =>
      ['title', 'start', 'end', 'timeZone', 'location', 'description'].some(
        (k) => k in v,
      ),
    'Specify a field to change.',
  );
interface Event {
  id: string;
  etag: string;
  status: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  recurrence?: string[];
  attendees?: { email: string }[];
}
const path = (i: z.infer<typeof target>) =>
  `/calendars/${encodeURIComponent(i.calendarId)}/events/${encodeURIComponent(i.eventId)}`;
const view = (e: Event): Record<string, unknown> => ({
  title: e.summary ?? '',
  start: e.start?.dateTime ?? e.start?.date,
  end: e.end?.dateTime ?? e.end?.date,
  timeZone: e.start?.timeZone,
  location: e.location ?? '',
  description: e.description ?? '',
  attendees: e.attendees?.map((a) => a.email) ?? [],
});
async function current(i: z.infer<typeof target>, r: GoogleRequest) {
  const e = await r<Event>(path(i), {}, 'calendar');
  if (e.id !== i.eventId || !e.etag || e.status === 'cancelled')
    throw Error('Google event is not available for this action.');
  if (e.recurrence?.length)
    throw Error(
      'Google recurring series cannot be changed here; select a specific event instance.',
    );
  return e;
}
const guardSchema = z.object({
  etag: z.string(),
  patch: z.record(z.string(), z.unknown()).optional(),
});
function definition(capability: string) {
  return googleCapabilities.find((c) => c.id === capability)!;
}
export const calendarMutationActions: GoogleAction[] = [
  {
    definition: definition('calendar.updateEvent'),
    description:
      'Modify an EXISTING event using its actual eventId, never create a replacement. Supply ONLY requested changes. Changing start alone preserves the current duration and date from the supplied timestamp. Server retrieves the original event and proposes before/after for mandatory owner approval. No change occurs until approval. Use explicit offset timestamps and IANA timezone.',
    parameters: update,
    prepare: async (input, r) => {
      const i = update.parse(input),
        e = await current(i, r);
      const patch: Record<string, unknown> = {};
      if (i.title !== undefined) patch.summary = i.title;
      if (i.location !== undefined) patch.location = i.location;
      if (i.description !== undefined) patch.description = i.description;
      if (i.start || i.end || i.timeZone) {
        if (!e.start?.dateTime || !e.end?.dateTime)
          throw Error(
            'Google all-day events require explicit date support; timed moves are not supported for them.',
          );
        const start = i.start ?? e.start.dateTime;
        const duration =
          Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime);
        const end =
          i.end ??
          (i.start
            ? new Date(Date.parse(start) + duration).toISOString()
            : e.end.dateTime);
        if (Date.parse(end) <= Date.parse(start))
          throw Error('Google event end must follow start.');
        if (i.start || i.timeZone)
          patch.start = {
            dateTime: start,
            ...((i.timeZone ?? e.start.timeZone)
              ? { timeZone: i.timeZone ?? e.start.timeZone }
              : {}),
          };
        if (i.end || i.start || i.timeZone)
          patch.end = {
            dateTime: end,
            ...((i.timeZone ?? e.end.timeZone)
              ? { timeZone: i.timeZone ?? e.end.timeZone }
              : {}),
          };
      }
      return {
        input: i,
        guard: { etag: e.etag, patch },
        preview: { before: view(e), after: view({ ...e, ...patch } as Event) },
      };
    },
    run: async () => {
      throw Error('Connector approval is required.');
    },
    runApproved: async (input, guard, r) => {
      const i = update.parse(input),
        g = guardSchema.parse(guard),
        e = await current(i, r);
      if (e.etag !== g.etag)
        throw Error(
          'Google event changed after proposal; request a new approval.',
        );
      await r(
        path(i) + '?sendUpdates=all',
        {
          method: 'PATCH',
          headers: { 'If-Match': g.etag },
          body: JSON.stringify(g.patch),
        },
        'calendar',
      );
      const verified = await r<Event>(path(i), {}, 'calendar');
      if (verified.id !== i.eventId || verified.status === 'cancelled')
        throw Error('Google event verification failed.');
      for (const [key, value] of Object.entries(g.patch ?? {})) {
        if (key === 'start' || key === 'end') {
          const expected = value as { dateTime: string; timeZone?: string },
            actual = verified[key];
          if (
            !actual?.dateTime ||
            Date.parse(actual.dateTime) !== Date.parse(expected.dateTime) ||
            (expected.timeZone && actual.timeZone !== expected.timeZone)
          )
            throw Error('Google event verification failed.');
        } else if (verified[key as 'summary'] !== value)
          throw Error('Google event verification failed.');
      }
      return {
        eventId: verified.id,
        updated: true,
        verified: true,
        before: view(e),
        after: view(verified),
      };
    },
  },
  {
    definition: definition('calendar.deleteEvent'),
    description:
      'Delete an existing event by actual eventId. Destructive external effect: mandatory owner approval. Original event and attendees are shown for review. No deletion before approval.',
    parameters: target,
    prepare: async (input, r) => {
      const i = target.parse(input),
        e = await current(i, r);
      return {
        input: i,
        guard: { etag: e.etag },
        preview: { before: view(e) },
      };
    },
    run: async () => {
      throw Error('Connector approval is required.');
    },
    runApproved: async (input, guard, r) => {
      const i = target.parse(input),
        g = guardSchema.parse(guard),
        e = await current(i, r);
      if (e.etag !== g.etag)
        throw Error(
          'Google event changed after proposal; request a new approval.',
        );
      const deleted = await r<{ deleted?: boolean }>(
        path(i) + '?sendUpdates=all',
        { method: 'DELETE', headers: { 'If-Match': g.etag } },
        'calendar',
      );
      if (!deleted.deleted) throw Error('Google event verification failed.');
      // Google returns 204 on successful deletion; transport rejects every non-success status.
      return {
        eventId: i.eventId,
        deleted: true,
        verified: true,
        before: view(e),
      };
    },
  },
];
const draftInput = z.object({ draftId: id }).strict();
const draftGuard = z.object({
  raw: z.string().max(1500000),
  threadId: z.string().optional(),
});
function decodeQuoted(value: string) {
  const bytes: number[] = [];
  const joined = value.replace(/=\r?\n/g, '');
  for (let i = 0; i < joined.length; i++) {
    if (
      joined[i] === '=' &&
      /^[0-9a-f]{2}$/i.test(joined.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(joined[i], 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
}
function decodeHeader(value: string) {
  return value.replace(
    /=\?(utf-8|us-ascii)\?([BQ])\?([^?]*)\?=/gi,
    (_match, _charset: string, encoding: string, encoded: string) =>
      encoding.toLowerCase() === 'b'
        ? Buffer.from(encoded, 'base64').toString('utf8')
        : decodeQuoted(encoded.replace(/_/g, ' ')),
  );
}
function mimePreview(mime: string) {
  const split = mime.search(/\r?\n\r?\n/);
  if (split < 0) throw Error('Google draft MIME cannot be reviewed safely.');
  const headerText = mime.slice(0, split).replace(/\r?\n[ \t]+/g, ' ');
  const field = (name: string) =>
    decodeHeader(
      headerText
        .split(/\r?\n/)
        .filter((line) =>
          line.toLowerCase().startsWith(name.toLowerCase() + ':'),
        )
        .map((line) => line.slice(line.indexOf(':') + 1).trim())
        .join(', '),
    );
  const type = field('content-type') || 'text/plain';
  const charset = /charset\s*=\s*["']?([a-z0-9-]+)/i
    .exec(type)?.[1]
    ?.toLowerCase();
  if (
    !/^text\/(plain|html)(?:;|$)/i.test(type) ||
    (charset && !['utf-8', 'us-ascii'].includes(charset)) ||
    field('content-disposition').toLowerCase().includes('attachment')
  )
    throw Error(
      'Google draft format cannot be reviewed here; use a plain UTF-8 text draft without attachments.',
    );
  const content = mime.slice(split).replace(/^\r?\n\r?\n/, '');
  const encoding = field('content-transfer-encoding').toLowerCase();
  const body =
    encoding === 'base64'
      ? Buffer.from(content, 'base64').toString('utf8')
      : encoding === 'quoted-printable'
        ? decodeQuoted(content)
        : content;
  if (!field('to') && !field('cc') && !field('bcc'))
    throw Error('Google draft has no recipients.');
  if (body.length > 30000)
    throw Error('Google draft exceeds the review size limit.');
  return {
    to: field('to'),
    cc: field('cc'),
    bcc: field('bcc'),
    subject: field('subject'),
    body,
  };
}
export const sendDraftAction: GoogleAction = {
  definition: definition('gmail.sendDraft'),
  description:
    'Send an existing Gmail draft. Retrieves exact recipients and full content for mandatory owner review; no email is sent before approval. Changed draft content requires a fresh proposal.',
  parameters: draftInput,
  prepare: async (input, r) => {
    const i = draftInput.parse(input);
    const d = await r<{
      id: string;
      message: { raw: string; threadId?: string };
    }>(`/users/me/drafts/${encodeURIComponent(i.draftId)}?format=raw`);
    if (d.id !== i.draftId || !d.message.raw)
      throw Error('Google draft evidence is incomplete.');
    // Preview is derived from the SAME exact raw bytes that will be sent.
    // HTML is shown as escaped text; unsupported MIME/attachments fail before approval.
    const frozen = draftGuard.parse(d.message);
    const preview = mimePreview(
      Buffer.from(frozen.raw, 'base64url').toString('utf8'),
    );
    return {
      input: i,
      guard: frozen,
      preview: { after: preview },
    };
  },
  run: async () => {
    throw Error('Connector approval is required.');
  },
  runApproved: async (input, guard, r) => {
    const i = draftInput.parse(input),
      g = draftGuard.parse(guard);
    const d = await r<{ message: { raw: string } }>(
      `/users/me/drafts/${encodeURIComponent(i.draftId)}?format=raw`,
    );
    if (d.message.raw !== g.raw)
      throw Error(
        'Google draft changed after proposal; request a new approval.',
      );
    const m = await r<{ id: string; threadId: string }>(
      '/users/me/drafts/send',
      {
        method: 'POST',
        body: JSON.stringify({
          id: i.draftId,
          message: {
            raw: g.raw,
            ...(g.threadId ? { threadId: g.threadId } : {}),
          },
        }),
      },
    );
    if (!m.id) throw Error('Google returned incomplete action evidence.');
    return {
      draftId: i.draftId,
      messageId: m.id,
      threadId: m.threadId,
      sent: true,
      verified: true,
    };
  },
};
