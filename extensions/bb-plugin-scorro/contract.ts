import { z } from "zod";

export const ticket = z.string().regex(/^[a-f0-9]{48}$/);
export const response = z.object({ v: z.literal(1), ticket, text: z.string().max(4194304) });
export const hostContract = { redeem: { input: z.strictObject({ ticket }), output: response } };
export const contract = {
  redeem: { input: z.strictObject({ ticket, hostId: z.string().min(1).max(256) }), output: response },
};
