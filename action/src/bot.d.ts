import { Probot } from 'probot';
/**
 * What to skip when an installation has configured nothing at all.
 *
 * Generated output is the worst thing this bot can spend a review on. It is
 * large, so it consumes the patch budget that real changes need; it is not
 * written by hand, so a finding in it is not actionable; and it changes
 * wholesale with every build, so it dominates the diff. This repository
 * watched the bot review its own 7.8 MB committed bundle and post findings
 * about it, having mistaken a generated file for source.
 *
 * These are directories and lockfiles whose contents are produced by a tool
 * in essentially every ecosystem, so skipping them costs a new installation
 * nothing and saves it the tokens. Anything specific to one project, such as
 * this repository's own `action/`, belongs in that project's settings rather
 * than here.
 *
 * Deliberately NOT applied when a list is configured. An explicit list
 * replaces this one, and a stored empty string still means "ignore nothing",
 * so an installation can always opt out of every entry here.
 */
export declare const DEFAULT_IGNORE_LIST: readonly string[];
export declare const robot: (app: Probot) => void;
