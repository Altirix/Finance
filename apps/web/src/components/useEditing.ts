import { useState } from 'react';
import { useToast } from './Toast';

/** What a screen has open in a sheet. Saving closes the sheet and says so in the screen's toast. */
export function useEditing<T>() {
  const [editing, setEditing] = useState<T | null>(null);
  const toast = useToast();
  return {
    editing,
    edit: setEditing,
    toast,
    /** For the sheet itself. */
    sheet: {
      onClose: () => setEditing(null),
      onDone: (message: string) => {
        setEditing(null);
        toast.show(message);
      },
    },
  };
}
