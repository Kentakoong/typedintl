---
"@typedintl/cli": minor
---

Generated Go and Python describe each code's params and vendor fields in the registry: `Meta.Params` (`[]ParamSpec`) / `Meta.params` (`tuple[ParamSpec, ...]`) with each param's name, type, enum, optional flag and nested `of` / `fields`, and `Meta.Extensions` (`map[string]json.RawMessage`) / `Meta.extensions` with the code's `x-*` fields as JSON. The generated files change for every registry:

- Go: the contract header value is the exported `ContractHeader` constant (it was the unexported `contractHeader`), and the param wire types (`Money`, `DateTime`, `Date`, `Bytes`, ...) are declared before the problem runtime in `problem.go`.
- Python: the header value is the public `CONTRACT_HEADER` (it was `_CONTRACT_HEADER`), and `ParamSpec` and `MoneyWire` come before the runtime.
- Go identifiers keep more initialisms upper case: those of Go's lint lists that were missing (AMQP, DB, GID, LHS, RHS, RTP, SIP, TS, XMPP) and common API words (AI, CSV, CVC, FX, MFA, OS, OTP, PDF, QR, SMS, TOTP, VAT). The plural of an initialism is the initialism and a lower-case `s` (`user_ids` gives `UserIDs`, `urls` gives `URLs`). This renames generated identifiers that contain them, for example `CodeAuthOtpExpired` becomes `CodeAuthOTPExpired`, a param `smsCode` becomes the field `SMSCode` and a param `userIds` becomes `UserIDs`; update the call sites when you regenerate. Two names that now spell the same (`auth.t_s` and `auth.ts`) get a numeric suffix on the second (`CodeAuthTS2`).

Every consumer's `contract check` reports the generated Go and Python files stale after upgrading: run `typedintl contract pull` once. The wire output is unchanged.
