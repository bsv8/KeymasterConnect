# Release notes

TypeScript and Go share version 0.8.0. The wire version remains v1. Business packets use `{ message, payloads }` with ArrayBuffer attachments. A single `payment.pay` publishes a MAP v1 record. Go services can verify envelopes with `github.com/bsv8/KeymasterConnect/go@v0.8.0`.

After a disconnect or page refresh, apps that open the wallet must log in again. Wallet-launched apps must be reopened from the wallet. The SDK stores no recovery credentials, reconnects nothing automatically, and never replays business requests. On pagehide the client best-effort sends an unload notification bound to the current binding so the wallet can retire the stale runtime connection, then cleans local listeners, timers and waiters without waiting for a reply. Long-term application permissions are managed separately by the wallet. Closing a tab cannot undo signing or broadcasting.
