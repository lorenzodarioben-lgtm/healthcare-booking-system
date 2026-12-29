// Runs work on one dedicated connection. A checked-out client reports a lost connection
// through an "error" event as well as the failed query, and an unhandled one would end
// the process, so it is observed here and the broken client is discarded, not reused.
async function withClient(pool, work) {
  const client = await pool.connect();
  let broken = null;
  const onError = (error) => { broken = error; };
  client.on?.("error", onError);
  try {
    return await work(client, (error) => { broken = error; });
  } finally {
    client.removeListener?.("error", onError);
    client.release(broken || undefined);
  }
}

async function withTransaction(pool, work) {
  return withClient(pool, async (client, discard) => {
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(discard);
      throw error;
    }
  });
}

module.exports = { withClient, withTransaction };
