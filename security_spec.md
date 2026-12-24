# HappyFarm Security Specification

## Data Invariants
1. Raw 12-digit Aadhaar numbers are NEVER written to Firestore or localStorage. Only `aadhaarMasked` (`XXXX-XXXX-1234`) and `aadhaarHash` (SHA-256 hex digest) are persisted.
2. Only verified authenticated users (`request.auth != null && request.auth.token.email_verified == true`) can write to Firestore.
3. PII collections (`farmers`, `buyers`, `orders`) restrict `get` and `list` strictly to the owning user(s) or the verified admin (`chitlashivateja8099@gmail.com`).
4. `admin_notifications` and `mail` documents may only be addressed to `chitlashivateja8099@gmail.com` and can only be read by the verified admin.
5. Marketplace `listings` may only be created with `edibilityStatus` of `"Safe & Healthy to Eat"` or `"Consume Soon"` and `healthScore` between 40 and 100.
6. Every timestamp on create uses `request.time` and immutable fields (`createdAt`, `ownerUid`, `farmerId`, `buyerUid`) cannot be mutated on update.
7. Terminal order statuses (`completed`, `cancelled`) are locked against non-admin updates.

## Dirty Dozen Adversarial Payloads
1. Unauthenticated write to `/listings/{id}` -> `PERMISSION_DENIED`
2. Unverified email spoofing `chitlashivateja8099@gmail.com` reading `/admin_notifications` -> `PERMISSION_DENIED`
3. Non-owner reading another farmer's `/farmers/{farmerId}` PII -> `PERMISSION_DENIED`
4. Shadow field injection (`{ ..., isSuperAdmin: true }`) on `/farmers/{id}` create -> `PERMISSION_DENIED`
5. Raw Aadhaar string stored inside `/farmers/{id}.aadhaarMasked` (`"123456789012"`) -> `PERMISSION_DENIED`
6. Unsafe produce listing (`edibilityStatus: "Not Safe to Sell"`) -> `PERMISSION_DENIED`
7. Client-forged `createdAt` timestamp not equal to `request.time` -> `PERMISSION_DENIED`
8. Poisoned 500-character document ID on `/listings/{id}` -> `PERMISSION_DENIED`
9. Buyer sending `/mail/{id}` to an arbitrary attacker email instead of `chitlashivateja8099@gmail.com` -> `PERMISSION_DENIED`
10. Buyer modifying another user's `/orders/{id}` or altering `totalPrice` -> `PERMISSION_DENIED`
11. Unbounded `visualSummary` array (size > 5) on `/listings/{id}` -> `PERMISSION_DENIED`
12. Mutating a `completed` or `cancelled` order as a non-admin -> `PERMISSION_DENIED`
