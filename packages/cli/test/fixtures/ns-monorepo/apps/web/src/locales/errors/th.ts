import { errorMessages } from "@typedintl/core/errors";
import { registry } from "../../registry";

export const errors = errorMessages(
  registry,
  "icu",
)({
  auth: { email_taken: { message: "{email} ลงทะเบียนแล้ว" } },
  generic: {
    client: { message: "ลองอีกครั้ง" },
    server: { message: "เกิดข้อผิดพลาด" },
    network: { message: "ออฟไลน์" },
  },
  support: "รหัสข้อผิดพลาด: {id}",
});
