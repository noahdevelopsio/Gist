// The only contract between browser and server: JSON messages with a `type` field.

export const MAX_MESSAGE_LENGTH = 500;
export const MESSAGE_INTERVAL_MS = 1000;
export const REPAIR_COOLDOWN_MS = 10 * 60 * 1000;
export const TRANSCRIPT_LENGTH = 20;

export const REPORT_REASONS = ['minor', 'nudity', 'harassment', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const BAN_DURATIONS = ['24h', '7d', 'permanent'] as const;
export type BanDuration = (typeof BAN_DURATIONS)[number];

// Mirrors RTCIceCandidateInit so the server needs no DOM types.
export interface IceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

// Same shape as RTCIceServer.
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Browser -> server */
export type ClientMessage =
  | { type: 'join'; textOnly: boolean; deviceId: string; turnstileToken: string; pass?: string }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidate }
  | { type: 'message'; text: string }
  | { type: 'next' }
  | { type: 'stop' }
  | { type: 'report'; reason: ReportReason };

export type ErrorCode = 'bad_message' | 'rate_limited' | 'not_in_chat' | 'verification_failed';

/** Server -> browser */
export type ServerMessage =
  | { type: 'ice_servers'; iceServers: IceServer[] }
  | { type: 'pass'; pass: string; expiresAt: number }
  | { type: 'waiting' }
  | { type: 'matched'; initiator: boolean; peerTextOnly: boolean }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidate }
  | { type: 'message'; text: string }
  | { type: 'partner_left' }
  | { type: 'banned'; until: number | null; underReview: boolean }
  | { type: 'report_received' }
  | { type: 'error'; code: ErrorCode; message: string };

/** Admin API (HTTP, JSON) */
export interface AdminReport {
  id: number;
  createdAt: number;
  reason: ReportReason;
  status: 'open' | 'banned' | 'dismissed';
  reporterDevice: string;
  reportedDevice: string;
  messages: { from: 'reporter' | 'reported'; text: string; at: number }[];
  reportsAgainstDevice: number;
}

export interface AdminBan {
  id: number;
  createdAt: number;
  deviceId: string;
  ip: string;
  expiresAt: number | null;
  reason: 'auto_reports' | 'minor_review' | 'admin';
  reportId: number | null;
}
