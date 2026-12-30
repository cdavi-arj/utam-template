// One HTTP request, run in its own process because factories are synchronous. The token comes
// through stdin, so it is never in an argument, an environment variable or a file.
async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { url, method, token, payload, timeout } = JSON.parse(input);
  const response = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json',
      // Assignment rules run by default in REST, and never did for this data.
      ...(payload ? { 'Content-Type': 'application/json', 'Sforce-Auto-Assign': 'FALSE' } : {}) },
    ...(payload ? { body: JSON.stringify(payload) } : {}) });
  process.stdout.write(JSON.stringify({ status: response.status, text: await response.text() }));
}
// The reason is not printed: it could quote the request.
main().catch(() => { process.exitCode = 1; });
