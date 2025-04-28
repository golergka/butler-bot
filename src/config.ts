import { thrw } from "thrw";

const readValue = (key: string): string =>
    process.env[key] ?? thrw(new Error(`Missing environment variable: ${key}`));

export default {
    telegrabBotToken: readValue('TELEGRAM_BOT_TOKEN'),
    repoPath: readValue('REPO_PATH'),
} as const;