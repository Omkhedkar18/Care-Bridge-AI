import { z } from 'zod';
export const emailSchema = z.string().email().max(254).transform(v => v.toLowerCase());
export const authSchema = z.object({ name: z.string().trim().min(2).max(100).optional(), email: emailSchema, password: z.string().min(6).max(128), role: z.enum(['patient', 'clinic']).optional(), phone: z.string().trim().max(30).optional() });
export const reminderSchema = z.object({ title: z.string().trim().min(2).max(120), type: z.enum(['medication','appointment','routine','care']).default('routine'), scheduledAt: z.string().datetime(), recurrence: z.enum(['once','daily','weekly']).default('once'), timezone: z.string().max(80).default('Asia/Kolkata') });
export const appointmentSchema = z.object({ clinicId: z.string().regex(/^[0-9a-f]{24}$/i), date: z.string().datetime(), reason: z.string().trim().min(5).max(1000) });
export const coordsSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().int().min(1000).max(25000).default(8000)
});
