import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App.js';

const makeFlag = () => ({
  key: 'checkout_v2',
  name: 'One-click checkout',
  description: 'Single-step checkout funnel.',
  tags: ['checkout', 'fintech'],
  environments: {
    production: {
      enabled: true,
      killSwitchActive: false,
      rolloutPercentage: 40,
      rules: [
        { id: 'rule_1', attribute: 'country', operator: 'IN' as const, values: ['EE', 'FI'], serveValue: true },
      ],
    },
    staging: { enabled: true, killSwitchActive: false, rolloutPercentage: 100, rules: [] },
  },
  evaluationCount: 120,
  createdAt: '2026-09-10T12:00:00Z',
  updatedAt: '2026-09-10T12:00:00Z',
});

const secondFlag = () => ({
  ...makeFlag(),
  key: 'dark_theme',
  name: 'Dark theme',
  description: '',
  tags: ['ui'],
  environments: {
    production: { enabled: false, killSwitchActive: false, rolloutPercentage: 0, rules: [] },
  },
  evaluationCount: 1,
});

const evalResult = {
  flagKey: 'checkout_v2',
  enabled: true,
  environment: 'production',
  reason: 'RULE_MATCH' as const,
  matchedRuleId: 'rule_1',
  evaluatedAt: '2026-09-10T12:30:00Z',
};

type Call = { url: string; method: string; body: any };

function installFetch(flags = [makeFlag(), secondFlag()], options: { changesFail?: boolean } = {}) {
  const calls: Call[] = [];
  const state = new Map(flags.map((f) => [f.key, structuredClone(f)]));
  const ok = (data: unknown) => Promise.resolve({ json: () => Promise.resolve({ success: true, data }) });
  // Oldest first, like the server's change table.
  const changes: any[] = flags.map((f, i) => ({
    id: `chg_${i}`, flagKey: f.key, action: 'created', environment: null, changes: [], timestamp: f.createdAt,
  }));
  let tick = 0;
  const recordUpdate = (flag: any, environment: string, field: string, from: unknown, to: unknown) => {
    tick += 1;
    flag.updatedAt = `2026-09-10T13:00:${String(tick).padStart(2, '0')}Z`;
    changes.push({ id: `chg_u${tick}`, flagKey: flag.key, action: 'updated', environment, changes: [{ field, from, to }], timestamp: flag.updatedAt });
  };

  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const path = url.replace('/api', '');
      if (path.startsWith('/changes')) {
        if (options.changesFail) return Promise.resolve({ json: () => Promise.resolve({ success: false, error: 'boom' }) });
        const params = new URLSearchParams(path.split('?')[1] ?? '');
        const key = params.get('flagKey');
        const limit = Number(params.get('limit') ?? 50);
        return ok(changes.filter((c) => !key || c.flagKey === key).reverse().slice(0, limit));
      }
      if (path === '/flags' && method === 'GET') return ok([...state.values()]);
      if (path === '/flags' && method === 'POST') {
        const created = { ...makeFlag(), key: body.key, name: body.name, evaluationCount: 0 };
        state.set(created.key, created);
        return ok(created);
      }
      const match = path.match(/^\/flags\/([^/]+)(\/\w+)?$/);
      if (match) {
        const flag = state.get(match[1]);
        if (!flag) return Promise.resolve({ json: () => Promise.resolve({ success: false, error: 'not found' }) });
        if (match[2] === '/evaluate') return ok({ ...evalResult, flagKey: flag.key, environment: body.environment });
        if (match[2] === '/rollout') {
          const env = (flag.environments as any)[body.environment];
          recordUpdate(flag, body.environment, 'rolloutPercentage', env.rolloutPercentage, body.rolloutPercentage);
          env.rolloutPercentage = body.rolloutPercentage;
          return ok(structuredClone(flag));
        }
        if (match[2] === '/killswitch') {
          const env = (flag.environments as any)[body.environment];
          recordUpdate(flag, body.environment, 'killSwitchActive', env.killSwitchActive, body.active);
          env.killSwitchActive = body.active;
          return ok(structuredClone(flag));
        }
        if (method === 'DELETE') {
          state.delete(flag.key);
          return ok({ deleted: true });
        }
        return ok(flag);
      }
      return ok({});
    })
  );
  return calls;
}

describe('TogglePulse console', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the product header, the three environments and no demo bar', async () => {
    installFetch();
    render(<App />);
    await screen.findByRole('heading', { name: 'checkout_v2 in production' }, { timeout: 4000 });
    expect(screen.getByRole('heading', { level: 1, name: 'TogglePulse' })).toBeInTheDocument();
    for (const env of ['production', 'staging', 'development']) {
      expect(screen.getByRole('button', { name: env })).toBeInTheDocument();
    }
    expect(screen.queryByText(/everything runs in your browser/i)).not.toBeInTheDocument();
  });

  it('lists flags in a matrix with one cell per environment', async () => {
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    const matrix = document.querySelector('.matrix') as HTMLElement;
    const row = within(matrix).getByRole('button', { name: /One-click checkout/ }).closest('tr')!;
    const production = within(row).getByRole('button', { name: /in production/ });
    expect(within(production).getByText('40%')).toBeInTheDocument();
    expect(within(production).getByText('Rolling out')).toBeInTheDocument();
    expect(within(row).getByText('120 evaluations')).toBeInTheDocument();
    const staging = within(row).getByRole('button', { name: /in staging/ });
    expect(within(staging).getByText('Live')).toBeInTheDocument();
    const dark = within(matrix).getByRole('button', { name: /Dark theme/ }).closest('tr')!;
    expect(within(dark).getByText('1 evaluation')).toBeInTheDocument();
    expect(within(dark).getAllByText('Off')).toHaveLength(3);
    // dark_theme has no staging or development config, so those read as off at 0%
    expect(within(dark).getByRole('button', { name: /in staging, 0% rollout/ })).toBeInTheDocument();
  });

  it('counts live flags in each environment column', async () => {
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    const headers = within(document.querySelector('.matrix thead') as HTMLElement);
    expect(headers.getByText('production', { selector: '.env-name' }).nextSibling).toHaveTextContent('0 live');
    expect(headers.getByText('staging', { selector: '.env-name' }).nextSibling).toHaveTextContent('1 live');
  });

  it('opens the drawer for the clicked environment cell', async () => {
    const user = userEvent.setup();
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.click(screen.getByRole('button', { name: /Open checkout_v2 in staging/ }));
    expect(await screen.findByRole('heading', { name: 'checkout_v2 in staging' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'development' }));
    expect(screen.getByRole('heading', { name: 'checkout_v2 in development' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'development' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('filters the matrix by name, key or tag', async () => {
    const user = userEvent.setup();
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.type(screen.getByLabelText(/filter flags/i), 'fintech');
    expect(screen.getByRole('button', { name: /One-click checkout/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dark theme/ })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText(/filter flags/i));
    await user.type(screen.getByLabelText(/filter flags/i), 'nothing-matches');
    expect(screen.getByText('No flags match this filter.')).toBeInTheDocument();
  });

  it('focuses the command bar when / is pressed', async () => {
    const user = userEvent.setup();
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.keyboard('/');
    expect(screen.getByLabelText(/filter flags/i)).toHaveFocus();
  });

  it('applies a rollout change through the PATCH endpoint', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await screen.findByText('Currently 40% of users get this flag on.');
    const range = screen.getByLabelText('Rollout percentage');
    const apply = screen.getByRole('button', { name: 'Apply rollout' });
    expect(apply).toBeDisabled();
    fireEvent.change(range, { target: { value: '55' } });
    expect(apply).toBeEnabled();
    await user.click(apply);
    await waitFor(() => {
      const patch = calls.find((c) => c.method === 'PATCH');
      expect(patch).toMatchObject({
        url: '/api/flags/checkout_v2/rollout',
        body: { environment: 'production' },
      });
      expect(patch!.body.rolloutPercentage).toBe(55);
    });
  });

  it('triggers and releases the kill switch for the current environment', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Trigger kill switch' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Release kill switch' })).toBeInTheDocument());
    expect(calls.find((c) => c.url.endsWith('/killswitch'))).toMatchObject({
      method: 'POST',
      body: { environment: 'production', active: true },
    });
    const row = () => screen.getByRole('button', { name: /One-click checkout/ }).closest('tr')!;
    await waitFor(() => expect(within(row()).getByText('Kill switch on')).toBeInTheDocument());
    const pinned = document.querySelector('tbody.pinned') as HTMLElement;
    expect(within(pinned).getByRole('button', { name: /One-click checkout/ })).toBeInTheDocument();
    expect(within(pinned).getByRole('switch', { name: 'Kill switch for checkout_v2 in production' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Apply rollout' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Release kill switch' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Trigger kill switch' })).toBeInTheDocument());
    expect(calls.filter((c) => c.url.endsWith('/killswitch')).at(-1)!.body.active).toBe(false);
    expect(screen.getByText('No kill switch is engaged in any environment.')).toBeInTheDocument();
  });

  it('flips a kill switch from its matrix cell and selects that cell', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    const toggle = screen.getByRole('switch', { name: 'Kill switch for checkout_v2 in staging' });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/killswitch'))).toMatchObject({
        method: 'POST',
        body: { environment: 'staging', active: true },
      })
    );
    expect(await screen.findByRole('heading', { name: 'checkout_v2 in staging' })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Kill switch for checkout_v2 in staging' })).toBeChecked()
    );
  });

  it('shows targeting rules of the selected flag', async () => {
    installFetch();
    render(<App />);
    await screen.findByRole('heading', { name: 'Targeting rules (1)' });
    const rules = document.querySelector('.rules-table') as HTMLElement;
    expect(within(rules).getByText('country')).toBeInTheDocument();
    expect(screen.getByText('EE, FI')).toBeInTheDocument();
    expect(screen.getByText('IN')).toBeInTheDocument();
  });

  it('evaluates a user and prints the reason', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await screen.findByRole('heading', { name: 'Evaluation tester' });
    expect(screen.getByText(/Run an evaluation/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Evaluate flag' }));
    expect(await screen.findByText('Enabled')).toBeInTheDocument();
    expect(screen.getByText('RULE_MATCH')).toBeInTheDocument();
    expect(screen.getByText('rule_1')).toBeInTheDocument();
    const evaluate = calls.find((c) => c.url.endsWith('/evaluate'))!;
    expect(evaluate.body).toEqual({
      environment: 'production',
      context: { userId: 'usr_tallinn_101', attributes: { country: 'EE', role: 'user', appVersion: '2.5.0' } },
    });
  });

  it('creates a flag from the dialog and selects it', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.click(screen.getByRole('button', { name: 'New flag' }));
    const dialog = screen.getByRole('dialog', { name: 'Create flag' });
    expect(within(dialog).getByLabelText('Flag key')).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: 'Create flag' }));
    const summary = within(dialog).getByRole('alert');
    expect(summary).toHaveFocus();
    expect(within(summary).getByText('There is a problem')).toBeInTheDocument();
    expect(within(summary).getByRole('link', { name: 'Enter a flag key, for example checkout_v3_beta.' })).toHaveAttribute('href', '#new-key');
    expect(within(summary).getByRole('link', { name: 'Enter a display name, for example Instant checkout.' })).toHaveAttribute('href', '#new-name');
    expect(within(dialog).getByLabelText('Flag key')).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(summary).getByRole('link', { name: /flag key/ }));
    expect(within(dialog).getByLabelText('Flag key')).toHaveFocus();

    await user.type(within(dialog).getByLabelText('Flag key'), 'new_banner');
    await user.type(within(dialog).getByLabelText('Display name'), 'New banner');
    await user.click(within(dialog).getByRole('button', { name: 'Create flag' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = calls.find((c) => c.method === 'POST' && c.url === '/api/flags')!;
    expect(post.body).toMatchObject({
      key: 'new_banner',
      name: 'New banner',
      tags: ['canary', 'rollout'],
      environments: { production: { rolloutPercentage: 10 } },
    });
    expect(await screen.findByRole('heading', { name: /new_banner in production/ })).toBeInTheDocument();
  });

  it('closes the dialog with Cancel and with Escape', async () => {
    const user = userEvent.setup();
    installFetch();
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.click(screen.getByRole('button', { name: 'New flag' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New flag' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'New flag' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New flag' })).toHaveFocus();
  });

  it('moves focus to the flag list heading after the selected flag is deleted, never to the page body', async () => {
    const user = userEvent.setup();
    installFetch();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.click(await screen.findByRole('button', { name: /Delete flag/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /One-click checkout/ })).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Flag matrix' })));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('deletes the selected flag only after confirmation', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<App />);
    await screen.findByText('One-click checkout');
    await user.click(await screen.findByRole('button', { name: /Delete flag/ }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: /Delete flag/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/flags/checkout_v2')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: /One-click checkout/ })).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('lists the change history of the selected flag, newest first', async () => {
    installFetch();
    render(<App />);
    const history = await screen.findByRole('region', { name: 'Change history' });
    const items = await within(history).findAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('2026-09-10 12:00 UTCFlag created');
    expect(within(items[0]).getByText('2026-09-10 12:00 UTC')).toHaveAttribute('datetime', '2026-09-10T12:00:00Z');
  });

  it('reloads the change history after a rollout or kill switch change', async () => {
    const user = userEvent.setup();
    const calls = installFetch();
    render(<App />);
    await screen.findByText('Currently 40% of users get this flag on.');
    fireEvent.change(screen.getByLabelText('Rollout percentage'), { target: { value: '55' } });
    await user.click(screen.getByRole('button', { name: 'Apply rollout' }));
    const history = screen.getByRole('region', { name: 'Change history' });
    expect(await within(history).findByText('production: rollout 40% to 55%')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Trigger kill switch' }));
    await waitFor(() => expect(within(history).getAllByRole('listitem')).toHaveLength(3));
    expect(within(history).getAllByRole('listitem')[0]).toHaveTextContent('production: kill switch triggered');
    const historyCalls = calls.filter((c) => c.url.startsWith('/api/changes'));
    expect(historyCalls.every((c) => c.url === '/api/changes?flagKey=checkout_v2&limit=10')).toBe(true);
  });

  it('says so when the change history cannot be loaded', async () => {
    installFetch(undefined, { changesFail: true });
    render(<App />);
    expect(await screen.findByText('The change history could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'checkout_v2 in production' })).toBeInTheDocument();
  });

  it('shows a readable error when flags cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network down'))));
    render(<App />);
    expect(await screen.findByText(/Could not load flags/)).toBeInTheDocument();
    expect(screen.getByText('No flags yet. Create one with New flag.')).toBeInTheDocument();
  });
});
