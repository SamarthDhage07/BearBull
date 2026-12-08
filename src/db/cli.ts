import "dotenv/config";
import { applyMigrations, ensureDatabaseExists } from "./migrate";
import { disposePool } from "./pool";
import { seedAll } from "./seed";

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "migrate";
  const createDb = args.includes("--create-db");

  try {
    if (cmd === "migrate") {
      if (createDb) {
        await ensureDatabaseExists();
      }
      const applied = await applyMigrations({ maxPrefix: "007" });
      console.log("Applied migrations:", applied.length > 0 ? applied.join(", ") : "none (up to date)");
    } else if (cmd === "seed") {
      const res = await seedAll({ createDb });
      console.log("Seed complete:", res);
    } else {
      console.error(`Unknown command: ${cmd}. Use 'migrate' or 'seed'.`);
      process.exitCode = 1;
    }
  } finally {
    await disposePool();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
