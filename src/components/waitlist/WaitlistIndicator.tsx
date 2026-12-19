import { ListOrdered } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { WaitlistIndicatorItem } from '@/utils/waitlist';

interface WaitlistIndicatorProps {
  items: WaitlistIndicatorItem[];
  onOpen: (practitionerId: string) => void;
}

/** Personas en espera por profesional, visibles en la agenda sin abrir el panel. Sin nadie en espera no muestra nada. */
export function WaitlistIndicator({ items, onOpen }: WaitlistIndicatorProps) {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label="Personas en lista de espera por profesional" className="flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <ListOrdered className="h-4 w-4" aria-hidden="true" />
        En espera:
      </span>
      {items.map(item => (
        <Button
          key={item.practitionerId}
          variant="outline"
          size="sm"
          className="h-11 gap-2 sm:h-9"
          data-testid="waitlist-indicator"
          aria-label={`Abrir la lista de espera de ${item.name}: ${item.count} en espera`}
          onClick={() => onOpen(item.practitionerId)}
        >
          <span className="max-w-[180px] truncate">{item.name}</span>
          <Badge variant="secondary" className="tabular-nums">{item.count}</Badge>
        </Button>
      ))}
    </div>
  );
}
