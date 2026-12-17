import type { ReportReason } from '../../shared/protocol.ts';

export const REASON_LABELS: Record<ReportReason, string> = {
  minor: 'Looks under 18',
  nudity: 'Nudity or sexual content',
  harassment: 'Harassment or hate',
  spam: 'Spam or scam',
  other: 'Something else',
};
