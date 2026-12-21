---
"@typedintl/cli": minor
---

Generated Go and Python describe each code's params and vendor fields in the registry: `Meta.Params` (`[]ParamSpec`) / `Meta.params` (`tuple[ParamSpec, ...]`) with each param's name, type, enum, optional flag and nested `of` / `fields`, and `Meta.Extensions` (`map[string]json.RawMessage`) / `Meta.extensions` with the code's `x-*` fields as JSON. The generated files change for every registry:

- Go: the contract header value is the exported `ContractHeader` constant (it was the unexported `contractHeader`), and the param wire types (`Money`, `DateTime`, `Date`, `Bytes`, ...) are declared before the problem runtime in `problem.go`.
- Python: the header value is the public `CONTRACT_HEADER` (it was `_CONTRACT_HEADER`), and `ParamSpec` and `MoneyWire` come before the runtime.
- Go identifiers keep more initialisms upper case, as Go's linters expect: AI, AMQP, CSV, DB, GID, LHS, MFA, OS, OTP, PDF, RHS, RTP, SIP, SMS, TOTP, TS and XMPP. This renames generated identifiers that contain them, for example `CodeAuthOtpExpired` becomes `CodeAuthOTPExpired` and a param `smsCode` becomes the field `SMSCode`; update the call sites when you regenerate.
