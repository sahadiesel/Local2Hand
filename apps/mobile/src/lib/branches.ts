import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { collectionNames, fallbackHeadquartersLocator, readBranchLocator, type BranchLocator } from '@local2hand/shared';
import { requireDb } from '../firebase/client';
import { useBusinessRules } from './businessRules';

export type BranchList = {
  branches: BranchLocator[];
  ready: boolean;
  error: string;
};

/** Active branches. `ready` flips when the first snapshot or a failure arrives, so screens do not spin forever. */
export function useActiveBranches(): BranchList {
  const rules = useBusinessRules();
  const [stored, setStored] = useState<BranchLocator[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const branches = useMemo(() => {
    if (stored.some((row) => row.isHeadquarters || row.id === 'hatyai')) return stored;
    return [fallbackHeadquartersLocator(rules), ...stored];
  }, [rules, stored]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setReady((current) => {
        if (!current) setError('โหลดสาขาไม่สำเร็จ ตรวจสอบการเชื่อมต่อ');
        return true;
      });
    }, 8000);
    let unsubscribe: () => void = () => undefined;
    try {
      const listed = query(collection(requireDb(), collectionNames.branches), where('isActive', '==', true));
      unsubscribe = onSnapshot(listed, (snap) => {
        clearTimeout(timer);
        setStored(snap.docs.flatMap((item) => {
          const branch = readBranchLocator(item.id, item.data());
          return branch ? [branch] : [];
        }));
        setError('');
        setReady(true);
      }, () => {
        clearTimeout(timer);
        setStored([]);
        setError('โหลดสาขาไม่สำเร็จ');
        setReady(true);
      });
    } catch {
      clearTimeout(timer);
      setError('โหลดสาขาไม่สำเร็จ');
      setReady(true);
    }
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  return { branches, ready: ready || branches.length > 0, error: branches.length > 0 ? '' : error };
}
