/* Administrator reset: sets an account's password without knowing the old one.
   Compiled with the rest of the server; run it on the host:

     node server/reset-password.js someone@example.com 'new password'

   All of that account's sessions are dropped. */
import { config } from "./config";
import { openDatabase } from "./db";
import { usersRepo, sessionsRepo } from "./repositories/users";
import { teamsRepo } from "./repositories/projects";
import { eventsRepo } from "./repositories/collab";
import { createAuth } from "./services/auth";
import { now } from "./db";

async function main() {
  const [account, password] = process.argv.slice(2);
  if (!account || !password) {
    process.stderr.write("用法: node server/reset-password.js <账号> <新密码>\n");
    process.exit(2);
  }
  const db = await openDatabase({ databaseUrl: config.databaseUrl, dbPath: config.dbPath });
  const auth = createAuth({
    config,
    users: usersRepo(db),
    sessions: sessionsRepo(db),
    teams: teamsRepo(db),
    events: eventsRepo(db)
  });
  const result = await auth.resetPassword(account, password);
  await db.destroy();
  if ("ok" in result) {
    process.stdout.write("已重设 " + result.account + " 的密码，并让它的所有登录失效。" + "\n");
    process.exit(0);
  }
  process.stderr.write((result.message || "重设失败") + "\n");
  process.exit(1);
}

void now;
main().catch((error) => {
  process.stderr.write("重设失败: " + ((error && error.stack) || error) + "\n");
  process.exit(1);
});
