import { AlertTriangle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface LoadErrorAlertProps {
  title: string;
  description: string;
  onRetry: () => void;
  retrying?: boolean;
}

/** Aviso de una lectura que falló, con reintento: nunca se muestra como si no hubiera datos. */
export const LoadErrorAlert = ({ title, description, onRetry, retrying = false }: LoadErrorAlertProps) => (
  <Alert variant="destructive">
    <AlertTriangle className="h-4 w-4" />
    <AlertTitle>{title}</AlertTitle>
    <AlertDescription className="space-y-3">
      <p>{description}</p>
      <Button type="button" variant="outline" className="h-11 text-foreground" onClick={onRetry} disabled={retrying}>
        {retrying ? 'Reintentando...' : 'Reintentar'}
      </Button>
    </AlertDescription>
  </Alert>
);
