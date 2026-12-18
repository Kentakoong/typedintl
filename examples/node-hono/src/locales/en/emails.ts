import { defineMessages } from "@typedintl/core";

// Text for emails lives in its own namespace: translators see it as one unit, and it is
// only read by the code that renders mail.
export default defineMessages({
  welcome: {
    subject: "Welcome to Typed Shop, {name}",
    body: "Hi {name},\n\nYour account is ready and we added {credits, plural, one {# credit} other {# credits}} to it.",
    signature: "The Typed Shop team",
  },
});
