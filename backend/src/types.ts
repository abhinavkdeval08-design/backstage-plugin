import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

// Each shape is defined once as a zod schema. The TypeScript type, request
// validation, and the OpenAPI spec are all derived from it.

const nonEmpty = z.string().min(1);

export const FulfillingAutomation = z
  .object({
    tool: z.string(),
    reference: z.string().optional(),
  })
  .openapi('FulfillingAutomation');
export type FulfillingAutomation = z.infer<typeof FulfillingAutomation>;

export const FulfillingResource = z
  .object({
    kind: nonEmpty,
    provider: nonEmpty,
    reference: nonEmpty,
    componentRef: z.string().optional(),
    automation: FulfillingAutomation.optional(),
  })
  .openapi('FulfillingResource');
export type FulfillingResource = z.infer<typeof FulfillingResource>;

export const FulfillmentRecord = z
  .object({
    profileName: nonEmpty,
    profileNamespace: z.string().optional(),
    condition: nonEmpty,
    environment: nonEmpty,
    resources: z.array(FulfillingResource).min(1),
  })
  .openapi('FulfillmentRecord');
export type FulfillmentRecord = z.infer<typeof FulfillmentRecord>;

export const FulfillmentQuery = z.object({
  profileName: z.string().optional(),
  condition: z.string().optional(),
});

export const ErrorResponse = z.object({ error: z.string() }).openapi('Error');