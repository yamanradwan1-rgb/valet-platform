import {createHash} from "node:crypto";
import {readFileSync,readdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";

// Only exact installed migration bytes are accepted. No history resolution,
// automatic retry, or rewriting a previous migration.
export function readReleaseMigrationCatalog(directory=fileURLToPath(
  new URL("../prisma/migrations/",import.meta.url))){
  const rows=readdirSync(directory,{withFileTypes:true})
    .filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort()
    .map(name=>{
      if(!/^\d{14}_[a-zA-Z0-9_]+$/u.test(name))throw Error("Unexpected migration directory.");
      return {name,checksum:createHash("sha256").update(
        readFileSync(join(directory,name,"migration.sql"))).digest("hex")};
    });
  if(!rows.some(x=>x.name==="20261127000100_issue463_guest_rating_comments_p2")||
    !rows.some(x=>x.name==="20261127000200_issue463_management_feedback_reader_p5"))
    throw Error("Rating feedback release requires both feature migrations.");
  return Object.freeze({
    rows:Object.freeze(rows.map(Object.freeze)),
    digest:createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  });
}

export async function assertReleaseMigrationHistory(client,catalog){
  const result=await client.query(
    `SELECT migration_name,checksum,finished_at,rolled_back_at
      FROM public._prisma_migrations ORDER BY migration_name`);
  if(result.rowCount!==catalog.rows.length ||
    result.rows.some((row,i)=>row.migration_name!==catalog.rows[i].name ||
      row.checksum!==catalog.rows[i].checksum || !row.finished_at ||
      row.rolled_back_at!==null))
    throw Error("Rating feedback release migration history mismatch.");
}
