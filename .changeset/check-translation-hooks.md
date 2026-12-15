---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`typedintl check` keeps a hook's namespace through destructuring and `.t`: `const { t } = useTranslations("auth")` and `useTranslations("auth").t("title")` read `auth.title`, as `const t = useTranslations("auth")` already did. They used to read the key from the root, so every key looked unused and every call undefined.

The new config option `translationHooks` names an app's own hooks that take the namespace first, such as `getServerTranslations("pages.home", controller)`. They are read like `useTranslations`.
