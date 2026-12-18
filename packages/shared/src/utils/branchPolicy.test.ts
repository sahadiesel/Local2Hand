import { describe, expect, it } from 'vitest';
import { businessRules } from '../config/businessRules';
import { SUPER_ADMIN_EMAIL } from '../types/schema';
import {
  DEFAULT_BRANCH_ID,
  OUTSIDE_BRANCH_SERVICE_MESSAGE,
  applyBranchAssignment,
  branchClaimsPatch,
  canDispatchBranch,
  canModerateBranch,
  checkoutBranchDecision,
  crossBranchOrderMessage,
  deliveryTripBranchDecision,
  hatyaiBranchFromRules,
  fallbackHeadquartersLocator,
  isBranchAdminFor,
  isHqAdmin,
  normalizeBranchDraft,
  planBranchUpsert,
  assignBranchIdentity,
  nearestBranchHub,
  resolveBranchForLocation,
  stampBranchId,
  type BranchLocator,
} from './branchPolicy';

const now = '2026-12-14T00:00:00.000Z';

function draft(over: Record<string, unknown> = {}) {
  return {
    id: 'phatthalung',
    name: 'พัทลุง',
    province: 'พัทลุง',
    isHeadquarters: false,
    isActive: true,
    hubLocation: { lat: 7.6167, lng: 100.0742, label: 'พัทลุง' },
    serviceRadiusKm: 30,
    contactPhone: null,
    ...over,
  };
}

describe('one headquarters', () => {
  it('promotes one branch and clears the previous headquarters', () => {
    const plan = planBranchUpsert(
      [
        { id: 'hatyai', isHeadquarters: true },
        { id: 'phatthalung', isHeadquarters: false },
      ],
      { ...draft(), isHeadquarters: true },
    );
    expect(plan).toEqual({ ok: true, demoteIds: ['hatyai'] });
  });

  it('rejects turning off the only headquarters', () => {
    const plan = planBranchUpsert(
      [{ id: 'hatyai', isHeadquarters: true }],
      { ...draft({ id: 'hatyai', name: 'หาดใหญ่', province: 'สงขลา' }), isHeadquarters: false },
    );
    expect(plan.ok).toBe(false);
  });

  it('rejects the first branch when it is not the headquarters', () => {
    const plan = planBranchUpsert([], { ...draft(), isHeadquarters: false });
    expect(plan.ok).toBe(false);
  });

  it('keeps an existing headquarters when another branch stays a normal branch', () => {
    const plan = planBranchUpsert(
      [{ id: 'hatyai', isHeadquarters: true }],
      draft(),
    );
    expect(plan).toEqual({ ok: true, demoteIds: [] });
  });
});

describe('running branch numbers', () => {
  const hatyai = { id: 'hatyai', isHeadquarters: true, branchNo: null };

  it('gives the first normal branch 0001 and the next one 0002', () => {
    const first = assignBranchIdentity([hatyai], draft({ id: '' }));
    expect(first).toEqual({ ok: true, id: 'b0001', branchNo: '0001', demoteNumbers: [] });
    const second = assignBranchIdentity(
      [hatyai, { id: 'b0001', isHeadquarters: false, branchNo: '0001' }],
      draft({ id: '', name: 'ยะลา', province: 'ยะลา' }),
    );
    expect(second).toEqual({ ok: true, id: 'b0002', branchNo: '0002', demoteNumbers: [] });
  });

  it('does not reuse a number after that branch becomes headquarters', () => {
    const promoted = assignBranchIdentity(
      [hatyai, { id: 'b0001', isHeadquarters: false, branchNo: '0001' }],
      draft({ id: 'b0001', isHeadquarters: true }),
    );
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) return;
    expect(promoted.branchNo).toBeNull();
    expect(promoted.demoteNumbers).toEqual([{ id: 'hatyai', branchNo: '0002' }]);
  });

  it('rejects a new headquarters without a slug', () => {
    const created = assignBranchIdentity([], draft({ id: '', isHeadquarters: true }));
    expect(created.ok).toBe(false);
  });
});

describe('headquarters and branch admin access', () => {
  it('treats the super admin, the admin claim, and role admin as headquarters', () => {
    expect(isHqAdmin({ adminClaim: true })).toBe(true);
    expect(isHqAdmin({ email: SUPER_ADMIN_EMAIL })).toBe(true);
    expect(isHqAdmin({ roles: ['admin'] })).toBe(true);
    expect(isHqAdmin({ roles: ['staff'] })).toBe(false);
    expect(isHqAdmin({ roles: ['branch_admin'] })).toBe(false);
  });

  it('matches a branch admin only to the claimed branch', () => {
    const access = { branchAdminClaim: true, assignedBranchId: 'hatyai', roles: ['branch_admin'] as const };
    expect(isBranchAdminFor(access, 'hatyai')).toBe(true);
    expect(isBranchAdminFor(access, 'yala')).toBe(false);
    expect(isBranchAdminFor({ roles: ['branch_admin'], assignedBranchId: 'hatyai' }, 'hatyai')).toBe(false);
    expect(isBranchAdminFor({ adminClaim: true, roles: ['admin'] }, 'hatyai')).toBe(false);
    expect(isHqAdmin({ adminClaim: true, roles: ['admin'] })).toBe(true);
  });
});

describe('default branch migration', () => {
  it('copies the live hub into hatyai and does not restamp a branch that is already set', () => {
    const branch = hatyaiBranchFromRules({
      ...businessRules,
      hub: { lat: 7.01, lng: 100.47, label: 'คลังหาดใหญ่' },
      serviceRadiusKm: 25,
      platformContact: { ...businessRules.platformContact, phone: '074000111' },
    }, now);
    expect(branch.id).toBe(DEFAULT_BRANCH_ID);
    expect(branch.isHeadquarters).toBe(true);
    expect(branch.hubLocation).toEqual({ lat: 7.01, lng: 100.47, label: 'คลังหาดใหญ่' });
    expect(branch.serviceRadiusKm).toBe(25);
    expect(branch.contactPhone).toBe('074000111');
    expect(fallbackHeadquartersLocator(businessRules).id).toBe('hatyai');
    expect(fallbackHeadquartersLocator({ ...businessRules, hub: { ...businessRules.hub, label: 'Hat Yai' } }).name).toBe('Hat Yai');
    expect(stampBranchId(undefined)).toBe('hatyai');
    expect(stampBranchId(null)).toBe('hatyai');
    expect(stampBranchId('')).toBe('hatyai');
    expect(stampBranchId('yala')).toBeNull();
    expect(stampBranchId(' hatyai ')).toBeNull();
  });

  it('posts a branch admin or driver and clears the branch when neither role remains', () => {
    expect(applyBranchAssignment({
      roles: ['buyer'],
      assignedBranchId: null,
      role: 'branch_admin',
      branchId: 'phatthalung',
    })).toEqual({ roles: ['buyer', 'branch_admin'], assignedBranchId: 'phatthalung' });
    expect(applyBranchAssignment({
      roles: ['buyer', 'branch_admin', 'driver'],
      assignedBranchId: 'phatthalung',
      role: 'driver',
      branchId: null,
    })).toEqual({ roles: ['buyer', 'branch_admin'], assignedBranchId: 'phatthalung' });
    expect(applyBranchAssignment({
      roles: ['driver'],
      assignedBranchId: 'hatyai',
      role: 'driver',
      branchId: null,
    })).toEqual({ roles: [], assignedBranchId: null });
    expect(branchClaimsPatch(['branch_admin', 'driver'], 'yala')).toEqual({
      branch_admin: true,
      driver: true,
      assignedBranchId: 'yala',
    });
    expect(branchClaimsPatch(['buyer'], null)).toEqual({
      branch_admin: null,
      driver: null,
      assignedBranchId: null,
    });
  });

  it('rejects a slug or a hub that cannot be stored', () => {
    expect(normalizeBranchDraft(draft()).ok).toBe(true);
    expect(normalizeBranchDraft(draft({ id: 'HatYai' })).ok).toBe(false);
    expect(normalizeBranchDraft(draft({ hubLocation: { lat: 120, lng: 100, label: 'นอกโลก' } })).ok).toBe(false);
    expect(normalizeBranchDraft(draft({ serviceRadiusKm: 0 })).ok).toBe(false);
  });
});

function locator(over: Partial<BranchLocator> & Pick<BranchLocator, 'id'>): BranchLocator {
  return {
    name: over.id,
    isActive: true,
    isHeadquarters: false,
    hubLocation: { lat: 0, lng: 0 },
    serviceRadiusKm: 30,
    ...over,
  };
}

const hatyai = locator({
  id: 'hatyai',
  name: 'หาดใหญ่',
  isHeadquarters: true,
  hubLocation: { lat: 7, lng: 100.5 },
});
const phatthalung = locator({
  id: 'phatthalung',
  name: 'พัทลุง',
  hubLocation: { lat: 7.6, lng: 100.1 },
});

describe('resolveBranchForLocation', () => {
  const branches = [hatyai, phatthalung];

  it('picks the active branch whose radius contains the pin', () => {
    expect(resolveBranchForLocation(7.01, 100.5, branches)?.id).toBe('hatyai');
  });

  it('returns null when the pin is outside every active radius', () => {
    expect(resolveBranchForLocation(13.7, 100.5, branches)).toBeNull();
  });

  it('keeps the closer hub when two radii overlap', () => {
    const wide = [
      locator({ id: 'hatyai', name: 'หาดใหญ่', isHeadquarters: true, hubLocation: { lat: 0, lng: 0 }, serviceRadiusKm: 80 }),
      locator({ id: 'phatthalung', name: 'พัทลุง', hubLocation: { lat: 0.2, lng: 0 }, serviceRadiusKm: 80 }),
    ];
    expect(resolveBranchForLocation(0.15, 0, wide)?.id).toBe('phatthalung');
  });

  it('names the nearest hub even when the pin is outside its radius', () => {
    const nearest = nearestBranchHub(13.7, 100.5, branches);
    expect(nearest?.branch.id).toBe('phatthalung');
    expect(nearest?.inside).toBe(false);
    expect(nearestBranchHub(7.01, 100.5, branches)?.inside).toBe(true);
  });

  it('skips an inactive branch even when it is closer', () => {
    const closed = locator({ ...phatthalung, isActive: false });
    expect(resolveBranchForLocation(7.6, 100.1, [hatyai, closed])).toBeNull();
  });
});

describe('checkout and dispatch stay inside one branch', () => {
  const branches = [hatyai, phatthalung];

  it('rejects a buyer who is in a different branch', () => {
    const decision = checkoutBranchDecision({
      productBranchId: 'hatyai',
      buyerLat: 7.6,
      buyerLng: 100.1,
      sellerLat: 7.01,
      sellerLng: 100.5,
      branches,
    });
    expect(decision).toEqual({ ok: false, message: crossBranchOrderMessage('หาดใหญ่') });
  });

  it('quotes when the buyer and the seller are in the product branch', () => {
    const decision = checkoutBranchDecision({
      productBranchId: 'hatyai',
      buyerLat: 7.02,
      buyerLng: 100.5,
      sellerLat: 7.01,
      sellerLng: 100.51,
      branches,
    });
    expect(decision).toEqual({ ok: true, branchId: 'hatyai' });
  });

  it('tells a buyer outside every branch that the area is closed', () => {
    const decision = checkoutBranchDecision({
      productBranchId: 'hatyai',
      buyerLat: 13.7,
      buyerLng: 100.5,
      sellerLat: 7.01,
      sellerLng: 100.5,
      branches,
    });
    expect(decision).toEqual({ ok: false, message: OUTSIDE_BRANCH_SERVICE_MESSAGE });
  });

  it('rejects a trip that mixes branches or a driver from another branch', () => {
    expect(deliveryTripBranchDecision({
      branchId: 'hatyai',
      orderBranchIds: ['hatyai', 'phatthalung'],
      driverAssignedBranchId: 'hatyai',
      driverIsHqAdmin: false,
    }).ok).toBe(false);
    expect(deliveryTripBranchDecision({
      branchId: 'hatyai',
      orderBranchIds: ['hatyai'],
      driverAssignedBranchId: 'phatthalung',
      driverIsHqAdmin: false,
    })).toEqual({ ok: false, message: 'คนขับคนนี้ไม่ได้สังกัดสาขาของรอบรถ' });
    expect(deliveryTripBranchDecision({
      branchId: 'hatyai',
      orderBranchIds: ['hatyai'],
      driverAssignedBranchId: null,
      driverIsHqAdmin: true,
    })).toEqual({ ok: true });
  });

  it('lets a branch admin dispatch and moderate only the assigned branch', () => {
    const posted = { isHqAdmin: false, isStaff: false, isBranchAdmin: true, assignedBranchId: 'hatyai' };
    expect(canDispatchBranch({ ...posted, branchId: 'hatyai' })).toBe(true);
    expect(canDispatchBranch({ ...posted, branchId: 'phatthalung' })).toBe(false);
    expect(canDispatchBranch({ ...posted, isStaff: true, branchId: 'phatthalung' })).toBe(true);
    expect(canModerateBranch({ ...posted, branchId: 'hatyai' })).toBe(true);
    expect(canModerateBranch({ ...posted, branchId: 'phatthalung' })).toBe(false);
    expect(canModerateBranch({ isHqAdmin: true, isBranchAdmin: false, assignedBranchId: null, branchId: 'yala' })).toBe(true);
    expect(canModerateBranch({ ...posted, isBranchAdmin: false, branchId: 'hatyai' })).toBe(false);
  });
});
