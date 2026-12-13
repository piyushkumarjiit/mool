type: added

Updated `@mool/schema` for v3.2 (`Expert.github_username: string | null`, required non-null for `admin`; added `MoolAcceptAttestedV1` and `validateMoolAcceptAttestedV1`) with null guards in `tools/suggestion-to-pr` and `tools/verify-review-gate`, and added relay invite-code authentication and admin endpoints (`relay/src/experts.ts`, `relay/src/auth.ts`, `relay/src/index.ts`) with atomic 60-bit Crockford invite redemption, `admin-bootstrap`, device revocation, and D1 brute-force rate limits.
