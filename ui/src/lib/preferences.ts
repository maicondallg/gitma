import { createContext, useState } from 'react';

export const ComfortableRows = createContext(false);

export function usePreference(name: string, fallback = false) {
  const key = 'Gitma:' + name;
  const [value, setValue] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? null : saved === 'true';
    } catch {
      return null;
    }
  });
  return [value ?? fallback, (next: boolean) => {
    setValue(next);
    try { localStorage.setItem(key, String(next)); } catch {}
  }] as const;
}
