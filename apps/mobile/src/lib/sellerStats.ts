import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { collectionNames, readSellerStats, type SellerStats } from '@local2hand/shared';
import { requireDb } from '../firebase/client';

export function useSellerStats(sellerIds: readonly string[]): Record<string, SellerStats | null> {
  const [stats, setStats] = useState<Record<string, SellerStats | null>>({});
  const key = [...new Set(sellerIds.filter(Boolean))].sort().join('|');

  useEffect(() => {
    const ids = key ? key.split('|') : [];
    if (ids.length === 0) return undefined;
    const database = requireDb();
    const stops = ids.map((id) => onSnapshot(doc(database, collectionNames.users, id), (snap) => {
      setStats((current) => ({
        ...current,
        [id]: snap.exists() ? readSellerStats(snap.get('sellerStats')) : null,
      }));
    }));
    return () => {
      stops.forEach((stop) => stop());
    };
  }, [key]);

  return stats;
}
