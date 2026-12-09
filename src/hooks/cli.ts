// Capture hook entry point, run by agent CLIs with the edit event as JSON on stdin.
// Contract: print nothing, always exit 0, stay under 50 ms. Record writing lands with its own issue.
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  try {
    JSON.parse(input || '{}');
  } catch {
    // Malformed input must never block the agent.
  }
  process.exit(0);
});
