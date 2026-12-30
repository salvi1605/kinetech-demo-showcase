import type { Translations } from '@/i18n';

type AuthErrorMessages = Translations['auth']['errors'];
type AuthErrorKey = keyof AuthErrorMessages;

const BY_CODE: Record<string, AuthErrorKey> = {
  invalid_credentials: 'invalidCredentials',
  email_not_confirmed: 'emailNotConfirmed',
  user_already_exists: 'alreadyRegistered',
  email_exists: 'alreadyRegistered',
  weak_password: 'weakPassword',
  same_password: 'samePassword',
  email_address_invalid: 'invalidEmail',
  signup_disabled: 'signupDisabled',
  email_provider_disabled: 'signupDisabled',
  user_banned: 'accountDisabled',
  otp_expired: 'sessionExpired',
  session_expired: 'sessionExpired',
  session_not_found: 'sessionExpired',
  over_request_rate_limit: 'rateLimit',
  over_email_send_rate_limit: 'rateLimit',
};

/** Respaldo para respuestas sin código. */
const BY_MESSAGE: [RegExp, AuthErrorKey][] = [
  [/invalid login credentials/i, 'invalidCredentials'],
  [/email not confirmed/i, 'emailNotConfirmed'],
  [/already (been )?registered/i, 'alreadyRegistered'],
  [/different from the old password/i, 'samePassword'],
  [/password (should|is known|must)|weak password/i, 'weakPassword'],
  [/validate email|email address .*invalid/i, 'invalidEmail'],
  [/signups? not allowed/i, 'signupDisabled'],
  [/session missing|expired/i, 'sessionExpired'],
  [/rate limit|for security purposes/i, 'rateLimit'],
  [/failed to fetch|network|load failed/i, 'network'],
];

const errorKey = (error: unknown): AuthErrorKey | undefined => {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return (code ? BY_CODE[code] : undefined) ?? BY_MESSAGE.find(([pattern]) => pattern.test(message ?? ''))?.[1];
};

/** Mensaje para mostrar, en el idioma de `messages`; nunca el texto crudo del servidor. */
export const authErrorMessage = (error: unknown, messages: AuthErrorMessages, fallback: AuthErrorKey): string =>
  messages[errorKey(error) ?? fallback];
