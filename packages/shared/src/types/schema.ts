/** Firestore shapes shared by the app, admin dashboard, and Cloud Functions. */

export type UserRole = 'buyer' | 'seller' | 'driver' | 'staff' | 'admin' | 'branch_admin';

/** Firebase Auth email that is a super admin even without a custom claim. `email_verified` is not required. */
export const SUPER_ADMIN_EMAIL = 'sahadiesel@gmail.com';

export type VerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

/** How the member created the Firebase account. */
export type SignupChannel = 'google' | 'email' | 'phone';

/** One operator decision on `users/{uid}.verificationHistory`. */
export interface VerificationReviewEvent {
  status: VerificationStatus;
  at: string;
  reason: string | null;
}

export interface VerificationDocs {
  nationalId: string | null;
  driverLicense: string | null;
  bankBook: string | null;
}

export function emptyVerificationDocs(): VerificationDocs {
  return { nationalId: null, driverLicense: null, bankBook: null };
}

/** Buyer/seller toggles from the mobile app. Privileged roles already on the profile stay put. */
export function mergeSelfServiceRoles(current: readonly UserRole[], buyer: boolean, seller: boolean): UserRole[] {
  const next: UserRole[] = current.filter((role) => role === 'admin' || role === 'staff' || role === 'driver' || role === 'branch_admin');
  if (buyer) next.push('buyer');
  if (seller) next.push('seller');
  return next;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export function isGeoPoint(value: unknown): value is GeoPoint {
  if (value === null || typeof value !== 'object') return false;
  const point = value as { lat?: unknown; lng?: unknown };
  return typeof point.lat === 'number' && Number.isFinite(point.lat)
    && typeof point.lng === 'number' && Number.isFinite(point.lng);
}

/** Saved pickup pins on the private profile. Checkout still reads the default pin. */
export const MAX_PICKUP_PLACES = 5;

export interface PickupPlace {
  id: string;
  label: string;
  exactAddress: string;
  /** Extra place description. Empty when the member left it blank or the document is older. */
  note: string;
  location: GeoPoint;
}

export interface BankAccount {
  bankCode: string;
  accountNumber: string;
  accountName: string;
  promptPayId: string;
}

/** `users/{uid}` — public profile. Contact details do not live here. */
/** Trust totals on `users/{uid}`. Cloud Functions are the only writers. */
export interface SellerStats {
  completedSalesCount: number;
  claimCount: number;
  reviewCount: number;
  averageRating: number;
}

export interface UserPublicProfile {
  displayName: string;
  avatarUrl: string | null;
  roles: UserRole[];
  rating: number;
  /** Absent until the first completed sale, claim decision, or review. */
  sellerStats?: SellerStats | null;
  verificationStatus: VerificationStatus | null;
  /** ISO time of the latest operator approve / reject / suspend. */
  verificationReviewedAt: string | null;
  /** Append-only log of operator decisions. Members do not write this. */
  verificationHistory: VerificationReviewEvent[];
  /** Branch a `branch_admin` or `driver` is posted to. Cloud Functions write this. */
  assignedBranchId: string | null;
  /** Home branch for a later feed. Null until migration or Phase 6B. */
  branchId: string | null;
  createdAt: string;
}

/**
 * `users/{uid}/private/profile`
 * Readable by the owner, an admin, and a driver listed in `activeDriverIds`.
 * `activeDriverIds` is maintained by Cloud Functions while a trip is active.
 */
export interface PrivateProfile {
  phone: string;
  fullName: string;
  exactAddress: string;
  location: GeoPoint;
  pickupPlaces: PickupPlace[];
  defaultPickupId: string;
  bankAccount: BankAccount;
  activeDriverIds: string[];
  rejectionReason: string | null;
  verificationDocs: VerificationDocs;
  firstName: string;
  lastName: string;
  signupChannel: SignupChannel | null;
  signupAccount: string;
  /** Applicant asked to be a driver. An operator confirms that role. */
  applyAsDriver: boolean;
  updatedAt: string;
}

/**
 * What a client may read from `private/profile`.
 * KYC can be saved before the address form, so `location` and `bankAccount` may be absent.
 */
export interface PrivateProfileRecord {
  phone: string;
  fullName: string;
  exactAddress: string;
  location: GeoPoint | null;
  pickupPlaces: PickupPlace[];
  defaultPickupId: string | null;
  bankAccount: BankAccount | null;
  activeDriverIds: string[];
  rejectionReason: string | null;
  verificationDocs: VerificationDocs;
  firstName: string;
  lastName: string;
  signupChannel: SignupChannel | null;
  signupAccount: string;
  applyAsDriver: boolean;
  updatedAt: string;
}

function readPickupPlaces(
  raw: Record<string, unknown>,
  exactAddress: string,
  location: GeoPoint | null,
): { places: PickupPlace[]; defaultId: string | null } {
  const parsed = Array.isArray(raw.pickupPlaces)
    ? raw.pickupPlaces.flatMap((item): PickupPlace[] => {
      if (item === null || typeof item !== 'object') return [];
      const place = item as Record<string, unknown>;
      if (typeof place.id !== 'string' || place.id.trim() === '') return [];
      if (typeof place.label !== 'string' || typeof place.exactAddress !== 'string') return [];
      if (!isGeoPoint(place.location)) return [];
      return [{
        id: place.id,
        label: place.label,
        exactAddress: place.exactAddress,
        note: typeof place.note === 'string' ? place.note : '',
        location: place.location,
      }];
    }).slice(0, MAX_PICKUP_PLACES)
    : [];
  if (parsed.length > 0) {
    const requested = typeof raw.defaultPickupId === 'string' ? raw.defaultPickupId : '';
    const defaultId = parsed.some((place) => place.id === requested) ? requested : parsed[0].id;
    return { places: parsed, defaultId };
  }
  if (location) {
    return {
      places: [{ id: 'home', label: 'จุดรับของ', exactAddress, note: '', location }],
      defaultId: 'home',
    };
  }
  return { places: [], defaultId: null };
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readHttpUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\//.test(value) ? value : null;
}

/** Normalize a partial Firestore document. A missing pin stays null instead of crashing callers. */
export function readPrivateProfile(data: unknown): PrivateProfileRecord {
  const raw = data !== null && typeof data === 'object' ? data as Record<string, unknown> : {};
  const docs = raw.verificationDocs !== null && typeof raw.verificationDocs === 'object'
    ? raw.verificationDocs as Record<string, unknown>
    : {};
  const bank = raw.bankAccount !== null && typeof raw.bankAccount === 'object'
    ? raw.bankAccount as Record<string, unknown>
    : null;
  const ids = Array.isArray(raw.activeDriverIds)
    ? raw.activeDriverIds.filter((id): id is string => typeof id === 'string')
    : [];
  const exactAddress = readText(raw.exactAddress);
  const location = isGeoPoint(raw.location) ? raw.location : null;
  const pickup = readPickupPlaces(raw, exactAddress, location);
  return {
    phone: readText(raw.phone),
    fullName: readText(raw.fullName),
    exactAddress,
    location,
    pickupPlaces: pickup.places,
    defaultPickupId: pickup.defaultId,
    bankAccount: bank
      ? {
          bankCode: readText(bank.bankCode),
          accountNumber: readText(bank.accountNumber),
          accountName: readText(bank.accountName),
          promptPayId: readText(bank.promptPayId),
        }
      : null,
    activeDriverIds: ids,
    rejectionReason: typeof raw.rejectionReason === 'string' ? raw.rejectionReason : null,
    verificationDocs: {
      nationalId: readHttpUrl(docs.nationalId),
      driverLicense: readHttpUrl(docs.driverLicense),
      bankBook: readHttpUrl(docs.bankBook),
    },
    firstName: readText(raw.firstName),
    lastName: readText(raw.lastName),
    signupChannel: raw.signupChannel === 'google' || raw.signupChannel === 'email' || raw.signupChannel === 'phone'
      ? raw.signupChannel
      : null,
    signupAccount: readText(raw.signupAccount),
    applyAsDriver: raw.applyAsDriver === true,
    updatedAt: readText(raw.updatedAt),
  };
}

export type ItemCondition = 'NEW' | 'USED';
export type ItemSize = 'S' | 'M' | 'L';
export type ProductStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'RESERVED' | 'SOLD' | 'REMOVED' | 'REJECTED' | 'CANCELLED_BY_SELLER';

/** `products/{productId}` — no phone, exact address, bank account, or exact coordinates. */
export interface Product {
  sellerId: string;
  title: string;
  description: string;
  category: string;
  condition: ItemCondition;
  price: number;
  size: ItemSize;
  photoUrls: string[];
  approxAreaText: string;
  approxGeoHash: string;
  status: ProductStatus;
  moderationNote: string | null;
  /** Set by checkout functions while status is `RESERVED`. Clients cannot write these. */
  reservedOrderId: string | null;
  reservedUntil: string | null;
  /** Set when an admin purge clears `photoUrls`. Sellers cannot set this. */
  imagesPurgedAt: string | null;
  /** Null until migration or Phase 6B. Clients cannot set it. */
  branchId?: string | null;
  /** Set by `cancelMyProductListing`. */
  listingCancelReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * `products/{productId}/questions/{questionId}`
 * Question and answer text must pass the contact filter before a function writes them.
 */
export interface ProductQuestion {
  askerId: string;
  question: string;
  answer: string | null;
  answeredAt: string | null;
  createdAt: string;
}

export type OrderStatus =
  | 'RESERVED'
  | 'EXPIRED'
  | 'PAID'
  | 'ASSIGNED'
  | 'ASSIGNED_TRIP'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'PICKUP_REJECTED'
  | 'DISPUTED'
  | 'SETTLED'
  | 'CANCELLED'
  | 'CANCELLED_BY_BUYER'
  | 'REFUNDED';

/** Seller's pickup window after payment. No buyer phone or address. */
export interface PickupReady {
  windowText: string;
  note: string;
  readyAt: string;
}

export interface OrderPayment {
  transRef: string | null;
  slipTime: string | null;
  receiverRef: string | null;
  receiverName: string | null;
  provider: string | null;
  verifiedAt: string | null;
}

/** `orders/{orderId}` — clients cannot write this collection. */
export interface Order {
  productId: string;
  productTitle: string;
  productPhotoUrl: string | null;
  buyerId: string;
  sellerId: string;
  size: ItemSize;
  itemPrice: number;
  commission: number;
  deliveryFee: number;
  totalBuyerPay: number;
  sellerNet: number;
  routeDistanceKm: number;
  isEstimatedDistance: boolean;
  reservedUntil: string;
  qrPayload: string | null;
  slipMockEnabled: boolean;
  slipStoragePath: string | null;
  pickupReady: PickupReady | null;
  status: OrderStatus;
  payment: OrderPayment;
  deliveryTripId: string | null;
  driverId: string | null;
  /** Catalog photos copied at trip assignment so the driver can compare the item. */
  productPhotoUrls: string[];
  /** HMAC-SHA256 of the 4-digit delivery code. The plaintext is not on this document. */
  deliveryOtpHash: string | null;
  deliveryOtpAttempts: number;
  deliveredAt: string | null;
  /** `deliveredAt + claimWindowHours`. Null until delivery. */
  claimDeadlineAt: string | null;
  /** When the seller payable may be paid. Null while a claim holds the money. */
  payoutEligibleAt: string | null;
  claim: OrderClaim;
  payoutBatchId: string | null;
  payoutSlipUrl: string | null;
  settledAt: string | null;
  buyerRefundSlipUrl: string | null;
  refundedAt: string | null;
  imagesPurgedAt: string | null;
  /** Null until migration or Phase 6B. */
  branchId?: string | null;
  /** Full amount headquarters should refund after a buyer cancel before pickup. */
  buyerRefundAmount?: number | null;
  buyerCancelReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ClaimStatus = 'NONE' | 'OPEN' | 'RESOLVED_REJECTED' | 'RESOLVED_DISCOUNT' | 'RESOLVED_RETURN';
export type ReturnFeeStatus = 'NONE' | 'PENDING_SELLER_PAYMENT' | 'PAID' | 'DEDUCTED';

/** Claim record on `orders/{orderId}`. `NONE` until the buyer opens one. */
export interface OrderClaim {
  status: ClaimStatus;
  openedAt: string | null;
  reason: string | null;
  evidenceImageUrls: string[];
  agreedDiscountAmount: number | null;
  adjustedItemPrice: number | null;
  adjustedCommissionFee: number | null;
  adjustedSellerNetPayout: number | null;
  buyerRefundAmount: number | null;
  returnDeliveryFee: number | null;
  returnFeeStatus: ReturnFeeStatus;
  returnFeeQrPayload: string | null;
  resolvedAt: string | null;
  adminNote: string | null;
}

export type DeliveryStopKind = 'PICKUP' | 'DROPOFF';
export type DeliveryStopStatus = 'PENDING' | 'DONE' | 'REJECTED';
export type DeliveryTripStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface DeliveryStop {
  orderId: string;
  kind: DeliveryStopKind;
  userId: string;
  sequence: number;
  status: DeliveryStopStatus;
  note: string | null;
  proofImageUrls: string[];
}

export interface DeliveryPod {
  photoUrl: string | null;
  confirmedAt: string | null;
}

/** `delivery_trips/{tripId}` — no coordinates, phone, or exact address. */
export interface DeliveryTrip {
  driverId: string;
  tripDate: string;
  vehiclePlate: string;
  status: DeliveryTripStatus;
  orderIds: string[];
  participantIds: string[];
  stops: DeliveryStop[];
  pod: DeliveryPod;
  imagesPurgedAt: string | null;
  /** Null until migration or Phase 6B. */
  branchId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LedgerEntryType = 'SELLER_PAYABLE' | 'COMPANY_REVENUE' | 'BUYER_REFUND_PAYABLE' | 'SELLER_RETURN_FEE_RECEIVABLE' | 'PAY_OUT' | 'REFUND';
export type LedgerEntryStatus = 'PENDING' | 'SETTLED';

/** `ledger_entries/{entryId}` — escrow liability vs company revenue. */
export interface LedgerEntry {
  orderId: string;
  buyerId: string;
  sellerId: string;
  type: LedgerEntryType;
  amount: number;
  currency: 'THB';
  status: LedgerEntryStatus;
  breakdown?: {
    commission?: number;
    deliveryFee?: number;
  };
  transRef: string;
  /** How an admin closed a seller return-fee receivable. */
  settledVia?: 'PAID' | 'DEDUCTED';
  /** Copied from the source order. Null on lines written before Phase 6C. */
  branchId?: string | null;
  createdAt: string;
}

/** `used_slips/{transRef}` — document id is the bank transfer reference. */
export interface UsedSlip {
  transRef: string;
  orderId: string;
  amount: number;
  slipTime: string;
  receiverRef: string | null;
  receiverName: string | null;
  createdAt: string;
}

export type PayoutBatchStatus = 'PENDING' | 'PAID';

/** `payout_batches/{batchId}` — one seller's payout after the claim window, for one branch. */
export interface PayoutBatch {
  serviceDate: string;
  sellerId: string;
  /** Copied from the orders in this batch. A batch does not mix branches. */
  branchId?: string | null;
  orderIds: string[];
  netAmount: number;
  /** PromptPay payload with `netAmount` locked in tag 54. Null when the seller has no PromptPay id. */
  qrPayload: string | null;
  status: PayoutBatchStatus;
  slipUrl: string | null;
  paidAt: string | null;
  adminId: string | null;
  createdAt: string;
}

export type ReceiptKind = 'SELLER_COMMISSION' | 'BUYER_DELIVERY' | 'SELLER_RETURN_DELIVERY' | 'ORDER_SUMMARY';

/** Copy of `receiptIssuer` at the moment the receipt was issued. */
export interface ReceiptIssuerSnapshot {
  name: string;
  address: string;
  phone: string;
  taxId: string;
  footerNote: string;
}

export interface ReceiptLine {
  label: string;
  amount: number;
}

/** `receipts/{orderId}__{kind}`. `number` is the printed document number. */
export interface Receipt {
  number: string;
  kind: ReceiptKind;
  orderId: string;
  /** Copied from the source order. Null on receipts issued before Phase 6C. */
  branchId?: string | null;
  targetUid: string;
  lines: ReceiptLine[];
  total: number;
  issuerSnapshot: ReceiptIssuerSnapshot;
  batchId: string | null;
  createdAt: string;
}

/** `kshop_reconciliations/{YYYY-MM-DD}` in the Bangkok calendar. */
export interface KShopReconciliation {
  date: string;
  systemPayIn: number;
  kshopReported: number;
  difference: number;
  orderIds: string[];
  note: string | null;
  adminId: string;
  createdAt: string;
  updatedAt: string;
}

export const SUPPORT_CATEGORIES = ['GENERAL', 'ORDER_PAYMENT', 'EV_DELIVERY', 'APP_ISSUE'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

/** Statuses an admin may set when replying. `OPEN` stays the create-only status. */
export const SUPPORT_REPLY_STATUSES = ['IN_PROGRESS', 'RESOLVED'] as const;
export type SupportReplyStatus = (typeof SUPPORT_REPLY_STATUSES)[number];

/** `support_tickets/{ticketId}` — clients cannot write this collection. */
export interface SupportTicket {
  uid: string;
  role: UserRole;
  category: SupportCategory;
  orderId: string | null;
  subject: string;
  message: string;
  attachmentUrls: string[];
  /** Null until migration or Phase 6B. */
  branchId?: string | null;
  status: SupportTicketStatus;
  adminReply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

/** `reviews/{orderId}` — one review per delivered order. Clients cannot write it. */
export interface SellerReview {
  orderId: string;
  productId: string;
  buyerUid: string;
  sellerUid: string;
  branchId: string | null;
  rating: number;
  comment: string;
  createdAt: string;
}

export const collectionNames = {
  users: 'users',
  products: 'products',
  orders: 'orders',
  usedSlips: 'used_slips',
  deliveryTrips: 'delivery_trips',
  ledgerEntries: 'ledger_entries',
  payoutBatches: 'payout_batches',
  receipts: 'receipts',
  kshopReconciliations: 'kshop_reconciliations',
  supportTickets: 'support_tickets',
  reviews: 'reviews',
  branches: 'branches',
  monthlyExpenses: 'monthly_expenses',
  systemBackups: 'system_backups',
  appConfig: 'app_config',
} as const;

export const EXPENSE_CATEGORIES = ['EV_ELECTRICITY', 'DRIVER_WAGE', 'SLIPOK_API', 'MARKETING', 'RENT_UTILITIES', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const HQ_COST_BRANCH_ID = 'HQ';

/** `monthly_expenses/{expenseId}` — headquarters cost. Clients cannot write it. */
export interface MonthlyExpense {
  month: string;
  branchId: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

export type BackupStatus = 'SUCCESS' | 'FAILED';
export type BackupTrigger = 'SCHEDULED' | 'MANUAL';

/** `system_backups/{backupId}` — one Firestore export attempt. Clients cannot write it. */
export interface SystemBackup {
  status: BackupStatus;
  outputUriPrefix: string | null;
  collections: string[];
  triggeredBy: BackupTrigger;
  errorMessage: string | null;
  createdAt: string;
}

export const BUSINESS_RULES_DOC_ID = 'business_rules';
export const RECEIPT_SEQUENCES_DOC_ID = 'receipt_sequences';

/** Seventeen paths. Private profile and Q&A sit under a parent. `app_config/business_rules` is the live rate card. */
export const CORE_COLLECTION_PATHS = [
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
] as const;

export function privateProfilePath(uid: string): string {
  return `users/${uid}/private/profile`;
}

export function productQuestionPath(productId: string, questionId: string): string {
  return `products/${productId}/questions/${questionId}`;
}

export function businessRulesPath(): string {
  return `${collectionNames.appConfig}/${BUSINESS_RULES_DOC_ID}`;
}

export function supportTicketPath(ticketId: string): string {
  return `${collectionNames.supportTickets}/${ticketId}`;
}

export function reviewPath(orderId: string): string {
  return `${collectionNames.reviews}/${orderId}`;
}

export function branchPath(branchId: string): string {
  return `${collectionNames.branches}/${branchId}`;
}

export function receiptSequencesPath(): string {
  return `${collectionNames.appConfig}/${RECEIPT_SEQUENCES_DOC_ID}`;
}

export function receiptDocId(orderId: string, kind: ReceiptKind): string {
  return `${orderId}__${kind}`;
}

/** Plaintext delivery OTP. Part of `orders`, readable by the buyer and an admin. */
export function deliveryOtpPath(orderId: string): string {
  return `orders/${orderId}/buyer_secret/delivery_otp`;
}
