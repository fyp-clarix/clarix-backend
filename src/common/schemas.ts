import { z } from 'zod';

// Normalize before validating; Account.email is VarChar(254) and unique on the normalized form.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254))
  .meta({ format: 'email', example: 'member@example.com' });

// Account.displayName is VarChar(100) and must be non-blank after trimming.
export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .meta({ example: 'Aisyah Rahman' });

// E.164 only (Account.phone CHECK); private, so never echo it outside the owner's own views.
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9][0-9]{6,14}$/, 'Phone must be in E.164 format, e.g. +60123456789')
  .meta({ example: '+60123456789' });

// S0 policy: at least 12 characters, no composition rules. The max bounds Argon2 work per request.
export const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .meta({ format: 'password' });

export const csrfTokenSchema = z
  .string()
  .meta({ description: 'Send back as X-CSRF-Token on POST/PUT/PATCH/DELETE' });

// Required reviewer reason; shared by review requests and the ActivityLog.reason column.
export const reviewReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .meta({ example: 'Registration reference checked against the synthetic registry' });

// Goods/service quantities are Decimal(14,3): sent as a string so JSON keeps the exact value.
export const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, 'Quantity must be a non-negative number with at most 3 decimal places')
  .meta({ example: '120.5' });

// A quantity that must be above zero, such as a low-stock alert level.
export const positiveQuantitySchema = quantitySchema
  .refine((value) => /[1-9]/.test(value), 'Quantity must be above 0')
  .meta({ example: '50' });
