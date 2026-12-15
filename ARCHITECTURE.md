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
| Support attachment | **0–2** images under `support_attachments/{ticketId}/`, each `image/*` and at most **500 KB** (`500 * 1024` bytes). The signed-in member uploads them with the ticket. The ticket owner and an admin may read. Purge does not delete this prefix |
| Payout slip | `image/*`, at most **1 MB**, under `payout_slips/{batchId}/`. An admin uploads it. The seller on that batch and an admin may read it |
| Refund slip | `image/*`, at most **1 MB**, under `refund_slips/{orderId}/`. An admin uploads it. The buyer, the seller, and an admin may read it |
| Photo retention | An admin may delete product and trip-proof images **30 days** after a finished or rejected outcome. `retentionDays` may be lower only in test mode. `purgeOldMedia` deletes only `products/` and `trip_proofs/`. It refuses `order_slips/`, `kyc_docs/`, `payout_slips/`, `refund_slips/`, `claim_evidence/`, and `support_attachments/` |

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

Seventeen paths. Do not add another collection without updating this list.

1. `users/{uid}` — public profile: `displayName`, `avatarUrl`, `roles` (`buyer` \| `seller` \| `driver` \| `staff` \| `admin` \| `branch_admin`), `assignedBranchId` (the branch a `branch_admin` or `driver` is posted to, or null), `branchId` (home branch from the member's pin via `resolveBranchForLocation`, or null when the pin is outside every active branch), `rating`, `sellerStats` (`completedSalesCount`, `claimCount`, `reviewCount`, `averageRating` — Cloud Functions write this; clients cannot), `verificationStatus` (`PENDING` \| `APPROVED` \| `REJECTED` \| `SUSPENDED` \| null), `verificationReviewedAt` (ISO of the latest operator decision, or null), `verificationHistory` (append-only `{ status, at, reason }` entries), `createdAt`. The first sign-in creates this document with `displayName` set to `""`. The member must choose a name of at least 2 characters before selling or asking a question. `inspectDisplayName()` rejects a phone number or a LINE id in that name. The member can toggle only `buyer` and `seller`. `staff`, `driver`, `admin`, and `branch_admin` stay as an operator left them. `assignedBranchId` is written by Cloud Functions, not by the member. The member writes `branchId` only when saving a pin that `resolveBranchForLocation` places inside an active branch. The member can set `verificationStatus` to `PENDING` when they submit documents, and cannot set `APPROVED`, `REJECTED`, or `SUSPENDED`. An operator approve / reject / suspend writes `verificationReviewedAt` and appends to `verificationHistory`. Reject and suspend require a non-empty reason stored on the private profile. Only an admin may delete the user document.
2. `users/{uid}/private/profile` — phone, full name, exact address, `location`, `bankAccount` (bank fields plus `promptPayId`), `activeDriverIds`, `rejectionReason`, `verificationDocs` (`nationalId`, `driverLicense`, `bankBook` — Storage URLs under `kyc_docs/{uid}/`). Readable by the owner, an operator (admin or staff), and a driver whose uid is in `activeDriverIds` for an active trip. The owner cannot set `activeDriverIds`. The document may be written in steps: uploading KYC before the address form leaves `location` and `bankAccount` absent. Clients read it through `readPrivateProfile()` and treat a missing pin as outside the service area. Only an admin may delete this document.
3. `products/{productId}` — catalog item. Public fields only: seller, title, description, category, condition (`NEW` \| `USED`), price, size (`S` \| `M` \| `L`), `photoUrls` (2–5 images, each at most 500 KB), `approxAreaText` (tambon / amphoe), `approxGeoHash` (coarse cell, not the seller's exact pin), `moderationNote`, `imagesPurgedAt` (null until an admin purge), `branchId` (set by the seller on create to the same active branch as their profile; later edits cannot move it). The photo field stays `photoUrls`. Status is `PENDING_APPROVAL` until an operator sets `ACTIVE` or `REJECTED`. Checkout functions move `ACTIVE` → `RESERVED` → `SOLD` (or back to `ACTIVE` when the hold ends, and again when the buyer cancels before pickup). `ACTIVE` is the approved catalog status the feed searches. `updateMyProductPrice` and `cancelMyProductListing` run only while the product is `PENDING_APPROVAL` or `ACTIVE`. A seller cancel sets `CANCELLED_BY_SELLER` and `listingCancelReason`. `RESERVED` and `SOLD` reject both calls. While `RESERVED`, the function also writes `reservedOrderId` and `reservedUntil`. Clients cannot set those lock fields or move a `RESERVED` / `SOLD` product. A seller write must keep `photoUrls` at 2–5 images. An admin may clear that array only while setting `imagesPurgedAt`. No phone, exact address, bank account, or exact coordinates.
4. `products/{productId}/questions/{questionId}` — Q&A on that product. `question` and `answer` must pass the contact filter (Thai phone numbers, `line` / `ไลน์` / `@id` / `โทร`) before they are stored. Clients cannot write this subcollection. Cloud Functions write it.
5. `orders/{orderId}` — checkout snapshot: `branchId` (the shared active branch of the product and the buyer pin; checkout rejects a cross-branch order), `productId`, `productTitle`, `productPhotoUrl`, `productPhotoUrls` (catalog photos copied when a trip is assigned, so the driver can compare the item after the product is `SOLD`), buyer, seller, size, price split, `routeDistanceKm`, `isEstimatedDistance`, `reservedUntil`, `qrPayload`, `slipMockEnabled`, `slipStoragePath`, `pickupReady` (window text, note, ready time — or null), status, payment, `deliveryTripId`, `driverId`, `deliveryOtpHash`, `deliveryOtpAttempts`, `deliveredAt`, `claimDeadlineAt`, `payoutEligibleAt`, `claim`, `payoutBatchId`, `payoutSlipUrl`, `settledAt`, `buyerRefundSlipUrl`, `refundedAt`, `imagesPurgedAt`. Checkout statuses: `RESERVED`, `EXPIRED`, `CANCELLED`, `PAID`. Dispatch then uses `ASSIGNED_TRIP` → `PICKED_UP` → `DELIVERED`, or `ASSIGNED_TRIP` → `PICKUP_REJECTED`. An open claim sets `DISPUTED`. A resolved return sets `REFUNDED` as the commercial outcome and records the refund payable. It does not send the money. Seller payout sets `SETTLED`. `cancelPaidOrderBeforePickup` sets `CANCELLED_BY_BUYER` when the order is `PAID`, `ASSIGNED`, or `ASSIGNED_TRIP` and the trip has not started (`PLANNED` or no trip). `PICKED_UP` and a trip that is `IN_PROGRESS` are refused. The same transaction restores the product to `ACTIVE`, drops the order from a planned trip, zeroes `SELLER_PAYABLE` and `COMPANY_REVENUE`, and writes `BUYER_REFUND_PAYABLE` for the full `totalBuyerPay`, with `branchId` and `buyerCancelReason`. Buyer refund sets `refundedAt` and keeps the commercial status (`PICKUP_REJECTED`, `REFUNDED`, or `DELIVERED` after a discount). Clients cannot write this collection. A buyer, the seller, an operator, or the assigned driver (`driverId`) can read the order. The 4-digit delivery code is not stored on the order. `deliveryOtpHash` is HMAC-SHA256 of that code with `OTP_PEPPER`. The plaintext lives only at `orders/{orderId}/buyer_secret/delivery_otp`, readable by the buyer and an admin (not staff, not the driver). Eight wrong codes lock further attempts. `confirmDeliveryPod` deletes that secret. This subdocument is part of `orders`, not a new top-level collection.
6. `used_slips/{transRef}` — one document per bank reference. Clients cannot write it.
7. `delivery_trips/{tripId}` — one EV round: `branchId` (every order and the assigned driver belong to this branch; a headquarters admin may drive a rehearsal outside `assignedBranchId`), `driverId`, `tripDate` (`YYYY-MM-DD`), `vehiclePlate`, status (`PLANNED` \| `IN_PROGRESS` \| `COMPLETED` \| `CANCELLED`), `orderIds`, `participantIds`, and ordered `stops` (`orderId`, `kind` `PICKUP` \| `DROPOFF`, `userId`, `sequence`, `status` `PENDING` \| `DONE` \| `REJECTED`, `note`, `proofImageUrls`). `imagesPurgedAt` is null until an admin purge. The trip document does not store lat/lng, phone, or an exact address. Participants can read the trip, so those private fields stay on `users/{uid}/private/profile` and are visible to the driver only while their uid is in `activeDriverIds`. Clients cannot write this collection.
8. `ledger_entries/{entryId}` — `SELLER_PAYABLE`, `COMPANY_REVENUE`, `BUYER_REFUND_PAYABLE`, `SELLER_RETURN_FEE_RECEIVABLE`, `PAY_OUT`, or `REFUND`. Pay-in still writes the first two. A claim resolution updates those amounts and may add the refund and return-fee lines. Seller payout writes `PAY_OUT` and sets `SELLER_PAYABLE` to 0. Buyer refund writes `REFUND`. Each new line copies `branchId` from the source order. Clients cannot write it.
9. `payout_batches/{batchId}` — one seller's payout after the claim window, for one branch: `serviceDate`, `sellerId`, `branchId` (copied from those orders; a batch does not mix branches), `orderIds`, `netAmount`, `qrPayload` (PromptPay with the net locked in), `status` (`PENDING` \| `PAID`), `slipUrl`, `paidAt`, `adminId`. Clients cannot write it. The seller on the batch and an operator can read it.
10. `receipts/{receiptId}` — document id is `{orderId}__{kind}`. `number` is `L2H-YYYYMM-0001`, allocated in the payout transaction from `app_config/receipt_sequences` (a counter document in `app_config`, not a new collection; clients cannot write it). `kind` is `SELLER_COMMISSION`, `BUYER_DELIVERY`, `SELLER_RETURN_DELIVERY`, or `ORDER_SUMMARY`. Fields: `orderId`, `branchId` (copied from the order), `targetUid`, `lines`, `total`, `issuerSnapshot` (a copy of `receiptIssuer` at issue time), `batchId`, `createdAt`. A later settings edit does not change an issued snapshot. The target member and an operator can read. Clients cannot write it.
11. `kshop_reconciliations/{YYYY-MM-DD}` — one row per Bangkok calendar day: `systemPayIn` (verified order totals that day), `kshopReported` (the figure the admin typed from the K SHOP close-day screen), `difference`, `orderIds`, `note`, `adminId`. Clients cannot write it. Operators can read it.
12. `app_config/business_rules` — live hub, radius, commission, delivery, size surcharge, K SHOP identity (`storeName`, `merchantRef`, optional `rawQrPayload`), `claimWindowHours` (default 24, integer 1–168), `receiptIssuer` (`name`, `address`, `phone`, `taxId`, `footerNote`), and `platformContact` (`phone`, `lineOaId`, `lineOaUrl`, `supportHours`). `receiptIssuer` is the company letterhead. Its phone is the company's public number, not a member's private phone. `platformContact` is the in-app support channel (call and LINE OA). `lineOaUrl` is kept only when it starts with `https://`. An empty phone or LINE link hides that button. Default `name` is `Local2Hand`. Anyone can read this document. Only an admin (or the super-admin email) can write it. Missing or invalid fields fall back to `packages/shared/src/config/businessRules.ts`. `parseBusinessRules()` is the parser. An empty `rawQrPayload` means checkout shows payment instructions instead of a QR image.
13. `support_tickets/{ticketId}` — a member's message to the platform. Fields: `uid`, `role`, `category` (`GENERAL` \| `ORDER_PAYMENT` \| `EV_DELIVERY` \| `APP_ISSUE`), `orderId` (null, or an order whose buyer or seller is `uid`), `branchId` (copied from the linked order, otherwise from the member's `branchId`), `subject`, `message`, `attachmentUrls` (0–2), `status` (`OPEN` \| `IN_PROGRESS` \| `RESOLVED`), `adminReply`, `repliedAt`, `createdAt`. `createSupportTicket` opens it as `OPEN`. `replySupportTicket` (headquarters admin, or the `branch_admin` of that ticket's branch; not staff) writes `adminReply`, `repliedAt`, and sets `IN_PROGRESS` or `RESOLVED`. The member reads their own rows. An admin reads every row. Clients cannot write this collection.
14. `reviews/{reviewId}` — one buyer review of a seller. The document id is the `orderId`, so an order has one review. Fields: `orderId`, `productId`, `buyerUid`, `sellerUid`, `branchId`, `rating` (integer 1–5), `comment`, `createdAt`. `submitSellerReview` writes it after the order is `DELIVERED` or `SETTLED`. Signed-in clients may read. Clients cannot write it.
15. `branches/{branchId}` — one service branch. Document id is the slug (`hatyai`, `phatthalung`, `yala`). Fields: `id`, `name`, `province`, `isHeadquarters`, `isActive`, `hubLocation` (`lat`, `lng`, `label`), `serviceRadiusKm` (default 30), `contactPhone` (or null), `createdAt`, `updatedAt`. Exactly one branch has `isHeadquarters: true`. `upsertBranch` (headquarters admin only) is the only writer. Setting a new headquarters clears the flag on the previous one in the same transaction. Turning off the only headquarters is rejected. Signed-in clients may read branches with `isActive == true`. A headquarters admin may read every branch, including inactive ones. Clients cannot write this collection. `resolveBranchForLocation` picks the nearest active branch whose hub is within `serviceRadiusKm`. Feed, checkout, EV dispatch, and the headquarters overview use that branch.
16. `monthly_expenses/{expenseId}` — a headquarters cost for one Bangkok month. Fields: `month` (`YYYY-MM`), `branchId` (a branch slug, or `HQ` for a head-office cost), `category` (`EV_ELECTRICITY` \| `DRIVER_WAGE` \| `SLIPOK_API` \| `MARKETING` \| `RENT_UTILITIES` \| `OTHER`), `title`, `amount` (greater than 0), `note` (or null), `createdBy`, `createdAt`. `createMonthlyExpense` and `deleteMonthlyExpense` are the only writers. A headquarters admin may read. Staff, a `branch_admin`, and members cannot read or write it.
17. `system_backups/{backupId}` — one Firestore export attempt. Fields: `status` (`SUCCESS` \| `FAILED`), `outputUriPrefix`, `collections`, `triggeredBy` (`SCHEDULED` \| `MANUAL`), `errorMessage` (or null), `createdAt`. `scheduledFirestoreBackup` runs at 03:00 Asia/Bangkok. `runFirestoreBackupNow` is the manual run. Both read `BACKUP_BUCKET_URI` from the function environment. An empty value skips the export and does not throw. A headquarters admin may read. Clients cannot write this collection.

TypeScript interfaces live in `packages/shared/src/types/schema.ts`.

## 5. Access control

- `firestore.rules` and `storage.rules` are the client boundary. Cloud Functions use the Admin SDK and bypass those rules, so every money write stays in a function.
- Super admin is `request.auth.token.admin == true` or `request.auth.token.email == 'sahadiesel@gmail.com'`. `email_verified` is not required, so an account created in the Firebase console can sign in immediately.
- Role `admin` can edit `app_config/business_rules`. Role `staff` can review KYC and products, and cannot change rates. Role `branch_admin` can open the admin web for a later branch scope and cannot see headquarters finance, system settings, or branch management.
- Headquarters finance stays centralized. Commission, delivery fees, escrow, payout batches, K SHOP reconciliation, and the receipt letterhead belong to the headquarters admin. A `branch_admin` does not read or change them, in the admin UI or in the finance callables. Catalog moderation, orders, claims, support tickets, and EV dispatch for a `branch_admin` are limited to `assignedBranchId`. Headquarters can switch the operational pages between every branch and one branch. Finance screens stay at headquarters and can label each queue row with its branch. The monthly profit-and-loss report and backup history stay on that same headquarters admin.
- `isHqAdmin()` is the super admin or role `admin` (not staff, not `branch_admin`). `isBranchAdminFor(branchId)` is a custom claim `branch_admin == true` whose `assignedBranchId` equals that branch. `assignUserBranchRole` writes the Firestore role and those claims together.
- `branches/{branchId}` is readable by any signed-in user when `isActive == true`, and by a headquarters admin in every state. Clients cannot write it.
- Storage uploads must be `image/*`. `products/**`, `trip_proofs/**`, `kyc_docs/**`, `claim_evidence/**`, and `support_attachments/**` are at most `500 * 1024` bytes. `order_slips/**`, `payout_slips/**`, and `refund_slips/**` are at most `1024 * 1024` bytes. The catch-all rule does not cover those prefixes, so a looser rule cannot override the cap.
- `kyc_docs/{uid}/**` is readable by that user and by an operator. Other signed-in users cannot read those files. One image per document type.
- `order_slips/{orderId}/{fileName}` is a slip photo. The buyer on that order may upload one image while the order is `RESERVED`. The buyer and an operator may read. Other clients may not. Purge never deletes this prefix.
- `products/{sellerId}/{productId}/{fileName}` may be created by that seller. Any signed-in user may read. At most 500 KB.
- `trip_proofs/{tripId}/{orderId}/{pickup|dropoff}/{fileName}` may be created by the driver assigned on `delivery_trips/{tripId}` while the trip is `PLANNED` or `IN_PROGRESS`, and only when that account is a driver, an admin, or the super admin. The buyer, the seller, that driver, and an operator may read. At most 500 KB.
- `claim_evidence/{orderId}/{fileName}` may be created by the buyer while the order is `DELIVERED`. The file is `image/*` and at most `500 * 1024` bytes. The buyer, the seller on that order, and an admin may read. The catch-all rule does not cover this prefix. Purge does not delete it.
- `support_tickets/{ticketId}` is readable by the member whose `uid` is on the ticket and by an admin. Staff cannot read it. Clients cannot create, update, or delete it.
- `support_attachments/{ticketId}/{fileName}` may be created by any signed-in user. The file is `image/*` and at most `500 * 1024` bytes. The ticket owner and an admin may read. The catch-all rule does not cover this prefix. Purge does not delete it.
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

`listPurgeableMedia` and `purgeOldMedia` are admin-only (role `admin` or the super admin, not staff). They list products and finished trips older than `retentionDays` (default 30; a lower number requires test mode) that still have photos (`imagesPurgedAt == null`). Eligible products are `REJECTED` or `REMOVED`, or `SOLD` with an order of `DELIVERED`, `SETTLED`, `PICKUP_REJECTED`, or `CANCELLED`. A product that is `ACTIVE` or `RESERVED` is never eligible, including after a cancelled reservation. Eligible trips are `COMPLETED` or `CANCELLED` and still have proof URLs. The delete step removes objects only under `products/` and `trip_proofs/`, then clears the URL arrays and sets `imagesPurgedAt`. It refuses `order_slips/`, `kyc_docs/`, `payout_slips/`, `refund_slips/`, `claim_evidence/`, and `support_attachments/`.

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

### Phase 6 — Platform contact and member history (implemented)

`platformContact` on `app_config/business_rules` is the company's public support channel. Admin **ตั้งค่าระบบ** edits the phone, LINE OA id, LINE OA https link, and support hours. The phone app reads that document for **โทรออกด่วน** and **เปิด LINE OA**.

`createSupportTicket` (`asia-southeast1`, signed-in member) writes `support_tickets/{ticketId}` as `OPEN` with 0–2 attachment URLs under `support_attachments/{ticketId}/`. An `orderId` is stored only when the caller is that order's buyer or seller. `replySupportTicket` is admin only. It stores the reply and sets `IN_PROGRESS` or `RESOLVED`. It does not set `OPEN`.

The profile tab has **ติดต่อ Local2Hand**. Order detail has **แจ้งปัญหาออเดอร์นี้**, which opens the same form with `orderId` filled in. The form lists that member's tickets with status and the admin reply. Admin **ข้อความติดต่อจากลูกค้า (Support Tickets)** filters `OPEN`, `IN_PROGRESS`, and `RESOLVED`, shows the photos and the linked order, and can reply or close the case.

The phone **รายการของฉัน** screen has three tabs: published products (รออนุมัติ / กำลังขาย / ถูกจอง / ขายแล้ว / ไม่อนุมัติ, plus the rejection reason), purchases (delivery status, the 4-digit OTP, **แจ้งเคลมสินค้า** inside the claim window, a refund slip, and a PDF receipt), and sales (**พร้อมให้รถ EV เข้ารับของ**, the earnings note, a payout slip, and a PDF receipt). Admin **ตรวจสอบสินค้า** can switch among ทั้งหมด / รออนุมัติ / กำลังขาย / ถูกจอง / ขายแล้ว / ไม่อนุมัติ.

### Phase 6A — Branches and headquarters admin (implemented)

Phone OTP on Expo Go does not call `signInWithPhoneNumber`. That client has no browser reCAPTCHA DOM, so the button explains that SMS OTP needs a real `.apk` and that email sign-in works for the test. A standalone or bare build still sends the code with the app verifier.

The login sentence no longer names a city. The feed names the branch the member selects.

`branches/{branchId}`, role `branch_admin`, `assignedBranchId`, and optional `branchId` on users, products, orders, delivery trips, and support tickets are in place. `upsertBranch` keeps a single headquarters. `assignUserBranchRole` posts a `branch_admin` or `driver` to one branch and mirrors that on custom claims. `migrateExistingDataToDefaultBranch` creates `hatyai` from the live hub and radius when that document is missing, marks it headquarters when none exists, and stamps `branchId: "hatyai"` only on documents that do not already have one.

Admin **จัดการสาขา (Branches)** is headquarters-only: the branch table, a Leaflet pin, the headquarters button, and the one-time migration. **ตรวจสอบผู้ใช้** lets a headquarters admin appoint or remove `branch_admin` and `driver` with a branch. A `branch_admin` session hides **จัดการสาขา**, **ตั้งค่าระบบ**, **การเงินและคิวโอนคืน**, and **กระทบยอด K SHOP & ใบเสร็จ**.

Not in this phase: branch-filtered feed, checkout, or EV dispatch (Phase 6B), and per-branch reports (Phase 6C).

### Phase 6B — Branch-scoped trade and EV dispatch (implemented)

`resolveBranchForLocation` measures Haversine distance from a pin to every active branch hub and returns the nearest branch whose `serviceRadiusKm` contains the pin. No match means the area is not in service. Overlapping radii keep the closer hub.

Checkout (`previewOrderQuote`, `createOrderAndReserve`) resolves the buyer pin and the seller pin. The product `branchId` must be that same active branch. A buyer in another branch gets `สินค้านี้อยู่ในสาขา {branchName} ไม่สามารถจัดส่งข้ามสาขาได้`. Driving distance and the delivery fee still use the existing route quote, and the order stores `branchId`.

`createOrUpdateDeliveryTrip` stores `branchId`. Every order on the trip and the driver's `assignedBranchId` must match it. A headquarters admin may be the driver for a rehearsal. Headquarters admin and staff can dispatch any branch. A `branch_admin` can dispatch only `assignedBranchId`. `startDeliveryTrip`, `confirmPickup`, `confirmDeliveryPod`, and `rejectPickup` keep that same branch check.

`createSupportTicket` copies `branchId` from the order, or from the member when there is no order. `replySupportTicket` and `resolveOrderClaim` accept a headquarters admin or the `branch_admin` of that branch. Return-fee settlement stays at headquarters.

The phone feed lists active branches, defaults to the pin match or the headquarters, and shows products for the selected branch. Saving a pin or publishing a product writes that `branchId` and refuses a pin outside every active radius. Driver mode lists trips for `assignedBranchId`. The admin dispatch screen filters orders and drivers by branch. A `branch_admin` session queries only `branchId == assignedBranchId` on products, users, orders, claims, and support tickets.

Not in this phase: headquarters reports across branches (Phase 6C).

### Phase 6C — Headquarters branch view and centralized finance tags (implemented)

The admin shell shows **ขอบเขตข้อมูล** only to a headquarters admin: **รวมทุกสาขา (สำนักงานใหญ่)** or one branch. A `branch_admin` sees a read-only badge of `assignedBranchId` and cannot switch. The selected scope filters **ภาพรวม**, **ตรวจสอบผู้ใช้**, **ตรวจสอบสินค้า**, **คำสั่งซื้อและสลิป**, **จัดการเคลมสินค้า**, and **ข้อความติดต่อจากลูกค้า**.

**ภาพรวม** counts buyers, sellers, active products, successful orders (`DELIVERED` and `SETTLED`), claim cases, GMV (`itemPrice` of successful orders), and platform revenue (commission + delivery fee) for the selected scope. **รวมทุกสาขา** also shows **สรุปผลงานเปรียบเทียบรายสาขา**.

**ตรวจสอบผู้ใช้** shows buyer, seller, driver, and branch-admin counts for the current scope, and a branch name on each row. Orders, claims, and support tickets show the same branch name.

`createDailyPayoutBatch`, `confirmSellerPayout`, `confirmBuyerRefund`, `reconcileKShopDay`, `advancePayoutEligibilityForTest`, and `markReturnFeeSettled` stay headquarters-only. `headquartersFinanceDenial` rejects a `branch_admin`. New `ledger_entries` and `receipts` store the order's `branchId`. A payout batch does not mix branches. **การเงินและคิวโอนคืน** defaults to every branch and can filter the queues, with a branch label on each row. **กระทบยอด K SHOP & ใบเสร็จ** shows the branch and the monthly CSV adds a **สาขา** column, still with a UTF-8 BOM. K SHOP settlement, payouts, refunds, reconciliation, and PDF receipts remain one company ledger.

### Phase 7A — Search, seller trust, delivery timeline, and cancel-before-pickup (implemented)

The phone feed keeps the Phase 6B branch query (`branchId` + `status == ACTIVE`) and then filters on the device: search matches the title and the description, plus category, a minimum and maximum price, and sort by newest, price low to high, or price high to low. Cards and the product page show `sellerStats`: average stars, completed sales, and the claim rate (`claimCount / completedSalesCount`).

`confirmDeliveryPod` adds one to `completedSalesCount`. `resolveOrderClaim` adds one to `claimCount`. `submitSellerReview` refuses a second review of the same order and updates `reviewCount` and `averageRating`.

Order detail shows four steps for both the buyer and the seller: **รับออเดอร์แล้ว** (`PAID`), **รอรถ EV เข้ารับ** (`ASSIGNED` / `ASSIGNED_TRIP`), **อยู่ระหว่างขนส่ง** (`PICKED_UP`), **ส่งสินค้าเรียบร้อย** (`DELIVERED` / `SETTLED`). `CANCELLED_BY_BUYER` shows **ยกเลิกแล้ว — รอสำนักงานใหญ่คืนเงิน** until `refundedAt`, then **คืนเงินเรียบร้อย** and the refund slip. An open claim keeps its own badge.

The seller's listing history can change the price or set `CANCELLED_BY_SELLER` only before a buyer reserves the item. The buyer's **ยกเลิกคำสั่งซื้อ** button calls `cancelPaidOrderBeforePickup` and tells them headquarters will refund the full payment. That order appears on **คิวคืนเงินผู้ซื้อ**, and `confirmBuyerRefund` still closes it.

Not in this phase: the monthly profit-and-loss report and the Firestore scheduled backup (Phase 7B).

### Phase 7B — Monthly profit and loss, and Firestore backup (implemented)

**รายงานกำไรขาดทุนรายเดือน** is a headquarters-admin page. Revenue is the sum of `COMPANY_REVENUE` ledger lines whose `createdAt` falls in the selected Bangkok month and whose amount is greater than 0. Costs are `monthly_expenses` for that `month`, including rows tagged `HQ`. Net is revenue minus costs. The page splits revenue and costs by branch and splits costs by category. A `branch_admin` and staff do not see the page. `createMonthlyExpense` and `deleteMonthlyExpense` use `headquartersFinanceDenial`.

`scheduledFirestoreBackup` runs every day at 03:00 Asia/Bangkok. `runFirestoreBackupNow` starts the same export for a headquarters admin. The destination is `BACKUP_BUCKET_URI` (for example `gs://local2hand-131269-backups`). When that variable is empty, the function logs and returns without calling the export API. A started export writes `system_backups` with `SUCCESS` and the output prefix. A rejected export writes `FAILED` and `errorMessage`. The page lists that history.

## 7. Where the numbers live

- Rates, hub, radius, K SHOP identity, and platform contact: `app_config/business_rules` when present, otherwise `packages/shared/src/config/businessRules.ts` via `parseBusinessRules()`
- Slip provider, `SLIPOK_BRANCH_ID`, `SLIPOK_API_KEY`, `ROUTES_API_MODE`, `GOOGLE_MAPS_SERVER_KEY`, `OTP_PEPPER`, `BACKUP_BUCKET_URI`, and K SHOP fallbacks: `functions/.env` (see `functions/.env.example`). Commit the example only
- Firebase web keys: `apps/admin/.env` and, later, `apps/mobile/.env`
