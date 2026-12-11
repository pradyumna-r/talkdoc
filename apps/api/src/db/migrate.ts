import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./index.ts";

// Runs on every deploy (Railway pre-deploy command), before the new code serves traffic.
await db.execute("CREATE EXTENSION IF NOT EXISTS vector");
await migrate(db, { migrationsFolder: new URL("../../drizzle", import.meta.url).pathname });
await pool.end();
console.log("migrations applied");
