import { errorMessages } from "@typedintl/core/errors";
import { registry } from "../../registry";

export const errors = errorMessages(
  registry,
  "icu",
)({
  auth: { email_taken: { message: "{email} ลงทะเบียนแล้ว" } },
  generic: { client: "ลองอีกครั้ง", server: "เกิดข้อผิดพลาด", network: "ออฟไลน์" },
  support: "รหัสข้อผิดพลาด: {id}",
});
