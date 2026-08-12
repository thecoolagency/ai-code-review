# CodeReview BOT

> A code review robot powered by ChatGPT

When a pull request is opened or updated, the bot fetches the diff of each
changed file, asks the OpenAI API for a brief review, and posts the response
as a review comment on the pull request.

## Install

Install: [apps/codereview-ai-tca](https://github.com/apps/codereview-ai-tca)

### Configuration

1. Go to the repo homepage which you want to integrate this bot with
2. Click `Settings`
3. Click `Actions` under `Secrets and variables`
4. Change to the `Variables` tab and create a new variable `OPENAI_API_KEY`
   with the value of your OpenAI API key (for the GitHub Action integration,
   set it in `Secrets` instead)

### Start using

After `git push` updates the pull request, the bot will re-review the changed
files.

## Environment variables

All of these are optional and can be set as environment variables (or as
`env` entries when running the GitHub Action):

| Variable | Description | Default |
| --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI API key. If unset, the bot reads the `OPENAI_API_KEY` Actions variable of the target repo. | — |
| `OPENAI_API_ENDPOINT` | OpenAI-compatible API base URL. Any provider implementing `/chat/completions` works. | `https://api.openai.com/v1` |
| `MODEL` | Model used for reviews. The default is the legacy `gpt-4`; setting a current model such as `gpt-4o` or `gpt-4o-mini` is recommended and usually both cheaper and better. | `gpt-4` |
| `PROMPT` | Custom review prompt prepended to each patch. | A brief code-review instruction |
| `LANGUAGE` | Natural language the review should be written in (e.g. `Chinese`, `French`). | Model default (English) |
| `temperature` | Sampling temperature passed to the model (`0` is allowed). | `1` |
| `top_p` | Nucleus sampling parameter (`0` is allowed). | `1` |
| `max_tokens` | Maximum tokens in the model response. | Model default |
| `MAX_PATCH_LENGTH` | Skip files whose patch exceeds this many characters. | Unlimited |
| `IGNORE` | Newline-separated list of file paths to skip. | — |
| `TARGET_LABEL` | If set, only review pull requests carrying this label. | — |
| `OPENAI_TIMEOUT_MS` | Per-request timeout. Files are reviewed sequentially, so a hung request stalls the whole run. | `120000` |
| `OPENAI_MAX_RETRIES` | Retries for failed API requests. | `2` |

## How comments are placed

Each review is posted as a review comment anchored to the last line the patch
adds (falling back to the last context line). If a patch has no line on the
right-hand side of the diff to anchor to — a pure deletion — or GitHub rejects
the anchor because the head moved on mid-run, the review is posted as a normal
pull request comment prefixed with the filename instead of being dropped.

## Development

```sh
npm install       # install dependencies
npm run typecheck # tsc --noEmit
npm test          # run the jest test suite
npm run build     # build the Vercel bundle and the GitHub Action bundle
```

The GitHub Action runs the committed bundle at `action/index.cjs`, so
`npm run build` must be re-run and the result committed whenever `src/`
changes.
