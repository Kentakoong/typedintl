---
"@typedintl/core": patch
---

The translation mocks read keys relative to what a call names, as the README says: `useTranslations(checkout, "payment.card")("expired")` and `t.scope(checkout, "payment.card")("expired")` echo `expired`, where they echoed `payment.card.expired`. Fixture `messages` and `has` follow the same path, so a fixture for that call is keyed `expired`. A test that mocked `useTranslations("pages.checkout.payment")` passes unedited once `typedintl migrate --to namespaces` has turned it into `useTranslations(checkout, "payment")`. String scopes (`t.scope("form")`) keep their prefix.
