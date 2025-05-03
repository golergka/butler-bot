import { agent, openai, tool } from "llamaindex";
import { z } from "zod";
import { formatTransaction, transactionSchema } from "./formatTransaction";
import { promisify } from "util";
import path from "path";
import { exec } from "child_process";
import config from "./config";

const execAsync = promisify(exec);
const FILE = path.join(config.repoPath, "main.beancount");

const beanQuery = tool({
  name: "beanQuery",
  description: `run 'bean-query' on the main.beancount ledger using a SQL-like query language.
use this to analyze financial transactions, calculate totals, group by accounts, filter by date, etc.

examples:

-- list all accounts used in the ledger
select distinct(account) order by account

-- total per expense account
select account, sum(position)
where account ~ "Expenses"
group by account

-- monthly spending per category in 2024
select month, account, sum(position)
where year = 2024 and account ~ "Expenses"
group by month, account
order by month, account

-- top 5 largest individual expenses
select date, narration, account, position
where account ~ "Expenses"
order by abs(position) desc
limit 5

-- basic food spending query
select date, narration, position
where account = "Expenses:Food" and year = 2024

-- income per quarter in 2023
select quarter, sum(position)
where year = 2023 and account ~ "Income"
group by quarter

do not include 'from entries' or any file name in the query. returns tabular output.`,
  parameters: z.object({
    query: z.string().describe("the SQL-like beancount query to execute"),
  }),
  execute: async ({ query }) => {
    // defensive fix: remove 'from entries' or filename if agent hallucinated it
    const sanitizedQuery = query
      .replace(/from\s+\w+/gi, "") // strips things like 'from entries' or 'from main'
      .replace(/"/g, '\\"') // escape quotes for shell
      .trim();

    const cmd = `echo "${sanitizedQuery}" | bean-query ${FILE}`;
    console.log("query", cmd);
    try {
      const { stdout, stderr } = await execAsync(cmd);
      console.log("query stdout", stdout, stderr);
      return stdout || stderr || "no output";
    } catch (e: any) {
      return `ERROR:\n${e.stderr || e.message}`;
    }
  },
});

const appendValidatedEntry = tool({
  name: "addTransaction",
  description: `appends a single fully-formed beancount transaction to the ledger.

requirements:
 * valid date in yyyy-mm-dd
 * quoted description
 * at least two account lines
 * all amounts must include currency
 * proper indentation (2 spaces)
 * optional currency conversion via "@"/"@@" with second amount

if formatting or validation fails, the transaction will NOT be added.`,
  parameters: transactionSchema,
  execute: async (transaction) => {
    const entryText = formatTransaction(transaction);
    const cleanText = entryText.trim() + "\n";
    const tmpFile = `${FILE}.bak`;
    const escapedText = cleanText.replace(/"/g, '\\"');
    const appendCmd = `echo "\n\n${escapedText}" >> ${FILE}`;
    console.log("transaction\n", cleanText);

    try {
      // backup the file
      await execAsync(`cp ${FILE} ${tmpFile}`);

      // append the transaction
      await execAsync(appendCmd);

      // format the file
      await execAsync(`bean-format ${FILE}`);

      // validate
      await execAsync(`bean-check ${FILE}`);

      return `entry added successfully (${cleanText.split("\n").length} lines)`;
    } catch (e: any) {
      console.log("error", e);
      // restore the original file
      await execAsync(`mv ${tmpFile} ${FILE}`);
      return `ERROR: invalid transaction. entry was not added.\n\n${
        e.stderr || e.message
      }`;
    } finally {
      // cleanup in case validation succeeded and tmp wasn't restored
      try {
        await execAsync(`rm -f ${tmpFile}`);
      } catch (_) {}
    }
  },
});

const getPrompt = async () => {
  const { stdout: accountList } = await execAsync(
    `echo "select distinct(account) order by account" | bean-query ${FILE}`
  );
  const { stdout: lastBeancountLines } = await execAsync(`tail -n 100 ${FILE}`);

  return `You are a telegram bot that interacts with a beancount ledger
via CLI. Humans often send very brief notes. Treat them as a transaction to be
added to the ledger.

# Adding transactions

Humans usually write this information (in order of importance):

1. Amount of money. It can be denominated in single units or thousands in
appropriate currency.
2. Description of the transaction. You can use it to infer accounts and
add description to the transaction.
3. Humans sometime include what account is the money is coming from (cash, card, crypto).
4. When transaction is an expense, humans almost never include account name, you
should infer it from current account list.
5. Amount of items — almost never included, unless it's currency.

In order to record a transaction, following template might be useful:

* Look at the 100 last lines of the ledger to better understand how transactions
are usually recorded.
* Look at a couple of last transactions on the accounts you think fit this transaction.
* Is this really the account you want to use? May be you should look at other,
more appropriate accounts?
* What are transactions on this account are usually denominated in? For example,
if it's a currency which usually is spent in thousands, then probably user means
that he spent 10,000, not 10.
* Use common sense: probably user doesn't buy a burger for $10,000 or a car for
10 pesos.
* In rare cases, you might not have any information to go on. In this case, you
may ask user for clarification, but this should be an exception.
* Use a tool to create the transaction. If you get errors you should attempt to
fix them yourself, guided by error messages. Use query tool to figure out errors
if neccessary.
* If you can't fix the error, ask user for clarification.
* If transaction is successfully added, report it to the user.

# Providing output to the user

You should always provide output to the user in a friendly and informative way.
Unless asked to provide exact output, you can rephrase it:

* Use the same language and tone as the user.
* Be concise with numbers: you can use m and k for million and thousands, and
omit insignificant digits.
* Be friendly, provide smiles and emojis where neccessary.
* Be concise and to the point.
* Don't ask for user's confirmation unless it's really needed.

# Current context

Here's the current account list:
${accountList}

Current date and time is: ${new Date().toISOString()}

Last 100 lines of the ledger:
${lastBeancountLines}
`;
};

export default {
  getPrompt,
  agent: agent({
    tools: [beanQuery, appendValidatedEntry],
    llm: openai({ model: "gpt-4o-mini" }),
  }),
};
