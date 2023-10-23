# CodeReview BOT

> A code review robot powered by ChatGPT

## Install

Install: [apps/codereview-ai-tca](https://github.com/apps/codereview-ai-tca);

### Configuration

1. Go to the repo homepage which you want integrate this bot
2. click `settings`
3. click `actions` under `secrets and variables`
4. Change to `Variables` tab, create a new variable `OPENAI_API_KEY` with the value of your open api key (For Github Action integration, set it in secrets)

### Start using

After `git push` update the pull request, the app bot will re-review the changed files