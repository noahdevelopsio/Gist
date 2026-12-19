import { MAX_MESSAGE_LENGTH, REPORT_REASONS } from '../../shared/protocol.ts';
import type { ClientMessage, IceCandidate, ReportReason } from '../../shared/protocol.ts';

const MAX_SDP_LENGTH = 20_000;
const MAX_CANDIDATE_LENGTH = 2_000;
const MAX_TOKEN_LENGTH = 2_048;
const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSdp(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_SDP_LENGTH;
}

function optional(v: unknown, kind: 'string' | 'number'): boolean {
  return v === undefined || v === null || typeof v === kind;
}

function parseCandidate(v: unknown): IceCandidate | null {
  if (!isObj(v)) return null;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = v;
  if (typeof candidate !== 'string' || candidate.length > MAX_CANDIDATE_LENGTH) return null;
  if (!optional(sdpMid, 'string') || !optional(sdpMLineIndex, 'number') || !optional(usernameFragment, 'string')) {
    return null;
  }
  return {
    candidate,
    sdpMid: sdpMid as string | null | undefined,
    sdpMLineIndex: sdpMLineIndex as number | null | undefined,
    usernameFragment: usernameFragment as string | null | undefined,
  };
}

export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(data)) return null;

  switch (data.type) {
    case 'join': {
      const { textOnly, deviceId, turnstileToken, pass } = data;
      if (typeof textOnly !== 'boolean' || typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) return null;
      if (typeof turnstileToken !== 'string' || turnstileToken.length > MAX_TOKEN_LENGTH) return null;
      if (pass === undefined || pass === null) return { type: 'join', textOnly, deviceId, turnstileToken };
      if (typeof pass !== 'string' || pass.length > MAX_TOKEN_LENGTH) return null;
      return { type: 'join', textOnly, deviceId, turnstileToken, pass };
    }
    case 'offer':
    case 'answer':
      return isSdp(data.sdp) ? { type: data.type, sdp: data.sdp } : null;
    case 'ice': {
      const candidate = parseCandidate(data.candidate);
      return candidate ? { type: 'ice', candidate } : null;
    }
    case 'camera_state':
      return typeof data.enabled === 'boolean' ? { type: 'camera_state', enabled: data.enabled } : null;
    case 'message': {
      if (typeof data.text !== 'string') return null;
      const text = data.text.trim();
      if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) return null;
      return { type: 'message', text };
    }
    case 'next':
    case 'stop':
      return { type: data.type };
    case 'reconnect': {
      const { offerId, accept } = data;
      return typeof offerId === 'number' && Number.isSafeInteger(offerId) && offerId > 0 && typeof accept === 'boolean'
        ? { type: 'reconnect', offerId, accept }
        : null;
    }
    case 'report':
      return REPORT_REASONS.includes(data.reason as ReportReason)
        ? { type: 'report', reason: data.reason as ReportReason }
        : null;
    default:
      return null;
  }
}
