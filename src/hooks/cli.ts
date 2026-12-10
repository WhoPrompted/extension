// Hook entry point. `hook.js` = capture (Claude Code PostToolUse, event as JSON on stdin);
// `hook.js share` = the git pre-commit step (ADR 0003).
// Contract for both: print nothing, always exit 0, never block the agent or the commit.
import { capture } from './capture';
import { share } from './share';

const done = () => process.exit(0);

if (process.argv[2] === 'share') {
  try {
    share();
  } catch {
    // A failed share leaves records in the spool; the next commit retries.
  }
  done();
} else {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    try {
      capture(JSON.parse(input || '{}'));
    } catch {
      // Malformed input or an unwritable spool must never block the agent.
    }
    done();
  });
}
