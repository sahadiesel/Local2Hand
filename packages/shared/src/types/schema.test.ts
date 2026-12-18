import { describe, expect, it } from 'vitest';
import {
  CORE_COLLECTION_PATHS,
  businessRulesPath,
  deliveryOtpPath,
  supportTicketPath,
  branchPath,
  receiptDocId,
  isGeoPoint,
  mergeSelfServiceRoles,
  privateProfilePath,
  productQuestionPath,
  readPrivateProfile,
} from './schema';

describe('firestore schema paths', () => {
  it('lists the seventeen paths from ARCHITECTURE.md', () => {
    expect(CORE_COLLECTION_PATHS).toEqual([
      'users/{uid}',
      'users/{uid}/private/profile',
      'products/{productId}',
      'products/{productId}/questions/{questionId}',
      'orders/{orderId}',
      'used_slips/{transRef}',
      'delivery_trips/{tripId}',
      'ledger_entries/{entryId}',
      'payout_batches/{batchId}',
      'receipts/{receiptId}',
      'kshop_reconciliations/{day}',
      'app_config/business_rules',
      'support_tickets/{ticketId}',
      'reviews/{reviewId}',
      'branches/{branchId}',
      'monthly_expenses/{expenseId}',
      'system_backups/{backupId}',
    ]);
    expect(businessRulesPath()).toBe('app_config/business_rules');
    expect(supportTicketPath('ticket_01')).toBe('support_tickets/ticket_01');
    expect(branchPath('hatyai')).toBe('branches/hatyai');
  });

  it('builds private profile, question, and delivery OTP paths', () => {
    expect(privateProfilePath('abc')).toBe('users/abc/private/profile');
    expect(productQuestionPath('p1', 'q1')).toBe('products/p1/questions/q1');
    expect(deliveryOtpPath('order-1')).toBe('orders/order-1/buyer_secret/delivery_otp');
    expect(receiptDocId('order-1', 'SELLER_COMMISSION')).toBe('order-1__SELLER_COMMISSION');
  });

  it('keeps a KYC-only private profile from looking like it has a map pin', () => {
    const record = readPrivateProfile({
      verificationDocs: { nationalId: 'https://example.com/id.jpg' },
      activeDriverIds: [],
    });
    expect(record.location).toBeNull();
    expect(record.pickupPlaces).toEqual([]);
    expect(record.defaultPickupId).toBeNull();
    expect(record.bankAccount).toBeNull();
    expect(record.verificationDocs.nationalId).toBe('https://example.com/id.jpg');
    expect(isGeoPoint(record.location)).toBe(false);
    expect(isGeoPoint({ lat: 7.01, lng: 100.47 })).toBe(true);
  });

  it('keeps staff, driver, and admin when the member toggles buyer or seller', () => {
    expect(mergeSelfServiceRoles(['staff', 'buyer'], false, true)).toEqual(['staff', 'seller']);
    expect(mergeSelfServiceRoles(['buyer'], true, false)).toEqual(['buyer']);
    expect(mergeSelfServiceRoles(['admin', 'driver'], false, false)).toEqual(['admin', 'driver']);
    expect(mergeSelfServiceRoles(['branch_admin', 'buyer'], false, true)).toEqual(['branch_admin', 'seller']);
  });
});
