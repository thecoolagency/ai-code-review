# TCA Patchwatch

> Reviews pull requests through an OpenAI-compatible API with your own key, and posts inline comments

When a pull request is opened or updated, the bot fetches the diff of each
changed file, asks the configured OpenAI-compatible API for a brief review,
and posts the response as a review comment on the pull request.

## Install

Install: [apps/codereview-ai-tca](https://github.com/apps/codereview-ai-tca)

### Configuration

Each installation can bring its own OpenAI API key, and on a multi-tenant
deployment must. After installing, open the
App's settings page (`/api/settings` on the deployment, linked from the
comment the bot leaves when no key is set), sign in with GitHub, and paste
your key. You can also set a maximum diff size and a list of paths to skip
there.

The key is encrypted at rest in the App's database, is never displayed again
by the App, and is deleted from the live database when GitHub's uninstall
webhook is processed successfully — see
[what that guarantees](#what-uninstalling-guarantees), which is less than it
sounds if the database is unreachable at that moment. An installation on a personal
account is configurable by that account's owner; an organization's is
configurable only by its owners, checked against GitHub's membership API
(`role: admin`, which is what that API calls an owner).

If you use the **GitHub Action** rather than the App, there is no settings
page: set `OPENAI_API_KEY` as an Actions secret and pass it through `env`.
`GITHUB_TOKEN` is required too — the Action reads the event and posts its
comments with it — and the job needs permission to write pull requests:

```yaml
name: review
on: pull_request

jobs:
  review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      # Pin to a commit SHA, not a branch: this step is handed your OpenAI key
      # and a write-scoped token, and @main is whatever landed there last.
      - uses: thecoolagency/ai-code-review@<commit-sha>
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

Pull requests from forks will not get a review this way: GitHub withholds
repository secrets from `pull_request` runs on forks, so `OPENAI_API_KEY` is
not there to use. Do not reach for `pull_request_target` to get around it —
that event runs with a write-scoped token in the base repository's context,
and pairing it with a fork's code is how workflows get compromised.

### Start using

After `git push` updates the pull request, the bot will re-review the changed
files.

## Environment variables

### Review behaviour

All optional. For the App these are deployment-wide defaults; an
installation's own settings take precedence over `MAX_PATCH_LENGTH` and
`IGNORE`.

| Variable              | Description                                                                                                                                           | Default                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `OPENAI_API_ENDPOINT` | OpenAI-compatible API base URL. Any provider implementing `/chat/completions` works. **Receives every installation's decrypted API key — see below.** | `https://api.openai.com/v1`     |
| `MODEL`               | Model used for reviews. Any model the endpoint serves; set it to whatever is current for you, e.g. `gpt-5.6-luna` to cut cost.                        | `gpt-5.6-terra`                 |
| `PROMPT`              | Custom review prompt prepended to each patch.                                                                                                         | A brief code-review instruction |
| `LANGUAGE`            | Natural language the review should be written in (e.g. `Chinese`, `French`).                                                                          | Model default (English)         |
| `temperature`         | Sampling temperature passed to the model (`0` is allowed).                                                                                            | `1`                             |
| `top_p`               | Nucleus sampling parameter (`0` is allowed).                                                                                                          | `1`                             |
| `max_tokens`          | Maximum tokens in the model response.                                                                                                                 | Model default                   |
| `MAX_PATCH_LENGTH`    | Skip files whose patch exceeds this many characters. `unlimited`, `none`, `off` or `infinity` removes the cap entirely.                               | `100000`                        |
| `IGNORE`              | Newline-separated list of paths to skip, matched at any depth — see below. Setting it **replaces** the built-in default; `none` skips nothing.        | A built-in list — see below     |
| `TARGET_LABEL`        | If set, only review pull requests carrying this label.                                                                                                | —                               |
| `OPENAI_TIMEOUT_MS`   | Per-request timeout. Files are reviewed sequentially, so a hung request stalls the whole run.                                                         | `120000`                        |
| `OPENAI_MAX_RETRIES`  | Retries for failed API requests.                                                                                                                      | `2`                             |

#### What `IGNORE` matches

Each line is compared against the file's path as GitHub reports it in the
pull request: repository-relative, forward-slash separated, and
case-sensitive. Blank lines are dropped and each line is trimmed, so a list
pasted with Windows line endings works.

It is not a glob. A line names a literal file or, with a trailing `/`, a
directory — and it matches **at any depth**:

```
action/
package-lock.json
```

`action/` skips `action/index.cjs`, `action/src/bot.d.ts` and also
`packages/web/action/index.cjs`; `package-lock.json` skips the one at the root
and `frontend/package-lock.json`.

Matching is on path segments, not substrings, so `dist/` does not catch
`distribution/notes.ts` or `mydist/app.js`, and `package-lock.json` does not
catch `my-package-lock.json`.

To name the top-level directory only, prefix the entry with `/`:

```
/dist/
```

That skips `dist/app.js` and leaves `packages/web/dist/app.js` to be reviewed.
No path in a repository begins with `/`, so this form cannot collide with a
real one.

A renamed file is matched on its new path, since that is the one GitHub
reports.

#### The built-in default

With nothing configured — no `IGNORE` and no list saved in an installation's
settings — these are skipped:

```
node_modules/
dist/
build/
vendor/
coverage/
.next/
package-lock.json
yarn.lock
pnpm-lock.yaml
```

These are common generated and dependency paths rather than strictly
generated output — `vendor/` in particular often holds deliberately committed
dependencies. Reviewing any of them is a poor use of the budget: they are
large enough to crowd out the real changes, they are not written by hand so a
finding in them is not actionable, and most are replaced wholesale by the next
build. This repository watched the App review its own 7.8 MB committed bundle
and post findings about it.

These match at any depth, like every other entry, so a monorepo is covered
without naming each workspace: `dist/` skips `packages/web/dist/app.js` as
well as `dist/app.js`. Earlier versions anchored entries to the repository
root, which meant the default skipped nothing at all in exactly the
repositories where committed build output is most expensive.

#### Precedence

An installation's saved list wins; then `IGNORE`; then this default. Each
**replaces** the one below it rather than adding to it, so an installation
that wants its generated output reviewed can have it, and saving an empty
list still means "skip nothing".

The settings page pre-fills its ignore box with this list when an
installation has stored nothing, so what will be skipped is visible there
rather than only here. Saving then records it explicitly, and emptying the
box means "skip nothing" — unambiguously, since the box is never empty
merely because nothing was configured.

To review everything from a deployment-wide variable, set `IGNORE` to `none`,
`off` or `nothing`. Each of those completes "ignore ___", so it reads the way
it behaves.

`IGNORE` and `MAX_PATCH_LENGTH` do not share a sentinel vocabulary. They
overlap on `none` and `off`, but `MAX_PATCH_LENGTH` also accepts `unlimited`
and `infinity`, which are not meaningful for a path list. Both compare
case-insensitively and ignore surrounding whitespace.

A spelled-out value is needed because an empty or whitespace-only `IGNORE`
cannot be told apart from an unset one, and a variable that failed to
interpolate should not silently disable the default. In the settings page,
saving an empty list says the same thing.

Note that `none/` — with a trailing slash — is a directory called `none`, not
the sentinel.

Paths specific to one project, such as this repository's own `action/`, belong
in that project's settings rather than in the default.

### Privacy and support

A deployment serves its own policy pages, so they are deployed with the code
they describe:

| Page | Path |
| ---- | ---- |
| Privacy policy | `/api/privacy` |
| Support | `/api/support` |

Both are public and need no sign-in, because a GitHub Marketplace listing
requires reachable privacy and support URLs — and because someone who cannot
sign in is exactly the person most likely to need the support page. The
listing copy itself is in [`docs/marketplace-listing.md`](docs/marketplace-listing.md).

The pages name a support address; a deployment of your own should change it
in `src/policy-pages.ts` to one you actually read.

### Hosting the App

| Variable                                   | Description                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ID`, `PRIVATE_KEY`, `WEBHOOK_SECRET`  | The GitHub App's own credentials, read by Probot.                                                                                                                                                                                                                                                                                                                                               |
| `DATABASE_URL`                             | Postgres holding per-installation settings. Setting this puts the deployment in multi-tenant mode. Use the provider's **pooled** connection string.                                                                                                                                                                                                                                             |
| `ENCRYPTION_KEY`                           | 32 random **bytes**, base64 — a 44-character string ending in `=`, not 32 characters. Encrypts stored API keys and the session cookie. Generate with `npm run generate-key`. **Back this up — see below.**                                                                                                                                                                                      |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | The App's OAuth credentials, for signing in to the settings page.                                                                                                                                                                                                                                                                                                                               |
| `APP_BASE_URL`                             | The deployment's public origin, e.g. `https://example.vercel.app`. Used to build the OAuth redirect and to link to the settings page from comments. Inferred from `VERCEL_PROJECT_PRODUCTION_URL` when unset, which is the project's stable production domain. Set it explicitly if the App is reached on a domain that is not that one. **Sign-in only works on this one origin** — see below. |
| `OPENAI_API_KEY`                           | A single shared key. **See the warning below.**                                                                                                                                                                                                                                                                                                                                                 |
| `ALLOW_SHARED_KEY`                         | Set to `true` to permit `OPENAI_API_KEY` even when `DATABASE_URL` is set.                                                                                                                                                                                                                                                                                                                       |
| `GITHUB_API_URL`, `GITHUB_SERVER_URL`      | Point the App at a GitHub Enterprise Server instance.                                                                                                                                                                                                                                                                                                                                           |

> **Do not set `OPENAI_API_KEY` on a multi-tenant deployment.** It would bill
> every installation's reviews to one account. When `DATABASE_URL` is set the
> shared key is refused unless `ALLOW_SHARED_KEY=true`, so the safe
> configuration is simply to leave it unset. Single-tenant deployments and the
> GitHub Action have no `DATABASE_URL` and use it normally.

### What an installation owner can change

The settings page exposes exactly three things, because those are the three
columns the table has: the API key, `max_patch_length` and `ignore_paths`. Each
overrides the deployment's default for that installation.

Everything else is deployment-controlled and cannot be changed by an
installation owner: the model, the prompt, the review language, the API
endpoint, the request timeout and retry count, and the target label. An
installation owner supplies the key and decides which files are worth
reviewing; the operator decides what reviewing means.

Which key an installation is served:

| `DATABASE_URL` | Stored key          | `ALLOW_SHARED_KEY` | What happens                                                               |
| -------------- | ------------------- | ------------------ | -------------------------------------------------------------------------- |
| unset          | —                   | —                  | `OPENAI_API_KEY`. Single-tenant deployments and the Action.                |
| set            | present             | anything           | The installation's own key.                                                |
| set            | absent              | not `true`         | One comment linking to the settings page. `OPENAI_API_KEY` is **ignored**. |
| set            | absent              | `true`             | `OPENAI_API_KEY` — **you are billed for their reviews.**                   |
| set            | cannot be decrypted | anything           | No review. Logged, no comment, and **never** the shared key.               |
| set            | store unreachable   | anything           | No review. Logged, no comment, and **never** the shared key.               |

The last two rows are the point of the design: an installation's reviews are
never billed to the shared key because its own key could not be read.

The same in prose, in order:

1. the key stored for that installation, if any;
2. `OPENAI_API_KEY`, if no store is configured or `ALLOW_SHARED_KEY=true`;
3. otherwise nothing — the bot comments once with a link to the settings page.

A stored key that cannot be read — because the store is unreachable, or
because it was encrypted under a previous `ENCRYPTION_KEY` — is never treated
as absent. The review is abandoned and the failure logged, with no comment and
no fall back to step 2, even where `ALLOW_SHARED_KEY=true` would otherwise
permit it. An installation's reviews are never billed to the shared key
because its own key could not be decrypted.

One key serves one installation. An organization installation has a single
key, used for every repository that installation covers; there is no
per-repository key.

> **`ENCRYPTION_KEY` is durable secret material — keep a backup.** It is not
> derived from anything and is not recoverable. Lose it, or change it, and
> every stored key becomes undecryptable and every signed-in session is
> invalidated: customers are signed out and must re-enter their API keys on the
> settings page. There is no key-version or multi-key rotation path, so
> rotating it is a deliberate reset, not a routine operation. The App fails
> closed rather than reviewing with the wrong key, so the visible symptom is
> reviews stopping, not reviews going to the wrong account.

#### Sign-in only works on the canonical origin

The OAuth state cookie is host-only, and GitHub returns the user to the single
Callback URL registered on the App. A sign-in started on any other hostname —
a Vercel preview, an alternate domain — writes its cookie on that host and
would be sent back to the canonical one, where the cookie does not exist, so
the callback rejects it. `/api/auth/login` detects the mismatch and says so
instead of spending the round trip.

This is a constraint, not a bug to work around: register one Callback URL,
set `APP_BASE_URL` to that origin, and send customers there. Previews cannot
sign in.

#### What encryption does and does not cover

Encryption protects the key at rest in the App's database: someone who reads
the table, a backup, or a stolen dump gets ciphertext, and without
`ENCRYPTION_KEY` that is all they get. It does not hide the key from the
deployment itself. Reviewing a pull request requires the plaintext key, so at
review time the App decrypts it in memory and sends it to whatever
`OPENAI_API_ENDPOINT` points at.

That last part is worth stating plainly to anyone running this for other
people: **a custom `OPENAI_API_ENDPOINT` receives every installation's
decrypted API key.** Point it only at a provider you would hand those keys to
directly, because that is what you are doing.

#### What uninstalling guarantees

A stored key is deleted when the App receives GitHub's uninstall event for that
installation. That removes the live row. It does not reach into database
backups, point-in-time-recovery windows, write-ahead-log archives, read
replicas, or provider snapshots — those are governed by your database
provider's retention policy, and an encrypted key can outlive the deletion
there for as long as that policy says. If you make a deletion promise to
customers, make it one your provider's retention actually supports. If that deletion fails, the App answers 500 so GitHub records the
delivery as failed rather than succeeded.

Be aware of what that does and does not guarantee. **GitHub does not
automatically redeliver failed webhook deliveries.** A failed delivery is kept
for three days, visible under the App's Advanced settings, and can be
redelivered by hand or by a scheduled job calling
`POST /app/hook/deliveries/{delivery_id}/attempts` — but nothing redelivers it
on its own. So if the database is unreachable when someone uninstalls, the row
survives until a redelivery succeeds or something else deletes it. An operator
who takes the deletion promise seriously should run such a job; GitHub
[documents one][redeliver].

[redeliver]: https://docs.github.com/en/webhooks/using-webhooks/automatically-redelivering-failed-deliveries-for-a-github-app-webhook

> **Upgrading:** `MAX_PATCH_LENGTH` now defaults to `100000` characters
> rather than to no limit. A deployment that never set it will start skipping
> files whose patch is larger than that — in practice lockfiles, minified
> bundles and generated code, where a review is worthless and the bill is
> largest, but the change is real and silent. Set
> `MAX_PATCH_LENGTH=unlimited` to keep the old behaviour.

> **Upgrading:** earlier versions also read an `OPENAI_API_KEY` repository
> _Actions variable_ as a fallback. That path is gone — a repository variable
> is readable by anyone who can open the repository's settings, which is the
> wrong place for a credential. Installations that relied on it must set their
> key on the settings page instead.

### Setting it up

1. Create a Postgres database and apply the schema over the provider's
   **direct** (session-mode) connection string, not the pooled one:
   ```sh
   set -euo pipefail
   for f in db/migrations/*.sql; do
     psql -v ON_ERROR_STOP=1 "$DIRECT_DATABASE_URL" -f "$f"
   done
   ```
   `ON_ERROR_STOP=1` is not optional. Without it `psql` reports success after
   a statement fails — it exits 0 and runs the rest of the file — so a broken
   migration looks like a clean setup until something reads the table.
   This applies every migration in order, and re-applying is safe only because
   each one is written to be idempotent. There is no version table, so a
   migration added later must keep that property — or this repository needs a
   real migration runner before it gets one that cannot.
   Providers hand out two connection strings and document the direct one for
   migrations, because a transaction-mode pooler keeps no session state between
   statements. This migration is a single `CREATE TABLE IF NOT EXISTS` and will
   likely survive the pooled string too, but use the direct one as the schema
   grows. On Neon the direct host omits `-pooler`; on Supabase it is port 5432
   rather than the pooler's 6543. The pooled string is what the running App
   wants.
2. Set the variables above on the deployment, with `DATABASE_URL` set to the
   **pooled** string.
3. In the App's settings on GitHub, add `<APP_BASE_URL>/api/auth/callback` as
   a **Callback URL**, and set the webhook URL to
   `<APP_BASE_URL>/api/github/webhooks`.
4. Give the App these repository permissions: **Pull requests: Read & write**,
   **Contents: Read-only**, **Metadata: Read-only**, and subscribe it to the
   **Pull request** event so reviews fire. The `installation` event needs no
   subscription — GitHub
   [delivers it to every App and it cannot be subscribed to manually](https://docs.github.com/en/webhooks/webhook-events-and-payloads#installation)
   — so stored keys are deleted on uninstall without further configuration.
5. Give the App the **Members: Read-only** _organization_ permission. Reviewing
   does not need it; the settings page does. Before storing a key for an
   organization the App asks GitHub whether the signed-in user is an active
   admin of it, and
   [that endpoint requires Members (read)](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps).
   Without the permission GitHub refuses the call and every organization
   installation looks unadministered, so no one can configure a key for one.
   Personal installations are unaffected — they are matched on account id and
   need no organization permission.

6. Check the result before sending anyone to the settings page:

   ```sh
   npm run doctor
   ```

   Run it with the deployment's variables in the environment. It reports
   whether the variables are coherent, whether `ENCRYPTION_KEY` actually
   encrypts and decrypts, whether the database is reachable and carries the
   expected schema, and — if `APP_ID` and `PRIVATE_KEY` are set — whether the
   App's permissions on GitHub include the ones reviewing and the settings
   page need, which installations have yet to accept the Members permission,
   and whether the App is subscribed to the **Pull request** event. It writes
   nothing, and exits non-zero if anything would stop a customer saving a key.

   Two things it cannot check, because GitHub does not expose them over the
   API: the Callback URL and the webhook URL. It prints the exact values those
   must have so they can be compared by eye.

> Adding a permission to an App that is already installed does not take effect
> on its own: GitHub asks each existing installation's owner to approve it, and
> until they do, that installation keeps the old set. Expect to re-approve your
> own installations after step 5.

## How comments are placed

Each review is posted as a review comment anchored to the last line the patch
adds (falling back to the last context line). If a patch has no line on the
right-hand side of the diff to anchor to — a pure deletion — or GitHub rejects
the anchor because the head moved on mid-run, the review is posted as a normal
pull request comment prefixed with the filename instead of being dropped.

## Development

```sh
npm install          # install dependencies
npm run typecheck    # tsc --noEmit
npm test             # run the jest test suite
npm run build        # build the Vercel bundle and the GitHub Action bundle
npm run generate-key # print a value for ENCRYPTION_KEY
```

`npm run test:integration` additionally exercises the settings store and the
settings routes against a real Postgres and a stubbed GitHub. It needs
`DATABASE_URL` (pointing at a database with `db/migrations` applied) and
`ENCRYPTION_KEY`, and skips with a message when they are unset:

```sh
# Point this at a disposable database. A freshly generated key cannot decrypt
# rows written under a different one, and these checks write and delete rows —
# the store check refuses to run unless the database name looks throwaway.
DATABASE_URL=postgres://… ENCRYPTION_KEY=$(npm run --silent generate-key) \
  npm run test:integration
```

The GitHub Action runs the committed bundle at `action/index.cjs`, so
`npm run build` must be re-run and the result committed whenever `src/`
changes.
