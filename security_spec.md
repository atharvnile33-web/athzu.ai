# ATHZ × SAKHI AI — Security Specification (Phase 0)

## 1. Data Invariants
1. Every document inside `/users/{userId}` and all subcollections (`settings`, `conversations`, `memories`, `tasks`, `documents`, `autonomousTasks`, `auditLog`) belongs strictly to the verified Google account whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. Subcollection documents cannot be created unless the parent `/users/{userId}` account exists (`exists()` check on single-document `create`).
3. `ownerId`, `uid`, `id`, and `createdAt` fields are strictly immutable after document creation.
4. All server timestamps (`createdAt` on create, `updatedAt` on create/update) must equal `request.time`.
5. Terminal statuses on autonomous tasks (`completed`, `cancelled`, `failed`) lock against subsequent modifications.
6. Audit log records are append-only (`update` and `delete` denied).
7. Every string and array enforces hard upper-bound sizes to prevent resource-exhaustion / shadow-payload attacks.

## 2. Adversarial "Dirty Dozen" Test Payloads (Expected: PERMISSION_DENIED)
1. **Cross-user read**: Signed-in User B tries `get(/users/userA/conversations/conv1)`.
2. **Cross-user list**: Signed-in User B tries `list(/users/userA/memories)` or `list(/users)`.
3. **Identity spoofing on create**: User A tries creating `/users/userA/memories/m1` with `ownerId: "userB"`.
4. **Shadow field injection**: User A sends `isAdmin: true` or `role: "superadmin"` when creating `/users/userA`.
5. **Unverified email write**: Token has `email_verified: false` attempting any write to `/users/userA/...`.
6. **Orphaned subcollection write**: User A attempts writing `/users/userA/tasks/t1` before `/users/userA` exists.
7. **Timestamp forgery**: Client passes `createdAt: Timestamp(2020-01-01)` instead of `request.time`.
8. **Immutable ownerId mutation**: Update attempts changing `ownerId` or `createdAt` on an existing conversation.
9. **Unknown settings key**: Write attempts creating `/users/userA/settings/arbitrary_key`.
10. **Document ID poisoning**: Attempt to write `/users/userA/tasks/..%2Fevil` or a 500-char ID.
11. **Oversized array/string DoS**: Conversation `messages` array exceeds 150 elements or `title` exceeds 200 chars.
12. **Terminal lock bypass / audit tampering**: Client attempts to mutate a `completed` autonomousTask or delete an entry from `auditLog`.
