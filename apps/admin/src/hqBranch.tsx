import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { collectionNames } from '@local2hand/shared';
import { useAdminAuth } from './auth';
import { db } from './firebase';

export type BranchOption = {
  id: string;
  name: string;
  isHeadquarters: boolean;
};

type HqBranchState = {
  branches: BranchOption[];
  viewBranchId: string | null;
  setViewBranchId: (id: string | null) => void;
  branchName: (id: string | null | undefined) => string;
};

const HqBranchContext = createContext<HqBranchState | null>(null);

export function HqBranchProvider({ children }: { children: ReactNode }) {
  const { pricing } = useAdminAuth();
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [viewBranchId, setViewBranchId] = useState<string | null>(null);

  useEffect(() => {
    if (!db) return undefined;
    const listed = pricing
      ? collection(db, collectionNames.branches)
      : query(collection(db, collectionNames.branches), where('isActive', '==', true));
    return onSnapshot(listed, (snap) => {
      const next = snap.docs.map((item) => ({
        id: item.id,
        name: typeof item.get('name') === 'string' && (item.get('name') as string).trim()
          ? item.get('name') as string
          : item.id,
        isHeadquarters: item.get('isHeadquarters') === true,
      }));
      next.sort((left, right) => Number(right.isHeadquarters) - Number(left.isHeadquarters) || left.name.localeCompare(right.name, 'th'));
      setBranches(next);
    });
  }, [pricing]);

  const value = useMemo<HqBranchState>(() => ({
    branches,
    viewBranchId,
    setViewBranchId,
    branchName(id) {
      if (!id) return 'ยังไม่ระบุสาขา';
      return branches.find((branch) => branch.id === id)?.name ?? id;
    },
  }), [branches, viewBranchId]);

  return <HqBranchContext.Provider value={value}>{children}</HqBranchContext.Provider>;
}

export function useHqBranch(): HqBranchState {
  const value = useContext(HqBranchContext);
  if (!value) throw new Error('HqBranchProvider missing');
  return value;
}

/**
 * A branch admin stays locked to `assignedBranchId`.
 * A headquarters admin uses the shell dropdown (`null` means every branch).
 * Staff keeps the company-wide view.
 */
export function useOperationalBranch(): string | null {
  const { branchScope, pricing } = useAdminAuth();
  const { viewBranchId } = useHqBranch();
  if (branchScope !== null) return branchScope;
  if (pricing) return viewBranchId;
  return null;
}

export function BranchMark({ branchId }: { branchId: string | null | undefined }) {
  const { branchName } = useHqBranch();
  return (
    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-950">
      {branchName(branchId)}
    </span>
  );
}
