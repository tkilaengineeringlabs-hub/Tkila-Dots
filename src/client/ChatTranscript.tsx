import type { ApprovalRequest } from '../shared/connectors';
import { ApprovalCard } from './approvals/ApprovalCard';
import { localizeNotice, t, useLanguage } from './i18n';
import { openPageLink } from './page-navigation';
import { Fragment, type ReactNode } from 'react';
import { PhoneOff } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import type { AssistantMessage, Message } from '@ag-ui/core';
import type { CallReceipt } from '../shared/types';
import { voiceReceiptMessagePrefix } from '../shared/voice-receipt';
// These markers only control rendering; they do not confer trust or permissions.
export function isInternalVoiceReceipt(message: Message): boolean {
  const metadata = message.metadata;
  return (
    message.role === 'user' &&
    (message.id.startsWith(voiceReceiptMessagePrefix) ||
      (!!metadata &&
        typeof metadata === 'object' &&
        'opendotsSource' in metadata &&
        metadata.opendotsSource === 'voice_receipt'))
  );
}
export function transcriptContent(message: Message): string {
  const metadata = message.metadata;
  if (
    message.role === 'user' &&
    metadata &&
    typeof metadata === 'object' &&
    'opendotsSource' in metadata &&
    metadata.opendotsSource === 'dot_task' &&
    'objective' in metadata &&
    typeof metadata.objective === 'string'
  ) {
    return 'approval' in metadata && typeof metadata.approval === 'string'
      ? t('dotTasks.approvedChat', { question: metadata.approval })
      : metadata.objective;
  }
  return String(message.content ?? '');
}
function Receipt({ call }: { call: CallReceipt }) {
  useLanguage();
  return (
    <div className="call-receipt">
      <PhoneOff size={13} />
      <span>
        {call.status === 'failed'
          ? t('call.failed')
          : call.endedAt
            ? t('call.ended', {
                seconds: Math.round((call.endedAt - call.startedAt) / 1000),
              })
            : t('call.inProgress')}
      </span>
      {call.error && <small>{localizeNotice(call.error)}</small>}
    </div>
  );
}
export function ChatTranscript({
  messages,
  calls,
  renderTools,
  approvals = [],
  onApprovalChanged,
}: {
  messages: Message[];
  approvals?: ApprovalRequest[];
  onApprovalChanged?: () => Promise<void> | void;
  calls: CallReceipt[];
  renderTools?: (message: AssistantMessage) => ReactNode;
}) {
  useLanguage();
  const ids = new Set(messages.map((message) => message.id));
  return (
    <>
      {calls
        .filter(
          (call) => !call.anchorMessageId || !ids.has(call.anchorMessageId),
        )
        .map((call) => (
          <Receipt key={call.id} call={call} />
        ))}
      {messages.map((message) => (
        <Fragment key={message.id}>
          {typeof message.content === 'string' && message.content.trim() && (
            <div className={`chat-bubble ${message.role}`}>
              <ReactMarkdown
                components={{
                  img: ({ alt }) => <span>{alt}</span>,
                  a: ({ href, children }) => (
                    <a
                      onClick={(event) => {
                        if (href?.startsWith('/#/spaces/')) {
                          event.preventDefault();
                          openPageLink(href);
                        }
                      }}
                      href={href}
                      target={
                        href?.startsWith('/#/spaces/') ? undefined : '_blank'
                      }
                      rel="noreferrer"
                    >
                      {children}
                    </a>
                  ),
                }}
              >
                {transcriptContent(message)}
              </ReactMarkdown>
            </div>
          )}
          {message.role === 'assistant' && renderTools?.(message)}
          {calls
            .filter((call) => call.anchorMessageId === message.id)
            .map((call) => (
              <Receipt key={call.id} call={call} />
            ))}
        </Fragment>
      ))}
      {approvals
        .slice()
        .sort(
          (a, b) =>
            (a.completedAt ??
              a.failedAt ??
              a.rejectedAt ??
              a.expiredAt ??
              a.createdAt) -
            (b.completedAt ??
              b.failedAt ??
              b.rejectedAt ??
              b.expiredAt ??
              b.createdAt),
        )
        .map((a) => (
          <ApprovalCard
            key={`receipt:${a.id}`}
            request={a}
            receipt={!['pending', 'approved', 'executing'].includes(a.status)}
            onChanged={onApprovalChanged}
          />
        ))}
    </>
  );
}
