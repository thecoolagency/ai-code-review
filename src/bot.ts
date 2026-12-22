import { Context, Probot } from 'probot';

import { Chat } from './chat.js';
import { reviewAnchorLine } from './diff.js';

const OPENAI_API_KEY = 'OPENAI_API_KEY';
const MAX_PATCH_LENGTH = process.env.MAX_PATCH_LENGTH
  ? +process.env.MAX_PATCH_LENGTH
  : Infinity;

const postFallbackComment = (
  context: Context,
  filename: string,
  body: string
) => {
  const repo = context.repo();

  return context.octokit.issues.createComment({
    repo: repo.repo,
    owner: repo.owner,
    issue_number: context.pullRequest().pull_number,
    body: `**\`${filename}\`**\n\n${body}`,
  });
};

export const robot = (app: Probot) => {
  const loadChat = async (context: Context) => {
    if (process.env.OPENAI_API_KEY) {
      return new Chat(process.env.OPENAI_API_KEY);
    }

    const repo = context.repo();

    try {
      const { data } = (await context.octokit.request(
        'GET /repos/{owner}/{repo}/actions/variables/{name}',
        {
          owner: repo.owner,
          repo: repo.repo,
          name: OPENAI_API_KEY,
        }
      )) as any;

      if (!data?.value) {
        return null;
      }

      return new Chat(data.value);
    } catch {
      await context.octokit.issues.createComment({
        repo: repo.repo,
        owner: repo.owner,
        issue_number: context.pullRequest().pull_number,
        body: `Seems you are using me but didn't set OPENAI_API_KEY in Variables/Secrets for this repo. You could follow the [readme](https://github.com/thecoolagency/ChatGPT-CodeReview) for more information.`,
      });
      return null;
    }
  };

  app.on(
    [
      'pull_request.opened',
      // A reopen carries no new commit, so without this nothing would ever
      // fire for it. ready_for_review matters because a pull request opened
      // as a draft is rejected by the draft check below, and the only other
      // event it would get is synchronize — meaning a draft marked ready
      // went unreviewed unless someone happened to push again.
      'pull_request.reopened',
      'pull_request.ready_for_review',
      'pull_request.synchronize',
    ],
    async (context) => {
      const repo = context.repo();
      const chat = await loadChat(context);

      if (!chat) {
        console.log('Chat initialized failed');
        return 'no chat';
      }

      const pull_request = context.payload.pull_request;

      if (
        pull_request.state === 'closed' ||
        pull_request.locked ||
        pull_request.draft
      ) {
        console.log('invalid event payload');
        return 'invalid event payload';
      }

      const target_label = process.env.TARGET_LABEL;
      if (
        target_label &&
        (!pull_request.labels?.length ||
          pull_request.labels.every((label) => label.name !== target_label))
      ) {
        console.log('no target label attached');
        return 'no target label attached';
      }

      const data = await context.octokit.repos.compareCommits({
        owner: repo.owner,
        repo: repo.repo,
        base: context.payload.pull_request.base.sha,
        head: context.payload.pull_request.head.sha,
      });

      let { files: changedFiles, commits } = data.data;

      if (context.payload.action === 'synchronize' && commits.length >= 2) {
        const {
          data: { files },
        } = await context.octokit.repos.compareCommits({
          owner: repo.owner,
          repo: repo.repo,
          base: commits[commits.length - 2].sha,
          head: commits[commits.length - 1].sha,
        });

        const filesNames = files?.map((file) => file.filename) || [];
        changedFiles = changedFiles?.filter((file) =>
          filesNames.includes(file.filename)
        );
      }

      const ignoreList = (process.env.IGNORE || process.env.ignore || '')
        .split('\n')
        .filter((v) => v !== '');

      changedFiles = changedFiles?.filter(
        (file) => !ignoreList.includes(file.filename)
      );

      if (!changedFiles?.length) {
        console.log('no change found');
        return 'no change';
      }

      console.time('gpt cost');

      for (let i = 0; i < changedFiles.length; i++) {
        const file = changedFiles[i];
        const patch = file.patch || '';

        if (file.status !== 'modified' && file.status !== 'added') {
          continue;
        }

        if (!patch || patch.length > MAX_PATCH_LENGTH) {
          console.log(
            `${file.filename} skipped because its diff is too large`
          );
          continue;
        }
        try {
          const res = await chat?.codeReview(patch);

          if (!res) {
            continue;
          }

          const line = reviewAnchorLine(patch);

          if (line === null) {
            await postFallbackComment(context, file.filename, res);
            continue;
          }

          try {
            await context.octokit.pulls.createReviewComment({
              repo: repo.repo,
              owner: repo.owner,
              pull_number: context.pullRequest().pull_number,
              commit_id: context.payload.pull_request.head.sha,
              path: file.filename,
              body: res,
              line,
              side: 'RIGHT',
            });
          } catch (e) {
            // An anchored comment can still be rejected (for example when the
            // head moved on between the compare and the write). Falling back
            // to a plain PR comment keeps the review rather than dropping it.
            console.error(
              `anchored comment for ${file.filename} failed, falling back`,
              e
            );
            await postFallbackComment(context, file.filename, res);
          }
        } catch (e) {
          console.error(`review ${file.filename} failed`, e);
        }
      }

      console.timeEnd('gpt cost');
      console.info(
        'successfully reviewed',
        context.payload.pull_request.html_url
      );

      return 'success';
    }
  );
};
