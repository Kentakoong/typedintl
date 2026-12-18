import { defineMessages } from "@typedintl/core";

export default defineMessages({
  title: "Welcome back, {name}",
  subtitle: "Your store at a glance.",
  inbox: "{count, plural, =0 {No new messages} one {# new message} other {# new messages}}",
  terms: "By continuing you accept the <link>terms of service</link>.",
  actions: { add: "Add a message", clear: "Clear" },
});
