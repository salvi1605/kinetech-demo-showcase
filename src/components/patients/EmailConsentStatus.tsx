import { MailWarning } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { EMAIL_INVALID_NOTICE, emailConsentDraftLabel } from '@/utils/autoReminderSettings';

interface EmailConsentStatusProps {
  /** Valor actual de la casilla (puede no estar guardado todavía). */
  authorized: boolean;
  /** Valor guardado en la ficha. */
  savedAuthorized: boolean;
  /** Fecha guardada de la autorización; null cuando es anterior y no tiene fecha. */
  savedAuthorizedAt?: string | null;
}

/** Texto bajo la casilla «E-mail» de las autorizaciones de contacto. */
export function EmailConsentStatus({ authorized, savedAuthorized, savedAuthorizedAt }: EmailConsentStatusProps) {
  return (
    <p className="pl-7 text-xs text-muted-foreground" data-testid="email-consent-status" aria-live="polite">
      {emailConsentDraftLabel(authorized, savedAuthorized, savedAuthorizedAt)}
    </p>
  );
}

/** Aviso de email marcado inválido por rebote permanente. */
export function EmailInvalidNotice({ className }: { className?: string }) {
  return (
    <Alert variant="destructive" className={className} data-testid="email-invalid-notice">
      <MailWarning className="h-4 w-4" aria-hidden="true" />
      <AlertTitle>Email marcado como inválido</AlertTitle>
      <AlertDescription>{EMAIL_INVALID_NOTICE}</AlertDescription>
    </Alert>
  );
}
