import { z } from 'zod';
import { OpenTaskError } from '../shared/errors.js';

/** What an agent needs to know before it starts. Every field is optional on purpose. */
export const ContractSchema = z.object({
  objective: z.string().optional(),
  scope: z
    .object({
      files: z.array(z.string()).default([]),
      notes: z.string().optional(),
    })
    .default({ files: [] }),
  inputs: z.array(z.string()).default([]),
  outputs: z.array(z.string()).default([]),
  constraints: z.array(z.string()).default([]),
  interfaces: z.array(z.string()).default([]),
  acceptance: z.array(z.string()).default([]),
  notes: z.string().optional(),
});

export type Contract = z.infer<typeof ContractSchema>;

export function parseContract(input: unknown): Contract {
  const result = ContractSchema.safeParse(input);
  if (!result.success) {
    throw new OpenTaskError('E_INVALID_INPUT', 'the task contract is not valid', {
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}
