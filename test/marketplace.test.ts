import fs from 'fs';
import path from 'path';
import nock from 'nock';
import { Probot, ProbotOctokit } from 'probot';
import { robot } from '../src/bot';

const privateKey = fs.readFileSync(
  path.join(__dirname, 'fixtures/mock-cert.pem'),
  'utf-8',
);

/**
 * GitHub requires a Marketplace listing to subscribe to the purchase events so
 * the publisher hears about plan changes and cancellations. These cases pin
 * two things: that the events are actually subscribed to, and that handling
 * one never touches a customer's stored settings.
 */
const marketplacePayload = (action: string) => ({
  action,
  effective_date: '2026-12-31T00:00:00Z',
  sender: { login: 'octocat', id: 1, type: 'User' },
  marketplace_purchase: {
    account: {
      type: 'Organization',
      id: 42,
      login: 'acme-corp',
      organization_billing_email: 'billing@example.com',
    },
    billing_cycle: 'monthly',
    unit_count: 1,
    on_free_trial: false,
    free_trial_ends_on: null,
    next_billing_date: '2027-01-31T00:00:00Z',
    plan: {
      id: 7,
      name: 'Free',
      description: 'Free plan',
      monthly_price_in_cents: 0,
      yearly_price_in_cents: 0,
      price_model: 'FREE',
      has_free_trial: false,
      unit_name: null,
      bullets: [],
    },
  },
});

describe('marketplace purchase events', () => {
  let probot: Probot;
  let info: jest.SpyInstance;

  beforeEach(() => {
    nock.disableNetConnect();
    info = jest.spyOn(console, 'info').mockImplementation(() => undefined);

    probot = new Probot({
      appId: 123,
      privateKey,
      Octokit: ProbotOctokit.defaults({
        retry: { enabled: false },
        throttle: { enabled: false },
      }),
    });
    probot.load(robot);
  });

  afterEach(() => {
    info.mockRestore();
    nock.cleanAll();
    nock.enableNetConnect();
  });

  // Each of the five actions GitHub sends. A listing is rejected for not
  // subscribing, and an unsubscribed action is silently nothing.
  test.each([
    'purchased',
    'changed',
    'cancelled',
    'pending_change',
    'pending_change_cancelled',
  ])('%s is handled and names the account and plan', async (action) => {
    await probot.receive({
      name: 'marketplace_purchase',
      payload: marketplacePayload(action),
    } as never);

    const logged = info.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain(`marketplace ${action}`);
    expect(logged).toContain('acme-corp');
    expect(logged).toContain('Free');
  });

  // The distinction that matters. A customer can cancel a plan and keep the
  // App installed, so deleting their key here would break a working
  // installation. Only installation.deleted means the App is gone.
  test('a cancellation does not delete stored settings', async () => {
    const store = require('../src/store');
    const forget = jest.spyOn(store, 'forgetInstallation');
    const deleteKey = jest.spyOn(store, 'deleteApiKey');

    await probot.receive({
      name: 'marketplace_purchase',
      payload: marketplacePayload('cancelled'),
    } as never);

    expect(forget).not.toHaveBeenCalled();
    expect(deleteKey).not.toHaveBeenCalled();

    forget.mockRestore();
    deleteKey.mockRestore();
  });

  // The handler guards every field it reads. Those guards were written
  // blind: nothing exercised them, so a typo in a fallback would have been
  // invisible. Raised in review on PR #13.
  //
  // What matters is not the wording but that the delivery survives. This
  // handler only logs, and GitHub does not redeliver a failed delivery, so
  // throwing over a missing log field would permanently lose the
  // notification it exists to provide.
  test.each([
    ['no plan', { account: { login: 'acme-corp', type: 'Organization' } }],
    ['no account', { plan: { name: 'Free' } }],
    ['neither', {}],
    ['a null purchase', null],
  ])('a payload with %s still logs and does not throw', async (_label, purchase) => {
    await expect(
      probot.receive({
        name: 'marketplace_purchase',
        payload: { action: 'cancelled', marketplace_purchase: purchase },
      } as never),
    ).resolves.not.toThrow();

    const logged = info.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('marketplace cancelled');
    expect(logged).toContain('unknown');
  });

  // The payload carries a billing email. The privacy policy says only the
  // account name and plan are recorded, so this holds the log to that.
  test('no other payload field reaches the log', async () => {
    await probot.receive({
      name: 'marketplace_purchase',
      payload: marketplacePayload('purchased'),
    } as never);

    const logged = info.mock.calls.map((c) => String(c[0])).join('\n');

    // Guard the guard: without a receive above, the log is empty and every
    // not.toContain below passes against nothing, which is how this test
    // first went green while asserting nothing at all.
    expect(logged).toContain('marketplace purchased');
    expect(logged).not.toContain('billing@example.com');
    expect(logged).not.toContain('next_billing_date');
    expect(logged).not.toContain('2027-01-31');
  });
});
