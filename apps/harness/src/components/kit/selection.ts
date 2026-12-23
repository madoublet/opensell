import { useMemo, useState } from "react";

/** Which records are ticked on an app screen, for bulk actions. */
export interface Selection {
  size: number;
  ids: string[];
  has(id: string): boolean;
  toggle(id: string): void;
  set(ids: string[]): void;
}

export function useSelection(): Selection {
  const [ids, setIds] = useState<string[]>([]);
  return useMemo(() => {
    const set = new Set(ids);
    return {
      size: set.size,
      ids,
      has: (id) => set.has(id),
      toggle: (id) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])),
      set: (next) => setIds(next),
    };
  }, [ids]);
}
