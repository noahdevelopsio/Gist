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
  | { type: 'camera_state'; enabled: boolean }
  | { type: 'message'; text: string }
  | { type: 'next' }
  | { type: 'reconnect'; offerId: number; accept: boolean }
  | { type: 'stop' }
  | { type: 'report'; reason: ReportReason };

export type ErrorCode = 'bad_message' | 'rate_limited' | 'not_in_chat' | 'verification_failed';

/** Server -> browser */
export type ServerMessage =
  | { type: 'ice_servers'; iceServers: IceServer[] }
  | { type: 'pass'; pass: string; expiresAt: number }
  | { type: 'waiting' }
  | { type: 'reconnect_offer'; offer: { id: number; accepted: boolean } | null }
  | { type: 'matched'; initiator: boolean; peerTextOnly: boolean }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidate }
  | { type: 'camera_state'; enabled: boolean }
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
  /** When a moderator banned or dismissed it. Null while open, and for reports resolved before this was recorded. */
  resolvedAt: number | null;
  reporterDevice: string;
  reportedDevice: string;
  messages: { from: 'reporter' | 'reported'; text: string; at: number }[];
  reportsAgainstDevice: number;
}

export interface CountryActivity {
  country: string;
  devices: number;
}

/** Live connections and persisted activity over the last 24 hours, 7 and 30 days. Null indicates unavailable analytics. */
export interface AdminStats {
  online: number;
  waiting: number;
  inChat: number;
  peak24h: number | null;
  chats24h: number | null;
  peak7d: number | null;
  chats7d: number | null;
  peak30d: number | null;
  chats30d: number | null;
  countries: CountryActivity[] | null;
}

/** Everything stored about one device. Ended bans are deleted, so only active ones appear. */
export interface AdminDeviceHistory {
  deviceId: string;
  reports: AdminReport[];
  bans: AdminBan[];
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
