import { z } from "zod";

const amountSchema = z.object({
  value: z.number(),
  currency: z.string(),
});

const postingSchema = z.object({
  account: z.string(),
  amount: amountSchema.nullable(),
  secondary_amount: amountSchema.optional(), // for @ or @@
});

export const transactionSchema = z.object({
  date: z.string(), // ISO date string
  description: z.string(),
  postings: z.array(postingSchema),
});

// formatting fn
export function formatTransaction(
  txn: z.infer<typeof transactionSchema>,
): string {
  const { date, description, postings } = txn;

  const lines: string[] = [];
  lines.push(`${date} * "${description}"`);

  for (const p of postings) {
    const { account, amount, secondary_amount } = p;

    let line = `  ${account.padEnd(30)}`;
    if (amount) {
      line += formatAmount(amount);
      if (secondary_amount) {
        line += ` @@ ${formatAmount(secondary_amount)}`;
      }
    }
    lines.push(line);
  }

  return lines.join("\n");
}

function formatAmount(amt: z.infer<typeof amountSchema>): string {
  return `${amt.value.toFixed(2)} ${amt.currency}`;
}
