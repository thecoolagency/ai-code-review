import { next, rewrite } from '@vercel/edge';

// Where non-webhook traffic is sent. Someone pasting the webhook URL into a
// browser should land on the App's install page rather than an error.
const INSTALL_PAGE = 'https://github.com/apps/codereview-ai-tca';

export const config = {
  matcher: '/api/github/webhooks',
};

export default async function middleware(request: Request) {
  // A genuine delivery is a POST carrying GitHub's event header. Everything
  // else is a browser or a probe.
  //
  // This deliberately does NOT parse the body. The previous version required
  // `before`, `after` and `commits` to be present, which are *push* event
  // fields. src/bot.ts subscribes to pull_request.opened and
  // pull_request.synchronize, and no pull_request payload carries `commits`,
  // so every real delivery was rewritten away and the App reviewed nothing.
  //
  // Matching on the header instead of the body also avoids touching the
  // request stream that Probot needs to verify the x-hub-signature-256 HMAC,
  // and leaves the choice of which events to handle with Probot — so adding a
  // handler in src/bot.ts no longer needs a matching edit here.
  if (request.method !== 'POST' || !request.headers.get('x-github-event')) {
    return rewrite(new URL(INSTALL_PAGE));
  }

  return next();
}
