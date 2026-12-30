import { Probot } from 'probot';
import { DEFAULT_IGNORE_LIST } from './ignore-defaults.js';
/**
 * The list in force for an installation, given whatever it has stored.
 *
 * Kept as one function because the precedence is the whole point and was
 * previously spread across the call site: a stored list wins, then IGNORE,
 * then the built-in default. Only the last step is new.
 */
export { DEFAULT_IGNORE_LIST };
export declare const robot: (app: Probot) => void;
