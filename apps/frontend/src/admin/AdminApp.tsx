import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Gamepad2, LogOut, Menu, X } from 'lucide-react';
import { adminApi, adminToken } from './adminApi';
import type { AdminClaimRow, AdminConfig, AdminUserRow } from 'shared';
import './admin.css';

type Tab = 'overview' | 'users' | 'sessions' | 'claims' | 'config';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'claims', label: 'Claims' },
  { id: 'config', label: 'Config' },
];

const USERS_PER_PAGE = 50;

const fmt = (n: number) => n.toLocaleString();
const shortDate = (d: string) => new Date(d).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
const shortAddr = (a?: string | null) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

/** Loads data now and whenever `load` changes. `run` does a change, then loads again. */
function useAdminData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    load().then(
      (result) => {
        if (!current) return;
        setData(result);
        setError('');
      },
      (reason) => {
        if (current) setError(messageOf(reason));
      }
    );
    return () => {
      current = false;
    };
  }, [load, version]);

  const reload = () => {
    setError('');
    setVersion((value) => value + 1);
  };
  const run = async (change: () => Promise<unknown>) => {
    try {
      await change();
      reload();
    } catch (reason) {
      setError(messageOf(reason));
    }
  };
  return { data, error, reload, run };
}

export default function AdminApp() {
  // An expired token is noticed by the first request, which returns to the login form.
  const [authed, setAuthed] = useState(() => adminToken.get() !== null);
  const [tab, setTab] = useState<Tab>('overview');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleLogout = () => {
    adminToken.clear();
    setAuthed(false);
  };

  if (!authed) {
    return <AdminLogin onAuthed={() => setAuthed(true)} />;
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="admin-brand-group">
          <span className="admin-logo">◈</span>
          <div className="admin-brand-text">
            <h1>Mission Control</h1>
            <span className="admin-sub">Space Cargo Runner · Admin</span>
          </div>
        </div>
        
        <button 
          aria-label="Menu"
          aria-expanded={isMobileMenuOpen}
          className={`admin-mobile-menu-btn ${isMobileMenuOpen ? 'open' : ''}`} 
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
        >
          <Menu size={24} className="icon-menu" />
          <X size={24} className="icon-close" />
        </button>

        <div className={`admin-mobile-menu ${isMobileMenuOpen ? 'mobile-open' : ''}`}>
          <nav className="admin-tabs">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`admin-tab ${tab === t.id ? 'active' : ''}`}
                onClick={() => {
                  setTab(t.id);
                  setIsMobileMenuOpen(false);
                }}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="admin-header-actions">
            <a className="admin-link-btn" href="#/"><Gamepad2 size={16} /> Game</a>
            <button className="admin-link-btn logout" onClick={handleLogout}><LogOut size={16} /> Log out</button>
          </div>
        </div>
      </header>

      <main className="admin-main">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'sessions' && <SessionsTab />}
        {tab === 'claims' && <ClaimsTab />}
        {tab === 'config' && <ConfigTab />}
      </main>
    </div>
  );
}

// ============================================================ Login
function AdminLogin({ onAuthed }: { onAuthed: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await adminApi.login(password);
      adminToken.set(res.token);
      onAuthed();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-shell admin-center">
      <form className="admin-login" onSubmit={submit}>
        <span className="admin-logo big">◈</span>
        <h1>Mission Control</h1>
        <p className="admin-sub">Enter the admin passphrase to continue.</p>
        <input
          type="password"
          autoFocus
          placeholder="Admin password"
          aria-label="Admin password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="admin-error">{error}</div>}
        <button type="submit" className="admin-btn primary" disabled={loading || !password}>
          {loading ? 'Authenticating…' : 'Access dashboard'}
        </button>
        <a className="admin-back" href="#/" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Gamepad2 size={16} /> Back to game</a>
      </form>
    </div>
  );
}

// ============================================================ Overview
function OverviewTab() {
  return (
    <div className="admin-section">
      <WithdrawalStatus />
      <Numbers />
    </div>
  );
}

/** Shows every address in a font that tells 0 from O and 8 from B. */
const withAddresses = (text: string) =>
  text.split(/(0x[0-9a-fA-F]{40})/).map((part, i) => (i % 2 ? <code key={i} className="admin-address">{part}</code> : part));

/** Asks the blockchain, which can take seconds. So the numbers below do not wait for it. */
function WithdrawalStatus() {
  const { data, error, reload } = useAdminData(adminApi.withdrawals);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <p className="admin-note">Checking whether withdrawals work…</p>;
  return data.ok ? <p className="admin-note">{withAddresses(data.message)}</p> : <ErrorBox message={data.message} />;
}

function Numbers() {
  const { data, error, reload } = useAdminData(adminApi.analytics);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const cards = [
    { label: 'Total pilots', value: fmt(data.totalUsers) },
    { label: 'Active today', value: fmt(data.activeUsersToday) },
    { label: 'Active (7d)', value: fmt(data.activeUsers7d) },
    { label: 'Runs today', value: fmt(data.runsToday) },
    { label: 'Total runs', value: fmt(data.totalSessions) },
    { label: 'Top score', value: fmt(data.topScore) },
    { label: 'Coins in circulation', value: fmt(data.coinsInCirculation) },
    { label: 'Coins earned (all-time)', value: fmt(data.coinsEarnedAllTime) },
    { label: 'Credits withdrawn', value: fmt(data.tokensClaimedAllTime) },
    { label: 'Pending claims', value: fmt(data.pendingClaims), warn: data.pendingClaims > 0 },
  ];

  return (
    <>
      <div className="admin-cards">
        {cards.map((c) => (
          <div key={c.label} className={`admin-card ${c.warn ? 'warn' : ''}`}>
            <span className="admin-card-value">{c.value}</span>
            <span className="admin-card-label">{c.label}</span>
          </div>
        ))}
      </div>

      <div className="admin-charts">
        <BarChart title="New pilots (7 days)" data={data.signupsByDay} color="#00ffcc" />
        <BarChart title="Runs (7 days)" data={data.runsByDay} color="#ff00ff" />
      </div>
    </>
  );
}

function BarChart({ title, data, color }: { title: string; data: { date: string; count: number }[]; color: string }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="admin-chart">
      <h3>{title}</h3>
      <div className="admin-bars">
        {data.map((d) => (
          <div key={d.date} className="admin-bar-col" title={`${d.date}: ${d.count}`}>
            <div className="admin-bar-track">
              <div
                className="admin-bar-fill"
                style={{ height: `${(d.count / max) * 100}%`, background: color, boxShadow: `0 0 10px ${color}` }}
              />
            </div>
            <span className="admin-bar-value">{d.count}</span>
            <span className="admin-bar-label">{d.date.slice(8)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================ Users
function UsersTab() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ text: '', page: 0 });
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const load = useCallback(() => adminApi.users(query.text, USERS_PER_PAGE, query.page * USERS_PER_PAGE), [query]);
  const { data, error, reload, run } = useAdminData(load);
  const users = data?.users ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / USERS_PER_PAGE));

  const onDelete = (u: AdminUserRow) => {
    if (confirm(`Delete ${u.username}? This removes their runs and claims.`)) void run(() => adminApi.deleteUser(u.id));
  };

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <form onSubmit={(e) => { e.preventDefault(); setQuery({ text: search, page: 0 }); }} className="admin-search">
          <input placeholder="Search username / wallet / id" aria-label="Search pilots" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="admin-btn" type="submit">Search</button>
        </form>
        <span className="admin-count">{fmt(total)} pilots</span>
        {pages > 1 && (
          <div className="admin-row-actions">
            <button className="admin-btn tiny" disabled={query.page === 0} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
            <span className="admin-count">Page {query.page + 1} of {pages}</span>
            <button className="admin-btn tiny" disabled={query.page + 1 >= pages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
          </div>
        )}
      </div>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Pilot</th><th>Wallet</th><th>Coins</th><th>XP</th><th>High score</th>
                <th>Runs</th><th>Role</th><th>Status</th><th>Joined</th><th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.banned ? 'banned' : ''}>
                  <td><strong>{u.username}</strong></td>
                  <td className="mono">{shortAddr(u.walletAddress)}</td>
                  <td>{fmt(u.coins)}</td>
                  <td>{fmt(u.xp)}</td>
                  <td>{fmt(u.highScore)}</td>
                  <td>{fmt(u.sessionCount ?? 0)}</td>
                  <td>{u.role === 'admin' ? <span className="tag admin">admin</span> : 'player'}</td>
                  <td>{u.banned ? <span className="tag danger">banned</span> : <span className="tag ok">active</span>}</td>
                  <td>{shortDate(u.createdAt)}</td>
                  <td className="admin-row-actions">
                    <button className="admin-btn tiny" onClick={() => setEditing(u)}>Edit</button>
                    <button className="admin-btn tiny" onClick={() => void run(() => adminApi.banUser(u.id, !u.banned))}>{u.banned ? 'Unban' : 'Ban'}</button>
                    <button className="admin-btn tiny danger" onClick={() => onDelete(u)}>Del</button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && <tr><td colSpan={10} className="admin-empty">No pilots found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <EditUserModal user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </div>
  );
}

function EditUserModal({ user, onClose, onSaved }: { user: AdminUserRow; onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState(user.username);
  const [coins, setCoins] = useState(String(user.coins));
  const [xp, setXp] = useState(String(user.xp));
  const [highScore, setHighScore] = useState(String(user.highScore));
  const [role, setRole] = useState(user.role);
  const [reviewClaims, setReviewClaims] = useState(user.reviewClaims);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      // Only what was changed, because the pilot may have played or withdrawn since this page was loaded.
      const changed = (text: string, before: number) => (text.trim() !== '' && Number(text) !== before ? Number(text) : undefined);
      const newCoins = changed(coins, user.coins);
      await adminApi.updateUser(user.id, {
        username: username === user.username ? undefined : username,
        coins: newCoins,
        coinsBefore: newCoins === undefined ? undefined : user.coins,
        xp: changed(xp, user.xp),
        highScore: changed(highScore, user.highScore),
        role: role === user.role ? undefined : role,
        reviewClaims: reviewClaims === user.reviewClaims ? undefined : reviewClaims,
      });
      onSaved();
    } catch (reason) {
      setError(messageOf(reason));
      setSaving(false);
    }
  };

  return (
    <div className="admin-modal-backdrop" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Edit pilot</h2>
        <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <div className="admin-grid-2">
          <label>Coins<input type="number" value={coins} onChange={(e) => setCoins(e.target.value)} /></label>
          <label>XP<input type="number" value={xp} onChange={(e) => setXp(e.target.value)} /></label>
        </div>
        <div className="admin-grid-2">
          <label>High score<input type="number" value={highScore} onChange={(e) => setHighScore(e.target.value)} /></label>
          <div className="admin-role" role="radiogroup" aria-labelledby="role-label">
            <span id="role-label">Role</span>
            <div className="admin-choice">
              {(['player', 'admin'] as const).map((value) => (
                <label key={value}>
                  <input type="radio" name="role" checked={role === value} onChange={() => setRole(value)} />
                  <span>{value}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
        <label className="admin-check">
          <input type="checkbox" checked={reviewClaims} onChange={(e) => setReviewClaims(e.target.checked)} />
          Check every withdrawal by hand
        </label>
        {error && <div className="admin-error">{error}</div>}
        <div className="admin-modal-actions">
          <button className="admin-btn" onClick={onClose}>Cancel</button>
          <button className="admin-btn primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
    </div>
  );
}

// ============================================================ Sessions
function SessionsTab() {
  const [suspiciousOnly, setSuspiciousOnly] = useState(false);
  const load = useCallback(() => adminApi.sessions(suspiciousOnly), [suspiciousOnly]);
  const { data, error, reload, run } = useAdminData(load);
  const sessions = data?.sessions ?? [];

  const onDelete = (id: string) => {
    if (confirm('Delete this run record? (Removes it from analytics.)')) void run(() => adminApi.deleteSession(id));
  };

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <label className="admin-check">
          <input type="checkbox" checked={suspiciousOnly} onChange={(e) => setSuspiciousOnly(e.target.checked)} />
          Suspicious runs only
        </label>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>Pilot</th><th>Score</th><th>Distance</th><th>Cargo</th><th>Coins</th><th>XP</th><th>When</th><th>Flag</th><th></th></tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id} className={s.suspicious ? 'flagged' : ''}>
                  <td>{s.username || s.userId.slice(0, 8)}</td>
                  {/* Runs from before scores were stored have none. */}
                  <td>{s.score ? fmt(s.score) : '—'}</td>
                  <td>{fmt(s.distance)}</td>
                  <td>{fmt(s.cargoCollected)}</td>
                  <td>{fmt(s.coinsEarned)}</td>
                  <td>{fmt(s.xpEarned)}</td>
                  <td>{shortDate(s.createdAt)}</td>
                  <td>{s.suspicious ? <span className="tag danger" title={s.suspicionReason}>⚠ flagged</span> : <span className="tag ok">ok</span>}</td>
                  <td><button className="admin-btn tiny danger" onClick={() => onDelete(s.id)}>Del</button></td>
                </tr>
              ))}
              {sessions.length === 0 && <tr><td colSpan={9} className="admin-empty">No runs to show.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================ Claims
function ClaimsTab() {
  const [status, setStatus] = useState('all');
  const load = useCallback(() => adminApi.claims(status), [status]);
  const { data, error, reload, run } = useAdminData(load);
  const claims = data?.claims ?? [];

  const onReject = (claim: AdminClaimRow) => {
    const question = `Reject this claim and give ${claim.username || 'the pilot'} ${fmt(claim.amount)} credits back? This cannot be undone.`;
    if (confirm(question)) void run(() => adminApi.moderateClaim(claim.id, 'rejected'));
  };

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <div className="admin-filter-pills">
          {['all', 'pending', 'approved', 'rejected'].map((s) => (
            <button key={s} className={`admin-pill ${status === s ? 'active' : ''}`} onClick={() => setStatus(s)}>{s}</button>
          ))}
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>Pilot</th><th>Wallet</th><th>Amount</th><th>Nonce</th><th>Status</th><th>On-chain</th><th>When</th><th></th></tr>
            </thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td>{c.username || c.userId.slice(0, 8)}</td>
                  <td className="mono">{shortAddr(c.walletAddress)}</td>
                  <td>{fmt(c.amount)}</td>
                  <td>{c.nonce}</td>
                  <td>
                    <span className={`tag ${c.status === 'rejected' ? 'danger' : c.status === 'pending' ? 'warn' : 'ok'}`}>{c.status}</span>
                    {c.note && <div className="admin-claim-note">{c.note}</div>}
                  </td>
                  <td>{c.claimed ? '✓ claimed' : c.signed ? 'signed' : '—'}</td>
                  <td>{shortDate(c.createdAt)}</td>
                  <td className="admin-row-actions">
                    <button className="admin-btn tiny" disabled={c.status !== 'pending'} onClick={() => void run(() => adminApi.moderateClaim(c.id, 'approved'))}>Approve</button>
                    <button className="admin-btn tiny danger" disabled={c.status === 'rejected' || c.signed} onClick={() => onReject(c)}>Reject</button>
                  </td>
                </tr>
              ))}
              {claims.length === 0 && <tr><td colSpan={8} className="admin-empty">No claims.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-note">
        Pending claims wait for you. After you approve one, the pilot can fetch the signature and mint the tokens. Rejecting gives the
        credits back. A signed claim cannot be rejected, because the contract accepts its signature at any time.
      </p>
    </div>
  );
}

// ============================================================ Config
function ConfigTab() {
  const [edited, setCfg] = useState<AdminConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const { data, error: loadError, reload } = useAdminData(adminApi.getConfig);
  // The settings are loaded once. What is typed here stays until it is saved.
  const cfg = edited ?? data?.config ?? null;

  // Without the live values there is nothing safe to edit: saving would overwrite them with defaults.
  if (!cfg) return loadError ? <ErrorBox message={loadError} onRetry={reload} /> : <Loading />;

  const num = (key: keyof AdminConfig) => (e: ChangeEvent<HTMLInputElement>) =>
    setCfg({ ...cfg, [key]: Number(e.target.value) });

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const r = await adminApi.updateConfig(cfg);
      setCfg(r.config);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setSaving(false);
    }
  };

  const fields: { key: keyof AdminConfig; label: string; hint: string }[] = [
    { key: 'shieldUpgradeBaseCost', label: 'Shield upgrade base cost', hint: 'cost = level × this' },
    { key: 'fuelUpgradeBaseCost', label: 'Fuel upgrade base cost', hint: 'cost = level × this' },
    { key: 'minClaimAmount', label: 'Min withdrawal (coins)', hint: 'minimum coins to claim tokens' },
    { key: 'instantPayoutPilot', label: 'Instant payout per pilot', hint: 'credits per day without your approval' },
    { key: 'instantPayoutTotal', label: 'Instant payout in total', hint: 'credits per day for all pilots together' },
    { key: 'coinToTokenRate', label: 'Coin → token rate', hint: 'tokens minted per coin' },
    { key: 'difficultySpeedScale', label: 'Difficulty speed scale', hint: '1 = default ramp' },
    { key: 'difficultySpawnScale', label: 'Difficulty spawn scale', hint: '1 = default pressure' },
  ];

  return (
    <div className="admin-section">
      <div className="admin-config">
        {fields.map((f) => (
          <label key={f.key} className="admin-config-field">
            <span className="admin-config-label">{f.label}</span>
            <input type="number" step="0.1" value={String(cfg[f.key] as number)} onChange={num(f.key)} />
            <span className="admin-config-hint">{f.hint}</span>
          </label>
        ))}

        <label className="admin-config-field">
          <span className="admin-config-label">Maintenance mode</span>
          <span className="admin-check">
            <input
              type="checkbox"
              checked={cfg.maintenanceMode}
              onChange={(e) => setCfg({ ...cfg, maintenanceMode: e.target.checked })}
            />
            {cfg.maintenanceMode ? 'Enabled' : 'Disabled'}
          </span>
          <span className="admin-config-hint">Pause score submission &amp; leaderboard writes</span>
        </label>
      </div>

      {error && <ErrorBox message={error} />}
      <div className="admin-config-actions">
        {saved && <span className="admin-saved">✓ Saved</span>}
        <button className="admin-btn primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save config'}</button>
      </div>
    </div>
  );
}

// ============================================================ shared bits
function Loading() {
  return <div className="admin-loading"><div className="admin-spinner" /></div>;
}
function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="admin-error block" role="alert">
      ⚠ {withAddresses(message)} {onRetry && <button className="admin-btn tiny" onClick={onRetry}>Try again</button>}
    </div>
  );
}
