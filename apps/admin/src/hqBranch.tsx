import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  BUSINESS_RULES_DOC_ID,
  businessRules as fallbackRules,
  collectionNames,
  fallbackHeadquartersLocator,
  hatyaiBranchFromRules,
  parseBusinessRules,
  type BusinessRules,
} from '@local2hand/shared';
import { useAdminAuth } from './auth';
import { db, functions } from './firebase';

export type BranchOption = {
  id: string;
  name: string;
  province: string;
  isHeadquarters: boolean;
  branchNo: string | null;
  isActive: boolean;
  lat: number;
  lng: number;
  serviceRadiusKm: number;
  contactPhone: string;
};

type HqBranchState = {
  branches: BranchOption[];
  viewBranchId: string | null;
  setViewBranchId: (id: string | null) => void;
  creating: boolean;
  beginNewBranch: () => void;
  branchName: (id: string | null | undefined) => string;
};

const HqBranchContext = createContext<HqBranchState | null>(null);

export function HqBranchProvider({ children }: { children: ReactNode }) {
  const { pricing } = useAdminAuth();
  const [stored, setStored] = useState<BranchOption[]>([]);
  const [rules, setRules] = useState<BusinessRules>(fallbackRules);
  const [rulesReady, setRulesReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [viewBranchId, setBranchId] = useState<string | null>(null);
  const [picked, setPicked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [listAll, setListAll] = useState(true);
  const ensuring = useRef(false);

  useEffect(() => {
    if (!db) return undefined;
    return onSnapshot(doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), (snap) => {
      setRules(snap.exists() ? parseBusinessRules(snap.data()) : fallbackRules);
      setRulesReady(true);
    }, () => setRulesReady(true));
  }, []);

  useEffect(() => {
    if (!db) return undefined;
    const listed = pricing && listAll
      ? collection(db, collectionNames.branches)
      : query(collection(db, collectionNames.branches), where('isActive', '==', true));
    return onSnapshot(listed, (snap) => {
      const next = snap.docs.flatMap((item) => {
        const hub = item.get('hubLocation') as { lat?: unknown; lng?: unknown } | undefined;
        if (typeof hub?.lat !== 'number' || typeof hub.lng !== 'number') return [];
        const name = item.get('name');
        return [{
          id: item.id,
          name: typeof name === 'string' && name.trim() ? name : item.id,
          province: typeof item.get('province') === 'string' ? item.get('province') as string : '',
          isHeadquarters: item.get('isHeadquarters') === true,
          branchNo: typeof item.get('branchNo') === 'string' ? item.get('branchNo') as string : null,
          isActive: item.get('isActive') !== false,
          lat: hub.lat,
          lng: hub.lng,
          serviceRadiusKm: typeof item.get('serviceRadiusKm') === 'number' ? item.get('serviceRadiusKm') as number : 30,
          contactPhone: typeof item.get('contactPhone') === 'string' ? item.get('contactPhone') as string : '',
        }];
      });
      next.sort((left, right) => Number(right.isHeadquarters) - Number(left.isHeadquarters) || left.name.localeCompare(right.name, 'th'));
      setStored(next);
      setLoaded(true);
    }, () => {
      if (pricing && listAll) setListAll(false);
      else setLoaded(true);
    });
  }, [listAll, pricing]);

  const branches = useMemo(() => {
    if (stored.some((row) => row.isHeadquarters || row.id === 'hatyai')) return stored;
    const home = hatyaiBranchFromRules(rules, '1970-01-01T00:00:00.000Z');
    const shown = fallbackHeadquartersLocator(rules);
    return [{
      id: shown.id,
      name: shown.name,
      province: home.province,
      isHeadquarters: true,
      branchNo: null,
      isActive: true,
      lat: shown.hubLocation.lat,
      lng: shown.hubLocation.lng,
      serviceRadiusKm: shown.serviceRadiusKm,
      contactPhone: home.contactPhone ?? '',
    }, ...stored];
  }, [rules, stored]);

  useEffect(() => {
    if (!pricing || !loaded || !rulesReady || !functions || ensuring.current) return;
    if (stored.some((row) => row.isHeadquarters || row.id === 'hatyai')) return;
    ensuring.current = true;
    const home = hatyaiBranchFromRules(rules, new Date().toISOString());
    const call = httpsCallable(functions, 'upsertBranch');
    void call({
      id: home.id,
      name: rules.hub.label.trim() || home.name,
      province: home.province,
      isHeadquarters: true,
      isActive: true,
      hubLocation: { ...home.hubLocation, label: rules.hub.label.trim() || home.name },
      serviceRadiusKm: home.serviceRadiusKm,
      contactPhone: home.contactPhone,
    }).catch(() => {
      ensuring.current = false;
    });
  }, [loaded, pricing, rules, rulesReady, stored]);

  useEffect(() => {
    if (picked || viewBranchId || branches.length === 0) return;
    const home = branches.find((branch) => branch.isHeadquarters) ?? branches[0];
    setBranchId(home.id);
  }, [branches, picked, viewBranchId]);

  const value = useMemo<HqBranchState>(() => ({
    branches,
    viewBranchId,
    creating,
    beginNewBranch() {
      setCreating(true);
    },
    setViewBranchId(id: string | null) {
      setPicked(true);
      setCreating(false);
      setBranchId(id);
    },
    branchName(id) {
      if (!id) return 'ยังไม่ระบุสาขา';
      return branches.find((branch) => branch.id === id)?.name ?? id;
    },
  }), [branches, creating, viewBranchId]);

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
