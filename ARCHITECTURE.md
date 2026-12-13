# Local2Hand — System Architecture & Master Plan

This file is the source of truth for product rules, data names, and phase scope. Code, security rules, and Cloud Functions follow it. Change a formula or a collection name here first, then in code.

## 1. Project overview

**Local2Hand** is a hyper-local managed marketplace: an Android app and an admin web dashboard for secondhand and new goods (spare parts, home appliances, gardening tools, and similar) inside a **30 km** radius of the company hub.

Buyers and sellers never see each other's phone numbers, exact addresses, or bank accounts. The company is the middleman. Our EV fleet picks up from sellers and drops off to buyers. Money sits in escrow until delivery is confirmed.

## 2. Business rules

| Rule | Value |
| --- | --- |
| Service radius | 30 km from the hub |
| Hub default | Hat Yai city center, `HUB_LAT` `7.0086`, `HUB_LNG` `100.4747` in `packages/shared/src/config/businessRules.ts` |
| Seller commission | `Math.max(50, Math.ceil(itemPrice * 0.10))` — 10%, minimum 50 THB, deducted from the seller |
| Buyer delivery fee | `Math.ceil(routeDistanceKm) * 1` — 1 THB per km, rounded up, from the driving distance |
| Buyer total | `itemPrice + deliveryFee` |
| Seller net | `itemPrice - commission` |
| Size surcharge | Configurable per `S` / `M` / `L`. Default is `0`, so the delivery formula above stays exact until it is changed in config |
| Minimum delivery fee | Configurable. Default is `0` |
| Pay-in | K SHOP Thai QR. Store name `Local2Hand`. Merchant ref `KPS004EXT01001344642`. Optional `kshop.rawQrPayload` on `app_config/business_rules` is the EMVCo string used to embed the buyer total (tag 54 + CRC) |
| Reservation | 15 minutes. `createOrderAndReserve` sets the product and the order to `RESERVED` with `reservedUntil = now + 15 minutes`. The buyer may cancel. A scheduled function every 5 minutes, and the next reserve attempt, set an overdue order to `EXPIRED` and the product back to `ACTIVE` |
| Driving distance | At checkout only: Google Routes `computeRoutes` with `travelMode: DRIVE`. `ROUTES_API_MODE=MOCK`, or a missing `GOOGLE_MAPS_SERVER_KEY`, uses Haversine × 1.25 and `isEstimatedDistance: true`. A live route sets `isEstimatedDistance: false`. The buyer payload is `distanceKm` plus the fee quote — never seller or buyer `lat`/`lng`, phone, or exact address |
| Escrow | `ledger_entries` splits **seller payable** (`itemPrice - commission`) from **company revenue** (commission + delivery fee). That pair is the pay-in. There is no separate `PAY_IN` type |
| Claim window | `claimWindowHours` on `app_config/business_rules`, default **24**. After `DELIVERED`, `claimDeadlineAt = deliveredAt + claimWindowHours` and `payoutEligibleAt` starts equal to that deadline. Seller money stays in escrow until the deadline, or longer while a claim is open |
| Pay-out | After `payoutEligibleAt` (the claim window has passed) and the order is not `DISPUTED`, an admin builds a daily `payout_batches` row per seller and pays that net. A PromptPay QR locks the net with `embedQrAmount`. Confirming the slip sets the orders to `SETTLED`, writes `PAY_OUT`, and clears `SELLER_PAYABLE` |
| Seller ready | After `PAID`, the seller can store a pickup window and note on the order. That does not create a delivery trip and does not reveal the buyer's phone or address |

Feed and radius checks use the Haversine formula. Google Routes API is called only at checkout. The EV dispatch map is Leaflet + OpenStreetMap and does not call Routes API.

| Photo rule | Value |
| --- | --- |
| Product, pickup proof, drop-off proof, KYC | `image/*`, width at most 1,280 px, at most **500 KB** (`500 * 1024` bytes) |
| Product photos | `photoUrls` length **2–5** |
| Pickup proofs | **2–3** images under `trip_proofs/{tripId}/{orderId}/pickup/` |
| Drop-off proofs | **1–2** images under `trip_proofs/{tripId}/{orderId}/dropoff/` |
| KYC | **1** image per document type (`national-id`, `driver-license`, `bank-book`) under `kyc_docs/{uid}/` |
| Payment slip | **Exempt from 500 KB.** `image/*`, at most **1 MB** (`1024 * 1024` bytes), one image per upload under `order_slips/{orderId}/`, so the Mini QR stays readable |
| Claim evidence | **1–3** images under `claim_evidence/{orderId}/`, each at most 500 KB. The buyer uploads them. Purge does not delete this prefix |
| Payout slip | `image/*`, at most **1 MB**, under `payout_slips/{batchId}/`. An admin uploads it. The seller on that batch and an admin may read it |
| Refund slip | `image/*`, at most **1 MB**, under `refund_slips/{orderId}/`. An admin uploads it. The buyer, the seller, and an admin may read it |
| Photo retention | An admin may delete product and trip-proof images **30 days** after a finished or rejected outcome. `retentionDays` may be lower only in test mode. `purgeOldMedia` deletes only `products/` and `trip_proofs/`. It refuses `order_slips/`, `kyc_docs/`, `payout_slips/`, `refund_slips/`, and `claim_evidence/` |

An order can be paid only while its status is `RESERVED` and `reservedUntil` is still in the future. If the hold has expired, the same function releases it and does not mark it paid. A slip is accepted only when all four are true, inside one Firestore transaction:

1. The receiver matches `KPS004EXT01001344642` or the account name `Local2Hand`. A SlipOK value may be masked with `x` or cut short. Compare the visible digits in place, and treat `receiver.displayName`, `receiver.name`, `ref1`, and `toMerchantId` as a partial match. An empty or fully masked field is skipped.
2. The amount matches `totalBuyerPay` at satang resolution.
3. `transRef` is stored in `used_slips` in that same transaction.
4. The time on the slip is after `order.createdAt`.

That transaction sets the order to `PAID`, the product to `SOLD`, writes `used_slips/{transRef}`, and writes the two ledger lines above. K SHOP `merchantRef` / `storeName` come from `app_config/business_rules` when those fields are set, otherwise from the function environment (`KSHOP_MERCHANT_REF`, `KSHOP_ACCOUNT_NAME`) and then the code defaults.

## 3. Tech stack

- Local repo: `D:\Local2Hand` on Windows. No GitHub remote until the owner asks for one.
- npm workspaces: `apps/mobile` (Expo, Android, one app for buyer / seller / driver), `apps/admin` (React + Vite + TypeScript + Tailwind), `functions` (Cloud Functions v2, Node.js 24, TypeScript), `packages/shared`. Node.js 20 was decommissioned on Cloud Functions on 2026-10-30. These functions are 2nd gen, so the runtime is Node.js 24.
- Firebase project `local2hand-131269`.
- Region **`asia-southeast1`** for Firestore, Cloud Functions, and Cloud Storage.
- Storage bucket `local2hand-131269.firebasestorage.app`.
- Hosting site `local2hand-131269` for `apps/admin`.
- Secrets (`SLIP_API_KEY`, `SLIPOK_API_KEY`, `GOOGLE_MAPS_SERVER_KEY`, `OTP_PEPPER`, and the Firebase web keys) live in environment variables or Firebase secrets. Commit only `.env.example`. Never paste a live key into source. `OTP_PEPPER` is at least 16 characters and is the HMAC key for the 4-digit delivery code.
- Slip verification is a provider adapter: `mock`, `easyslip`, or `slipok`, selected with `SLIP_API_PROVIDER`. SlipOK posts to `https://api.slipok.com/api/line/apikey/{SLIPOK_BRANCH_ID}` with header `x-authorization: SLIPOK_API_KEY`. The body is exactly one of `url`, `files`, or `data`, plus `log: true`. A real order also sends `amount`. HTTP 200 and HTTP 400/401 JSON bodies are both read. Codes `1000`–`1014` become Thai messages. `1010` names the bank and the wait in minutes. `1012` includes the earlier submit time when SlipOK sends it. `1013` is an amount mismatch. `1014` is a receiver mismatch against the shop account configured in SlipOK.

## 4. Firestore collections

Twelve paths. Do not add another collection without updating this list.

1. `users/{uid}` — public profile: `displayName`, `avatarUrl`, `roles` (`buyer` \| `seller` \| `driver` \| `staff` \| `admin`), `rating`, `verificationStatus` (`PENDING` \| `APPROVED` \| `REJECTED` \| `SUSPENDED` \| null), `verificationReviewedAt` (ISO of the latest operator decision, or null), `verificationHistory` (append-only `{ status, at, reason }` entries), `createdAt`. The first sign-in creates this document with `displayName` set to `""`. The member must choose a name of at least 2 characters before selling or asking a question. `inspectDisplayName()` rejects a phone number or a LINE id in that name. The member can toggle only `buyer` and `seller`. `staff`, `driver`, and `admin` stay as an operator left them. The member can set `verificationStatus` to `PENDING` when they submit documents, and cannot set `APPROVED`, `REJECTED`, or `SUSPENDED`. An operator approve / reject / suspend writes `verificationReviewedAt` and appends to `verificationHistory`. Reject and suspend require a non-empty reason stored on the private profile. Only an admin may delete the user document.
2. `users/{uid}/private/profile` — phone, full name, exact address, `location`, `bankAccount` (bank fields plus `promptPayId`), `activeDriverIds`, `rejectionReason`, `verificationDocs` (`nationalId`, `driverLicense`, `bankBook` — Storage URLs under `kyc_docs/{uid}/`). Readable by the owner, an operator (admin or staff), and a driver whose uid is in `activeDriverIds` for an active trip. The owner cannot set `activeDriverIds`. The document may be written in steps: uploading KYC before the address form leaves `location` and `bankAccount` absent. Clients read it through `readPrivateProfile()` and treat a missing pin as outside the service area. Only an admin may delete this document.
3. `products/{productId}` — catalog item. Public fields only: seller, title, description, category, condition (`NEW` \| `USED`), price, size (`S` \| `M` \| `L`), `photoUrls` (2–5 images, each at most 500 KB), `approxAreaText` (tambon / amphoe), `approxGeoHash` (coarse cell, not the seller's exact pin), `moderationNote`, `imagesPurgedAt` (null until an admin purge). The photo field stays `photoUrls`. Status is `PENDING_APPROVAL` until an operator sets `ACTIVE` or `REJECTED`. Checkout functions move `ACTIVE` → `RESERVED` → `SOLD` (or back to `ACTIVE` when the hold ends). While `RESERVED`, the function also writes `reservedOrderId` and `reservedUntil`. Clients cannot set those lock fields or move a `RESERVED` / `SOLD` product. A seller write must keep `photoUrls` at 2–5 images. An admin may clear that array only while setting `imagesPurgedAt`. No phone, exact address, bank account, or exact coordinates.
4. `products/{productId}/questions/{questionId}` — Q&A on that product. `question` and `answer` must pass the contact filter (Thai phone numbers, `line` / `ไลน์` / `@id` / `โทร`) before they are stored. Clients cannot write this subcollection. Cloud Functions write it.
5. `orders/{orderId}` — checkout snapshot: `productId`, `productTitle`, `productPhotoUrl`, `productPhotoUrls` (catalog photos copied when a trip is assigned, so the driver can compare the item after the product is `SOLD`), buyer, seller, size, price split, `routeDistanceKm`, `isEstimatedDistance`, `reservedUntil`, `qrPayload`, `slipMockEnabled`, `slipStoragePath`, `pickupReady` (window text, note, ready time — or null), status, payment, `deliveryTripId`, `driverId`, `deliveryOtpHash`, `deliveryOtpAttempts`, `deliveredAt`, `claimDeadlineAt`, `payoutEligibleAt`, `claim`, `payoutBatchId`, `payoutSlipUrl`, `settledAt`, `buyerRefundSlipUrl`, `refundedAt`, `imagesPurgedAt`. Checkout statuses: `RESERVED`, `EXPIRED`, `CANCELLED`, `PAID`. Dispatch then uses `ASSIGNED_TRIP` → `PICKED_UP` → `DELIVERED`, or `ASSIGNED_TRIP` → `PICKUP_REJECTED`. An open claim sets `DISPUTED`. A resolved return sets `REFUNDED` as the commercial outcome and records the refund payable. It does not send the money. Seller payout sets `SETTLED`. Buyer refund sets `refundedAt` and keeps the commercial status (`PICKUP_REJECTED`, `REFUNDED`, or `DELIVERED` after a discount). Clients cannot write this collection. A buyer, the seller, an operator, or the assigned driver (`driverId`) can read the order. The 4-digit delivery code is not stored on the order. `deliveryOtpHash` is HMAC-SHA256 of that code with `OTP_PEPPER`. The plaintext lives only at `orders/{orderId}/buyer_secret/delivery_otp`, readable by the buyer and an admin (not staff, not the driver). Eight wrong codes lock further attempts. `confirmDeliveryPod` deletes that secret. This subdocument is part of `orders`, not a new top-level collection.
6. `used_slips/{transRef}` — one document per bank reference. Clients cannot write it.
7. `delivery_trips/{tripId}` — one EV round: `driverId`, `tripDate` (`YYYY-MM-DD`), `vehiclePlate`, status (`PLANNED` \| `IN_PROGRESS` \| `COMPLETED` \| `CANCELLED`), `orderIds`, `participantIds`, and ordered `stops` (`orderId`, `kind` `PICKUP` \| `DROPOFF`, `userId`, `sequence`, `status` `PENDING` \| `DONE` \| `REJECTED`, `note`, `proofImageUrls`). `imagesPurgedAt` is null until an admin purge. The trip document does not store lat/lng, phone, or an exact address. Participants can read the trip, so those private fields stay on `users/{uid}/private/profile` and are visible to the driver only while their uid is in `activeDriverIds`. Clients cannot write this collection.
8. `ledger_entries/{entryId}` — `SELLER_PAYABLE`, `COMPANY_REVENUE`, `BUYER_REFUND_PAYABLE`, `SELLER_RETURN_FEE_RECEIVABLE`, `PAY_OUT`, or `REFUND`. Pay-in still writes the first two. A claim resolution updates those amounts and may add the refund and return-fee lines. Seller payout writes `PAY_OUT` and sets `SELLER_PAYABLE` to 0. Buyer refund writes `REFUND`. Clients cannot write it.
9. `payout_batches/{batchId}` — one seller's payout after the claim window: `serviceDate`, `sellerId`, `orderIds`, `netAmount`, `qrPayload` (PromptPay with the net locked in), `status` (`PENDING` \| `PAID`), `slipUrl`, `paidAt`, `adminId`. Clients cannot write it. The seller on the batch and an operator can read it.
10. `receipts/{receiptId}` — document id is `{orderId}__{kind}`. `number` is `L2H-YYYYMM-0001`, allocated in the payout transaction from `app_config/receipt_sequences` (a counter document in `app_config`, not a new collection; clients cannot write it). `kind` is `SELLER_COMMISSION`, `BUYER_DELIVERY`, `SELLER_RETURN_DELIVERY`, or `ORDER_SUMMARY`. Fields: `orderId`, `targetUid`, `lines`, `total`, `issuerSnapshot` (a copy of `receiptIssuer` at issue time), `batchId`, `createdAt`. A later settings edit does not change an issued snapshot. The target member and an operator can read. Clients cannot write it.
11. `kshop_reconciliations/{YYYY-MM-DD}` — one row per Bangkok calendar day: `systemPayIn` (verified order totals that day), `kshopReported` (the figure the admin typed from the K SHOP close-day screen), `difference`, `orderIds`, `note`, `adminId`. Clients cannot write it. Operators can read it.
12. `app_config/business_rules` — live hub, radius, commission, delivery, size surcharge, K SHOP identity (`storeName`, `merchantRef`, optional `rawQrPayload`), `claimWindowHours` (default 24, integer 1–168), and `receiptIssuer` (`name`, `address`, `phone`, `taxId`, `footerNote`). `receiptIssuer` is the company letterhead. Its phone is the company's public number, not a member's private phone. Default `name` is `Local2Hand`. Anyone can read this document. Only an admin (or the super-admin email) can write it. Missing or invalid fields fall back to `packages/shared/src/config/businessRules.ts`. `parseBusinessRules()` is the parser. An empty `rawQrPayload` means checkout shows payment instructions instead of a QR image.

TypeScript interfaces live in `packages/shared/src/types/schema.ts`.

## 5. Access control

- `firestore.rules` and `storage.rules` are the client boundary. Cloud Functions use the Admin SDK and bypass those rules, so every money write stays in a function.
- Super admin is `request.auth.token.admin == true` or `request.auth.token.email == 'sahadiesel@gmail.com'`. `email_verified` is not required, so an account created in the Firebase console can sign in immediately.
- Role `admin` can edit `app_config/business_rules`. Role `staff` can review KYC and products, and cannot change rates.
- Storage uploads must be `image/*`. `products/**`, `trip_proofs/**`, `kyc_docs/**`, and `claim_evidence/**` are at most `500 * 1024` bytes. `order_slips/**`, `payout_slips/**`, and `refund_slips/**` are at most `1024 * 1024` bytes. The catch-all rule does not cover those prefixes, so a looser rule cannot override the cap.
- `kyc_docs/{uid}/**` is readable by that user and by an operator. Other signed-in users cannot read those files. One image per document type.
- `order_slips/{orderId}/{fileName}` is a slip photo. The buyer on that order may upload one image while the order is `RESERVED`. The buyer and an operator may read. Other clients may not. Purge never deletes this prefix.
- `products/{sellerId}/{productId}/{fileName}` may be created by that seller. Any signed-in user may read. At most 500 KB.
- `trip_proofs/{tripId}/{orderId}/{pickup|dropoff}/{fileName}` may be created by the driver assigned on `delivery_trips/{tripId}` while the trip is `PLANNED` or `IN_PROGRESS`, and only when that account is a driver, an admin, or the super admin. The buyer, the seller, that driver, and an operator may read. At most 500 KB.
- `claim_evidence/{orderId}/{fileName}` may be created by the buyer while the order is `DELIVERED`. The file is `image/*` and at most `500 * 1024` bytes. The buyer, the seller on that order, and an admin may read. The catch-all rule does not cover this prefix. Purge does not delete it.
- `payout_slips/{batchId}/{fileName}` and `refund_slips/{orderId}/{fileName}` are admin uploads, `image/*`, at most `1024 * 1024` bytes. The catch-all rule does not cover these prefixes. `purgeOldMedia` calls `pathsSafeToDelete`, which throws for `payout_slips/`, `refund_slips/`, `order_slips/`, and `kyc_docs/`.
- `activeDriverIds` is still written only by Cloud Functions. Assigning a trip adds the driver for that order's buyer and seller. Delivering, rejecting pickup, or taking the order off a planned trip removes the driver when no other open stop on a `PLANNED` or `IN_PROGRESS` trip still needs them.
- A buyer or seller reading another user's `private/profile` is forbidden.

## 6. Phases

Work one phase at a time. Do not start screens or callables from a later phase while the current phase is unfinished.

### Phase 1 — Foundation (implemented)

Monorepo, shared types, pricing, Haversine, contact filter, Thai QR amount + CRC, security rules, and the slip callables `verifyOrderSlip` and `testKShopSlipVerification`. No checkout, dispatch, or payout screens.

### Phase 2 — Mobile app (implemented)

Android app in `apps/mobile` (Expo). Phone OTP and an email/password dev login, public profile (`buyer` / `seller`), and private profile with a map pin or device location. Saving a pin outside the live service radius is rejected in the UI via `isWithinServiceRadius`. Sellers publish 2–5 compressed photos and a public product (`PENDING_APPROVAL`, with a test switch to `ACTIVE`). The buyer feed filters `ACTIVE` products and shows an approximate Haversine distance from `approxGeoHash` plus `approxAreaText`. Q&A is `submitProductQuestion` and `replyProductQuestion` in `asia-southeast1`, after `contentFilter`. The profile tab uploads KYC images and shows `verificationStatus`. Checkout replaced the Phase 2 buy-button placeholder.

### Phase 2B — Admin web (implemented)

`apps/admin` (Vite, React, TypeScript, Tailwind). Email/password login for `sahadiesel@gmail.com`, role `admin`, or role `staff`. Dashboard counts, live `app_config/business_rules` (Leaflet + OpenStreetMap hub preview, no Google Maps quota), KYC review, and product moderation (`PENDING_APPROVAL` → `ACTIVE` or `REJECTED`). A seed button writes mock users and sample KYC images so the screens can be tried before real signups.

### Phase 3 — Checkout (implemented)

Create `orders` from a function (price snapshot from the shared formulas, using the live `app_config/business_rules` when it exists). Call Routes API only here for the driving distance. Embed the buyer total into the K SHOP QR (tag 54 + CRC) when `rawQrPayload` is set. Buyer uploads a slip to `order_slips/{orderId}/`. `verifyOrderSlip` marks `PAID`, marks the product `SOLD`, writes `used_slips`, and writes the two ledger lines. The buyer can cancel a `RESERVED` order. `releaseExpiredOrders` runs every 5 minutes in `asia-southeast1`. The seller of a `PAID` order can mark it ready for pickup (window + note only).

Mobile: order quote, 15-minute checkout, and an Orders tab (purchases and sales). Admin: the raw QR field on System Settings, and an Orders screen that lists snapshots and can call `testKShopSlipVerification`.

Not in this phase: `delivery_trips`, driver UI, dispatch, `payout_batches`, and payout execution.

### Phase 4 — EV dispatch, driver mode, and photo retention (implemented)

`createOrUpdateDeliveryTrip` (admin or staff) creates or edits a `PLANNED` trip: `tripDate`, `driverId`, `vehiclePlate`, and stops. The admin UI starts with every pickup before any drop-off, and the dispatcher can move stops up or down. Selected orders move from `PAID` to `ASSIGNED_TRIP`. Taking an order off a planned trip returns it to `PAID`. The function maintains `activeDriverIds` for the buyer and seller on those orders.

`startDeliveryTrip` (assigned driver) moves `PLANNED` to `IN_PROGRESS`. `confirmPickup` requires 2–3 proof images, sets `PICKED_UP`, and issues the OTP. `rejectPickup` requires 2–3 proof images and a reason, sets `PICKUP_REJECTED`, closes that order's stops, and drops the driver grant. `confirmDeliveryPod` requires 1–2 proof images and the buyer's 4-digit code, sets `DELIVERED` and `deliveredAt`, drops the driver grant, and sets the trip to `COMPLETED` when every stop is `DONE` or `REJECTED`. `getMyOrderDeliveryOtp` returns the code to the buyer while the order is `PICKED_UP`.

The phone app shows a driver mode for role `driver` or `admin`. The buyer order list shows trip progress and the OTP. The admin web has EV Dispatch (Leaflet stop preview) and Storage Cleanup.

`listPurgeableMedia` and `purgeOldMedia` are admin-only (role `admin` or the super admin, not staff). They list products and finished trips older than `retentionDays` (default 30; a lower number requires test mode) that still have photos (`imagesPurgedAt == null`). Eligible products are `REJECTED` or `REMOVED`, or `SOLD` with an order of `DELIVERED`, `SETTLED`, `PICKUP_REJECTED`, or `CANCELLED`. A product that is `ACTIVE` or `RESERVED` is never eligible, including after a cancelled reservation. Eligible trips are `COMPLETED` or `CANCELLED` and still have proof URLs. The delete step removes objects only under `products/` and `trip_proofs/`, then clears the URL arrays and sets `imagesPurgedAt`. It refuses `order_slips/`, `kyc_docs/`, `payout_slips/`, `refund_slips/`, and `claim_evidence/`.

Not in this phase: `payout_batches`, K SHOP reconciliation, and PDF receipts.

### Phase 5A — Claim hold, disputes, and receipt letterhead (implemented)

`confirmDeliveryPod` sets `claimDeadlineAt` and `payoutEligibleAt` to `deliveredAt + claimWindowHours`. `openOrderClaim` (the buyer) is allowed only while the order is `DELIVERED` and `now` is still at or before `claimDeadlineAt`. It stores 1–3 evidence images and a reason, sets the order to `DISPUTED`, and clears `payoutEligibleAt` so the seller payable stays held.

`resolveOrderClaim` (admin only, one transaction) has three outcomes:

1. `RESOLVED_REJECTED` — order returns to `DELIVERED` and `payoutEligibleAt` becomes now.
2. `RESOLVED_DISCOUNT` — `adjustedItemPrice = itemPrice - agreedDiscountAmount`. `adjustedCommissionFee = max(minCommission, ceil(adjustedItemPrice * commissionRate))`. `adjustedSellerNetPayout = max(0, adjustedItemPrice - adjustedCommissionFee)`. `buyerRefundAmount = agreedDiscountAmount`. The order returns to `DELIVERED`. Ledger lines are rewritten: `SELLER_PAYABLE` becomes the adjusted net, `COMPANY_REVENUE` becomes the new commission plus the original delivery fee, and `BUYER_REFUND_PAYABLE` is the discount.
3. `RESOLVED_RETURN` — `returnDeliveryFee` uses `calcDeliveryFee` on the original distance and size, the same formula as the buyer's first delivery. `buyerRefundAmount` defaults to `itemPrice`. The admin may also refund the original delivery fee. The order becomes `REFUNDED`. `SELLER_PAYABLE` and the commission portion of `COMPANY_REVENUE` go to 0. `BUYER_REFUND_PAYABLE` and `SELLER_RETURN_FEE_RECEIVABLE` are written. When a raw QR exists, `returnFeeQrPayload` is a K SHOP QR for the return fee. `returnFeeStatus` starts at `PENDING_SELLER_PAYMENT` when that fee is above 0.

`markReturnFeeSettled` (admin only) records `PAID` or `DEDUCTED` and settles the return-fee ledger line.

The phone orders list filters the member's own purchases and sales. The buyer sees the claim window, a countdown, and **แจ้งเคลมสินค้า**. The seller sees **คำชี้แจงรายได้และเงื่อนไขรับเงิน** on delivered, disputed, and refunded sales, and again on the order detail. Admin settings edit `claimWindowHours` and `receiptIssuer`. Admin **จัดการเคลมสินค้า** lists `DISPUTED` orders, compares catalog, pickup, POD, and claim photos, previews the three outcomes with the shared formulas, and records a return-fee payment as `PAID` or `DEDUCTED`.

Not in this phase: `payout_batches`, K SHOP reconciliation, CSV export, and PDF generation. The letterhead is stored so Phase 5B can print it.

### Phase 5B — Seller payout, reconciliation, and receipts (implemented)

`createDailyPayoutBatch` (admin only) takes `DELIVERED` orders whose `payoutEligibleAt` is strictly before now, with no open claim, no `payoutBatchId`, and a positive seller net. `RESOLVED_DISCOUNT` uses `adjustedSellerNetPayout`. `DISPUTED` and orders still inside the claim window stay out. Orders are grouped by seller. Each batch stores a PromptPay QR from the seller's private `promptPayId` with the net locked by `embedQrAmount`. `advancePayoutEligibilityForTest` moves `payoutEligibleAt` for named orders only when `testMode` is true. It does not pay anyone.

`confirmSellerPayout` (admin only, one transaction) requires a slip under `payout_slips/{batchId}/`. It sets each order to `SETTLED`, writes `PAY_OUT`, sets `SELLER_PAYABLE` to 0, and issues `SELLER_COMMISSION` (seller), `BUYER_DELIVERY` (buyer), and `ORDER_SUMMARY` (buyer). Each receipt copies `issuerSnapshot` from `receiptIssuer` at that moment.

`confirmBuyerRefund` (admin only, one transaction) accepts `PICKUP_REJECTED` (refund `totalBuyerPay`), `RESOLVED_RETURN`, and `RESOLVED_DISCOUNT` (refund `buyerRefundAmount`). It stores the slip under `refund_slips/{orderId}/`, writes `REFUND`, and sets `refundedAt`. When the return fee is already `PAID` or `DEDUCTED`, it also issues `SELLER_RETURN_DELIVERY`. `markReturnFeeSettled` issues that same receipt if the fee is settled first.

`reconcileKShopDay` (admin only) sums `totalBuyerPay` for orders whose `payment.verifiedAt` falls on the Bangkok date and stores `kshopReported - systemPayIn` on `kshop_reconciliations/{YYYY-MM-DD}`.

Admin **การเงินและคิวโอนคืน** shows five wallet cards (in transit, inside the 24-hour hold, frozen by a claim, ready to pay sellers, company commission and delivery), the payout queue with the locked QR and a slip upload, the buyer refund queue, and seller return fees. Admin **กระทบยอด K SHOP & ใบเสร็จ** records the daily comparison, exports a monthly ledger CSV with a UTF-8 BOM, and downloads a Thai PDF from `issuerSnapshot` with pdf-lib (no Puppeteer). The phone order detail shows the payout slip to the seller, the refund slip to the buyer, and that member's own receipts.

## 7. Where the numbers live

- Rates, hub, radius, and K SHOP identity: `app_config/business_rules` when present, otherwise `packages/shared/src/config/businessRules.ts` via `parseBusinessRules()`
- Slip provider, `SLIPOK_BRANCH_ID`, `SLIPOK_API_KEY`, `ROUTES_API_MODE`, `GOOGLE_MAPS_SERVER_KEY`, `OTP_PEPPER`, and K SHOP fallbacks: `functions/.env` (see `functions/.env.example`). Commit the example only
- Firebase web keys: `apps/admin/.env` and, later, `apps/mobile/.env`
