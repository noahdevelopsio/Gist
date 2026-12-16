// The only contract between browser and server: JSON messages with a `type` field.

export const MAX_MESSAGE_LENGTH = 500;
export const MESSAGE_INTERVAL_MS = 1000;
export const REPAIR_COOLDOWN_MS = 10 * 60 * 1000;

export const REPORT_REASONS = ['minor', 'nudity', 'harassment', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

// Mirrors RTCIceCandidateInit so the server needs no DOM types.
export interface IceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** Browser -> server */
export type ClientMessage =
  | { type: 'join'; textOnly: boolean }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidate }
  | { type: 'message'; text: string }
  | { type: 'next' }
  | { type: 'stop' }
  | { type: 'report'; reason: ReportReason };

export type ErrorCode = 'bad_message' | 'rate_limited' | 'not_in_chat';

/** Server -> browser */
export type ServerMessage =
  | { type: 'waiting' }
  | { type: 'matched'; initiator: boolean; peerTextOnly: boolean }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidate }
  | { type: 'message'; text: string }
  | { type: 'partner_left' }
  | { type: 'error'; code: ErrorCode; message: string };
