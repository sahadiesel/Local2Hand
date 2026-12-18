import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { BUSINESS_RULES_DOC_ID, businessRules, collectionNames, parseBusinessRules, type BusinessRules } from '@local2hand/shared';
import { db } from '../firebase/client';

/** Live rates from `app_config/business_rules`, or the shared fallback when the document is missing. */
export function useBusinessRules(): BusinessRules {
  const [rules, setRules] = useState<BusinessRules>(businessRules);

  useEffect(() => {
    if (!db) return undefined;
    return onSnapshot(
      doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID),
      (snap) => setRules(snap.exists() ? parseBusinessRules(snap.data()) : businessRules),
      () => setRules(businessRules),
    );
  }, []);

  return rules;
}
