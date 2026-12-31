# GitHub Marketplace listing

Copy for the listing form, ready to paste, plus the assets and account work
that only a human can do. Field names match the form as GitHub presents it;
character limits are GitHub's and are noted where they bite.

Everything here describes what the App actually does. Nothing in it claims a
benchmark, an accuracy figure or a customer count, because there is no
measurement behind such a claim and a listing that makes one is both wrong
and, under GitHub's listing requirements, rejectable.

---

## Before you can submit

| Requirement | State |
| --- | --- |
| Privacy policy URL | **Done** — `https://www.ai-code-review.dev/api/privacy` |
| Support URL | **Done** — `https://www.ai-code-review.dev/api/support` |
| `support@ai-code-review.dev` mailbox | **Needed** — both pages give this address; it has to receive mail |
| Logo, at least 200×200px | **Needed** |
| Feature card, exactly 965×482px | **Needed** |
| Screenshots, at least 1200px wide | **Needed** — the settings page and a posted review are the two worth showing |
| Terms of service URL | Optional for a free listing; GitHub's standard terms apply if you leave it blank |
| Webhook secured and HTTPS-only | **Done** |
| Published, non-draft App | Check before submitting |

**The App is owned by a personal account.** A free listing can be published
from one. A *paid* listing requires the App to be owned by an organization,
so charging for it later means transferring ownership first — do that before
publishing if you ever intend to charge, because transferring a listed App is
considerably more awkward than transferring an unlisted one.

---

## Listing name

```
Patchwatch
```

## Short description

GitHub shows this in search results and under the name. Keep it under 80
characters; this is 55.

```
AI pull request reviews, on your own key and your rules
```

This deliberately does not say "OpenAI-compatible", though the Action's own
description does. The difference is real: `OPENAI_API_ENDPOINT` is a
deployment-wide variable, so whoever runs the Action in their own workflow
chooses the provider, while a customer of this hosted App cannot — their key
goes wherever this deployment is pointed, which is OpenAI. Advertising
provider choice on the App listing would promise a setting the customer has
no way to reach.

## Categories

- **Primary:** Code review
- **Secondary:** Code quality

## Supported languages

Leave unset. The App reviews a unified diff and is not language-specific, so
naming a few languages would understate it and naming all of them is noise.

## Pricing plan

Free.

---

## Introductory description

The paragraph under the feature card. Two or three sentences.

```
Patchwatch reviews every pull request and leaves inline comments on what it
finds. It runs on your own OpenAI API key, so the cost is yours, transparent,
and capped by limits you set — and your code is never reviewed on someone
else's account.
```

---

## Detailed description

The long body of the listing. Markdown is supported.

```markdown
Patchwatch reads the diff of each pull request and posts its findings as
inline review comments, on the lines they concern.

### Your key, your account

You supply your own OpenAI API key on the App's settings page. Reviews are
billed to your OpenAI account, at whatever rate you already pay, with no
markup and no per-seat fee. The key is encrypted before it is stored, is
never displayed again, and is deleted when you uninstall.

That also means your code is reviewed under your own agreement with OpenAI
rather than through a shared account you cannot see.

### It skips what isn't worth reviewing

Committed build output, vendored dependencies and lockfiles are skipped by
default — `node_modules/`, `dist/`, `build/`, `vendor/`, `coverage/`,
`.next/` and the three common lockfiles — at any depth, so a monorepo is
covered without listing every workspace. Reviewing generated files wastes
your budget and produces findings nobody can act on.

You can replace that list with your own, per installation, and set a maximum
diff size so one enormous file cannot consume a whole request.

### Configuration you can see

One settings page per installation, showing the exclusion list actually in
force rather than a guess at it, and whether a key is set. Organization
installations are configurable by owners only.

### Open source

The App is open source. You can read exactly what it sends, what it stores
and what it deletes, or run your own copy:
https://github.com/thecoolagency/ai-code-review
```

---

## The three feature blocks

GitHub asks for up to three, each a short heading and a sentence or two.

**1 — Reviews that land on the line**

```
Findings are posted as inline review comments on the lines they concern, not
as one summary comment you have to map back onto the diff yourself.
```

**2 — Billed to you, capped by you**

```
Bring your own OpenAI key. No markup, no per-seat pricing, and a diff-size
limit plus an exclusion list so you decide what is worth spending a review on.
```

**3 — Nothing stored that doesn't need to be**

```
One row per installation: your encrypted key and your settings. No code, no
diffs, no review output, no analytics. Deleted when you uninstall.
```

---

## Screenshot captions

1. *The settings page — one card per installation, showing whether a key is
   set and which paths are skipped.*
2. *A review in place — findings posted as inline comments on the lines they
   concern.*

---

## What to say if a reviewer asks about data handling

GitHub's listing review sometimes asks. The short, accurate answer:

> The App stores one row per installation: the installation id, the
> customer's OpenAI API key encrypted with AES-256-GCM, and two settings. It
> stores no repository contents, diffs or review output. Diffs are sent only
> to the OpenAI API, authenticated with the customer's own key, under their
> own OpenAI agreement. There is no analytics or third-party tracking. The
> row, key included, is deleted when the App is uninstalled. All of this is
> stated at /api/privacy and is verifiable in the open-source code.
