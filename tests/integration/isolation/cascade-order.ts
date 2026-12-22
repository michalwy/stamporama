// The order in which one `DELETE` works its way through a database (#3551).
//
// PostgreSQL runs the cascades of a deleted row in the order of the names of its triggers, and those of a
// foreign key end in a number: `RI_ConstraintTrigger_a_99874`. The number comes from a counter of the whole
// server, so it grows with every database a run of the tests makes, and names are compared as text. When it
// gets a digit more while a database is being made, `…_100021` comes before `…_99874` there, and the tables
// that were made last are emptied first. A test that cleans up with one plain `DELETE` of its collection is
// then refused, in that database and in no other, which reads as a test that fails now and then.
//
// The app itself does not rest on that order (`deletion-order.test.ts`).
import { Client } from "pg";

/** Make a database with `create`, and once more if the numbers got longer on the way. */
export async function createWithCascadesInOrder(
  server: Client,
  /** Quoted, as SQL wants it. */
  database: string,
  url: string,
  create: () => Promise<void>
): Promise<void> {
  await create();
  if (await cascadesInOrder(url)) return;
  await server.query(`drop database ${database} with (force)`);
  await create();
}

async function cascadesInOrder(url: string): Promise<boolean> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ same: boolean }>(
      `select count(distinct length(tgname)) = 1 as same from pg_trigger where tgname like 'RI\\_ConstraintTrigger\\_a\\_%'`
    );
    return rows[0]!.same;
  } finally {
    await client.end();
  }
}
