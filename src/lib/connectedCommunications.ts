import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const mailSecurity = {
  implicit_tls: 'Implicit TLS', starttls_required: 'Required STARTTLS', development: 'Development SMTP',
} as const;
type Security = keyof typeof mailSecurity;
type Email = { bookingRemindersEnabled: boolean; promotionalEnabled: boolean; security: Security; authenticationConfigured: boolean };
type Sms = { providerConfigured: boolean; verificationEnabled: boolean; bookingRemindersEnabled: boolean; promotionalEnabled: boolean; hourlyLimit: number };
export type CommunicationStatus = { checkedAt: string; email: Email; sms: Sms };
export type MailCheck = {
  checkedAt: string; connection: 'ready' | 'unavailable'; security: Security; latencyMs: number;
};
const path = 'admin/communications';
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected delivery information.');
const date = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const securityMode = (v: unknown): v is Security => typeof v === 'string' && Object.prototype.hasOwnProperty.call(mailSecurity, v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function flag(value: unknown) {
  if (typeof value !== 'boolean') throw invalid();
  return value;
}

export function makeCommunications(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async status(signal: AbortSignal): Promise<CommunicationStatus> {
      const { checkedAt, email, sms } = apiObject(await request(path, { signal }));
      const mail = apiObject(email);
      const text = apiObject(sms);
      if (!date(checkedAt) || !securityMode(mail.security) || !count(text.hourlyLimit) || text.hourlyLimit < 1) throw invalid();
      return {
        checkedAt,
        email: { security: mail.security, authenticationConfigured: flag(mail.authenticationConfigured),
          bookingRemindersEnabled: flag(mail.bookingRemindersEnabled), promotionalEnabled: flag(mail.promotionalEnabled) },
        sms: { providerConfigured: flag(text.providerConfigured), verificationEnabled: flag(text.verificationEnabled),
          bookingRemindersEnabled: flag(text.bookingRemindersEnabled), promotionalEnabled: flag(text.promotionalEnabled), hourlyLimit: text.hourlyLimit },
      };
    },
    async smtp(signal: AbortSignal): Promise<MailCheck> {
      const { checkedAt, connection, latencyMs, security, messageSent, code } = apiObject(await request(path + '/smtp-check', {
        method: 'POST', body: {}, signal,
      }));
      if (!date(checkedAt) || (connection !== 'ready' && connection !== 'unavailable') || !securityMode(security) ||
          !count(latencyMs) || messageSent !== false || code !== (connection === 'ready' ? null : 'SMTP_CONNECTION_UNAVAILABLE')) throw invalid();
      return { checkedAt, connection, security, latencyMs };
    },
  };
}

export const connectedCommunications = configuredSessionApi ? makeCommunications(configuredSessionApi.request) : null;
